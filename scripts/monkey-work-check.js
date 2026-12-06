// Full-match checks for gathering and moving monkeys: lumberjacks (chest and
// ground destinations, dropped saplings, a tree farm), Seeds/Saplings
// Deliver vs Discard, farmers, couriers sorting by destination item lists,
// giving up on targets they can't reach (and trying again after a bridge),
// working from close by, and arm swings. Everything happens on a stone
// platform built in the sky of a small world (seed 3).
//   node scripts/monkey-work-check.js
import assert from 'node:assert/strict';
import { Game } from '../server/game.js';
import { TEAMS } from '../shared/protocol.js';
import { BLOCK } from '../shared/blocks.js';
import { ITEM } from '../shared/items.js';
import { MONKEY_WORK as C, TICK_RATE } from '../shared/config.js';
import { defaultMonkeyConfig } from '../shared/monkeys.js';
import { WorkMonkey } from '../server/monkeyWorkers.js';
import { Chest } from '../server/containers.js';

const game = new Game(); game.save = () => null; // no save files from checks
game.worldSize = 'small'; game.hostId = 1; game.nextId = 3;
const socket = { readyState: 1, send: () => {} };
game.members.set(1, { id: 1, name: 'Test 1', team: 0, color: TEAMS[0].color, ready: true,
  session: { socket, creative: false, localHost: true } });
const log = console.log; console.log = () => {};
game.startMatch(game.members.get(1), { seed: '3' });
console.log = log;
const world = game.world, host = game.players.get(1);
host.immortal = true;
const ox = Math.floor(host.state.x) - 24, oz = Math.floor(host.state.z) - 24, Y = world.sizeY - 30;
const run = (n, until = () => false, each = () => {}) => { for (let i = 0; i < n; i++) { game.update(); each(); if (until()) return true; } return false; };
const at = (dx, dz, dy = 1) => ({ x: ox + dx, y: Y + dy, z: oz + dz });
const key = (p) => `${p.x},${p.y},${p.z}`;

// A fresh 48x48 platform for each case (clears everything above it).
function platform() {
  for (let x = ox - 2; x < ox + 80; x++) for (let z = oz - 2; z < oz + 50; z++) for (let y = Y; y < Y + 14; y++)
    world.setBlock(x, y, z, y === Y && x >= ox && x < ox + 48 && z >= oz && z < oz + 48 ? BLOCK.STONE : BLOCK.AIR);
  for (const id of [...world.tileEntities.keys()]) { const [x, y, z] = id.split(',').map(Number); if (y > Y && y < Y + 14) world.tileEntities.delete(id); }
  for (const e of [...game.items.values()]) game.removeItem(e);
  for (const n of [...game.npcs.values()]) if (n instanceof WorkMonkey) game.npcs.delete(n.id);
  Object.assign(host.state, { x: ox + 1.5, y: Y + 1, z: oz + 1.5, vx: 0, vy: 0, vz: 0 });
  run(2);
}
function monkey(dx, dz, config) {
  const m = new WorkMonkey(game.nextId++, game.monkeys, { x: ox + dx + 0.5, y: Y + 1, z: oz + dz + 0.5 });
  m.team = host.team; m.status = 'Ready';
  game.npcs.set(m.id, m);
  const parsed = game.monkeys.parseConfig({ ...defaultMonkeyConfig(), home: { x: ox + dx, y: Y, z: oz + dz }, ...config });
  assert.ok(parsed, `bad config ${JSON.stringify(config)}`);
  m.config = parsed;
  return m;
}
function chest(p) {
  const c = new Chest(); world.setBlock(p.x, p.y, p.z, BLOCK.CHEST); world.tileEntities.set(key(p), c); return c;
}
const countIn = (slots, item) => slots.reduce((n, s) => n + (s?.item === item ? s.count : 0), 0);
const ground = (item) => [...game.items.values()].filter((e) => e.item === item).reduce((n, e) => n + e.count, 0);
// A tree on site p (dirt under it): a 4-high trunk and a leaf crown.
function tree(p) {
  world.setBlock(p.x, p.y - 1, p.z, BLOCK.DIRT);
  for (let y = p.y; y < p.y + 4; y++) world.setBlock(p.x, y, p.z, BLOCK.WOOD);
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) world.setBlock(p.x + dx, p.y + 4, p.z + dz, BLOCK.LEAVES);
}
const soil = (p) => world.setBlock(p.x, p.y - 1, p.z, BLOCK.DIRT);
// Watches a monkey: the closest it stood to each target while working on it,
// and whether it swung its arm while using things.
function watch(m) {
  const w = { closest: new Map(), swings: 0, pickups: 0 };
  let lastSwing = 0, lastTask = null;
  w.each = () => {
    const t = m.task;
    if (t && (m.working || game.tick < (m.swingUntil ?? 0))) {
      const k = t.target ?? key(t.at), d = Math.hypot(m.state.x - t.at.x - 0.5, m.state.z - t.at.z - 0.5);
      w.closest.set(k, Math.min(w.closest.get(k) ?? Infinity, d));
    }
    if ((m.swingUntil ?? 0) !== lastSwing) { lastSwing = m.swingUntil; w.swings++; }
    if (t !== lastTask && t?.kind === 'pickup') w.pickups++;
    lastTask = t;
  };
  return w;
}

