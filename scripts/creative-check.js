// Creative defaults, flight permission, fast breaking and infinite items.
import assert from 'node:assert/strict';
import { Game } from '../server/game.js';
import { TEAMS } from '../shared/protocol.js';
import { BLOCK } from '../shared/blocks.js';
import { createInput, stepPlayer } from '../shared/physics.js';

const game = new Game(); game.worldSize = 'small'; game.hostId = 1; game.nextId = 3;
const session = { socket: { readyState: 1, send() {} }, creative: true, localHost: true };
game.members.set(1, { id: 1, name: 'Host', team: 0, color: TEAMS[0].color, ready: true, session });
game.members.set(2, { id: 2, name: 'Guest', team: 1, color: TEAMS[1].color, ready: true,
  session: { socket: { readyState: 1, send() {} }, creative: false, localHost: false } });
const log = console.log; console.log = () => {};
game.startMatch(game.members.get(1), { seed: '2' });
console.log = log;
const world = game.world, p = game.players.get(1);
assert.equal(session.player, p);
assert.ok(p.immortal && p.invisible && p.infiniteItems && p.breakAny && p.state.flightAllowed);
assert.equal(p.state.flying, false);
assert.equal(game.players.get(2).state.flightAllowed, false);
const jumpTwice = () => stepPlayer(p.state, { ...createInput(), flyToggle: true }, world);
jumpTwice();
assert.equal(p.state.flying, true);
game.creativeAction(session, 'toggleFlight');
assert.equal(p.state.flightAllowed, false);
assert.equal(p.state.flying, false);
jumpTwice();
assert.equal(p.state.flying, false);
game.creativeAction(session, 'toggleFlight');
assert.equal(p.state.flightAllowed, true);
assert.equal(p.state.flying, false);
jumpTwice();
assert.equal(p.state.flying, true);
jumpTwice();
assert.equal(p.state.flying, false);
const base = { x: Math.floor(p.state.x) + 2, y: Math.floor(p.state.y), z: Math.floor(p.state.z) };
for (let y = base.y; y < base.y + 4; y++) world.setBlock(base.x, y, base.z, BLOCK.AIR);
world.setBlock(base.x, base.y - 1, base.z, BLOCK.STONE);
const place = (dy) => game.stepPlace(p, { x: base.x, y: base.y + dy, z: base.z, nx: 0, ny: 1, nz: 0 }, 0);
p.inventory.slots[0] = { item: BLOCK.PLANKS, count: 1 }; p.selected = 0;

place(0);
assert.equal(world.getBlock(base.x, base.y, base.z), BLOCK.PLANKS, 'nothing was placed');
assert.equal(p.inventory.slots[0]?.count, 1, 'placing used up the block with infinite items on');
// Dropping still drops it.
game.stepDrop(p, 0);
assert.equal(p.inventory.slots[0], null, 'dropping kept the item');

p.inventory.slots[0] = { item: BLOCK.PLANKS, count: 1 };
game.creativeAction(session, 'toggleInfinite');
assert.equal(p.infiniteItems, false);
place(1);
assert.equal(world.getBlock(base.x, base.y + 1, base.z), BLOCK.PLANKS);
assert.equal(p.inventory.slots[0], null, 'placing kept the block with infinite items off');

// Creative breaking acts on the first tick. With the setting off, a plank
// takes multiple ticks to mine by hand.
game.stepBreaking(p, base);
assert.equal(world.getBlock(base.x, base.y, base.z), BLOCK.AIR);
game.creativeAction(session, 'toggleBreakAny');
game.stepBreaking(p, { ...base, y: base.y + 1 });
assert.equal(world.getBlock(base.x, base.y + 1, base.z), BLOCK.PLANKS);

// Leaving creative clears its effects.
game.creativeAction(session, 'toggleInfinite');
game.toggleCreative(session);
assert.equal(p.creative, false);
assert.ok(!p.infiniteItems && !p.immortal && !p.invisible && !p.breakAny && !p.state.flightAllowed);
game.toggleCreative(session);
assert.ok(p.immortal && p.invisible && p.infiniteItems && p.breakAny && p.state.flightAllowed);
assert.equal(p.state.flying, false);

console.log('OK: creative defaults, flight permission, one-tick breaking and infinite items');
