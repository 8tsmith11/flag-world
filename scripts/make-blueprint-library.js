// Writes the built-in blueprint library (server/blueprintLibrary.json) with
// the starter set: Turret Wall Segment, Watchtower, Auto Wheat Farm, Cow
// Ranch Pen, Gatehouse and Bridge. Entries saved in creative ("Save to
// Library" on a Blueprint Workbench) are kept unless they share a key.
//   node scripts/make-blueprint-library.js
import { readFileSync, writeFileSync } from 'node:fs';
import { BLOCK, ladderBlock, doorBlock, facedBlock } from '../shared/blocks.js';
import { ITEM } from '../shared/itemIds.js';
import { signalBlock } from '../shared/signals.js';
import { encodeCells, cellIndex } from '../shared/blueprints.js';

const FILE = new URL('../server/blueprintLibrary.json', import.meta.url);

// A blank layout of size [sx, sy, sz] with set(x, y, z, id) and fill().
function layout(size) {
  const cells = new Uint8Array(size[0] * size[1] * size[2]);
  const set = (x, y, z, id) => { if (x >= 0 && y >= 0 && z >= 0 && x < size[0] && y < size[1] && z < size[2]) cells[cellIndex(size, x, y, z)] = id; };
  const fill = (x0, y0, z0, x1, y1, z1, id) => { for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) set(x, y, z, id); };
  return { size, cells, set, fill };
}
const cost = (...pairs) => pairs.map(([item, count]) => ({ item, count }));

const entries = [];
function add(key, name, tip, l, price, clear = false) {
  entries.push({ key, name, tip, clear, size: l.size, cost: price, blocks: encodeCells(l.cells) });
}

