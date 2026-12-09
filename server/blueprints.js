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
// BlueprintBench is the workbench's container. It belongs to the team that
// placed it (only that team can open or use it). Capture: a selection box
// (offset from the bench and size, each side 1..maxSize), a name, a hover tip
// and the "clear empty space" flag, all shared by whoever has it open. Build:
// one slot for a Blueprint and a build job, the placement { x, y, z, rot,
// mirror, repeat, confirmed } of that Blueprint, which Builder monkeys that
// target this bench build (server/monkeyAutomation.js). The job's nearest
// column must be within BLUEPRINT.jobRange of the bench. Neither a capture
// nor a job may touch another team's island or keep.
//
// Controls (machineAction): box { offset, size }, name, tip, clear, save
// (pays BLUEPRINT_SAVE_COST, gives the Blueprint), craft <library key> (pays
// that entry's cost), library (creative only: writes the selection into the
// built-in library file), job { x, y, z, rot, mirror, repeat? } (moves the
// job and takes back its confirmation), repeat { count, gap } (copies side
// by side, see cleanRepeat in shared/blueprints.js; the whole job at most
// BLUEPRINT.maxFootprint across), confirm <bool>, cancel (no job), edit
// { source, name, tip, clear, size, blocks } (the editor's save: a new
// blueprint from the one in the slot, `source` its id, or from nothing;
// pays BLUEPRINT_SAVE_COST; see editProblem in shared/blueprintEdit.js).
import { readFileSync, writeFileSync } from 'node:fs';
import { editProblem } from '../shared/blueprintEdit.js';
import { BLUEPRINT } from '../shared/config.js';
import { KEEP_REACH } from '../shared/structures.js';
import { clickSlot } from './inventory.js';
import { BLOCK } from '../shared/blocks.js';
import { ITEM } from '../shared/itemIds.js';
import { getItemDef } from '../shared/items.js';
import { BLUEPRINT_SAVE_COST } from '../shared/recipes.js';
import { blueprintBlock, encodeCells, decodeCells, cellIndex, blueprintMaterials, cleanText, blueprintName, jobBox, cleanRepeat, blueprintTop }
  from '../shared/blueprints.js';

