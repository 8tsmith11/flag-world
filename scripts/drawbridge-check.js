// Wide drawbridges, on a bare world with the Drawbridge class alone:
//   - up to maxLength (32) long and maxWidth (5) wide
//   - extending, the first row opens to full width lane by lane, then all
//     lanes slide out together a row per step; retracting runs it backwards
//   - one blocked lane stops every lane (none of that row is laid)
//   - steam and planks scale with length * width
//   node scripts/drawbridge-check.js
import assert from 'node:assert/strict';
import { World } from '../shared/world.js';
import { BLOCK } from '../shared/blocks.js';
import { DRAWBRIDGE as C, TICK_RATE } from '../shared/config.js';
import { S2C } from '../shared/protocol.js';
import { Drawbridge } from '../server/drawbridge.js';

const world = new World(1, 128, 128, { sizeY: 64, minY: 0 });
const messages = [];
const game = { world, players: new Map(), broadcast: (m) => messages.push(m) };
const node = { x: 20, y: 30, z: 20 };
world.setBlock(node.x, node.y, node.z, BLOCK.DRAWBRIDGE);
const bridge = new Drawbridge();
bridge.dir = 1; bridge.side = 1; // facing east, deck on its right (south)
const run = (n, until = () => false) => { for (let i = 0; i < n; i++) { bridge.tick(game, node); if (until()) return true; } return false; };
const deckAt = (i, lane) => { const c = bridge.cell(node, i, lane); return world.getBlock(c.x, c.y, c.z) === BLOCK.BRIDGE_DECK; };
const stepTicks = Math.round(C.sectionSeconds * TICK_RATE);

assert.equal(C.maxLength, 32);
assert.equal(C.maxWidth, 5);
assert.equal(bridge.command(game, node, 'width', C.maxWidth + 1), 'Invalid width');
assert.equal(bridge.command(game, node, 'length', C.maxLength + 1), 'Invalid length');
assert.equal(bridge.command(game, node, 'length', C.maxLength), null);
assert.equal(bridge.command(game, node, 'length', 6), null);
assert.equal(bridge.command(game, node, 'width', 3), null);
assert.equal(bridge.cost(), C.steamPerSection * 18, 'steam is not per section of length * width');
assert.equal(bridge.required(), 18 * C.sectionPlanks, 'planks are not per section of length * width');

// ---- Extending: full width first, then every lane forward together ----
bridge.steam = 1e9; bridge.slots[0] = { item: BLOCK.PLANKS, count: 64 };
assert.equal(bridge.command(game, node, 'extend'), null);
// Each step: which cells became deck. Steps 1-3 open the first row lane by lane.
const steps = [];
let before = 0;
run(stepTicks * 12, () => {
  const now = bridge.deckCount(world, node);
  if (now !== before) { steps.push(now - before); before = now; }
  return !bridge.moving;
});
assert.equal(bridge.state, 'Extended');
assert.deepEqual(steps, [1, 1, 1, 3, 3, 3, 3, 3], `extension steps ${JSON.stringify(steps)}`);
for (let i = 1; i <= 6; i++) for (let lane = 0; lane < 3; lane++) assert.ok(deckAt(i, lane), `no deck at row ${i} lane ${lane}`);
// The first row's lanes slid sideways out of each other; later rows straight forward.
const slides = messages.filter((m) => m.type === S2C.DRAWBRIDGE_SLIDE);
assert.deepEqual(slides[0].from, bridge.cell(node, 0));
assert.deepEqual([slides[1].from, slides[1].to], [bridge.cell(node, 1, 0), bridge.cell(node, 1, 1)]);
assert.deepEqual([slides[3].from, slides[3].to], [bridge.cell(node, 1, 0), bridge.cell(node, 2, 0)]);

// ---- Retracting: rows back in together, then the first row lane by lane ----
const back = [];
before = bridge.deckCount(world, node);
assert.equal(bridge.command(game, node, 'retract'), null);
run(stepTicks * 12, () => {
  const now = bridge.deckCount(world, node);
  if (now !== before) { back.push(before - now); before = now; }
  return !bridge.moving;
});
assert.deepEqual(back, [3, 3, 3, 3, 3, 1, 1, 1], `retraction steps ${JSON.stringify(back)}`);
assert.equal(bridge.stored, 18, 'retracted sections not stored');

// ---- One lane blocked: they all stop there ----
const block = bridge.cell(node, 4, 2);
world.setBlock(block.x, block.y, block.z, BLOCK.STONE);
assert.equal(bridge.command(game, node, 'extend'), null);
run(stepTicks * 12, () => !bridge.moving);
assert.equal(bridge.state, 'Obstructed');
for (let i = 1; i <= 3; i++) for (let lane = 0; lane < 3; lane++) assert.ok(deckAt(i, lane), `row ${i} lane ${lane} not laid before the obstruction`);
for (let lane = 0; lane < 3; lane++) assert.ok(!deckAt(4, lane), `lane ${lane} went past the obstruction in another lane`);

// ---- A blocked first-row lane stops the opening too ----
assert.equal(bridge.command(game, node, 'retract'), null);
run(stepTicks * 12, () => !bridge.moving);
world.setBlock(block.x, block.y, block.z, BLOCK.AIR);
const side = bridge.cell(node, 1, 1);
world.setBlock(side.x, side.y, side.z, BLOCK.STONE);
assert.equal(bridge.command(game, node, 'extend'), null);
run(stepTicks * 12, () => !bridge.moving);
assert.equal(bridge.deckCount(world, node), 1, 'it went forward before opening to full width');

// ---- Width only changes while retracted ----
assert.equal(bridge.command(game, node, 'width', 2), 'Retract the bridge fully first');

console.log('OK: drawbridges up to 32 long and 5 wide, full width first then lanes in parallel, retracting in reverse, one blocked lane stops all, cost and planks per section');
