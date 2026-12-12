// Blueprints, as data: a box of block ids (at most BLUEPRINT.maxSize on each
// side), a name, a hover tip and a "clear empty space" flag. Shared by the
// server (saving at a Blueprint Workbench, Builder monkeys) and the client
// (ghost blocks while placing).
//
// A blueprint is { name, tip, clear, size: [sx, sy, sz], blocks } where
// blocks is base64 of one byte per cell, index x + sx * (z + sz * y), 0 for
// air. With clear on, air cells must be empty in the world too (a Builder
// with a hammer breaks what's there); with it off they're left alone.
//
// Placement { x, y, z, rot, mirror }: (x, y, z) is the world cell of the
// box's lowest corner; mirror flips it east to west first, then rot turns it
// a quarter turn clockwise (seen from above) that many times. Facings of
// doors, ladders, furnaces, chests, torches, levers and the like turn with it.
import { BLUEPRINT } from './config.js';
import { BLOCK, getBlockDef, blockBase, FACED, facedBlock, isLog, turnLog, isDoor, doorState, doorBlock, isLadder, ladderFacing,
  ladderBlock, isLiquid, isCrop, cropAt } from './blocks.js';
import { signalInfo, signalBlock } from './signals.js';
import { ITEM, itemForBlock } from './items.js';

export function encodeCells(cells) {
  let text = '';
  for (let i = 0; i < cells.length; i += 4096) text += String.fromCharCode(...cells.subarray(i, i + 4096));
  return btoa(text);
}
export function decodeCells(text) {
  const raw = atob(text ?? ''), out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
export const cellIndex = (size, x, y, z) => x + size[0] * (z + size[2] * y);

// Blocks a blueprint never records (air): liquids, things no one can place
// or get (leaves, branches, keeps, shrine and goblin bricks, portals), the
// drawbridge's own deck, a lit barrel, decorative plants and the one-per-team
// Merchant Depot.
const SKIPPED = new Set([BLOCK.FIRE_PORTAL, BLOCK.LIT_BARREL, BLOCK.BRIDGE_DECK, BLOCK.LEAVES, BLOCK.BRANCH,
  BLOCK.MERCHANT_DEPOT, BLOCK.STORM_CLOUD, BLOCK.STEAM_SOURCE]);
// The id a blueprint stores for what's in the world: off, closed, unripe.
export function blueprintBlock(id) {
  if (id === BLOCK.AIR || isLiquid(id) || SKIPPED.has(id)) return BLOCK.AIR;
  const def = getBlockDef(id);
  if (!def.breakable || def.hardness === Infinity) return BLOCK.AIR;
  if (isCrop(id)) return cropAt(id).crop.stages[0];
  if (def.plantArt) return BLOCK.AIR;
  const signal = signalInfo(id);
  if (signal) return signalBlock(signal.kind, false, signal.attach);
  if (isDoor(id)) { const s = doorState(id); return doorBlock(s.facing, false, s.upper, s.reinforced); }
  return id;
}
// Whether the world block counts as the blueprint's block (grass and dirt
// are the same; any state of a door, crop or signal block counts).
export function blueprintMatches(worldId, want) {
  if (want === BLOCK.AIR) return worldId === BLOCK.AIR || isLiquid(worldId);
  const a = blueprintBlock(worldId), b = blueprintBlock(want);
  const soil = (id) => id === BLOCK.GRASS ? BLOCK.DIRT : id;
  return soil(a) === soil(b);
}
// Whether a Builder may build over this block (air, liquids, loose plants).
export function buildReplaceable(id) {
  if (id === BLOCK.AIR || isLiquid(id)) return true;
  const def = getBlockDef(id);
  return !!def.plantArt && !isCrop(id) && !def.solid && !def.tileEntity;
}
// The item a Builder uses up to place `id` (null: nothing, a door's upper
// half comes with its lower half).
export function blueprintMaterial(id) {
  if (isDoor(id)) { const s = doorState(id); return s.upper ? null : s.reinforced ? ITEM.REINFORCED_DOOR : ITEM.DOOR; }
  if (id === BLOCK.GRASS || id === BLOCK.FARMLAND) return BLOCK.DIRT;
  return itemForBlock(id);
}

// `id` turned as a placement turns it (mirror first, then rot quarter turns).
export function turnBlock(id, rot, mirror) {
  const turn = (f) => ((mirror && f % 2 === 1 ? 4 - f : f) + rot) % 4;
  if (isDoor(id)) { const s = doorState(id); return doorBlock(turn(s.facing), s.open, s.upper, s.reinforced); }
  if (isLadder(id)) return ladderBlock(turn(ladderFacing(id)));
  const signal = signalInfo(id);
  if (signal) return signal.attach < 0 ? id : signalBlock(signal.kind, signal.on, turn(signal.attach));
  if (id === BLOCK.TORCH) return id;
  if (isLog(id)) return turnLog(id, rot);
  const { base, facing } = blockBase(id);
  return FACED[base] ? facedBlock(base, turn(facing)) : id;
}
// Where local cell (x, y, z) of a box `size` ends up, as an offset from the
// placement corner.
export function turnCell(size, x, y, z, rot, mirror) {
  let u = mirror ? size[0] - 1 - x : x, v = z, w = size[0], d = size[2];
  for (let i = 0; i < rot; i++) { [u, v] = [d - 1 - v, u]; [w, d] = [d, w]; }
  return { x: u, y, z: v };
}
// The size of the box once turned.
export function turnedSize(size, rot) { return rot % 2 ? [size[2], size[1], size[0]] : [...size]; }

// Every cell the placement covers, as [{ x, y, z, id }] in world coordinates,
// lowest layer first: the blueprint's blocks, and with clear on its air too.
export function placementCells(bp, place, blocks = decodeCells(bp.blocks)) {
  const out = [], [sx, sy, sz] = bp.size, rot = ((place.rot ?? 0) % 4 + 4) % 4, mirror = !!place.mirror;
  for (let y = 0; y < sy; y++) for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) {
    const id = blocks[cellIndex(bp.size, x, y, z)] ?? 0;
    if (id === BLOCK.AIR && !bp.clear) continue;
    const at = turnCell(bp.size, x, y, z, rot, mirror);
    out.push({ x: place.x + at.x, y: place.y + at.y, z: place.z + at.z, id: id === BLOCK.AIR ? id : turnBlock(id, rot, mirror) });
  }
  return out;
}