// ---- Lumberjack with a chest: chops, delivers, replants, works close ----
{
  platform();
  const sites = [at(14, 10), at(20, 14)], dst = at(10, 10);
  for (const s of sites) tree(s);
  const box = chest(dst);
  const m = monkey(6, 6, { role: 'lumberjack', sites, dests: [dst] });
  m.inventory.add(ITEM.TREE_SEED, 2);
  const w = watch(m);
  run(TICK_RATE * 120, () => sites.every((s) => world.getBlock(s.x, s.y, s.z) === BLOCK.SAPLING)
    && countIn(box.slots, BLOCK.WOOD) === 8, w.each);
  assert.equal(countIn(box.slots, BLOCK.WOOD), 8, `lumberjack delivered ${countIn(box.slots, BLOCK.WOOD)} of 8 wood`);
  for (const s of sites) assert.equal(world.getBlock(s.x, s.y, s.z), BLOCK.SAPLING, `site ${key(s)} not replanted`);
  for (const s of sites) assert.ok((w.closest.get(key(s)) ?? Infinity) <= C.workReach + 0.3,
    `chopped ${key(s)} from ${w.closest.get(key(s))?.toFixed(2)} blocks away`);
  assert.ok(w.swings >= 3, `only ${w.swings} arm swings for deliveries and planting`);
}

// ---- Lumberjack delivering to the ground next to its tree: no pickup loop ----
{
  platform();
  const site = at(20, 20), dst = at(22, 20, 0); // a stone block 2 from the tree
  tree(site);
  const m = monkey(16, 16, { role: 'lumberjack', sites: [site], dests: [dst], surplus: 'deliver' });
  m.inventory.add(ITEM.TREE_SEED, 2);
  m.inventory.add(ITEM.TREE_SEED, 6); // surplus to deliver
  const w = watch(m);
  run(TICK_RATE * 90, () => false, w.each);
  assert.equal(world.getBlock(site.x, site.y, site.z), BLOCK.SAPLING, 'tree not chopped and replanted');
  assert.ok(ground(BLOCK.WOOD) >= 4, 'wood not dropped at the ground destination');
  assert.ok(w.pickups <= 2, `lumberjack went back for its own drops ${w.pickups} times`);
  assert.equal(m.status, 'Waiting for trees to grow');
}

// ---- Saplings dropped by a player: Discard keeps only the reserve ----
{
  platform();
  const site = at(20, 20), dst = at(10, 10);
  soil(site); world.setBlock(site.x, site.y, site.z, BLOCK.SAPLING); // already planted
  const box = chest(dst);
  const m = monkey(16, 16, { role: 'lumberjack', sites: [site], dests: [dst] });
  game.dropAt(ITEM.TREE_SEED, site.x + 2, site.y, site.z, 6);
  game.dropAt(ITEM.TREE_SEED, site.x - 2, site.y, site.z + 1, 3);
  run(TICK_RATE * 60, () => m.count((i) => i === ITEM.TREE_SEED) >= C.saplingReserve && !m.task);
  run(TICK_RATE * 10);
  assert.equal(m.count((i) => i === ITEM.TREE_SEED), C.saplingReserve, 'Discard did not keep exactly the reserve');
  assert.equal(countIn(box.slots, ITEM.TREE_SEED), 0, 'Discard delivered saplings');
  assert.ok(ground(ITEM.TREE_SEED) < 9, 'it gathered no saplings at all');
  // With Deliver it gathers them all and takes the surplus to its chest.
  game.monkeys.applyConfig(m, { ...m.config, surplus: 'deliver' });
  game.dropAt(ITEM.TREE_SEED, site.x + 2, site.y, site.z, 5);
  run(TICK_RATE * 60, () => ground(ITEM.TREE_SEED) === 0 && countIn(box.slots, ITEM.TREE_SEED) > 0 && !m.task);
  assert.equal(ground(ITEM.TREE_SEED), 0, 'Deliver left saplings on the ground');
  assert.ok(countIn(box.slots, ITEM.TREE_SEED) > 0, 'Deliver did not deliver surplus saplings');
}

