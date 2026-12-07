// Blueprints (layout format and placement in shared/blueprints.js, tuning in
// BLUEPRINT in shared/config.js).
//
// BlueprintSystem (game.blueprints) keeps every blueprint's layout by id:
//   premade:<key>  the built-in library, server/blueprintLibrary.json in the
//                  repo (creative "Save to Library" writes it)
//   c<n>           saved at a Blueprint Workbench in this match (saved)
// A Blueprint item points at one through its stack's one `mods` entry
// { id: 'blueprint', value: id, name, tip, size } (see shared/items.js), so
// dropping, trading, stealing or chesting it keeps it.
//
// BlueprintBench is the workbench's container: a selection box (offset from
// the bench and size, each side 1..maxSize), a name, a hover tip and the
// "clear empty space" flag, all shared by whoever has it open. Its controls
// (machineAction): box { offset, size }, name, tip, clear, save (pays
// BLUEPRINT_SAVE_COST, gives the Blueprint), craft <library key> (pays that
// entry's cost) and, creative only, library (writes the selection into the
// built-in library file).
import { readFileSync, writeFileSync } from 'node:fs';
import { BLUEPRINT } from '../shared/config.js';
import { BLOCK } from '../shared/blocks.js';
import { ITEM } from '../shared/itemIds.js';
import { getItemDef } from '../shared/items.js';
import { BLUEPRINT_SAVE_COST } from '../shared/recipes.js';
import { blueprintBlock, encodeCells, decodeCells, cellIndex, blueprintMaterials, cleanText, blueprintName }
  from '../shared/blueprints.js';

const LIBRARY_FILE = new URL('./blueprintLibrary.json', import.meta.url);

function readLibrary() {
  try { return JSON.parse(readFileSync(LIBRARY_FILE, 'utf8')); } catch { return { blueprints: [] }; }
}
const validCost = (cost) => Array.isArray(cost) && cost.every((c) => Number.isInteger(c?.item) && Number.isInteger(c?.count) && c.count > 0);
const validSize = (size) => Array.isArray(size) && size.length === 3
  && size.every((n) => Number.isInteger(n) && n >= 1 && n <= BLUEPRINT.maxSize);

// A checked blueprint, or null.
export function cleanBlueprint(bp) {
  if (!bp || !validSize(bp.size) || typeof bp.blocks !== 'string') return null;
  const cells = decodeCells(bp.blocks);
  if (cells.length !== bp.size[0] * bp.size[1] * bp.size[2]) return null;
  return { name: blueprintName(bp.name), tip: cleanText(bp.tip, BLUEPRINT.maxTip), clear: !!bp.clear, size: [...bp.size], blocks: bp.blocks };
}

export class BlueprintSystem {
  constructor(game) {
    this.game = game;
    this.custom = new Map();
    this.nextId = 1;
    this.library = new Map();
    for (const entry of readLibrary().blueprints ?? []) this.addLibrary(entry);
    BlueprintBench.library = () => this.libraryView();
  }
  addLibrary(entry) {
    const bp = cleanBlueprint(entry);
    if (!bp || typeof entry.key !== 'string') return null;
    bp.key = entry.key;
    bp.cost = validCost(entry.cost) ? entry.cost : BLUEPRINT_SAVE_COST;
    this.library.set(entry.key, bp);
    return bp;
  }
  get(id) {
    if (typeof id !== 'string') return null;
    if (id.startsWith('premade:')) return this.library.get(id.slice(8)) ?? null;
    return this.custom.get(id) ?? null;
  }
  // The stack a Blueprint item for blueprint `id` is.
  stack(id) {
    const bp = this.get(id);
    return { item: ITEM.BLUEPRINT, count: 1, mods: [{ id: 'blueprint', value: id, name: bp.name, tip: bp.tip, size: bp.size }] };
  }
  // The blueprint id a stack points at (null: not a blueprint, or unknown).
  idOf(stack) {
    const mod = stack?.item === ITEM.BLUEPRINT ? stack.mods?.[0] : null;
    return mod?.id === 'blueprint' && this.get(mod.value) ? mod.value : null;
  }
  // Records the blocks in a world box (lowest corner x, y, z) as a new blueprint.
  capture(x, y, z, size, name, tip, clear) {
    const cells = new Uint8Array(size[0] * size[1] * size[2]);
    for (let dy = 0; dy < size[1]; dy++) for (let dz = 0; dz < size[2]; dz++) for (let dx = 0; dx < size[0]; dx++)
      cells[cellIndex(size, dx, dy, dz)] = blueprintBlock(this.game.world.getBlock(x + dx, y + dy, z + dz));
    return { name: blueprintName(name), tip: cleanText(tip, BLUEPRINT.maxTip), clear: !!clear, size: [...size], blocks: encodeCells(cells) };
  }
  addCustom(bp) {
    const id = `c${this.nextId++}`;
    this.custom.set(id, bp);
    return id;
  }
  // Creative: writes a blueprint into the built-in library file (replacing one
  // with the same name).
  saveToLibrary(bp) {
    const key = bp.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'untitled';
    const data = readLibrary();
    data.blueprints = (data.blueprints ?? []).filter((e) => e.key !== key);
    const old = this.library.get(key);
    const entry = { key, name: bp.name, tip: bp.tip, clear: bp.clear, size: bp.size, cost: old?.cost ?? BLUEPRINT_SAVE_COST, blocks: bp.blocks };
    data.blueprints.push(entry);
    writeFileSync(LIBRARY_FILE, `${JSON.stringify(data, null, 1)}\n`);
    this.addLibrary(entry);
    return key;
  }
  // What the workbench's Library tab lists.
  libraryView() {
    return [...this.library.values()].map((bp) => ({ key: bp.key, name: bp.name, tip: bp.tip, size: bp.size, cost: bp.cost,
      materials: blueprintMaterials(bp) }));
  }
  save() { return { nextId: this.nextId, custom: [...this.custom] }; }
  load(data) {
    if (!data) return;
    this.nextId = Math.max(1, Number(data.nextId) || 1);
    for (const [id, bp] of data.custom ?? []) {
      const clean = cleanBlueprint(bp);
      if (clean && typeof id === 'string') this.custom.set(id, clean);
    }
  }
}

