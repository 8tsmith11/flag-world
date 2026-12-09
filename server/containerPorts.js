// Which slots of a container may be taken from and put into by automation:
// monkeys (couriers, collectors and the rest) and Steam Assemblers use these
// same rules, so they always agree.
//   takeSlots(c)                the slots things may be taken from
//   insertSlots(c, item, mode)  the slots `item` may go into, or null for
//                               the container's own insert() rules
//   insertInto(c, load, mode)   puts what fits of `load` in; returns the count
// mode (furnaces): 'auto' (fuel or input as the item fits), 'fuel', 'input'.
import { FUEL, SMELTING } from '../shared/recipes.js';
import { mergeInto, OUTPUT, INPUT, FUEL_SLOT, ALLOY_INPUTS, ALLOY_FUEL, ALLOY_OUTPUT, DEPOT_OUTPUTS } from './containers.js';

// Machines nothing is ever taken from by automation.
const NO_TAKE = new Set(['boiler', 'tank', 'drawbridge', 'anvil', 'blueprintBench']);

export function takeSlots(c) {
  if (!c || NO_TAKE.has(c.kind)) return [];
  if (c.kind === 'furnace') return [OUTPUT];
  if (c.kind === 'alloyFurnace') return [ALLOY_OUTPUT];
  if (c.kind === 'crusher') return [1];
  if (c.kind === 'depot') return DEPOT_OUTPUTS;
  // A Steam Assembler's output buffer.
  if (c.kind === 'assembler') return [0];
  return c.slots.map((_, i) => i);
}

export function insertSlots(c, item, mode = 'auto') {
  if (c.kind === 'furnace') {
    const fuel = item in FUEL ? [FUEL_SLOT] : [], input = item in SMELTING ? [INPUT] : [];
    return mode === 'fuel' ? fuel : mode === 'input' ? input : [...fuel, ...input];
  }
  if (c.kind === 'alloyFurnace') {
    const fuel = item in FUEL ? [ALLOY_FUEL] : [], input = ALLOY_INPUTS.filter((i) => c.accepts(i, item));
    return mode === 'fuel' ? fuel : mode === 'input' ? input : [...fuel, ...input];
  }
  // A Steam Assembler has no input slots (it takes from its neighbours).
  if (c.kind === 'assembler') return [];
  return null;
}

export function insertInto(c, load, mode = 'auto') {
  const before = load.count, slots = insertSlots(c, load.item, mode);
  if (slots) { for (const i of slots) if (load.count) mergeInto(c.slots, i, load); } else c.insert(load);
  if (load.count !== before) c.dirty = true;
  return before - load.count;
}