// ---- A tree farm: fetches saplings, plants every site, chops grown trees ----
{
  platform();
  const sites = [at(20, 20), at(23, 20), at(20, 23), at(23, 23)], dst = at(14, 20);
  for (const s of sites) soil(s);
  const box = chest(dst); box.slots[0] = { item: ITEM.TREE_SEED, count: 4 };
  const m = monkey(16, 16, { role: 'lumberjack', sites, dests: [dst] });
  run(TICK_RATE * 120, () => sites.every((s) => world.getBlock(s.x, s.y, s.z) === BLOCK.SAPLING));
  for (const s of sites) assert.equal(world.getBlock(s.x, s.y, s.z), BLOCK.SAPLING, `farm site ${key(s)} not planted`);
  // They "grow": every site becomes a tree, and it chops them all.
  for (const s of sites) tree(s);
  box.slots[1] = { item: ITEM.TREE_SEED, count: 4 };
  run(TICK_RATE * 200, () => sites.every((s) => world.getBlock(s.x, s.y, s.z) === BLOCK.SAPLING) && countIn(box.slots, BLOCK.WOOD) === 16);
  assert.equal(countIn(box.slots, BLOCK.WOOD), 16, `tree farm delivered ${countIn(box.slots, BLOCK.WOOD)} of 16 wood`);
  for (const s of sites) assert.equal(world.getBlock(s.x, s.y, s.z), BLOCK.SAPLING, `farm site ${key(s)} not replanted`);
}

// ---- Farmer: Seeds Deliver vs Discard ----
for (const surplus of ['deliver', 'discard']) {
  platform();
  const dst = at(10, 10), box = chest(dst);
  for (let x = 20; x < 23; x++) for (let z = 20; z < 23; z++) {
    world.setBlock(ox + x, Y, oz + z, BLOCK.FARMLAND);
    world.setBlock(ox + x, Y + 1, oz + z, BLOCK.WHEAT + 3); // ripe
  }
  const m = monkey(16, 16, { role: 'farmer', cornerA: at(20, 20, 0), cornerB: at(22, 22, 0), dests: [dst], surplus });
  m.inventory.add(ITEM.WHEAT_SEEDS, C.seedReserve); // a full reserve: every extra seed is surplus
  run(TICK_RATE * 120, () => countIn(box.slots, ITEM.WHEAT) === 9 && !m.task);
  assert.equal(countIn(box.slots, ITEM.WHEAT), 9, `${surplus}: farmer delivered ${countIn(box.slots, ITEM.WHEAT)} of 9 wheat`);
  assert.ok(m.count((i) => i === ITEM.WHEAT_SEEDS) <= C.seedReserve, `${surplus}: farmer kept too many seeds`);
  if (surplus === 'discard') assert.equal(countIn(box.slots, ITEM.WHEAT_SEEDS), 0, 'Discard delivered seeds');
}