const clampInt = (v, lo, hi, fallback) => Number.isInteger(v) ? Math.max(lo, Math.min(hi, v)) : fallback;

export class BlueprintBench {
  constructor() {
    this.kind = 'blueprintBench';
    this.slots = [];
    this.offset = [...BLUEPRINT.defaultOffset];
    this.size = [...BLUEPRINT.defaultSize];
    this.name = '';
    this.tip = '';
    this.clear = false;
    this.dirty = true;
  }
  // Nothing runs on its own (Game.updateContainers ticks every container).
  tick() { return false; }
  // The selection's lowest corner in the world.
  corner(node) { return [node.x + this.offset[0], node.y + this.offset[1], node.z + this.offset[2]]; }
  pay(player, cost) {
    if (player.creative && player.infiniteItems) return true;
    if (!player.inventory.has(cost)) return false;
    for (const { item, count } of cost) player.inventory.remove(item, count);
    return true;
  }
  give(game, player, stack) {
    if (player.inventory.addStack(stack)) game.dropAt(stack.item, player.state.x - 0.5, player.state.y, player.state.z - 0.5, 1, stack.mods);
    player.inventoryDirty = true;
  }
  costText(cost) { return cost.map(({ item, count }) => `${count} ${getItemDef(item).name}`).join(', '); }

  command(game, node, action, value, player) {
    const max = BLUEPRINT.maxSize;
    if (action === 'box') {
      const size = value?.size, offset = value?.offset;
      if (Array.isArray(size) && size.length === 3) this.size = size.map((n, i) => clampInt(n, 1, max, this.size[i]));
      if (Array.isArray(offset) && offset.length === 3) this.offset = offset.map((n, i) => clampInt(n, -max, max, this.offset[i]));
    } else if (action === 'name') this.name = cleanText(value, BLUEPRINT.maxName);
    else if (action === 'tip') this.tip = cleanText(value, BLUEPRINT.maxTip);
    else if (action === 'clear') this.clear = !!value;
    else if (action === 'save' || action === 'library') {
      if (!player) return 'No one to give it to';
      const [x, y, z] = this.corner(node);
      const bp = game.blueprints.capture(x, y, z, this.size, this.name, this.tip, this.clear);
      if (!decodeCells(bp.blocks).some((id) => id !== BLOCK.AIR)) return 'The box is empty';
      if (action === 'library') {
        if (!player.creative) return 'Saving to the library is creative only';
        const key = game.blueprints.saveToLibrary(bp);
        this.dirty = true;
        return `Saved to the library as "${bp.name}" (${key})`;
      }
      if (!this.pay(player, BLUEPRINT_SAVE_COST)) return `Saving takes ${this.costText(BLUEPRINT_SAVE_COST)}`;
      this.give(game, player, game.blueprints.stack(game.blueprints.addCustom(bp)));
      return `Saved "${bp.name}"`;
    } else if (action === 'craft') {
      const bp = game.blueprints.library.get(value);
      if (!bp || !player) return 'Unknown blueprint';
      if (!this.pay(player, bp.cost)) return `It takes ${this.costText(bp.cost)}`;
      this.give(game, player, game.blueprints.stack(`premade:${bp.key}`));
      return `Made "${bp.name}"`;
    } else return 'Unknown control';
    this.dirty = true;
    return null;
  }
  click() { return false; }
  insert() { return false; }
  takeAll() { return []; }
  view() {
    return { kind: this.kind, slots: [], offset: this.offset, size: this.size, name: this.name, tip: this.tip, clear: this.clear,
      maxSize: BLUEPRINT.maxSize, saveCost: BLUEPRINT_SAVE_COST, library: BlueprintBench.library?.() ?? [] };
  }
}
