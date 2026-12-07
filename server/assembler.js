// Steam Assembler (block BLOCK.STEAM_ASSEMBLER, tuning in ASSEMBLER in
// shared/config.js): a container that crafts one chosen recipe, again and
// again, on steam.
//
// Ingredients come from every inventory touching it except the one on its
// output side (`output`, a FLUID_FACES index; null until chosen), taken from
// the slots automation may take from (takeSlots in server/containerPorts.js:
// a chest's slots, a furnace's output, another assembler's buffer; never
// boilers, tanks, drawbridges, anvils or blueprint benches). It has no input
// slots. What it makes goes into a one-stack output buffer (slots[0]), which
// every tick pushes what fits into the inventory on its output side, through
// the same slots a monkey would use (insertInto: a furnace takes ore as
// input and fuel as fuel). Automation takes only from the buffer, so
// assemblers chain. Breaking it drops the buffer; the buffer is saved.
//
// Each craft takes craftSeconds and steamPerCraft steam, paid when the craft
// starts from its own store (up to steamStorage, filled from its pipes like
// the crusher), then from the connected pipes, boilers and tanks
// (FluidSystem.draw). A craft only starts when every ingredient is there and
// the buffer has room for the result; ingredients are taken when it
// finishes (if one went missing it starts over, steam spent). It never needs
// a signal and ignores them. Recipes are the normal crafting recipes (station
// or not), so nothing it makes can't be made by hand.
//
// Controls (machineAction): recipe <id or null>, output <0-5 or null>.
import { ASSEMBLER as C, TICK_RATE } from '../shared/config.js';
import { getRecipe } from '../shared/recipes.js';
import { getItemDef } from '../shared/items.js';
import { FLUID_FACES } from '../shared/fluidFaces.js';
import { mergeInto } from './containers.js';
import { clickSlot, maxStack } from './inventory.js';
import { takeSlots, insertInto } from './containerPorts.js';

const CRAFT_TICKS = Math.round(C.craftSeconds * TICK_RATE);
export const SIDE_NAMES = ['west', 'east', 'below', 'above', 'north', 'south'];

export class Assembler {
  constructor() {
    this.kind = 'assembler';
    this.slots = [null];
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
  // Saves from before the output buffer had no slot.
  migrate() { if (!Array.isArray(this.slots) || this.slots.length !== 1) this.slots = [this.slots?.[0] ?? null]; }

  demand(fluid) { return fluid === 'steam' ? Math.max(0, Math.min(C.fillPerSecond / TICK_RATE, C.steamStorage - this.steam)) : 0; }
  accept(fluid, amount) { if (fluid === 'steam' && amount > 0) { this.steam = Math.min(C.steamStorage, this.steam + amount); } }

  // The inventories touching it: { input: [container...], output: container or null }.
  neighbours(game, node) {
    const out = { input: [], output: null };
    FLUID_FACES.forEach(([dx, dy, dz], face) => {
      const x = node.x + dx, y = node.y + dy, z = node.z + dz;
      const c = game.world.tileEntities.get(`${x},${y},${z}`);
      if (!c?.slots) return;
      c.populate?.(game.seed, x, y, z);
      if (face === this.output) out.output = c;
      else if (takeSlots(c).length) out.input.push(c);
    });
    return out;
  }
  // Plain (unmodded) count of `item` in the input slots.
  count(inputs, item) {
    let n = 0;
    for (const c of inputs) for (const i of takeSlots(c)) { const s = c.slots[i]; if (s && s.item === item && !s.mods?.length) n += s.count; }
    return n;
  }
  // Whether the buffer has room for one craft of `recipe`.
  roomFor(recipe) {
    const b = this.slots[0];
    return !b || (b.item === recipe.output && !b.mods?.length && b.count + recipe.count <= maxStack(b.item));
  }
  // Why it can't craft right now, or null.
  blocked(game, node) {
    const recipe = getRecipe(this.recipe);
    if (!recipe || recipe.creative) return 'Choose a recipe';
    if (this.output === null) return 'Choose an output side';
    const { input } = this.neighbours(game, node);
    if (!input.length) return 'No ingredients: place chests touching it';
    const missing = recipe.inputs.find(({ item, count }) => this.count(input, item) < count);
    if (missing) return `Missing ingredients: ${getItemDef(missing.item).name}`;
    if (!this.roomFor(recipe)) {
      const { output } = this.neighbours(game, node);
      return output ? 'Output full: no room on its output side' : `Output full: nothing on its ${SIDE_NAMES[this.output]} side`;
    }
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
  // Moves what fits of the buffer into the inventory on the output side.
  push(game, node) {
    const b = this.slots[0];
    if (!b || this.output === null) return;
    const { output } = this.neighbours(game, node);
    if (!output) return;
    if (insertInto(output, b) > 0) {
      if (!b.count) this.slots[0] = null;
      this.dirty = true;
    }
  }

  // One tick (from FluidSystem.tick, like the other steam machines).
  tick(game, node) {
    const before = `${this.state},${this.progress},${Math.round(this.steam)}`;
    this.push(game, node);
    if (!this.crafting) {
      const why = this.blocked(game, node);
      if (why) this.state = why;
      else if (!this.pay(game, node)) this.state = `Insufficient steam: a craft takes ${C.steamPerCraft}`;
      else { this.crafting = true; this.progress = 0; this.state = 'Operating'; }
    }
    if (this.crafting && ++this.progress >= CRAFT_TICKS) {
      this.crafting = false; this.progress = 0;
      if (!this.blocked(game, node)) { this.finish(game, node); this.push(game, node); }
    }
    this.dirty ||= before !== `${this.state},${this.progress},${Math.round(this.steam)}`;
    return this.dirty;
  }
  finish(game, node) {
    const recipe = getRecipe(this.recipe), { input } = this.neighbours(game, node);
    for (const { item, count } of recipe.inputs) {
      let want = count;
      for (const c of input) for (const i of takeSlots(c)) {
        const s = c.slots[i];
        if (!want || !s || s.item !== item || s.mods?.length) continue;
        const n = Math.min(want, s.count);
        s.count -= n; want -= n;
        if (!s.count) c.slots[i] = null;
        c.dirty = true;
      }
    }
    mergeInto(this.slots, 0, { item: recipe.output, count: recipe.count });
    this.dirty = true;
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

  // The buffer can be emptied by hand; nothing goes in.
  click(slot, button, holder) { return slot === 0 && clickSlot(this.slots, 0, holder, button, { takeOnly: true }); }
  insert() { return false; }
  takeAll() { const stacks = this.slots.filter(Boolean); this.slots = [null]; return stacks; }
  view() {
    return { kind: this.kind, slots: this.slots, recipe: this.recipe, output: this.output, progress: this.progress / CRAFT_TICKS,
      steamStored: this.steam, steamStorage: C.steamStorage, steamPerCraft: C.steamPerCraft, made: this.made, status: this.state };
  }
}