// ---- Couriers sort by destination item lists ----
{
  platform();
  const src = at(10, 10), ore = at(14, 10), wood = at(14, 14), rest = at(14, 18);
  const source = chest(src);
  source.slots[0] = { item: BLOCK.IRON_ORE, count: 5 };
  source.slots[1] = { item: BLOCK.WOOD, count: 7 };
  source.slots[2] = { item: BLOCK.DIRT, count: 3 };
  const [a, b, c] = [chest(ore), chest(wood), chest(rest)];
  const m = monkey(12, 12, { role: 'courier', sources: [src], dests: [ore, wood, rest],
    destFilters: { [key(ore)]: [BLOCK.IRON_ORE], [key(wood)]: [BLOCK.WOOD, BLOCK.PLANKS] } });
  run(TICK_RATE * 90, () => source.slots.every((s) => !s) && !m.inventory.slots.some(Boolean));
  assert.deepEqual([countIn(a.slots, BLOCK.IRON_ORE), countIn(a.slots, BLOCK.WOOD), countIn(a.slots, BLOCK.DIRT)], [5, 0, 0], 'ore chest');
  assert.deepEqual([countIn(b.slots, BLOCK.IRON_ORE), countIn(b.slots, BLOCK.WOOD), countIn(b.slots, BLOCK.DIRT)], [0, 7, 0], 'wood chest');
  assert.deepEqual([countIn(c.slots, BLOCK.IRON_ORE), countIn(c.slots, BLOCK.WOOD), countIn(c.slots, BLOCK.DIRT)], [0, 0, 3], 'catch-all chest');
  // No catch-all: what no destination lists stays in the source.
  source.slots[0] = { item: BLOCK.DIRT, count: 4 };
  source.slots[1] = { item: BLOCK.IRON_ORE, count: 2 };
  game.monkeys.applyConfig(m, { ...m.config, dests: [ore, wood] });
  run(TICK_RATE * 60, () => countIn(a.slots, BLOCK.IRON_ORE) === 7 && !m.inventory.slots.some(Boolean));
  assert.equal(countIn(a.slots, BLOCK.IRON_ORE), 7, 'ore not delivered without a catch-all');
  assert.equal(countIn(source.slots, BLOCK.DIRT), 4, 'unlisted dirt left the source');
  assert.ok(!m.inventory.slots.some(Boolean), 'courier stuck holding something');
}

// ---- An unreachable tree: skipped, no shuttling; retried after a bridge ----
{
  platform();
  // A small island 10 blocks past the platform's edge, over the void.
  for (let x = 58; x < 61; x++) for (let z = 20; z < 23; z++) world.setBlock(ox + x, Y, oz + z, BLOCK.STONE);
  const far = at(59, 21), near = at(20, 20), dst = at(14, 20);
  tree(far); tree(near);
  const box = chest(dst);
  const m = monkey(16, 16, { role: 'lumberjack', sites: [far, near], dests: [dst] });
  m.inventory.add(ITEM.TREE_SEED, 2);
  let farthest = 0;
  run(TICK_RATE * 120, () => false, () => { farthest = Math.max(farthest, m.state.x - ox); });
  assert.equal(world.getBlock(near.x, near.y, near.z), BLOCK.SAPLING, 'reachable tree not chopped and replanted');
  assert.equal(world.getBlock(far.x, far.y, far.z), BLOCK.WOOD, 'chopped a tree it cannot reach?');
  assert.ok(farthest < 48, 'walked off the platform toward the unreachable tree');
  assert.match(m.status, /Can't reach a tree/);
  // It stays home rather than walking back and forth.
  const home = { x: m.state.x, z: m.state.z };
  let wandered = 0;
  run(TICK_RATE * 40, () => false, () => { wandered = Math.max(wandered, Math.hypot(m.state.x - home.x, m.state.z - home.z)); });
  assert.ok(wandered < 2, `shuttled ${wandered.toFixed(1)} blocks while the tree was unreachable`);
  // A bridge: it goes and chops it.
  for (let x = 48; x < 58; x++) world.setBlock(ox + x, Y, oz + 21, BLOCK.STONE);
  run(TICK_RATE * 120, () => world.getBlock(far.x, far.y, far.z) === BLOCK.SAPLING);
  assert.equal(world.getBlock(far.x, far.y, far.z), BLOCK.SAPLING, 'did not chop the tree once a bridge reached it');
  run(TICK_RATE * 60, () => countIn(box.slots, BLOCK.WOOD) >= 8);
  assert.ok(countIn(box.slots, BLOCK.WOOD) >= 8, 'bridged tree wood not delivered');
}

console.log('OK: lumberjack with a chest (close work, swings), ground destination without a pickup loop, dropped saplings with Discard and Deliver, a tree farm, farmer seeds Deliver/Discard, courier sorting with and without a catch-all, unreachable targets skipped and retried after a bridge');
