// Steam Assembler (block BLOCK.STEAM_ASSEMBLER, tuning in ASSEMBLER in
// shared/config.js): a container with no slots of its own that crafts one
// chosen recipe, again and again, on steam.
//
// Ingredients come only from chests touching it (any side but the output
// side); what it makes goes into the chest on its output side (`output`, a
// FLUID_FACES index; null until chosen). Each craft takes craftSeconds and
// steamPerCraft steam, paid when the craft starts from its own store (up to
// steamStorage, filled from its pipes like the crusher), then from the
// connected pipes, boilers and tanks (FluidSystem.draw). A craft only starts
// when every ingredient is there and the output fits; ingredients are taken
// when it finishes (if one went missing it starts over, steam spent). It
// never needs a signal and ignores them. Recipes are the normal crafting
// recipes (station or not), so nothing it makes can't be made by hand.
//
// Controls (machineAction): recipe <id or null>, output <0-5 or null>.
import { ASSEMBLER as C, TICK_RATE } from '../shared/config.js';
import { isChest } from '../shared/blocks.js';
import { getRecipe } from '../shared/recipes.js';
import { getItemDef } from '../shared/items.js';
import { FLUID_FACES } from '../shared/fluidFaces.js';
import { mergeInto } from './containers.js';

const CRAFT_TICKS = Math.round(C.craftSeconds * TICK_RATE);
export const SIDE_NAMES = ['west', 'east', 'below', 'above', 'north', 'south'];

export class Assembler {
  constructor() {
    this.kind = 'assembler';
    this.slots = [];
    this.recipe = null;
    this.output = null;
    this.steam = 0;
    this.progress = 0;
    this.crafting = false;
    this.team = null;
    this.made = 0;
    this.state = 'Choose a recipe';
    this.dirty = true;
  }

  demand(fluid) { return fluid === 'steam' ? Math.max(0, Math.min(C.fillPerSecond / TICK_RATE, C.steamStorage - this.steam)) : 0; }
  accept(fluid, amount) { if (fluid === 'steam' && amount > 0) { this.steam = Math.min(C.steamStorage, this.steam + amount); } }

  // The chests touching it: { input: [chest...], output: chest or null }.
  chests(game, node) {
    const out = { input: [], output: null };
    FLUID_FACES.forEach(([dx, dy, dz], face) => {
      const x = node.x + dx, y = node.y + dy, z = node.z + dz;
      if (!isChest(game.world.getBlock(x, y, z))) return;
      const chest = game.world.tileEntities.get(`${x},${y},${z}`);
      if (!chest) return;
      chest.populate?.(game.seed, x, y, z);
      if (face === this.output) out.output = chest; else out.input.push(chest);
    });
    return out;
  }
  // Plain (unmodded) count of `item` across the input chests.
  count(chests, item) {
    let n = 0;
    for (const c of chests) for (const s of c.slots) if (s && s.item === item && !s.mods?.length) n += s.count;
    return n;
  }
  fits(chest, recipe) {
    const slots = chest.slots.map((s) => s && { ...s }), load = { item: recipe.output, count: recipe.count };
    for (let i = 0; i < slots.length && load.count; i++) if (slots[i]?.item === load.item) mergeInto(slots, i, load);
    for (let i = 0; i < slots.length && load.count; i++) if (!slots[i]) mergeInto(slots, i, load);
    return load.count === 0;
  }
  // Why it can't craft right now, or null.
  blocked(game, node) {
    const recipe = getRecipe(this.recipe);
    if (!recipe || recipe.creative) return 'Choose a recipe';
    if (this.output === null) return 'Choose an output side';
    const { input, output } = this.chests(game, node);
    if (!output) return `No chest on its output side (${SIDE_NAMES[this.output]})`;
    if (!input.length) return 'No ingredient chests: place chests touching it';
    const missing = recipe.inputs.find(({ item, count }) => this.count(input, item) < count);
    if (missing) return `Missing ingredients: ${getItemDef(missing.item).name}`;
    if (!this.fits(output, recipe)) return 'Output chest is full';
    return null;
  }
  steamAvailable(game, node) { return this.steam + (game.fluids?.available(node, 'steam') ?? 0); }
  pay(game, node) {
    let need = C.steamPerCraft;
    const fromStore = Math.min(this.steam, need);
    if (fromStore + (game.fluids?.available(node, 'steam') ?? 0) + 1e-9 < need) return false;
    this.steam -= fromStore; need -= fromStore;
    return need <= 1e-9 || !!game.fluids?.draw(node, 'steam', need);
  }

  // One tick (from FluidSystem.tick, like the other steam machines).
  tick(game, node) {
    const before = `${this.state},${this.progress},${Math.round(this.steam)}`;
    if (!this.crafting) {
      const why = this.blocked(game, node);
      if (why) this.state = why;
      else if (!this.pay(game, node)) this.state = `Insufficient steam: a craft takes ${C.steamPerCraft}`;
      else { this.crafting = true; this.progress = 0; this.state = 'Operating'; }
    }
    if (this.crafting && ++this.progress >= CRAFT_TICKS) {
      this.crafting = false; this.progress = 0;
      if (!this.blocked(game, node)) this.finish(game, node);
    }
    this.dirty ||= before !== `${this.state},${this.progress},${Math.round(this.steam)}`;
    return this.dirty;
  }
  finish(game, node) {
    const recipe = getRecipe(this.recipe), { input, output } = this.chests(game, node);
    for (const { item, count } of recipe.inputs) {
      let want = count;
      for (const c of input) for (let i = 0; i < c.slots.length && want; i++) {
        const s = c.slots[i];
        if (!s || s.item !== item || s.mods?.length) continue;
        const n = Math.min(want, s.count);
        s.count -= n; want -= n;
        if (!s.count) c.slots[i] = null;
        c.dirty = true;
      }
    }
    const load = { item: recipe.output, count: recipe.count };
    for (let i = 0; i < output.slots.length && load.count; i++) if (output.slots[i]?.item === load.item) mergeInto(output.slots, i, load);
    for (let i = 0; i < output.slots.length && load.count; i++) if (!output.slots[i]) mergeInto(output.slots, i, load);
    output.dirty = true;
    this.made++;
    if (this.team !== null) game.teamProgress?.crafted(this.team, recipe.output);
    game.teamProgress?.event(this.team, 'assemblerCrafted');
  }

  command(game, node, action, value) {
    if (action === 'recipe') {
      const recipe = value === null ? null : getRecipe(value);
      if (value !== null && (!recipe || recipe.creative)) return 'Unknown recipe';
      this.recipe = recipe?.id ?? null;
    } else if (action === 'output') {
      if (value !== null && !(Number.isInteger(value) && value >= 0 && value < 6)) return 'Invalid side';
      this.output = value;
    } else return 'Unknown control';
    this.crafting = false; this.progress = 0;
    this.state = this.blocked(game, node) ?? 'Operating';
    this.dirty = true;
    return null;
  }

  click() { return false; }
  insert() { return false; }
  takeAll() { return []; }
  view() {
    return { kind: this.kind, slots: [], recipe: this.recipe, output: this.output, progress: this.progress / CRAFT_TICKS,
      steamStored: this.steam, steamStorage: C.steamStorage, steamPerCraft: C.steamPerCraft, made: this.made, status: this.state };
  }
}