// Whether the world box (x0..x1, z0..z1, inclusive) touches an island or a
// keep of a team other than `team`: blueprints can't copy them or build on them.
export function enemyGround(game, team, box) {
  const teams = game.occupiedTeams ?? [], w = game.world;
  const enemy = (index) => teams[index] !== undefined && teams[index] !== team;
  const near = (x, z, r) => Math.hypot(Math.max(box.x0 - x, 0, x - box.x1), Math.max(box.z0 - z, 0, z - box.z1)) <= r;
  for (const island of w.islands ?? []) if (island.kind === 'team' && enemy(island.teamIndex) && near(island.x, island.z, island.radius + 4)) return true;
  return (w.keeps ?? []).some((keep, i) => enemy(i) && box.x1 >= keep.cx - KEEP_REACH && box.x0 <= keep.cx + KEEP_REACH
    && box.z1 >= keep.cz - KEEP_REACH && box.z0 <= keep.cz + KEEP_REACH);
}
export const ENEMY_GROUND = 'Can\'t copy another team\'s island';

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
    BlueprintBench.system = this;
  }
  addLibrary(entry) {
    const bp = cleanBlueprint(entry);
    if (!bp || typeof entry.key !== 'string') return null;
    bp.key = entry.key;
    bp.cost = validCost(entry.cost) ? entry.cost : BLUEPRINT_SAVE_COST;
    this.library.set(entry.key, bp);
    this.tops?.delete(`premade:${entry.key}`);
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
  // A blueprint's top-down picture data, { size, top } (blueprintTop, base64),
  // made once per id (blueprints never change) or null.
  topView(id) {
    const bp = this.get(id);
    if (!bp) return null;
    this.tops ??= new Map();
    if (!this.tops.has(id)) this.tops.set(id, { size: bp.size, top: encodeCells(blueprintTop(bp.size, decodeCells(bp.blocks))) });
    return this.tops.get(id);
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
    this.slots = [null];
    this.offset = [...BLUEPRINT.defaultOffset];
    this.size = [...BLUEPRINT.defaultSize];
    this.name = '';
    this.tip = '';
    this.clear = false;
    this.job = null;
    this.team = null;
    this.dirty = true;
  }
  // Saves from before the bench held a Blueprint and a job.
  migrate() {
    if (!Array.isArray(this.slots) || this.slots.length !== 1) this.slots = [this.slots?.[0] ?? null];
    this.job ??= null; this.team ??= null;
  }
  // Nothing runs on its own (Game.updateContainers ticks every container).
  tick() { return false; }
  // The selection's lowest corner in the world.
  corner(node) { return [node.x + this.offset[0], node.y + this.offset[1], node.z + this.offset[2]]; }
  // The Blueprint in its slot: { id, bp } or null.
  blueprint() {
    const system = BlueprintBench.system, id = system?.idOf(this.slots[0]);
    return id ? { id, bp: system.get(id) } : null;
  }
  // Why a job at `place` can't be built from this bench (at node), or null.
  jobProblem(game, node, place, bp) {
    const box = jobBox(bp, place);
    if (Math.max(box.x1 - box.x0, box.z1 - box.z0) + 1 > BLUEPRINT.maxFootprint) return `Too big: at most ${BLUEPRINT.maxFootprint} blocks across`;
    if (box.y1 - box.y0 + 1 > BLUEPRINT.maxJobHeight) return `Too tall: at most ${BLUEPRINT.maxJobHeight} blocks`;
    const dx = Math.max(box.x0 - node.x, 0, node.x - box.x1), dz = Math.max(box.z0 - node.z, 0, node.z - box.z1);
    if (Math.max(dx, dz) > BLUEPRINT.jobRange) return `Too far from the workbench: build within ${BLUEPRINT.jobRange} blocks of it`;
    if (box.y0 < (game.world.minY ?? 0) || box.y1 >= game.world.sizeY) return 'Out of the world';
    if (enemyGround(game, this.team, box)) return ENEMY_GROUND;
    return null;
  }
  // The job builders may build right now: { id, bp, job } or why not.
  activeJob() {
    const found = this.blueprint();
    if (!found) return 'Put a Blueprint in the workbench';
    if (!this.job) return 'Place the blueprint at the workbench';
    if (!this.job.confirmed) return 'Confirm the placement at the workbench';
    return { ...found, job: this.job };
  }
  // A new Blueprint in the slot takes the confirmation back.
  slotChanged(before) {
    const after = BlueprintBench.system?.idOf(this.slots[0]) ?? null;
    if (after !== before && this.job) this.job.confirmed = false;
    this.dirty = true;
  }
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
    if (player && this.team === null) this.team = player.team;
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
      if (enemyGround(game, player.team, { x0: x, z0: z, x1: x + this.size[0] - 1, z1: z + this.size[2] - 1 })) return ENEMY_GROUND;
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
    } else if (action === 'edit') {
      if (!player) return 'No one to give it to';
      const slotted = this.blueprint();
      const source = value?.source ?? null;
      if (source !== null && source !== slotted?.id) return 'Put the Blueprint you edited back in the workbench';
      const bp = cleanBlueprint(value);
      if (!bp) return 'Invalid blueprint';
      const cells = decodeCells(bp.blocks);
      const held = player.creative && player.infiniteItems ? null
        : new Set(player.inventory.slots.filter((s) => s?.count > 0).map((s) => s.item));
      const why = editProblem(cells, source ? decodeCells(slotted.bp.blocks) : null, held);
      if (why?.problem === 'empty') return 'The blueprint is empty';
      if (why?.problem === 'bad') return 'A blueprint can\'t hold that block';
      if (why?.problem === 'missing') return `New blocks must be ones you hold: ${getItemDef(why.item).name}`;
      if (!this.pay(player, BLUEPRINT_SAVE_COST)) return `Saving takes ${this.costText(BLUEPRINT_SAVE_COST)}`;
      this.give(game, player, game.blueprints.stack(game.blueprints.addCustom(bp)));
      this.dirty = true;
      return `Saved "${bp.name}"`;
    } else if (action === 'craft') {
      const bp = game.blueprints.library.get(value);
      if (!bp || !player) return 'Unknown blueprint';
      if (!this.pay(player, bp.cost)) return `It takes ${this.costText(bp.cost)}`;
      this.give(game, player, game.blueprints.stack(`premade:${bp.key}`));
      return `Made "${bp.name}"`;
    } else if (action === 'job') {
      const found = this.blueprint();
      if (!found) return 'Put a Blueprint in the workbench first';
      const ok = (v) => Number.isInteger(v) && Math.abs(v) < 1e6;
      if (!value || !ok(value.x) || !ok(value.y) || !ok(value.z)) return 'Invalid placement';
      const place = { x: value.x, y: value.y, z: value.z, rot: clampInt(value.rot, 0, 3, 0), mirror: !!value.mirror,
        repeat: value.repeat === undefined ? this.job?.repeat ?? null : cleanRepeat(value.repeat), confirmed: false };
      const problem = this.jobProblem(game, node, place, found.bp);
      if (problem) return problem;
      this.job = place;
    } else if (action === 'repeat') {
      const found = this.blueprint();
      if (!this.job || !found) return 'Place the blueprint first';
      const place = { ...this.job, repeat: cleanRepeat(value), confirmed: false };
      const problem = this.jobProblem(game, node, place, found.bp);
      if (problem) return problem;
      this.job = place;
    } else if (action === 'confirm') {
      if (!this.job) return 'Place the blueprint first';
      const found = this.blueprint();
      if (value && !found) return 'Put a Blueprint in the workbench first';
      const problem = value && this.jobProblem(game, node, this.job, found.bp);
      if (problem) return problem;
      this.job.confirmed = !!value;
    } else if (action === 'cancel') this.job = null;
    else return 'Unknown control';
    this.dirty = true;
    return null;
  }
  // The Blueprint slot: only Blueprints go in.
  click(slot, button, holder) {
    if (slot !== 0) return false;
    const before = BlueprintBench.system?.idOf(this.slots[0]) ?? null;
    const moved = clickSlot(this.slots, 0, holder, button, { accepts: (item) => item === ITEM.BLUEPRINT });
    if (moved) this.slotChanged(before);
    return moved;
  }
  insert(stack) {
    if (stack.item !== ITEM.BLUEPRINT || this.slots[0]) return false;
    this.slots[0] = { ...stack, mods: stack.mods?.map((m) => ({ ...m })) };
    stack.count = 0;
    this.slotChanged(null);
    return true;
  }
  takeAll() { const stacks = this.slots.filter(Boolean); this.slots = [null]; return stacks; }
  view() {
    const found = this.blueprint();
    return { kind: this.kind, slots: this.slots, offset: this.offset, size: this.size, name: this.name, tip: this.tip, clear: this.clear,
      maxSize: BLUEPRINT.maxSize, saveCost: BLUEPRINT_SAVE_COST, library: BlueprintBench.library?.() ?? [],
      job: this.job, team: this.team, jobRange: BLUEPRINT.jobRange,
      blueprint: found ? { id: found.id, name: found.bp.name, tip: found.bp.tip, size: found.bp.size, clear: found.bp.clear,
        blocks: found.bp.blocks, materials: blueprintMaterials(found.bp) } : null };
  }
}
