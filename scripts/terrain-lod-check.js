import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { World } from '../shared/world.js';
import { BLOCK } from '../shared/blocks.js';
import { FAR_TERRAIN, TICK_RATE } from '../shared/config.js';
import { decodeLod, encodeLodColumn, FRAME, joinLod, lodRuns, recordLodEdit } from '../shared/worldStream.js';
import { WorldStreamer } from '../server/worldStream.js';

const world = new World(1, 32, 32, { sizeY: 96, minY: -32 });
for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
  world.setBlock(x, -1, z, BLOCK.STONE); world.setBlock(x, 0, z, BLOCK.GRASS);
}
for (let y = 1; y <= 35; y++) world.setBlock(1, y, 1, y % 2 ? BLOCK.STONE : BLOCK.PLANKS);
for (let y = 1; y <= 8; y++) world.setBlock(2, y, 2, BLOCK.WOOD);
for (let z = 0; z < 4; z++) for (let x = 0; x < 4; x++) {
  if (x !== 1 || z !== 1) world.setBlock(x, 9, z, BLOCK.LEAVES);
}
for (let y = 1; y <= 7; y++) world.setBlock(5, y, 5, BLOCK.CRYSTAL);
world.setBlock(6, 1, 6, BLOCK.CRYSTAL);
const cells = lodRuns(world, 0, 0);
assert.equal(cells[0].runs[0].top, BLOCK.LEAVES);
assert.equal(cells[0].runs.at(-1).y0, -1);
assert.ok(cells[0].features.some(f => f.p === 17 && f.y1 === 35 && f.y0 === 1), 'mixed-material tower spans a neighbouring canopy');
assert.ok(cells[0].features.some(f => f.p === 34 && f.id === BLOCK.WOOD && f.y0 === 1 && f.y1 === 8), 'trunk under canopy');
assert.deepEqual(cells[5].features.map(f => [f.p, f.y0, f.y1, f.id]), [[85, 1, 7, BLOCK.CRYSTAL], [102, 1, 1, BLOCK.CRYSTAL]]);
assert.deepEqual(decodeLod(joinLod([encodeLodColumn(0, 0, cells)])), [{ cx: 0, cz: 0, cells }]);

// Leaves meeting the edge of a cliff still keep separate material spans.
// The narrow trunk beneath them must survive as wood.
const forest = new World(1, 32, 32, { sizeY: 64 });
for (let z=0;z<4;z++) for (let x=0;x<4;x++) {
  forest.setBlock(x,0,z,BLOCK.GRASS);
  if (x<2) for (let y=1;y<=7;y++) forest.setBlock(x,y,z,BLOCK.STONE);
  for (let y=8;y<=10;y++) forest.setBlock(x,y,z,BLOCK.LEAVES);
}
for (let y=1;y<=8;y++) forest.setBlock(3,y,2,BLOCK.WOOD);
const tree = lodRuns(forest,0,0)[0];
assert.deepEqual(tree.runs.map(({body,y0,y1})=>[body,y0,y1]), [[BLOCK.LEAVES,8,10],[BLOCK.GRASS,0,0]]);
assert.ok(tree.detail.some(f=>f.id===BLOCK.STONE&&f.p===0&&f.y0===1&&f.y1===7), 'cliff kept its own footprint');
assert.ok(tree.features.some(f=>f.id===BLOCK.WOOD&&f.p===35&&f.y0===1&&f.y1===8), 'trunk kept its wood along the cliff');

const streamer = new WorldStreamer(world);
streamer.prepare();
world.onBlockChanged = (...args) => streamer.changed(...args);
const messages = [[], []], sockets = messages.map(out => ({ readyState: 1, send: frame => out.push(frame) }));
for (const socket of sockets) streamer.sendWorld(socket);
assert.deepEqual(messages[0].map(m => m[0]), [FRAME.WORLD_INFO, FRAME.RAYS, FRAME.LOD]);
const editTicks = Math.ceil(FAR_TERRAIN.editMs * TICK_RATE / 1000);
streamer.flush(editTicks, sockets);
world.setBlock(1, 35, 1, BLOCK.AIR);
for (let tick = editTicks + 1; tick <= 2 * editTicks; tick++) streamer.flush(tick, sockets);
for (const out of messages) {
  assert.equal(out.length, 4);
  assert.equal(out[3][0], FRAME.LOD);
  const [update] = decodeLod(inflateSync(out[3].subarray(1)));
  const tower = [...update.cells[0].features, ...(update.cells[0].detail ?? [])].filter(f => f.p === 17);
  assert.equal(Math.max(...tower.map(f => f.y1)), 34);
}

// A plain stone build without worldgen metadata. Its fine planes preserve
// the cross-column wall, the door opening, and the roof over air.
const build = new World(1, 32, 32, { sizeY: 48 });
const placed = new Map();
build.onBlockChanged = (x,y,z,id) => recordLodEdit(placed,x,y,z,id);
for (let z=2;z<=9;z++) for (let x=10;x<=21;x++) {
  build.setBlock(x, 10, z, BLOCK.STONE);
  build.setBlock(x, 16, z, BLOCK.STONE);
  if (x===10||x===21||z===2||z===9) for (let y=11;y<=15;y++) {
    if (z===2 && x===15 && y<14) continue;
    build.setBlock(x, y, z, BLOCK.STONE);
  }
}
const summarized = [lodRuns(build, 0, 0, placed.get('0,0')), lodRuns(build, 1, 0, placed.get('1,0'))];
const exact = (x,y,z) => summarized[Math.floor(x/16)].some(cell => cell.detail?.some(f => f.p === (x%16)+z*16 && f.y0<=y && f.y1>=y));
assert.ok(exact(15,15,2) && exact(16,13,2), 'thin stone wall crosses a chunk edge');
assert.ok(exact(10,13,2) && exact(16,16,3), 'corner and roof keep their exact planes');
assert.ok(!exact(15,12,2) && !exact(13,13,5), 'doorway and room remain empty');
assert.deepEqual(decodeLod(joinLod(summarized.map((cells,cx) => encodeLodColumn(cx,0,cells)))),
  summarized.map((cells,cx) => ({cx,cz:0,cells})));
console.log('OK: versioned LOD round-trip, thin building planes, towers, trunks, crystals and half-second updates');
