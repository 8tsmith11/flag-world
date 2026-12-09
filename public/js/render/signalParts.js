// Unit-cell boxes for the automation update's blocks, shared by the chunk
// mesher (placed blocks) and the item models: [{ box, color }], and for a
// label { box, color, tile, side }: an atlas tile on the face toward side.
//
// Signal blocks show their state in color: unpowered wire is dark red,
// powered wire glows orange; gates light their top and bottom output pads;
// buttons and plates sink in; levers flip; the clock's lamp and the Monkey
// Signal's light come on. Each gate has its own colored band.
import { BLOCK, getBlockDef, isLiquid, FACING_DIRS } from '/shared/blocks.js';
import { signalInfo } from '/shared/signals.js';
import { SIGNALS } from '/shared/config.js';
import { gateLabelTile } from '/shared/blockTextures.js';

const SIDES = [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1]];
const W0 = 0.43, W1 = 0.57;
const OUT_OFF = 0x4a1a14, OUT_ON = 0xff6a3d;
export const GATE_COLORS = { and: 0x3d8bff, or: 0x30d158, xor: 0xbf5af2, not: 0xff453a, delay: 0xffd60a, latch: 0x64d2ff, extender: 0xff9f0a };

// Turns a box laid out against the north (-Z) side to wall facing f.
function rotateBox([x0, y0, z0, x1, y1, z1], facing) {
  const turn = ([x, z]) => { for (let i = 0; i < facing; i++) [x, z] = [1 - z, x]; return [x, z]; };
  const [ax, az] = turn([x0, z0]), [bx, bz] = turn([x1, z1]);
  return [Math.min(ax, bx), y0, Math.min(az, bz), Math.max(ax, bx), y1, Math.max(az, bz)];
}
// FACING_DIRS index f (toward the supporting block) -> rotateBox quarter turns
// from north.
const quarter = (f) => { const [dx, dz] = FACING_DIRS[f]; return dz < 0 ? 0 : dx > 0 ? 1 : dz > 0 ? 2 : 3; };
const turned = (parts, f) => f < 0 ? parts : parts.map(({ box, color }) => ({ box: rotateBox(box, quarter(f)), color }));

// Whether wire links toward a neighbour block: wire, or any block at all.
export function wireLinks(id) { return id !== BLOCK.AIR && !isLiquid(id); }

function wire(on, links) {
  const color = on ? SIGNALS.wirePowered : SIGNALS.wireColor;
  const parts = [{ box: [W0, W0, W0, W1, W1, W1], color }];
  const any = links.some(Boolean);
  SIDES.forEach(([dx, dy, dz], i) => {
    if (!links[i]) return;
    const lo = (d) => d < 0 ? 0 : d > 0 ? W1 : W0, hi = (d) => d < 0 ? W0 : d > 0 ? 1 : W1;
    parts.push({ box: [lo(dx), lo(dy), lo(dz), hi(dx), hi(dy), hi(dz)], color });
  });
  // On its own: a little dot of wire.
  if (!any) parts.push({ box: [0.38, 0, 0.38, 0.62, 0.06, 0.62], color });
  return parts;
}
function lever(on, attach) {
  const BASE = 0x6f6f72, STICK = 0x8a6a44, KNOB = on ? 0xff4b30 : 0x5a2018;
  if (attach < 0) {
    const s = on ? 1 : -1;
    return [
      { box: [0.3, 0, 0.32, 0.7, 0.1, 0.68], color: BASE },
      { box: [0.45, 0.1, 0.45 + s * 0.06, 0.55, 0.3, 0.55 + s * 0.06], color: STICK },
      { box: [0.45, 0.3, 0.45 + s * 0.14, 0.55, 0.5, 0.55 + s * 0.14], color: STICK },
      { box: [0.42, 0.5, 0.42 + s * 0.17, 0.58, 0.6, 0.58 + s * 0.17], color: KNOB },
    ];
  }
  const s = on ? 1 : -1;
  return turned([
    { box: [0.3, 0.25, 0, 0.7, 0.75, 0.1], color: BASE },
    { box: [0.45, 0.45 + s * 0.06, 0.1, 0.55, 0.55 + s * 0.06, 0.3], color: STICK },
    { box: [0.45, 0.45 + s * 0.14, 0.3, 0.55, 0.55 + s * 0.14, 0.45], color: STICK },
    { box: [0.42, 0.42 + s * 0.17, 0.45, 0.58, 0.58 + s * 0.17, 0.55], color: KNOB },
  ], attach);
}
function button(on, attach) {
  const t = on ? 0.03 : 0.08, color = on ? 0xb0b0b0 : 0x8a8a8a;
  if (attach < 0) return [{ box: [0.35, 0, 0.4, 0.65, t, 0.6], color }];
  return turned([{ box: [0.35, 0.4, 0, 0.65, 0.6, t], color }], attach);
}
function gate(kind, on) {
  const out = on ? OUT_ON : OUT_OFF;
  return [
    { box: [0.02, 0.02, 0.02, 0.98, 0.98, 0.98], color: 0x7d7d80 },
    { box: [-0.005, 0.42, -0.005, 1.005, 0.58, 1.005], color: GATE_COLORS[kind] },
    { box: [0.25, 0.98, 0.25, 0.75, 1.0, 0.75], color: out },
    { box: [0.25, 0, 0.25, 0.75, 0.02, 0.75], color: out },
    // An input pad on each side.
    ...[[0.4, 0.2, -0.01, 0.6, 0.38, 0.02], [0.4, 0.2, 0.98, 0.6, 0.38, 1.01], [-0.01, 0.2, 0.4, 0.02, 0.38, 0.6],
      [0.98, 0.2, 0.4, 1.01, 0.38, 0.6]].map((box) => ({ box, color: 0x3a3a3c })),
    // Its name (AND, XOR, ...) on a plate above the band on each side.
    ...LABEL_SIDES.map(({ box, side }) => ({ box, side, tile: gateLabelTile(kind), color: 0x2e2e30 })),
  ];
}
// Label plates: the tile on the outward face (side), across u 0.1-0.9 and
// up 0.6-0.94 (shared/blockTextures.js GATE_LABEL_ASPECT).
const LABEL_SIDES = [
  { box: [0.1, 0.6, -0.012, 0.9, 0.94, 0.03], side: [0, 0, -1] },
  { box: [0.1, 0.6, 0.97, 0.9, 0.94, 1.012], side: [0, 0, 1] },
  { box: [-0.012, 0.6, 0.1, 0.03, 0.94, 0.9], side: [-1, 0, 0] },
  { box: [0.97, 0.6, 0.1, 1.012, 0.94, 0.9], side: [1, 0, 0] },
];

