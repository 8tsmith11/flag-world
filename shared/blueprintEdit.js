// Blueprint editing, as pure functions over { size, cells } (cells: one
// block id per cell, cellIndex order): the workbench editor's whole-blueprint
// operations, its palette and warnings, and the rule the server checks when
// an edited blueprint is saved (server/blueprints.js, 'edit').
//
// Saving an edit may rearrange the block types the blueprint already had
// freely, but every type it adds must be one the player holds (creative
// with infinite items: any), and every id must be a blueprint's own id
// (blueprintBlock(id) === id: off, closed, unripe).
import { BLOCK, getBlockDef, isDoor, doorState, isSolid } from './blocks.js';
import { cellIndex, blueprintBlock, blueprintMaterial, turnBlock, turnCell, turnedSize } from './blueprints.js';
import { ITEM } from './items.js';

// The type a block counts as for "added types": the item that builds it
// (both door halves are the door).
export function blueprintType(id) {
  if (isDoor(id)) return doorState(id).reinforced ? ITEM.REINFORCED_DOOR : ITEM.DOOR;
  return blueprintMaterial(id) ?? null;
}

// Every id a blueprint may hold, by the item that builds it.
let byItem = null;
function blockIdsByItem() {
  if (byItem) return byItem;
  byItem = new Map();
  for (let id = 1; id < 256; id++) {
    let def;
    try { def = getBlockDef(id); } catch { continue; }
    if (!def || blueprintBlock(id) !== id) continue;
    const item = blueprintMaterial(id);
    if (item === null || item === undefined) continue;
    if (!byItem.has(item)) byItem.set(item, []);
    byItem.get(item).push(id);
  }
  return byItem;
}
// The block a held item paints in the editor (its own block when it is one,
// else the lowest id it builds: facing 0, a door's lower half), or null.
export function paletteBlock(item) {
  const ids = blockIdsByItem().get(item);
  if (!ids) return null;
  return ids.includes(item) ? item : ids[0];
}
// Every item that paints something (creative with infinite items).
export function paletteItems() { return [...blockIdsByItem().keys()]; }

// The types in a cell array: Set of items.
export function typesIn(cells) {
  const seen = new Set(), types = new Set();
  for (const id of cells) {
    if (id === BLOCK.AIR || seen.has(id)) continue;
    seen.add(id);
    const t = blueprintType(id);
    if (t !== null) types.add(t);
  }
  return types;
}

// Why an edit (new cells, from the source blueprint's cells or null) can't
// be saved by someone holding `held` (a Set of items; null: anything), or
// null. Returns { problem, item? }.
export function editProblem(cells, sourceCells, held) {
  let any = false;
  for (const id of new Set(cells)) {
    if (id === BLOCK.AIR) continue;
    any = true;
    if (blueprintBlock(id) !== id || blueprintType(id) === null) return { problem: 'bad', id };
  }
  if (!any) return { problem: 'empty' };
  if (!held) return null;
  const had = sourceCells ? typesIn(sourceCells) : new Set();
  for (const t of typesIn(cells)) if (!had.has(t) && !held.has(t)) return { problem: 'missing', item: t };
  return null;
}

// ---- Whole-blueprint operations (each returns a new { size, cells }) ----

// Resized, keeping the lowest corner: cells outside the new box are dropped.
export function resized(size, cells, next) {
  const out = new Uint8Array(next[0] * next[1] * next[2]);
  for (let y = 0; y < Math.min(size[1], next[1]); y++) for (let z = 0; z < Math.min(size[2], next[2]); z++)
    for (let x = 0; x < Math.min(size[0], next[0]); x++) out[cellIndex(next, x, y, z)] = cells[cellIndex(size, x, y, z)];
  return { size: [...next], cells: out };
}
// Every block moved by (dx, dy, dz); what moves out of the box is dropped.
export function shifted(size, cells, dx, dy, dz) {
  const out = new Uint8Array(cells.length);
  for (let y = 0; y < size[1]; y++) for (let z = 0; z < size[2]; z++) for (let x = 0; x < size[0]; x++) {
    const nx = x + dx, ny = y + dy, nz = z + dz;
    if (nx < 0 || ny < 0 || nz < 0 || nx >= size[0] || ny >= size[1] || nz >= size[2]) continue;
    out[cellIndex(size, nx, ny, nz)] = cells[cellIndex(size, x, y, z)];
  }
  return { size: [...size], cells: out };
}
// Turned a quarter turn clockwise rot times and/or mirrored east to west, as
// a placement turns it (facings turn too).
export function turned(size, cells, rot, mirror) {
  const next = turnedSize(size, rot), out = new Uint8Array(cells.length);
  for (let y = 0; y < size[1]; y++) for (let z = 0; z < size[2]; z++) for (let x = 0; x < size[0]; x++) {
    const id = cells[cellIndex(size, x, y, z)];
    if (id === BLOCK.AIR) continue;
    const at = turnCell(size, x, y, z, rot, mirror);
    out[cellIndex(next, at.x, at.y, at.z)] = turnBlock(id, rot, mirror);
  }
  return { size: next, cells: out };
}

// ---- Warnings ----

// What would go wrong building it: { unsupported, doorHalves, floating }
// counts of cells. Unsupported: torches, levers, buttons and the like whose
// support cell isn't a solid block of the blueprint. Door halves: a lower
// half without its upper half above it, or the other way round. Floating:
// blocks not joined (face to face) to the bottom layer.
export function blueprintWarnings(size, cells) {
  const [sx, sy, sz] = size, at = (x, y, z) => x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz ? BLOCK.AIR : cells[cellIndex(size, x, y, z)];
  let unsupported = 0, doorHalves = 0, floating = 0;
  const joined = new Uint8Array(cells.length), queue = [];
  for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) if (at(x, 0, z) !== BLOCK.AIR) { joined[cellIndex(size, x, 0, z)] = 1; queue.push(x, 0, z); }
  while (queue.length) {
    const z = queue.pop(), y = queue.pop(), x = queue.pop();
    for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const nx = x + dx, ny = y + dy, nz = z + dz;
      if (at(nx, ny, nz) === BLOCK.AIR || joined[cellIndex(size, nx, ny, nz)]) continue;
      joined[cellIndex(size, nx, ny, nz)] = 1; queue.push(nx, ny, nz);
    }
  }
  for (let y = 0; y < sy; y++) for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) {
    const id = at(x, y, z);
    if (id === BLOCK.AIR) continue;
    if (!joined[cellIndex(size, x, y, z)]) floating++;
    const support = getBlockDef(id).support;
    if (support && !isSolid(at(x + support[0], y + support[1], z + support[2]))) unsupported++;
    if (isDoor(id)) {
      const s = doorState(id), other = at(x, y + (s.upper ? -1 : 1), z);
      const o = isDoor(other) ? doorState(other) : null;
      if (!o || o.upper === s.upper || o.facing !== s.facing || o.reinforced !== s.reinforced) doorHalves++;
    }
  }
  return { unsupported, doorHalves, floating };
}