// Turret Wall Segment: a 7-long stone brick wall, 4 high and 2 thick, with
// battlements and an arrow turret in the middle of the walkway.
{
  const l = layout([7, 5, 2]);
  l.fill(0, 0, 0, 6, 3, 1, BLOCK.STONE_BRICKS);
  for (let x = 0; x < 7; x += 2) l.set(x, 4, 0, BLOCK.STONE_BRICKS);
  l.set(3, 4, 1, BLOCK.ARROW_TURRET);
  add('turret-wall-segment', 'Turret Wall Segment', 'A stone brick wall with an arrow turret on top. Line several up; a Guard monkey patrolling behind them helps.',
    l, cost([BLOCK.PLANKS, 2], [ITEM.CHARCOAL, 1], [ITEM.COPPER_INGOT, 1]));
}
// Watchtower: a 5x5 plank tower 8 high with a ladder up the inside, a
// railed platform on top and torches.
{
  const l = layout([5, 10, 5]);
  for (let y = 0; y < 8; y++) {
    l.fill(0, y, 0, 4, y, 0, BLOCK.PLANKS); l.fill(0, y, 4, 4, y, 4, BLOCK.PLANKS);
    l.fill(0, y, 0, 0, y, 4, BLOCK.PLANKS); l.fill(4, y, 0, 4, y, 4, BLOCK.PLANKS);
  }
  for (const [x, z] of [[0, 0], [4, 0], [0, 4], [4, 4]]) l.fill(x, 0, z, x, 7, z, BLOCK.WOOD);
  // A doorway on the south side, the ladder against the north wall.
  l.set(2, 0, 4, doorBlock(2, false, false)); l.set(2, 1, 4, doorBlock(2, false, true));
  for (let y = 0; y < 9; y++) l.set(2, y, 1, ladderBlock(0));
  l.fill(0, 8, 0, 4, 8, 4, BLOCK.PLANKS);
  l.set(2, 8, 1, ladderBlock(0));
  for (let x = 0; x < 5; x++) { l.set(x, 9, 0, BLOCK.PLANKS); l.set(x, 9, 4, BLOCK.PLANKS); }
  for (let z = 1; z < 4; z++) { l.set(0, 9, z, BLOCK.PLANKS); l.set(4, 9, z, BLOCK.PLANKS); }
  l.set(2, 9, 0, BLOCK.TORCH); l.set(2, 9, 4, BLOCK.TORCH);
  add('watchtower', 'Watchtower', 'A tall lookout tower with a ladder inside. Post a Lookout monkey on top (with a spyglass to name who it sees).',
    l, cost([BLOCK.PLANKS, 2], [ITEM.CHARCOAL, 1], [BLOCK.GLASS, 1]));
}
// Auto Wheat Farm: 7x7 farmland planted with wheat inside a plank border,
// with a gap in the middle for water and torches on the corners.
{
  const l = layout([9, 2, 9]);
  l.fill(0, 0, 0, 8, 0, 8, BLOCK.PLANKS);
  l.fill(1, 0, 1, 7, 0, 7, BLOCK.FARMLAND);
  l.fill(1, 1, 1, 7, 1, 7, BLOCK.WHEAT);
  l.set(4, 0, 4, BLOCK.AIR); l.set(4, 1, 4, BLOCK.AIR);
  for (const [x, z] of [[0, 0], [8, 0], [0, 8], [8, 8]]) l.set(x, 1, z, BLOCK.TORCH);
  add('auto-wheat-farm', 'Auto Wheat Farm', 'Farmland planted with wheat. Pour water in the middle, then give a Farmer monkey the area (corner to corner) and a chest to deliver to.',
    l, cost([BLOCK.PLANKS, 2], [ITEM.CHARCOAL, 1], [ITEM.WHEAT_SEEDS, 2]));
}
// Cow Ranch Pen: a 9x9 pen with plank walls two high and a door.
{
  const l = layout([9, 3, 9]);
  l.fill(0, 0, 0, 8, 0, 8, BLOCK.DIRT);
  for (let y = 1; y <= 2; y++) {
    l.fill(0, y, 0, 8, y, 0, BLOCK.PLANKS); l.fill(0, y, 8, 8, y, 8, BLOCK.PLANKS);
    l.fill(0, y, 0, 0, y, 8, BLOCK.PLANKS); l.fill(8, y, 0, 8, y, 8, BLOCK.PLANKS);
  }
  l.set(4, 1, 8, doorBlock(2, false, false)); l.set(4, 2, 8, doorBlock(2, false, true));
  for (const [x, z] of [[0, 0], [8, 0], [0, 8], [8, 8]]) l.set(x, 2, z, BLOCK.TORCH);
  add('cow-ranch-pen', 'Cow Ranch Pen', 'A walled pen for a herd. Lead cows in with wheat, then give a Rancher monkey the pen\'s corners, a wheat supply chest and a deposit chest.',
    l, cost([BLOCK.PLANKS, 2], [ITEM.CHARCOAL, 1], [ITEM.WHEAT, 2]));
}
// Gatehouse: a 7-wide stone brick wall with a door in the middle, opened by
// a lever inside (signal wire under the floor carries it to the door).
{
  const l = layout([7, 6, 3]);
  l.fill(0, 0, 0, 6, 0, 2, BLOCK.STONE_BRICKS);
  l.fill(0, 1, 1, 6, 5, 1, BLOCK.STONE_BRICKS);
  for (let x = 0; x < 7; x += 2) l.set(x, 5, 1, BLOCK.AIR);
  l.set(3, 1, 1, doorBlock(0, false, false)); l.set(3, 2, 1, doorBlock(0, false, true));
  // Wire from under the door to under the lever (inside, the south side).
  // The lever hangs on the inside of the wall, above the wire's end.
  for (const [x, z] of [[3, 1], [4, 1], [5, 1], [5, 2]]) l.set(x, 0, z, signalBlock('wire', false));
  l.set(5, 1, 2, signalBlock('lever', false, 0));
  l.set(2, 3, 2, facedBlock(BLOCK.TORCH, 0)); l.set(4, 3, 2, facedBlock(BLOCK.TORCH, 0));
  add('gatehouse', 'Gatehouse', 'A stone gate whose door opens while the lever inside is on. An Operator monkey with the lever as its target can work it, or wire it to a clock or pressure plate.',
    l, cost([BLOCK.PLANKS, 2], [ITEM.CHARCOAL, 1], [ITEM.COPPER_INGOT, 1]));
}
// Bridge: a 3-wide plank deck 16 long with low rails.
{
  const l = layout([3, 2, 16]);
  l.fill(0, 0, 0, 2, 0, 15, BLOCK.PLANKS);
  l.fill(0, 1, 0, 0, 1, 15, BLOCK.PLANKS); l.fill(2, 1, 0, 2, 1, 15, BLOCK.PLANKS);
  for (let z = 0; z < 16; z += 5) { l.set(0, 1, z, BLOCK.WOOD); l.set(2, 1, z, BLOCK.WOOD); }
  add('bridge', 'Bridge', 'A railed plank bridge 16 blocks long. Place it from an island\'s edge; a Builder monkey lays it out plank by plank.',
    l, cost([BLOCK.PLANKS, 2], [ITEM.CHARCOAL, 1]));
}

let data = { blueprints: [] };
try { data = JSON.parse(readFileSync(FILE, 'utf8')); } catch { /* new file */ }
const keys = new Set(entries.map((e) => e.key));
data.blueprints = [...entries, ...(data.blueprints ?? []).filter((e) => !keys.has(e.key))];
writeFileSync(FILE, `${JSON.stringify(data, null, 1)}\n`);
console.log(`Wrote ${data.blueprints.length} blueprints: ${data.blueprints.map((e) => e.name).join(', ')}`);
