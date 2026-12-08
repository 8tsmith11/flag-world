// Unit-cell boxes for the workbench, furnace and chest, laid out facing north
// (front toward -Z), shared by the chunk mesher (placed blocks) and the item
// models (icons and held items). A box without a color takes the block's.

// Workbench: a light plank top with a 3x3 grid scored in it, on a darker,
// slightly inset body.
export const WORKBENCH_PARTS = [
  { box: [0, 0.8, 0, 1, 1, 1], color: 0xc49a63 },
  { box: [0.06, 0, 0.06, 0.94, 0.8, 0.94], color: 0x7d5230 },
  ...[1 / 3, 2 / 3].flatMap((t) => [
    { box: [t - 0.015, 1, 0.05, t + 0.015, 1.01, 0.95], color: 0x5a3a1e },
    { box: [0.05, 1, t - 0.015, 0.95, 1.01, t + 0.015], color: 0x5a3a1e },
  ]),
];

// Furnace: a stone block with a dark mouth under a lighter lintel on the
// front, and a vent on top.
export const FURNACE_PARTS = [
  { box: [0, 0, 0, 1, 1, 1] },
  { box: [0.25, 0.12, -0.01, 0.75, 0.5, 0.02], color: 0x1c1b1b },
  { box: [0.2, 0.5, -0.015, 0.8, 0.58, 0.02], color: 0x9c9ca2 },
  { box: [0.35, 1, 0.35, 0.65, 1.01, 0.65], color: 0x2a2a2a },
];

// Chest: a wooden box a little smaller than its cell, a dark band where the
// lid meets the base, and a gold latch on the front.
export const CHEST_PARTS = [
  { box: [0.0625, 0, 0.0625, 0.9375, 0.875, 0.9375] },
  { box: [0.05, 0.56, 0.05, 0.95, 0.62, 0.95], color: 0x5e3d18 },
  { box: [0.44, 0.44, 0.03, 0.56, 0.66, 0.07], color: 0xd4af37 },
];

export const BLOCK_PARTS = { workbench: WORKBENCH_PARTS, furnace: FURNACE_PARTS, chest: CHEST_PARTS };