const ASSEMBLER = [
  { box: [0, 0, 0, 1, 0.8, 1], color: 0x8d6b3e },
  { box: [0, 0.8, 0, 1, 1, 1], color: 0xc49a63 },
  ...[1 / 3, 2 / 3].flatMap((t) => [
    { box: [t - 0.015, 1, 0.05, t + 0.015, 1.01, 0.95], color: 0x5a3a1e },
    { box: [0.05, 1, t - 0.015, 0.95, 1.01, t + 0.015], color: 0x5a3a1e },
  ]),
  { box: [0.3, 0.3, -0.03, 0.7, 0.6, 0.01], color: 0x2e2e30 },
  { box: [0.42, 0.38, -0.05, 0.58, 0.52, -0.02], color: 0xd4af37 },
  { box: [-0.03, 0.15, 0.15, 0.01, 0.65, 0.85], color: 0x6b4f2c },
  { box: [0.99, 0.15, 0.15, 1.03, 0.65, 0.85], color: 0x6b4f2c },
];
const BLUEPRINT_BENCH = [
  { box: [0, 0.8, 0, 1, 1, 1], color: 0xc49a63 },
  { box: [0.06, 0, 0.06, 0.94, 0.8, 0.94], color: 0x7d5230 },
  { box: [0.12, 1, 0.12, 0.88, 1.01, 0.88], color: 0x3f6fa8 },
  ...[0.3, 0.5, 0.7].map((t) => ({ box: [0.2, 1.01, t - 0.012, 0.8, 1.015, t + 0.012], color: 0xdce8f5 })),
  { box: [0.3, 1.01, 0.2, 0.32, 1.015, 0.8], color: 0xdce8f5 },
];

// [{ box, color }] for block `id` (a signal block, the Steam Assembler or the
// Blueprint Workbench), or null. neighbour(dx, dy, dz): the block beside it,
// for wire links (item models leave it out: wire runs east-west).
export function automationParts(id, neighbour = null) {
  if (id === BLOCK.STEAM_ASSEMBLER) return ASSEMBLER;
  if (id === BLOCK.BLUEPRINT_BENCH) return BLUEPRINT_BENCH;
  const info = signalInfo(id);
  if (!info) return null;
  const on = info.on;
  switch (info.kind) {
    case 'wire': return wire(on, SIDES.map(([dx, dy, dz]) => neighbour ? wireLinks(neighbour(dx, dy, dz)) : dy === 0 && dz === 0));
    case 'lever': return lever(on, info.attach);
    case 'button': return button(on, info.attach);
    case 'plate': return [{ box: [0.06, 0, 0.06, 0.94, on ? 0.03 : 0.0625, 0.94], color: on ? 0xb48a56 : 0xa07a4a }];
    case 'daySensor': return [
      { box: [0, 0, 0, 1, 0.375, 1], color: 0x6a5a44 },
      { box: [0.1, 0.375, 0.1, 0.9, 0.42, 0.9], color: on ? 0xffd86b : 0x41526e },
    ];
    case 'clock': return [
      { box: [0.05, 0, 0.05, 0.95, 0.85, 0.95], color: 0x7b7f86 },
      { box: [0.2, 0.85, 0.2, 0.8, 0.9, 0.8], color: 0xf0ede4 },
      { box: [0.48, 0.9, 0.3, 0.52, 0.92, 0.52], color: 0x222222 },
      { box: [0.4, 0.9, 0.4, 0.6, 0.97, 0.6], color: on ? 0xff4b30 : 0x5a2018 },
    ];
    case 'monkeySignal': return [
      { box: [0.2, 0, 0.2, 0.8, 0.6, 0.8], color: 0x8a5a2b },
      { box: [0.28, 0.6, 0.28, 0.72, 0.68, 0.72], color: 0x5c3a1a },
      { box: [0.34, 0.68, 0.34, 0.66, 0.9, 0.66], color: on ? 0x30d158 : 0x23402a },
      { box: [0.3, 0.32, 0.18, 0.7, 0.48, 0.21], color: 0xd9b48a },
    ];
    case 'lamp': return null;
    default: return gate(info.kind, on);
  }
}
// Whether the mesher should draw this block with automationParts.
export function hasAutomationParts(id) {
  return id === BLOCK.STEAM_ASSEMBLER || id === BLOCK.BLUEPRINT_BENCH || (!!signalInfo(id) && getBlockDef(id).shape !== undefined);
}