// Repeats: a placement may carry repeat { count: [nx, ny, nz], gap: [gx,
// gy, gz] }, copies of the blueprint side by side along its own axes (so
// they turn with it), gap blocks apart. The whole row is turned and
// mirrored as one box. A clean repeat, or null for a single copy (counts
// 1..BLUEPRINT.maxRepeat, gaps 0..BLUEPRINT.maxGap).
export function cleanRepeat(repeat) {
  const ints = (a, lo, hi) => Array.isArray(a) && a.length === 3 && a.every((n) => Number.isInteger(n) && n >= lo && n <= hi);
  if (!repeat || !ints(repeat.count, 1, BLUEPRINT.maxRepeat) || !ints(repeat.gap ?? [0, 0, 0], 0, BLUEPRINT.maxGap)) return null;
  if (repeat.count.every((n) => n === 1)) return null;
  return { count: [...repeat.count], gap: [...(repeat.gap ?? [0, 0, 0])] };
}
// The size of the whole (repeated) job before turning.
export function repeatSize(bp, repeat) {
  const count = repeat?.count ?? [1, 1, 1], gap = repeat?.gap ?? [0, 0, 0];
  return bp.size.map((s, i) => count[i] * s + (count[i] - 1) * gap[i]);
}
// The world box a placement covers (every copy): { x0, y0, z0, x1, y1, z1 } (inclusive).
export function jobBox(bp, place) {
  const [sx, sy, sz] = turnedSize(repeatSize(bp, place.repeat), ((place.rot ?? 0) % 4 + 4) % 4);
  return { x0: place.x, y0: place.y, z0: place.z, x1: place.x + sx - 1, y1: place.y + sy - 1, z1: place.z + sz - 1 };
}

// The local cell (x, z) of a box `size` that ends up at offset (u, v) from
// the placement corner: turnCell backwards.
export function localCell(size, u, v, rot, mirror) {
  let w = rot % 2 ? size[2] : size[0];
  for (let i = 0; i < rot; i++) { [u, v] = [v, w - 1 - u]; w = w === size[0] ? size[2] : size[0]; }
  return { x: mirror ? size[0] - 1 - u : u, z: v };
}
// A job's plan without listing its cells (repeats can cover a lot of
// ground): { box, want(x, y, z) }. want is the block id the job wants at a
// world cell (AIR where a clearing blueprint wants empty space), or null
// where it doesn't care (outside the box, in a gap between copies, or air
// without "clear empty space").
export function jobPlan(bp, place, blocks = decodeCells(bp.blocks)) {
  const rot = ((place.rot ?? 0) % 4 + 4) % 4, mirror = !!place.mirror, size = bp.size, box = jobBox(bp, place);
  const total = repeatSize(bp, place.repeat), gap = place.repeat?.gap ?? [0, 0, 0];
  const period = size.map((s, i) => s + gap[i]);
  const turned = new Map();
  const turnedId = (id) => { let t = turned.get(id); if (t === undefined) turned.set(id, t = turnBlock(id, rot, mirror)); return t; };
  return {
    box,
    want(x, y, z) {
      if (x < box.x0 || x > box.x1 || y < box.y0 || y > box.y1 || z < box.z0 || z > box.z1) return null;
      const l = localCell(total, x - box.x0, z - box.z0, rot, mirror);
      const lx = l.x % period[0], ly = (y - box.y0) % period[1], lz = l.z % period[2];
      if (lx >= size[0] || ly >= size[1] || lz >= size[2]) return null;
      const id = blocks[cellIndex(size, lx, ly, lz)];
      if (id === BLOCK.AIR) return bp.clear ? BLOCK.AIR : null;
      return turnedId(id);
    },
  };
}

// Seen from above: for each column (index x + sx * z) the highest block's
// id, then for each column that block's height (y + 1; 0 for an empty
// column), as one Uint8Array of 2 * sx * sz bytes. Clients draw it as a
// blueprint's top-down picture (public/js/blueprintTops.js).
export function blueprintTop(size, cells) {
  const [sx, sy, sz] = size, n = sx * sz, out = new Uint8Array(2 * n);
  for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) {
    for (let y = sy - 1; y >= 0; y--) {
      const id = cells[cellIndex(size, x, y, z)];
      if (id === BLOCK.AIR) continue;
      out[x + sx * z] = id; out[n + x + sx * z] = y + 1;
      break;
    }
  }
  return out;
}

// What one copy of the blueprint takes to build: [{ item, count }].
export function blueprintMaterials(bp) {
  const counts = new Map();
  for (const id of decodeCells(bp.blocks)) {
    const item = id ? blueprintMaterial(id) : null;
    if (item !== null && item !== undefined) counts.set(item, (counts.get(item) ?? 0) + 1);
  }
  return [...counts].map(([item, count]) => ({ item, count }));
}

// A clean name and tip (trimmed, length-capped).
export const cleanText = (text, max) => typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, max) : '';
export const blueprintName = (text) => cleanText(text, BLUEPRINT.maxName) || 'Untitled';
