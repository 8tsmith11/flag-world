// Signal blocks, as data: which block ids are wires, sources, gates and
// signal-lit blocks, and how their on/off state and attachment are encoded
// in the id (like doors). The simulation is server/signals.js.
//
// Kinds:
//   wire          relays power along connected wire (all six sides), up to
//                 SIGNALS.wireRange blocks from each input
//   lever, button, plate, daySensor, clock
//                 sources: power every side while on
//   and, or, xor, not, delay, latch, extender
//                 gates: the four sides are inputs, top and bottom are the
//                 output (lit while on)
//   lamp, monkeySignal
//                 lit while powered (a Monkey Signal switches the monkeys
//                 whose home it is beside)
// Levers and buttons hang on a block: attach -1 stands on the floor, 0-3 is
// a wall facing (FACING_DIRS: toward the block holding it up).
//
// Only shared/config.js is imported, so blocks.js can import this.
import { AUTOMATION_IDS as A, SIGNALS } from './config.js';

const B = A.blocks;
export const SIGNAL_SOURCES = ['lever', 'button', 'plate', 'daySensor', 'clock'];
export const SIGNAL_GATES = ['and', 'or', 'xor', 'not', 'delay', 'latch', 'extender'];
// Kinds right clicking uses (switches or sets) instead of placing against.
export const SIGNAL_USABLE = ['lever', 'button', 'clock', 'delay', 'extender'];
export const SIGNAL_LIT = ['lamp', 'monkeySignal'];

const PAIRS = { wire: B.wire, plate: B.plate, daySensor: B.daySensor, clock: B.clock, lamp: B.lamp,
  and: B.gateAnd, or: B.gateOr, xor: B.gateXor, not: B.gateNot, delay: B.gateDelay, latch: B.gateLatch,
  monkeySignal: B.monkeySignal, extender: B.gateExtender };
const ATTACHED = { lever: B.lever, button: B.button };

const byId = new Map();
for (const [kind, base] of Object.entries(PAIRS)) {
  byId.set(base, { kind, on: false, attach: -1, base });
  byId.set(base + 1, { kind, on: true, attach: -1, base });
}
for (const [kind, base] of Object.entries(ATTACHED)) {
  for (let i = 0; i < 5; i++) {
    byId.set(base + i, { kind, on: false, attach: i - 1, base });
    byId.set(base + 5 + i, { kind, on: true, attach: i - 1, base });
  }
}

// { kind, on, attach, base } for a signal block id, else null. `base` is the
// item that places it (off, standing on the floor).
export function signalInfo(id) { return byId.get(id) ?? null; }
export function isSignalBlock(id) { return byId.has(id); }
export function signalKind(id) { return byId.get(id)?.kind ?? null; }
export function isWire(id) { return byId.get(id)?.kind === 'wire'; }
export function isSignalSource(id) { return SIGNAL_SOURCES.includes(byId.get(id)?.kind); }
export function isGate(id) { return SIGNAL_GATES.includes(byId.get(id)?.kind); }
// Every signal block id, for the block registry.
export function signalBlockIds() { return [...byId.keys()]; }

// The id of `kind` in state `on` (attach -1 floor, 0-3 wall facing).
export function signalBlock(kind, on, attach = -1) {
  if (ATTACHED[kind] !== undefined) return ATTACHED[kind] + (on ? 5 : 0) + attach + 1;
  return PAIRS[kind] + (on ? 1 : 0);
}
// The same block switched on or off.
export function withSignal(id, on) {
  const info = byId.get(id);
  return info ? signalBlock(info.kind, on, info.attach) : id;
}

// What players see when hovering, and the items' tooltips.
export const SIGNAL_NAMES = {
  wire: 'signal wire', lever: 'lever', button: 'button', plate: 'pressure plate', daySensor: 'day sensor',
  clock: 'clock', lamp: 'lamp', and: 'AND gate', or: 'OR gate', xor: 'XOR gate', not: 'NOT gate',
  delay: 'delay gate', latch: 'latch gate', monkeySignal: 'monkey signal', extender: 'signal extender',
};
export const SIGNAL_TIPS = {
  wire: [`Carries a signal up to ${SIGNALS.wireRange} blocks from a lever, button, plate, sensor, clock or gate, instantly`,
    'Powers every block it touches while it carries one', 'Joins up with wire on all six sides',
    `A gate on the line starts a fresh ${SIGNALS.wireRange} blocks`],
  lever: ['Right click to switch it on or off', 'Powers the wire and blocks it touches while on',
    'Also powers the solid block it hangs on: wire and gates on the far side of a wall work too'],
  button: ['Right click for a short pulse of power', 'Also powers the solid block it hangs on'],
  plate: ['On while a player, monkey or creature stands on it', 'Also powers the solid block under it'],
  daySensor: ['On from sunrise to sunset'],
  clock: ['Pulses every few seconds', 'Right click to change how often'],
  lamp: ['Lit while powered'],
  and: ['Gate: on while at least 2 of its four sides are powered', 'Outputs from its top and bottom'],
  or: ['Gate: on while any of its four sides is powered', 'Outputs from its top and bottom'],
  xor: ['Gate: on while an odd number of its four sides are powered', 'Outputs from its top and bottom'],
  not: ['Gate: on while none of its four sides is powered', 'Outputs from its top and bottom'],
  delay: ['Gate: its output follows its sides after a delay, switching on and off late by the same time',
    'A pulse comes out just as long as it went in', 'Right click to change the delay', 'Outputs from its top and bottom'],
  extender: ['Gate: on a tick after any side is powered, and stays on until its sides have been off for its hold time',
    'Stretches short pulses; a new pulse while it holds restarts the wait', 'Right click to change the hold time',
    `Outputs from its top and bottom, starting a fresh ${SIGNALS.wireRange} blocks of wire`],
  latch: ['Gate: each new pulse into its sides flips its output on or off', 'Outputs from its top and bottom'],
  monkeySignal: ['Place it beside a monkey\'s home spot', 'Monkeys living there only work while it is powered',
    'Switched off, they finish the round they are on (a tree, a load, a lap, a cast...), deliver it and sit at home',
    'Even a short pulse lets them do one round'],
};
