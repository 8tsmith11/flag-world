// Full-match checks for the automation update: signal wire, sources, gates
// and reactors; the Monkey Signal; Operator, Rancher and Builder monkeys;
// calves; the Steam Assembler; blueprints and the Blueprint Workbench; and
// saving all of it. Everything happens on a flat platform built in the sky
// of a small world (seed 2).
//   node scripts/automation-check.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Game } from '../server/game.js';
import { TEAMS } from '../shared/protocol.js';
import { BLOCK, doorBlock, doorState, getBlockDef, facedBlock } from '../shared/blocks.js';
import { ITEM } from '../shared/items.js';
import { TICK_RATE, SIGNALS, COW_BABY, ASSEMBLER, EXPLOSIVES, MONKEY_WORK, RANCHER, BLUEPRINT } from '../shared/config.js';
import { ENEMY_GROUND } from '../server/blueprints.js';
import { signalBlock, signalInfo } from '../shared/signals.js';
import { defaultMonkeyConfig } from '../shared/monkeys.js';
import { placementCells, blueprintMatches, decodeCells, encodeCells, turnBlock, turnCell, jobPlan, repeatSize, cellIndex } from '../shared/blueprints.js';
import { turned, resized, shifted, blueprintWarnings } from '../shared/blueprintEdit.js';
import { BLUEPRINT_SAVE_COST } from '../shared/recipes.js';
import { WorkMonkey } from '../server/monkeyWorkers.js';
import { Chest, createContainer } from '../server/containers.js';
import { Cow, Herd } from '../server/cow.js';
import { writeSave, SAVE_DIR } from '../server/save.js';

const game = new Game(); game.worldSize = 'small'; game.hostId = 1; game.nextId = 3; game.save = () => null; // no save files from checks
const socketFor = () => ({ readyState: 1, send: () => {} });
const members = (g) => { for (let i = 1; i <= 2; i++) g.members.set(i, { id: i, name: `Test ${i}`, team: i - 1, color: TEAMS[i - 1].color, ready: true,
  session: { socket: socketFor(), creative: false, localHost: true } }); };
members(game);
const log = console.log; console.log = () => {};
game.startMatch(game.members.get(1), { seed: '2' });
console.log = log;
const world = game.world, host = game.players.get(1), enemy = game.players.get(2);
host.immortal = true;
const ox = Math.floor(host.state.x) - 24, oz = Math.floor(host.state.z) - 24, Y = world.sizeY - 30;
for (let x = ox; x < ox + 48; x++) for (let z = oz; z < oz + 48; z++) world.setBlock(x, Y, z, BLOCK.STONE);
const P = (dx, dz, dy = 1) => ({ x: ox + dx, y: Y + dy, z: oz + dz });
const set = (p, id) => world.setBlock(p.x, p.y, p.z, id);
const get = (p) => world.getBlock(p.x, p.y, p.z);
const park = (who, dx, dz) => Object.assign(who.state, { x: ox + dx + 0.5, y: Y + 1, z: oz + dz + 0.5, vx: 0, vy: 0, vz: 0, kx: 0, kz: 0 });
park(host, 2, 46); park(enemy, 46, 46);
const run = (n, until = () => false) => { for (let i = 0; i < n; i++) { game.update(); if (until()) return true; } return false; };
run(3);
const on = (p) => !!signalInfo(get(p))?.on;
const use = (p) => game.signals.use(p.x, p.y, p.z);
const chestAt = (p) => { set(p, BLOCK.CHEST); const c = new Chest(); world.tileEntities.set(`${p.x},${p.y},${p.z}`, c); return c; };
const count = (slots, item) => slots.reduce((n, s) => n + (s?.item === item ? s.count : 0), 0);
const monkey = (dx, dz, config) => {
  const m = new WorkMonkey(game.nextId++, game.monkeys, { x: ox + dx + 0.5, y: Y + 1, z: oz + dz + 0.5 });
  m.team = host.team; m.status = 'Ready';
  game.npcs.set(m.id, m);
  game.monkeys.applyConfig(m, { ...defaultMonkeyConfig(), ...config });
  return m;
};
// A host-team Blueprint Workbench at p holding blueprint `id`, with a confirmed job at `place`.
const benchWith = (p, id, place) => {
  game.placeBuilt(p.x, p.y, p.z, BLOCK.BLUEPRINT_BENCH, host.team);
  const wb = world.tileEntities.get(`${p.x},${p.y},${p.z}`);
  wb.slots[0] = game.blueprints.stack(id);
  if (place) {
    const error = wb.command(game, p, 'job', place, host) ?? wb.command(game, p, 'confirm', true, host);
    assert.equal(error, null, `the bench refused the job: ${error}`);
  }
  return wb;
};
const clearArea = (x0, z0, x1, z1) => { for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) for (let y = 1; y <= 12; y++) set(P(x, z, y), BLOCK.AIR); };

// ---- Wire: 32 blocks from each input, the same tick, only through wire ----
{
  const R = SIGNALS.wireRange, lever = P(1, 1), lamp = P(R + 2, 1);
  set(lever, signalBlock('lever', false));
  for (let x = 2; x < R + 2; x++) set(P(x, 1), BLOCK.SIGNAL_WIRE);   // distances 1..32
  set(lamp, BLOCK.LAMP);
  run(2);
  assert.ok(!on(lamp), 'the lamp lit with the lever off');
  use(lever); run(1);
  assert.ok(on(lamp), `power did not cross ${R} wires in one tick`);
  assert.ok(on(P(20, 1)), 'powered wire did not change its look');
  assert.ok(getBlockDef(get(lamp)).emission > 0, 'a lit lamp gives no light');
  // One wire more is out of range: that wire and what it feeds stay off.
  set(lamp, BLOCK.SIGNAL_WIRE); set(P(R + 3, 1), BLOCK.LAMP); run(1);
  assert.ok(on(P(R + 1, 1)) && !on(P(R + 2, 1)), `wire ${R + 1} blocks from the lever was powered`);
  assert.ok(!on(P(R + 3, 1)), 'a lamp past the range lit');
  set(P(R + 2, 1), BLOCK.AIR); set(P(R + 3, 1), BLOCK.AIR);
  // A gate on the last powered wire starts a fresh range from its top.
  const gate = P(R + 2, 1);
  set(gate, signalBlock('or', false));
  for (let z = 1; z <= R; z++) set(P(R + 2, z, 2), BLOCK.SIGNAL_WIRE);   // above the gate, then away along z
  set(P(R + 2, R + 1, 2), BLOCK.LAMP);
  run(3);
  assert.ok(on(gate) && on(P(R + 2, R + 1, 2)), 'a gate did not start a fresh range');
  set(P(R + 2, R + 1, 2), BLOCK.SIGNAL_WIRE); set(P(R + 2, R + 2, 2), BLOCK.LAMP); run(1);
  assert.ok(!on(P(R + 2, R + 2, 2)), 'a gate\'s range went past its own limit');
  use(lever); run(3);
  assert.ok(!on(gate) && !on(P(R + 2, 5, 2)), 'the gate\'s line stayed on with the lever off');
  for (let z = 1; z <= R + 2; z++) set(P(R + 2, z, 2), BLOCK.AIR);
  set(gate, BLOCK.AIR); set(lamp, BLOCK.LAMP); use(lever); run(2);
  // A gap breaks the line; filling it joins it again.
  set(P(20, 1), BLOCK.AIR); run(1);
  assert.ok(!on(lamp) && on(P(10, 1)) && !on(P(30, 1)), 'a cut wire still carried power');
  set(P(20, 1), BLOCK.SIGNAL_WIRE); run(1);
  assert.ok(on(lamp), 'a mended wire did not carry power');
  // An ordinary block between wires doesn't pass it on.
  set(P(20, 1), BLOCK.STONE); run(1);
  assert.ok(!on(lamp), 'a stone block relayed power');
  set(P(20, 1), BLOCK.SIGNAL_WIRE); use(lever); run(1);
  assert.ok(!on(lamp) && !on(P(5, 1)), 'the line stayed on with the lever off');
  // Two levers on one line: each lights its own 32, and the line is on
  // where either reaches.
  const far = P(46, 3);
  for (let x = 2; x <= 45; x++) set(P(x, 3), BLOCK.SIGNAL_WIRE);
  set(P(1, 3), signalBlock('lever', false)); set(far, signalBlock('lever', false)); run(1);
  use(far); run(1);
  assert.ok(on(P(14, 3)) && !on(P(13, 3)), 'a second lever reached the wrong wires');
  use(P(1, 3)); run(1); assert.ok(on(P(13, 3)) && on(P(2, 3)), 'two levers did not cover the line');
  use(far); run(1); assert.ok(on(P(33, 3)) && !on(P(34, 3)), 'switching one lever off took the other\'s wires with it');
  use(P(1, 3)); run(1);
  clearArea(1, 1, 46, 3);
}

// ---- Reactors: doors (both halves, never closing on someone), barrels ----
{
  const lever = P(1, 4), door = P(3, 4);
  set(lever, signalBlock('lever', false)); set(P(2, 4), BLOCK.SIGNAL_WIRE);
  set(door, doorBlock(0, false, false)); set({ ...door, y: door.y + 1 }, doorBlock(0, false, true));
  run(2);
  use(lever); run(2);
  assert.ok(doorState(get(door)).open && doorState(get({ ...door, y: door.y + 1 })).open, 'a powered door did not open');
  park(host, 3, 4);
  use(lever); run(3);
  assert.ok(doorState(get(door)).open, 'a door closed on a player');
  park(host, 2, 46);
  run(TICK_RATE * SIGNALS.retrySeconds + 2);
  assert.ok(!doorState(get(door)).open, 'the door did not close once the doorway was clear');
  // A reinforced door only answers its own team's signals.
  set(door, doorBlock(0, false, false, true)); set({ ...door, y: door.y + 1 }, doorBlock(0, false, true, true));
  world.doorTeams.set(`${door.x},${door.y},${door.z}`, enemy.team);
  game.signals.placed(lever.x, lever.y, lever.z, host.team); game.signals.placed(door.x - 1, door.y, door.z, host.team);
  use(lever); run(2);
  assert.ok(!doorState(get(door)).open, 'another team\'s lever opened a reinforced door');
  world.doorTeams.set(`${door.x},${door.y},${door.z}`, host.team); set(P(2, 4), BLOCK.AIR); run(1); set(P(2, 4), BLOCK.SIGNAL_WIRE);
  game.signals.placed(door.x - 1, door.y, door.z, host.team); run(2);
  assert.ok(doorState(get(door)).open, 'the team\'s own lever did not open its reinforced door');
  clearArea(1, 4, 3, 4);
  // TNT goes off when powered.
  const barrel = P(44, 40);
  set(barrel, BLOCK.EXPLOSIVE_BARREL); set(P(44, 41), signalBlock('lever', false));
  run(2);
  const lit = game.explosives.barrels.size;
  use(P(44, 41)); run(1);
  assert.equal(get(barrel), BLOCK.AIR, 'a powered barrel was not lit');
  assert.equal(game.explosives.barrels.size, lit + 1, 'no lit barrel appeared');
  run(TICK_RATE * (EXPLOSIVES.barrel.fuseSeconds + 1));
  for (let x = ox; x < ox + 48; x++) for (let z = oz; z < oz + 48; z++) world.setBlock(x, Y, z, BLOCK.STONE);
  clearArea(38, 36, 47, 47);
}

// ---- Gates: four side inputs, top and bottom output, one tick late ----
{
  const gate = P(10, 10), lamp = P(10, 10, 2);
  const levers = [P(9, 10), P(11, 10), P(10, 9), P(10, 11)];
  const setup = (kind) => {
    set(gate, signalBlock(kind, false)); set(lamp, BLOCK.LAMP);
    for (const p of levers) set(p, signalBlock('lever', false));
    run(3);
  };
  const inputs = (n) => { levers.forEach((p, i) => { if (on(p) !== i < n) use(p); }); run(2); return on(lamp); };
  const truth = { and: [false, false, true, true, true], or: [false, true, true, true, true],
    xor: [false, true, false, true, false], not: [true, false, false, false, false] };
  for (const [kind, want] of Object.entries(truth)) {
    setup(kind);
    for (let n = 0; n <= 4; n++) assert.equal(inputs(n), want[n], `${kind} gate with ${n} inputs on`);
    inputs(0);
  }
  // One tick late.
  setup('or'); use(levers[0]); run(1);
  assert.ok(!on(lamp), 'a gate answered in the same tick');
  run(1); assert.ok(on(lamp), 'a gate did not answer the next tick');
  use(levers[0]); run(2);
  // Delay: follows after its delay, which right clicking changes.
  setup('delay');
  assert.equal(game.signals.comps.get(`${gate.x},${gate.y},${gate.z}`).delay, SIGNALS.defaultDelay);
  use(levers[0]);
  run(SIGNALS.defaultDelay - 2); assert.ok(!on(lamp), 'the delay gate answered early');
  run(3); assert.ok(on(lamp), 'the delay gate never answered');
  assert.match(use(gate), /Delay gate/, 'right clicking the delay gate did not change it');
  use(levers[0]); run(SIGNALS.defaultDelay * 5);
  // Latch: each new pulse flips it.
  setup('latch');
  use(levers[0]); run(2); assert.ok(on(lamp), 'a latch did not turn on');
  use(levers[0]); run(2); assert.ok(on(lamp), 'a latch turned off when its input did');
  use(levers[0]); run(2); assert.ok(!on(lamp), 'a second pulse did not turn the latch off');
  use(levers[0]); run(2);
  // Delay keeps a pulse's length: both edges move by the delay.
  const litTicks = (n) => { let lit = 0; run(n, () => { if (on(lamp)) lit++; return false; }); return lit; };
  setup('delay');
  use(levers[0]); run(3); use(levers[0]);
  assert.equal(litTicks(SIGNALS.defaultDelay * 3), 3, 'a delay gate changed a pulse\'s length');
  // Signal Extender: on a tick later, off only after its hold with no input.
  setup('extender');
  const ext = game.signals.comps.get(`${gate.x},${gate.y},${gate.z}`), hold = SIGNALS.defaultExtender;
  assert.equal(ext.hold, hold);
  use(levers[0]); run(1); assert.ok(!on(lamp), 'an extender answered in the same tick');
  run(1); assert.ok(on(lamp), 'an extender did not come on the next tick');
  use(levers[0]); run(hold - 1); assert.ok(on(lamp), 'an extender let go before its hold time');
  run(2); assert.ok(!on(lamp), 'an extender held past its hold time');
  // A one-tick pulse comes out as long as the hold.
  use(levers[0]); run(1); use(levers[0]);
  const stretched = litTicks(hold * 2);
  assert.ok(stretched >= hold && stretched <= hold + 1, `a 1-tick pulse came out ${stretched} ticks long`);
  // A new pulse while it holds restarts the wait (the old off is ignored).
  use(levers[0]); run(2); use(levers[0]); run(hold - 5);
  use(levers[0]); run(1); use(levers[0]); run(hold - 2);
  assert.ok(on(lamp), 'a retriggered extender let go at the first hold\'s end');
  run(4); assert.ok(!on(lamp), 'a retriggered extender never let go');
  // Right click cycles the hold, with a notice; saves keep it and a hold in progress.
  assert.match(use(gate), /Signal extender: holds/, 'right clicking the extender did not change it');
  const longer = SIGNALS.extenderTicks[SIGNALS.extenderTicks.indexOf(hold) + 1];
  assert.equal(ext.hold, longer);
  use(levers[0]); run(2); use(levers[0]); run(3);
  const saved = game.signals.save().comps.find((c) => c.key === ext.key);
  assert.equal(saved.hold, longer); assert.ok(saved.holdLeft > 0 && saved.holdLeft <= longer, 'a hold in progress was not saved');
  ext.hold = hold; ext.gen++; ext.holding = false;
  game.signals.load({ comps: [saved] });
  assert.equal(ext.hold, longer, 'the hold time did not load');
  run(saved.holdLeft - 1); assert.ok(on(lamp), 'a loaded hold let go early');
  run(2); assert.ok(!on(lamp), 'a loaded hold never let go');
  clearArea(9, 9, 11, 11);
  // A NOT gate wired back into itself blinks instead of locking up.
  const g = P(20, 10);
  set(g, signalBlock('not', false)); set(P(20, 10, 2), BLOCK.SIGNAL_WIRE); set(P(21, 10, 2), BLOCK.SIGNAL_WIRE); set(P(21, 10), BLOCK.SIGNAL_WIRE);
  let flips = 0, last = on(g);
  run(40, () => { if (on(g) !== last) { flips++; last = on(g); } return false; });
  assert.ok(flips >= 10, `a looped NOT gate flipped ${flips} times in 40 ticks`);
  clearArea(20, 10, 21, 10);
}

// ---- Powered blocks: a lever's wall powers what touches it, never relaying ----
{
  const R = SIGNALS.wireRange, wall = P(5, 37), lever = P(4, 37);
  set(wall, BLOCK.STONE); set(lever, signalBlock('lever', false, 1));   // on the wall's west face
  for (let x = 6; x < 6 + R; x++) set(P(x, 37), BLOCK.SIGNAL_WIRE);    // east of the wall: distances 1..32
  set(P(6 + R, 37), BLOCK.LAMP);
  set(P(5, 36), BLOCK.LAMP);                                              // touching the wall
  set(P(5, 38), signalBlock('or', false)); set(P(5, 38, 2), BLOCK.LAMP);  // a gate whose side is the wall
  set(P(5, 37, 2), BLOCK.STONE); set(P(5, 37, 3), BLOCK.SIGNAL_WIRE);     // a second block on top, wire on it
  run(2);
  assert.ok(!on(P(6, 37)) && !on(P(5, 36)), 'a wall was powered with its lever off');
  use(lever); run(1);
  assert.ok(on(P(6, 37)) && on(P(5, 36)), 'a lever did not power wire and a lamp through its wall');
  assert.ok(on(P(6 + R, 37)), 'wire touching the wall did not count from the lever (distance 1)');
  run(1); assert.ok(on(P(5, 38)) && on(P(5, 38, 2)), 'a gate beside the powered wall did not answer');
  assert.ok(!on(P(5, 37, 3)), 'a powered block powered the block on top of it');
  set(P(6 + R, 37), BLOCK.SIGNAL_WIRE); set(P(7 + R, 37), BLOCK.LAMP); run(1);
  assert.ok(!on(P(6 + R, 37)) && !on(P(7 + R, 37)), 'a powered block started a fresh range');
  use(lever); run(2);
  assert.ok(!on(P(6, 37)) && !on(P(5, 36)) && !on(P(5, 38)), 'the wall stayed powered with the lever off');
  use(lever); run(2);
  // It carries the lever's team: a reinforced door beside it opens only for that team.
  set(P(5, 36), doorBlock(0, false, false, true)); set(P(5, 36, 2), doorBlock(0, false, true, true));
  game.signals.placed(lever.x, lever.y, lever.z, host.team);
  world.doorTeams.set(`${wall.x},${wall.y},${wall.z - 1}`, enemy.team); run(2);
  assert.ok(!doorState(get(P(5, 36))).open, 'another team\'s lever opened a reinforced door through a wall');
  world.doorTeams.set(`${wall.x},${wall.y},${wall.z - 1}`, host.team);
  use(lever); run(2); use(lever); run(2);
  assert.ok(doorState(get(P(5, 36))).open, 'the team\'s own lever did not open its reinforced door through a wall');
  set(P(5, 36, 2), BLOCK.AIR); set(P(5, 36), BLOCK.LAMP); run(2);
  // Glass, chests and furnaces don't conduct.
  for (const id of [BLOCK.GLASS, BLOCK.CHEST, BLOCK.FURNACE, BLOCK.LEAVES]) {
    set(wall, id); run(2);
    assert.equal(get(lever), signalBlock('lever', true, 1), `the lever fell off ${getBlockDef(id).name}`);
    assert.ok(!on(P(6, 37)) && !on(P(5, 36)), `${getBlockDef(id).name} was powered by its lever`);
  }
  set(wall, BLOCK.STONE); run(2);
  assert.ok(on(P(6, 37)), 'a stone wall back in place was not powered');
  // Taking the support away drops the lever and the power.
  set(wall, BLOCK.AIR); run(2);
  assert.equal(get(lever), BLOCK.AIR, 'a lever stayed without its wall');
  assert.ok(!on(P(6, 37)), 'wire stayed on after the lever fell');
  clearArea(4, 36, 7 + R, 38);
  // A pressure plate powers the block under it.
  const floor = P(10, 40), plate = P(10, 40, 2);
  set(floor, BLOCK.STONE); set(plate, signalBlock('plate', false)); set(P(11, 40), BLOCK.SIGNAL_WIRE); run(2);
  assert.ok(!on(P(11, 40)));
  Object.assign(host.state, { x: plate.x + 0.5, y: plate.y, z: plate.z + 0.5, vx: 0, vy: 0, vz: 0 }); run(2);
  assert.ok(on(plate) && on(P(11, 40)), 'a pressure plate did not power the block under it');
  park(host, 2, 46); run(2);
  assert.ok(!on(P(11, 40)), 'the plate\'s block stayed powered');
  set(floor, BLOCK.AIR); run(1);
  assert.equal(get(plate), BLOCK.AIR, 'a plate stayed without the block under it');
  clearArea(10, 40, 11, 40);
}

// ---- Sources: button pulse, pressure plate, day sensor, clock ----
{
  const button = P(10, 20), lamp = P(11, 20);
  set(button, signalBlock('button', false)); set(lamp, BLOCK.LAMP);
  run(2); use(button); run(1);
  assert.ok(on(lamp), 'a pressed button did not power the lamp');
  run(SIGNALS.buttonTicks + 1);
  assert.ok(!on(lamp), 'a button stayed on');
  const plate = P(14, 20), plateLamp = P(15, 20);
  set(plate, signalBlock('plate', false)); set(plateLamp, BLOCK.LAMP);
  run(2); assert.ok(!on(plateLamp));
  park(host, 14, 20); run(2);
  assert.ok(on(plateLamp), 'standing on a pressure plate did not power it');
  park(host, 2, 46); run(2);
  assert.ok(!on(plateLamp), 'the pressure plate stayed on');
  const cow = new Cow(game.nextId++, new Herd(game.nextId++), plate.x + 0.5, Y + 1, plate.z + 0.5);
  game.cows.set(cow.id, cow); run(2);
  assert.ok(on(plateLamp), 'a cow on the plate did not power it');
  game.removeCow(cow); run(2);
  const sensor = P(18, 20), sensorLamp = P(19, 20);
  set(sensor, signalBlock('daySensor', false)); set(sensorLamp, BLOCK.LAMP);
  run(12);
  assert.equal(on(sensorLamp), game.dayTime() < 0.5, 'the day sensor does not follow the day');
  const clock = P(22, 20), clockLamp = P(23, 20);
  set(clock, signalBlock('clock', false)); set(clockLamp, BLOCK.LAMP);
  assert.match(use(clock), /every/, 'right clicking a clock did not say its period');
  const period = game.signals.comps.get(`${clock.x},${clock.y},${clock.z}`).period;
  let pulses = 0, was = false;
  run(period * TICK_RATE * 3 + 2, () => { const now = on(clockLamp); if (now && !was) pulses++; was = now; return false; });
  assert.ok(pulses >= 3 && pulses <= 4, `a ${period} s clock pulsed ${pulses} times in ${period * 3} s`);
  clearArea(10, 20, 23, 20);
}

// ---- Steam Assembler: chests in, chosen side out, steam, no signals ----
{
  const a = P(30, 10);
  game.placeBuilt(a.x, a.y, a.z, BLOCK.STEAM_ASSEMBLER, host.team);
  const asm = world.tileEntities.get(`${a.x},${a.y},${a.z}`);
  const input = chestAt(P(29, 10)), output = chestAt(P(30, 11));
  input.slots[0] = { item: BLOCK.WOOD, count: 3 };
  run(2); assert.match(asm.state, /recipe/i);
  asm.command(game, a, 'recipe', 'planks');
  asm.command(game, a, 'output', 5);
  run(2); assert.match(asm.state, /steam/i, `status without steam: ${asm.state}`);
  // A lever beside it changes nothing.
  set(P(31, 10), signalBlock('lever', true)); run(2);
  asm.steam = ASSEMBLER.steamStorage;
  run(TICK_RATE * ASSEMBLER.craftSeconds * 3 + 5);
  assert.equal(count(output.slots, BLOCK.PLANKS), 12, 'the assembler did not craft all the wood into planks');
  assert.equal(count(input.slots, BLOCK.WOOD), 0);
  assert.ok(asm.steam < ASSEMBLER.steamStorage - ASSEMBLER.steamPerCraft * 2, 'crafting used no steam');
  assert.ok(game.teamProgress.of(host.team).events.get('assemblerCrafted') >= 3, 'assembler crafts were not counted');
  set(P(31, 10), BLOCK.AIR);
  assert.equal(asm.slots[0], null, 'the output buffer kept what fit in the output chest');
}

// ---- Steam Assembler ports: any neighbour in, buffer out, chaining ----
{
  const furnaceAt = (p) => { game.placeBuilt(p.x, p.y, p.z, BLOCK.FURNACE, host.team); return world.tileEntities.get(`${p.x},${p.y},${p.z}`); };
  const assemblerAt = (p, recipe, output) => {
    game.placeBuilt(p.x, p.y, p.z, BLOCK.STEAM_ASSEMBLER, host.team);
    const asm = world.tileEntities.get(`${p.x},${p.y},${p.z}`);
    asm.command(game, p, 'recipe', recipe); asm.command(game, p, 'output', output);
    return asm;
  };
  const fuel = (...list) => { for (const a of list) a.steam = ASSEMBLER.steamStorage; };
  const craftTicks = (n) => Math.ceil(TICK_RATE * ASSEMBLER.craftSeconds) * n + 5;
  // A furnace feeds it: copper ingots from the furnace's output make wire.
  const f = furnaceAt(P(30, 14)), a = P(31, 14);
  f.slots[2] = { item: ITEM.COPPER_INGOT, count: 2 }; f.slots[0] = { item: BLOCK.SAND, count: 5 };
  const wireAsm = assemblerAt(a, 'signal_wire', 1), wireOut = chestAt(P(32, 14));
  fuel(wireAsm); run(craftTicks(2));
  assert.equal(count(wireOut.slots, BLOCK.SIGNAL_WIRE), 10, `a furnace's output did not feed the assembler: ${wireAsm.state}`);
  assert.equal(f.slots[2], null, 'the furnace output was not used');
  assert.equal(count(f.slots, BLOCK.SAND), 5, 'the assembler took from a furnace\'s input');
  // Two assemblers chained: wood -> planks (buffer) -> torches.
  const inChest = chestAt(P(29, 17)), a1 = P(30, 17), a2 = P(31, 17), outChest = chestAt(P(32, 17));
  inChest.slots[0] = { item: BLOCK.WOOD, count: 2 };
  const first = assemblerAt(a1, 'planks', 1), second = assemblerAt(a2, 'torch', 1);
  run(craftTicks(12), () => { fuel(first, second); return false; });
  assert.equal(count(outChest.slots, BLOCK.TORCH), 32, `chained assemblers made ${count(outChest.slots, BLOCK.TORCH)} torches (${first.state} / ${second.state})`);
  assert.equal(first.slots[0], null, 'the second assembler left planks in the first one\'s buffer');
  // The output side is never an input, even with the ingredients in it.
  const sideAsm = assemblerAt(P(30, 20), 'planks', 5), sideOut = chestAt(P(30, 21));
  sideOut.slots[0] = { item: BLOCK.WOOD, count: 4 };
  fuel(sideAsm); run(craftTicks(2));
  assert.equal(count(sideOut.slots, BLOCK.WOOD), 4, 'the assembler took ingredients from its output side');
  assert.match(sideAsm.state, /ingredients/i, `status: ${sideAsm.state}`);
  // Its buffer pushes into a furnace on its output side through the furnace's
  // own ports: ore into the input, fuel (planks) into the fuel slot.
  const hot = furnaceAt(P(34, 20)), pushAsm = P(33, 20);
  const pusher = assemblerAt(pushAsm, 'planks', 1), woodIn = chestAt(P(33, 21));
  pusher.slots[0] = { item: BLOCK.IRON_ORE, count: 3 };
  run(1);
  assert.equal(hot.slots[0]?.item, BLOCK.IRON_ORE, 'the buffer did not go into the furnace\'s input');
  woodIn.slots[0] = { item: BLOCK.WOOD, count: 1 }; fuel(pusher); run(craftTicks(1));
  assert.equal(hot.slots[1]?.item, BLOCK.PLANKS, `crafted planks did not go into the furnace\'s fuel slot (${pusher.state})`);
  // Breaking an assembler drops its buffer; nothing can be put in by hand.
  const stuck = assemblerAt(P(30, 23), 'planks', 3);
  stuck.slots[0] = { item: BLOCK.PLANKS, count: 7 };
  assert.equal(stuck.insert({ item: BLOCK.WOOD, count: 1 }), false, 'items could be put in an assembler');
  const dropped = stuck.takeAll();
  assert.equal(dropped[0]?.count, 7, 'breaking an assembler did not drop its buffer');
  for (const p of [P(30, 14), a, P(32, 14), P(29, 17), a1, a2, P(32, 17), P(30, 20), P(30, 21), P(34, 20), pushAsm, P(33, 21), P(30, 23)]) {
    world.tileEntities.delete(`${p.x},${p.y},${p.z}`); set(p, BLOCK.AIR);
  }
}

// ---- Monkey Signal: switched off, monkeys sit at home; guards still defend ----
{
  const home = P(30, 30, 0), signal = P(31, 30), lever = P(32, 30);
  const src = chestAt(P(34, 34)), dst = chestAt(P(26, 34));
  src.slots[0] = { item: BLOCK.DIRT, count: 64 };
  set(signal, signalBlock('monkeySignal', false)); set(lever, signalBlock('lever', false));
  const m = monkey(30, 30, { role: 'courier', home, sources: [P(34, 34)], dests: [P(26, 34)] });
  run(TICK_RATE * 10);
  assert.equal(m.status, 'Switched off', `an unpowered monkey's status: ${m.status}`);
  assert.equal(count(dst.slots, BLOCK.DIRT), 0, 'a switched-off courier delivered');
  assert.equal(m.pose, 'sit', 'a switched-off monkey did not sit');
  use(lever);
  assert.ok(run(TICK_RATE * 20, () => count(dst.slots, BLOCK.DIRT) > 0), 'a switched-on courier did not work');
  use(lever);
  run(TICK_RATE * 15);
  assert.equal(m.status, 'Switched off');
  assert.ok(Math.hypot(m.state.x - home.x - 0.5, m.state.z - home.z - 0.5) < 2, 'a switched-off monkey did not go home');
  game.npcs.delete(m.id);
  // A guard, switched off, ignores a distant enemy but fights one close by.
  const g = monkey(30, 30, { role: 'guard', home, waypoints: [P(30, 30, 0)] });
  g.gear[0] = { item: ITEM.IRON_SWORD, count: 1 };
  run(TICK_RATE * 3);
  park(enemy, 38, 30); enemy.hp = 20; run(TICK_RATE * 4);
  assert.equal(enemy.hp, 20, 'a switched-off guard went after a distant enemy');
  park(enemy, 31, 31); run(TICK_RATE * 4);
  assert.ok(enemy.hp < 20, 'a switched-off guard did not fight an enemy right beside it');
  park(enemy, 46, 46); enemy.hp = 20;
  run(TICK_RATE * 8);
  assert.equal(g.pose, 'sit', 'the guard did not sit down again');
  game.npcs.delete(g.id);
  clearArea(26, 30, 34, 34);
}

// ---- Monkey Signal rounds: switched off, a monkey finishes the unit of work it's on ----
{
  const switched = (dx, dz) => {
    const home = P(dx, dz, 0), lever = P(dx + 2, dz);
    set(P(dx + 1, dz), signalBlock('monkeySignal', false)); set(lever, signalBlock('lever', false));
    return { home, lever };
  };
  const atHome = (m, home) => Math.hypot(m.state.x - home.x - 0.5, m.state.z - home.z - 0.5) < 2;
  const carried = (m) => game.monkeys.carried(m);
  // Courier: a load in hand is delivered, then no more fetches.
  {
    const { home, lever } = switched(30, 30);
    const src = chestAt(P(36, 36)), dst = chestAt(P(24, 36));
    src.slots[0] = { item: BLOCK.DIRT, count: 64 };
    const m = monkey(30, 30, { role: 'courier', home, sources: [P(36, 36)], dests: [P(24, 36)] });
    use(lever);
    assert.ok(run(TICK_RATE * 20, () => carried(m) > 0), 'a courier never picked anything up');
    use(lever);
    const held = carried(m), before = count(dst.slots, BLOCK.DIRT), left = count(src.slots, BLOCK.DIRT);
    run(TICK_RATE * 25);
    assert.equal(count(dst.slots, BLOCK.DIRT), before + held, 'a switched-off courier did not deliver what it carried');
    assert.equal(count(src.slots, BLOCK.DIRT), left, 'a switched-off courier fetched again');
    assert.ok(atHome(m, home) && m.status === 'Switched off', `a courier did not go home after its round (${m.status})`);
    // A pulse shorter than a think gives exactly one round.
    use(lever); run(1); use(lever);
    run(TICK_RATE * 30);
    assert.equal(count(src.slots, BLOCK.DIRT), left - MONKEY_WORK.capacity, 'a short pulse did not give exactly one fetch');
    assert.equal(count(dst.slots, BLOCK.DIRT), before + held + MONKEY_WORK.capacity, 'the pulse\'s round was not delivered');
    assert.ok(!m.wake && atHome(m, home), 'a wake outlived its think, or the monkey did not go home');
    game.npcs.delete(m.id); clearArea(23, 29, 37, 37);
  }
  // Operator: it finishes the lap it's on, and starts no other.
  {
    const { home, lever } = switched(30, 30);
    const targets = [P(25, 34), P(28, 34), P(34, 34)];
    for (const p of targets) set(p, signalBlock('lever', false));
    const m = monkey(30, 30, { role: 'operator', home, targets });
    use(lever);
    assert.ok(run(TICK_RATE * 20, () => on(targets[0])), 'the operator did not start its lap');
    use(lever);
    run(TICK_RATE * 25);
    assert.ok(on(targets[1]) && on(targets[2]), 'a switched-off operator did not finish its lap');
    assert.ok(on(targets[0]), 'a switched-off operator began another lap');
    assert.ok(atHome(m, home), 'the operator did not go home after its lap');
    game.npcs.delete(m.id); clearArea(23, 29, 37, 37);
  }
  // Farmer: the crops ripe when it was switched off, harvested and delivered; none that ripen later.
  {
    const { home, lever } = switched(30, 30);
    const dst = chestAt(P(30, 36)), a = P(26, 33), b = P(34, 33);
    for (const p of [a, b]) { set({ ...p, y: p.y - 1 }, BLOCK.FARMLAND); set(p, BLOCK.WHEAT); }
    const m = monkey(30, 30, { role: 'farmer', home, cornerA: P(25, 32, 0), cornerB: P(35, 34, 0), dests: [P(30, 36)] });
    use(lever); run(TICK_RATE * 2);
    set(b, BLOCK.WHEAT + 3); use(lever);
    assert.ok(run(TICK_RATE * 30, () => count(dst.slots, ITEM.WHEAT) > 0), `a switched-off farmer did not harvest and deliver what was ripe (${m.status})`);
    assert.notEqual(get(b), BLOCK.WHEAT + 3);
    set(a, BLOCK.WHEAT + 3);
    run(TICK_RATE * 20);
    assert.equal(get(a), BLOCK.WHEAT + 3, 'a switched-off farmer harvested a crop that ripened after');
    game.npcs.delete(m.id); clearArea(23, 29, 37, 37);
    for (const p of [a, b]) set({ ...p, y: p.y - 1 }, BLOCK.STONE);
  }
  // Lumberjack: the tree it chose comes down and its wood is delivered; the next stays.
  {
    const { home, lever } = switched(30, 30);
    const dst = chestAt(P(30, 36)), sites = [P(26, 33), P(34, 33)];
    for (const site of sites) {
      for (let y = 1; y <= 3; y++) set({ ...site, y: site.y + y - 1 }, BLOCK.WOOD);
      for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) set({ x: site.x + dx, y: site.y + 3, z: site.z + dz }, BLOCK.LEAVES);
    }
    const m = monkey(30, 30, { role: 'lumberjack', home, sites, dests: [P(30, 36)] });
    use(lever);
    assert.ok(run(TICK_RATE * 20, () => m.task?.kind === 'break'), 'the lumberjack did not pick a tree');
    const chosen = m.task.at, other = sites.find((p) => p.x !== chosen.x);
    use(lever);
    assert.ok(run(TICK_RATE * 40, () => count(dst.slots, BLOCK.WOOD) >= 3), `a switched-off lumberjack did not finish its tree (${m.status})`);
    assert.equal(get(other), BLOCK.WOOD, 'a switched-off lumberjack started another tree');
    game.npcs.delete(m.id); clearArea(23, 29, 37, 37);
  }
  // Quarry: the batch it's on, delivered; then home.
  {
    const { home, lever } = switched(30, 30);
    const dst = chestAt(P(30, 36));
    for (let x = 24; x <= 29; x++) for (let z = 32; z <= 35; z++) set(P(x, z), BLOCK.DIRT);
    const m = monkey(30, 30, { role: 'quarry', home, cornerA: P(24, 32), cornerB: P(29, 35), quarry: { ...defaultMonkeyConfig().quarry, depth: 1 },
      dests: [P(30, 36)], collect: true });
    m.gear[0] = { item: ITEM.STONE_HAMMER, count: 1 };
    use(lever);
    assert.ok(run(TICK_RATE * 20, () => m.task?.kind === 'break' && (m.task.broke ?? 0) > 0), 'the quarry monkey did not start digging');
    use(lever);
    run(TICK_RATE * 30);
    let dirt = 0; for (let x = 24; x <= 29; x++) for (let z = 32; z <= 35; z++) if (get(P(x, z)) === BLOCK.DIRT) dirt++;
    assert.ok(dirt > 0 && dirt < 24, `a switched-off quarry monkey dug ${24 - dirt} of 24 blocks`);
    assert.ok(carried(m) === 0 && count(dst.slots, BLOCK.DIRT) === 24 - dirt, 'a switched-off quarry monkey kept its load');
    assert.ok(atHome(m, home), 'the quarry monkey did not go home');
    game.npcs.delete(m.id); clearArea(23, 29, 37, 37);
  }
  // Collector and fisherman: switched off they begin nothing (a pickup, a
  // cast), a wake lets one begin, and a line already out is still seen
  // through.
  {
    const dst = P(30, 36), m = monkey(30, 30, { role: 'collector', dests: [dst], radius: 8 });
    chestAt(dst);
    const drop = game.spawnItem(BLOCK.DIRT, 1, ox + 30.5, Y + 1, oz + 33.5, 0, 0, 0, 0);
    m.off = true; m.wake = false;
    assert.equal(game.monkeys.nextTask(m), null, 'a switched-off collector began a pickup');
    m.wake = true;
    const t = game.monkeys.nextTask(m);
    assert.ok(t?.kind === 'pickup' && t.starts && !m.wake, 'a woken collector did not begin one pickup');
    game.removeItem(drop); game.npcs.delete(m.id);
    const f = monkey(30, 30, { role: 'fisherman', fishSpot: P(30, 33, 0), dests: [dst], sources: [dst] });
    f.gear[0] = { item: ITEM.WOOD_FISHING_ROD, count: 1 };
    const fishing = game.fishing, saved = { castTarget: fishing.castTarget, bobberOf: fishing.bobberOf, monkeyBait: fishing.monkeyBait };
    let bobber = null;
    Object.assign(fishing, { castTarget: () => 'water', bobberOf: () => bobber, monkeyBait: () => true });
    f.off = true; f.wake = false;
    assert.equal(game.monkeys.nextTask(f), null, 'a switched-off fisherman cast again');
    bobber = {};
    assert.equal(game.monkeys.nextTask(f)?.kind, 'fish', 'a switched-off fisherman left its line in the water');
    bobber = null; f.wake = true;
    assert.ok(game.monkeys.nextTask(f)?.starts, 'a woken fisherman did not cast');
    Object.assign(fishing, saved); game.npcs.delete(f.id);
    clearArea(23, 29, 37, 37);
  }
}

// ---- Operator: levers, doors, crops, TNT, buckets ----
{
  const lever = P(5, 30), lamp = P(5, 29), door = P(8, 30), deposit = P(11, 33);
  set(lever, signalBlock('lever', false)); set(lamp, BLOCK.LAMP);
  set(door, doorBlock(0, false, false)); set({ ...door, y: door.y + 1 }, doorBlock(0, false, true));
  set(P(11, 30, 0), BLOCK.FARMLAND); set(P(11, 30), BLOCK.WHEAT + 3);
  const box = chestAt(deposit);
  const m = monkey(7, 32, { role: 'operator', targets: [lever, door, P(11, 30)], deposit });
  assert.ok(run(TICK_RATE * 20, () => on(lamp)), 'the operator did not flip the lever');
  assert.ok(run(TICK_RATE * 20, () => doorState(get(door)).open), 'the operator did not open the door');
  assert.ok(run(TICK_RATE * 30, () => count(box.slots, ITEM.WHEAT) > 0), 'the operator\'s harvest did not reach its deposit');
  // Not on the whitelist: it says so.
  m.gear[0] = { item: ITEM.IRON_SWORD, count: 1 };
  run(TICK_RATE * 3);
  assert.match(m.status, /Can't operate/, `operator with a sword: ${m.status}`);
  // A lighter lights TNT.
  const barrel = P(5, 40);
  set(barrel, BLOCK.EXPLOSIVE_BARREL);
  m.gear[0] = { item: ITEM.LIGHTER, count: 1 };
  game.monkeys.applyConfig(m, { ...m.config, targets: [barrel] });
  assert.ok(run(TICK_RATE * 20, () => get(barrel) === BLOCK.AIR), 'the operator did not light the barrel');
  park(m, 20, 46); m.path = []; m.pathKey = null;
  run(TICK_RATE * 5);
  for (let x = ox; x < ox + 48; x++) for (let z = oz; z < oz + 48; z++) world.setBlock(x, Y, z, BLOCK.STONE);
  // A bucket scoops a source; a full one pours on top of the next target.
  const pool = P(5, 36, 0), dry = P(9, 36, 0);
  set(pool, BLOCK.WATER);
  m.gear[0] = { item: ITEM.EMPTY_BUCKET, count: 1 };
  game.monkeys.applyConfig(m, { ...m.config, targets: [pool, dry] });
  assert.ok(run(TICK_RATE * 20, () => m.gear[0]?.item === ITEM.WATER_BUCKET), 'the operator did not fill its bucket');
  assert.ok(run(TICK_RATE * 20, () => m.gear[0]?.item === ITEM.EMPTY_BUCKET), 'the operator did not pour its bucket');
  game.npcs.delete(m.id);
  clearArea(3, 28, 14, 42);
  for (let x = ox; x < ox + 48; x++) for (let z = oz; z < oz + 48; z++) world.setBlock(x, Y, z, BLOCK.STONE);
}

// ---- Calves: half size, follow, grow (wheat speeds it), no drops, no breeding ----
{
  const herd = new Herd(game.nextId++);
  const mom = new Cow(game.nextId++, herd, ox + 40.5, Y + 1, oz + 20.5), dad = new Cow(game.nextId++, herd, ox + 41.5, Y + 1, oz + 20.5);
  for (const c of [mom, dad]) game.cows.set(c.id, c);
  game.wheatCow(mom); game.wheatCow(dad);
  run(20);
  const calf = [...herd.cows].find((c) => c.baby);
  assert.ok(calf, 'breeding made no calf');
  assert.ok(calf.state.box.height < mom.state.box.height * 0.6, 'the calf is not half size');
  assert.equal(calf.mother, mom, 'the calf has no mother to follow');
  assert.ok(calf.snapshot().baby, 'calves are not marked in snapshots');
  const left = calf.growAt - game.tick;
  game.wheatCow(calf);
  assert.ok(calf.growAt - game.tick < left, 'wheat did not speed up the calf');
  assert.ok(!(calf.loveUntil > game.tick), 'a calf fell in love');
  calf.growAt = game.tick + 2; run(3);
  assert.ok(!calf.baby && calf.state.box.height === mom.state.box.height, 'the calf did not grow up');
  const calf2 = new Cow(game.nextId++, herd, ox + 42.5, Y + 1, oz + 22.5);
  calf2.makeCalf(game.tick, COW_BABY.growSeconds * TICK_RATE, mom); game.cows.set(calf2.id, calf2);
  const items = game.items.size;
  game.hurtCow(calf2, 100, null);
  run(1);
  assert.equal(game.items.size, items, 'a calf dropped something');
  for (const c of [...herd.cows]) game.removeCow(c);
}

// ---- Rancher: breeds up to the herd size, culls the oldest, spares calves ----
{
  // A walled pen, 7x7 inside, three high (cows climb onto chests).
  for (let x = 30; x <= 38; x++) for (let z = 2; z <= 10; z++) if (x === 30 || x === 38 || z === 2 || z === 10)
    for (let y = 1; y <= 3; y++) set(P(x, z, y), BLOCK.STONE);
  const supply = chestAt(P(31, 3)), deposit = chestAt(P(31, 9));
  supply.slots[0] = { item: ITEM.WHEAT, count: 16 };
  const herd = new Herd(game.nextId++), cows = [];
  for (let i = 0; i < 4; i++) {
    const c = new Cow(game.nextId++, herd, ox + 32.5 + i, Y + 1, oz + 5.5);
    c.born = game.tick - 1000 + i * 100; game.cows.set(c.id, c); cows.push(c);
  }
  const penCows = () => [...game.cows.values()].filter((c) => !c.dead && c.state.x > ox + 31 && c.state.x < ox + 38 && c.state.z > oz + 3 && c.state.z < oz + 10);
  const m = monkey(34, 8, { role: 'rancher', cornerA: P(31, 3, 0), cornerB: P(37, 9, 0), supply: P(31, 3), deposit: P(31, 9), herdSize: 5 });
  const bred = run(TICK_RATE * 60, () => penCows().some((c) => c.baby));
  assert.ok(bred, `the rancher did not breed (${m.status})`);
  run(TICK_RATE * 10);
  assert.equal(penCows().filter((c) => c.baby).length, 1, 'the rancher bred past the herd size');
  assert.match(m.status, /size/, `rancher status at size: ${m.status}`);
  assert.equal(count(supply.slots, ITEM.WHEAT) + count(m.inventory.slots, ITEM.WHEAT), 14, 'wheat went missing');
  // Down to two: it culls the two oldest and never the calf.
  game.monkeys.applyConfig(m, { ...m.config, herdSize: 2 });
  m.gear[0] = { item: ITEM.IRON_SWORD, count: 1 };
  const calf = penCows().find((c) => c.baby);
  const culled = run(TICK_RATE * 90, () => penCows().filter((c) => !c.baby).length === 2);
  assert.ok(culled, `the rancher did not cull (${m.status})`);
  assert.ok(cows[0].dead && cows[1].dead && !cows[2].dead && !cows[3].dead, `the rancher did not cull the oldest cows: ${cows.map((c) => c.dead)} ${[...m.failed.keys()]}`);
  assert.ok(!calf.dead, 'the rancher hurt a calf');
  run(TICK_RATE * 20, () => count(deposit.slots, ITEM.BEEF) > 0);
  assert.ok(count(deposit.slots, ITEM.BEEF) >= 2, 'culled beef did not reach the deposit');
  // Rounds: switched off it starts no cull and no new pair, but feeds the
  // partner of a cow already in love.
  const think = () => { let t = null; for (let i = 0; i <= RANCHER.settleThinks; i++) { m.task = null; t = game.monkeys.nextTask(m); } m.task = null; return t; };
  const grown = penCows().filter((c) => !c.baby);
  for (const c of grown) { c.loveUntil = 0; c.breedReadyTick = 0; }
  m.inventory.add(ITEM.WHEAT, 4); m.off = true; m.wake = false;
  game.monkeys.applyConfig(m, { ...m.config, herdSize: 1 }); m.off = true;
  assert.notEqual(think()?.kind, 'cull', 'a switched-off rancher started a cull');
  game.monkeys.applyConfig(m, { ...m.config, herdSize: 10 }); m.off = true;
  assert.notEqual(think()?.kind, 'feed', 'a switched-off rancher started a new pair');
  grown[0].loveUntil = game.tick + 1000;
  const partner = think();
  assert.ok(partner?.kind === 'feed' && !partner.starts, 'a switched-off rancher did not finish its pair');
  m.off = false;
  game.npcs.delete(m.id);
  for (const c of penCows()) game.removeCow(c);
  clearArea(28, 2, 38, 10);
}

// ---- Every container can be ticked (Game.updateContainers ticks them all) ----
for (let id = 0; id < 256; id++) {
  const kind = getBlockDef(id)?.tileEntity, container = kind && createContainer(kind);
  if (container) assert.equal(typeof container.tick, 'function', `${kind} containers have no tick()`);
}

// ---- Blueprints: the workbench saves a box, the item keeps its layout ----
let custom;
{
  const bench = P(4, 14);
  game.placeBuilt(bench.x, bench.y, bench.z, BLOCK.BLUEPRINT_BENCH, host.team);
  const wb = world.tileEntities.get(`${bench.x},${bench.y},${bench.z}`);
  // A little hut to save: 3x3 stone floor, a door, a torch.
  for (let x = 6; x <= 8; x++) for (let z = 14; z <= 16; z++) set(P(x, z), BLOCK.STONE);
  set(P(7, 14, 2), doorBlock(1, true, false)); set(P(7, 14, 3), doorBlock(1, true, true));
  set(P(8, 16, 2), BLOCK.TORCH);
  wb.command(game, bench, 'box', { offset: [2, 0, 0], size: [3, 3, 3] });
  wb.command(game, bench, 'name', '  Little   hut ');
  wb.command(game, bench, 'tip', 'Give it to a Builder.');
  assert.match(wb.command(game, bench, 'save', null, host), /takes/, 'saving was free');
  host.inventory.slots.fill(null);
  for (const { item, count: n } of BLUEPRINT_SAVE_COST) host.inventory.add(item, n);
  assert.match(wb.command(game, bench, 'save', null, host), /Saved/);
  const stack = host.inventory.slots.find((s) => s?.item === ITEM.BLUEPRINT);
  assert.ok(stack?.mods?.[0]?.id === 'blueprint', 'no blueprint item');
  assert.equal(stack.mods[0].name, 'Little hut');
  assert.ok(BLUEPRINT_SAVE_COST.every(({ item }) => !host.inventory.slots.some((s) => s?.item === item)), 'saving cost nothing');
  custom = game.blueprints.idOf(stack);
  const bp = game.blueprints.get(custom);
  assert.deepEqual(bp.size, [3, 3, 3]);
  const cells = decodeCells(bp.blocks);
  assert.equal(cells.filter((id) => id === BLOCK.STONE).length, 9, 'the floor was not saved');
  assert.ok(cells.includes(doorBlock(1, false, false)), 'the door was not saved closed');
  // Through a chest and back: still the same blueprint.
  const c = chestAt(P(4, 18));
  c.insert({ ...stack, mods: stack.mods.map((m) => ({ ...m })) });
  assert.equal(game.blueprints.idOf(c.slots.find(Boolean)), custom, 'a chest lost the blueprint');
  // Turning: four quarter turns come back; facings turn with it.
  for (let x = 0; x < 3; x++) for (let z = 0; z < 2; z++) {
    let p = { x, z }, size = [3, 1, 2];
    for (let r = 0; r < 4; r++) { p = turnCell(size, p.x, 0, p.z, 1, false); size = [size[2], 1, size[0]]; }
    assert.deepEqual([p.x, p.z], [x, z], 'four quarter turns moved a cell');
  }
  assert.equal(turnBlock(doorBlock(0, false, false), 1, false), doorBlock(1, false, false), 'a door did not turn');
  assert.equal(turnBlock(signalBlock('lever', false, 1), 0, true), signalBlock('lever', false, 3), 'a wall lever did not mirror');
  // The library: ready-made blueprints, paid for.
  const lib = [...game.blueprints.library.values()];
  for (const name of ['Turret Wall Segment', 'Watchtower', 'Auto Wheat Farm', 'Cow Ranch Pen', 'Gatehouse', 'Bridge'])
    assert.ok(lib.some((b) => b.name === name && b.tip), `the library has no ${name} with a tip`);
  const gate = lib.find((b) => b.key === 'gatehouse');
  assert.match(wb.command(game, bench, 'craft', 'gatehouse', host), /takes/, 'a library blueprint was free');
  for (const { item, count: n } of gate.cost) host.inventory.add(item, n);
  assert.match(wb.command(game, bench, 'craft', 'gatehouse', host), /Made/);
  assert.ok(host.inventory.slots.some((s) => game.blueprints.idOf(s) === 'premade:gatehouse'), 'no Gatehouse blueprint');
  assert.match(wb.command(game, bench, 'library', null, host), /creative/, 'Save to Library worked outside creative');
  clearArea(4, 14, 8, 18);
}

// ---- Builder: builds from its supply, waits for materials, repairs, clears ----
{
  const bp = game.blueprints.get(custom), place = { x: ox + 14, y: Y + 1, z: oz + 14, rot: 1, mirror: false, confirmed: true };
  const supply = chestAt(P(12, 12));
  supply.slots[0] = { item: BLOCK.STONE, count: 5 }; supply.slots[1] = { item: ITEM.DOOR, count: 2 };
  set(P(15, 15), BLOCK.DIRT);                     // in the way, where the floor goes
  const home = P(9, 21, 0), benchAt = P(10, 12);
  const wb = benchWith(benchAt, custom, place);
  const m = monkey(12, 18, { role: 'builder', supply: P(12, 12), bench: benchAt, home });
  const atHome = () => Math.hypot(m.state.x - home.x - 0.5, m.state.z - home.z - 0.5) <= 1.5;
  // A Blueprint in the builder's own inventory does nothing.
  m.inventory.add(ITEM.BLUEPRINT, 1, game.blueprints.stack(custom).mods);
  const cells = placementCells(bp, place);
  const built = () => cells.filter((c) => c.id && blueprintMatches(get(c), c.id)).length;
  const goal = cells.filter((c) => c.id).length;
  run(TICK_RATE * 60, () => /Waiting for materials/.test(m.status));
  assert.match(m.status, /Waiting for materials|blocked|room/i, `builder short of stone: ${m.status}`);
  // Not building: it waits at home, not by the chest or the site.
  assert.ok(run(TICK_RATE * 20, atHome), `a builder waiting for materials did not go home (${m.status})`);
  // Clear empty space off, no hammer: the dirt stays (blocked).
  assert.equal(get(P(15, 15)), BLOCK.DIRT);
  supply.slots[2] = { item: BLOCK.STONE, count: 10 }; supply.slots[3] = { item: BLOCK.TORCH, count: 1 };
  set(P(15, 15), BLOCK.AIR);
  assert.ok(run(TICK_RATE * 120, () => built() === goal), `the builder built ${built()} of ${goal} (${m.status})`);
  assert.ok(run(TICK_RATE * 20, atHome), `a builder with its build done did not go home (${m.status})`);
  // Bottom up: nothing above the floor before the floor was done is checked by order; repairs:
  const hole = cells.find((c) => c.id === BLOCK.STONE);
  set(hole, BLOCK.AIR);
  assert.ok(run(TICK_RATE * 30, () => get(hole) === BLOCK.STONE), 'the builder did not repair a missing block');
  // Rounds: switched off, it places everything its supply trip brought, and makes no new trip.
  set(P(10, 21), signalBlock('monkeySignal', false)); set(P(11, 21), signalBlock('lever', false));
  supply.slots[5] = { item: BLOCK.STONE, count: 10 };
  // Two holes in one build lot (a supply trip serves one lot; BLUEPRINT.lot
  // columns, world-aligned) and not side by side (so it doesn't stand in one
  // to fill the other), then a third stone cell.
  const stones = cells.filter((c) => c.id === BLOCK.STONE);
  const lotOf = (c) => `${Math.floor(c.x / BLUEPRINT.lot)},${Math.floor(c.z / BLUEPRINT.lot)},${c.y}`;
  const first = stones.flatMap((c) => stones.filter((d) => lotOf(d) === lotOf(c) && Math.abs(d.x - c.x) + Math.abs(d.z - c.z) >= 2)
    .map((d) => [c, d])).at(0);
  assert.ok(first, 'no two stone cells apart in one build lot');
  const holes = [...first, stones.find((c) => !first.includes(c))];
  run(TICK_RATE * 3);
  for (const c of holes.slice(0, 2)) set(c, BLOCK.AIR);
  use(P(11, 21));
  assert.ok(run(TICK_RATE * 30, () => m.count((i) => i === BLOCK.STONE) > 0), `the builder did not fetch for its holes (${m.status})`);
  use(P(11, 21));
  assert.ok(run(TICK_RATE * 30, () => holes.slice(0, 2).every((c) => get(c) === BLOCK.STONE)), `a switched-off builder did not place what it fetched (${m.status})`);
  set(holes[2], BLOCK.AIR);
  run(TICK_RATE * 20);
  assert.equal(get(holes[2]), BLOCK.AIR, 'a switched-off builder made a new supply trip');
  set(P(10, 21), BLOCK.AIR); set(P(11, 21), BLOCK.AIR);
  assert.ok(run(TICK_RATE * 30, () => get(holes[2]) === BLOCK.STONE), 'the builder did not get back to work');
  // Pausing the job at the bench stops it; a new Blueprint takes the confirmation back.
  wb.command(game, benchAt, 'confirm', false, host);
  run(TICK_RATE * 2);
  assert.match(m.status, /Confirm/, `a builder with its bench paused: ${m.status}`);
  // Clear empty space with a hammer: junk inside the box is broken and goes back to the supply.
  const clearBp = { ...bp, clear: true };
  game.blueprints.custom.set('ctest', clearBp);
  const junkAt = cells.find((c) => c.id === BLOCK.AIR) ?? placementCells(clearBp, place).find((c) => c.id === BLOCK.AIR);
  m.inventory.slots.fill(null);
  wb.slots[0] = null;
  assert.ok(wb.insert(game.blueprints.stack('ctest')), 'shift-clicking a Blueprint into the bench failed');
  assert.ok(!wb.job.confirmed, 'a new Blueprint kept the job confirmed');
  assert.equal(wb.command(game, benchAt, 'confirm', true, host), null);
  m.gear[0] = { item: ITEM.IRON_HAMMER, count: 1 };
  set(junkAt, BLOCK.DIRT);
  assert.ok(run(TICK_RATE * 40, () => get(junkAt) === BLOCK.AIR), `the builder did not clear the box (${m.status})`);
  assert.ok(run(TICK_RATE * 30, () => count(supply.slots, BLOCK.DIRT) > 0), 'cleared blocks did not go back to the supply');
  // The screen gets what ghost blocks need.
  const view = game.monkeys.builderView(m);
  assert.ok(view?.blocks && view.size && view.canClear && view.job, 'the builder view lacks the blueprint and job');
  // Saved builders from before benches drop their own placement.
  const old = game.monkeys.parseConfig({ ...defaultMonkeyConfig(), role: 'builder', bench: undefined, build: place });
  assert.ok(old && old.bench === null && !('build' in old), 'an old builder config kept its placement');
  game.npcs.delete(m.id);
  world.tileEntities.delete(`${benchAt.x},${benchAt.y},${benchAt.z}`);
  clearArea(10, 12, 20, 20);
}

// ---- Builders share a job in lots: own supplies, only what the lot needs, hammer clears, repairs ----
{
  clearArea(10, 0, 30, 10);
  // A floor two lots wide (lot-aligned), 8 x 4, all stone.
  const dx = 12 + (((-(ox + 12)) % BLUEPRINT.lot) + BLUEPRINT.lot) % BLUEPRINT.lot, dz = 2 + (((-(oz + 2)) % BLUEPRINT.lot) + BLUEPRINT.lot) % BLUEPRINT.lot;
  const floor = new Uint8Array(8 * 4).fill(BLOCK.STONE);
  const id = game.blueprints.addCustom({ name: 'Floor', tip: '', clear: false, size: [8, 1, 4], blocks: encodeCells(floor) });
  const benchAt = P(dx - 2, dz), place = { x: ox + dx, y: Y + 1, z: oz + dz, rot: 0, mirror: false };
  const wb = benchWith(benchAt, id, place);
  const supplyA = chestAt(P(dx - 2, dz + 6)), supplyB = chestAt(P(dx + 9, dz + 6));
  supplyA.slots[0] = { item: BLOCK.STONE, count: 64 }; supplyB.slots[0] = { item: BLOCK.STONE, count: 64 };
  const a = monkey(dx - 1, dz + 6, { role: 'builder', bench: benchAt, supply: P(dx - 2, dz + 6) });
  const b = monkey(dx + 8, dz + 6, { role: 'builder', bench: benchAt, supply: P(dx + 9, dz + 6) });
  const cells = placementCells(game.blueprints.get(id), place);
  const built = () => cells.filter((c) => get(c) === BLOCK.STONE).length;
  let split = false, mostCarried = 0;
  assert.ok(run(TICK_RATE * 90, () => {
    if (a.claim && b.claim && a.claim.lot !== b.claim.lot) split = true;
    mostCarried = Math.max(mostCarried, a.count((i) => i === BLOCK.STONE), b.count((i) => i === BLOCK.STONE));
    return built() === cells.length;
  }), `two builders built ${built()} of ${cells.length} (${a.status} / ${b.status})`);
  assert.ok(split, 'two builders never worked different lots');
  assert.ok(supplyA.slots[0]?.count < 64 && supplyB.slots[0]?.count < 64, 'a builder did not use its own supply chest');
  assert.ok(mostCarried <= BLUEPRINT.lot * BLUEPRINT.lot, `a supply trip took ${mostCarried} stone for a lot of ${BLUEPRINT.lot * BLUEPRINT.lot}`);
  assert.equal(count(supplyA.slots, BLOCK.STONE) + count(supplyB.slots, BLOCK.STONE) + a.count((i) => i === BLOCK.STONE) + b.count((i) => i === BLOCK.STONE),
    128 - cells.length, 'stone went missing or came from nowhere');
  // Lot repair: a broken block is noticed within the recheck time.
  run(TICK_RATE * 2);
  set(cells[5], BLOCK.AIR);
  assert.ok(run(Math.ceil(TICK_RATE * (BLUEPRINT.recheckSeconds + 15)), () => get(cells[5]) === BLOCK.STONE), 'a broken block of a finished job was not repaired');
  // Clearing: hammerless builders leave the junk to the one with a hammer.
  const clearId = game.blueprints.addCustom({ name: 'Clear floor', tip: '', clear: true, size: [8, 2, 4],
    blocks: encodeCells(Uint8Array.from({ length: 64 }, (_, i) => i < 32 ? BLOCK.STONE : BLOCK.AIR)) });
  wb.slots[0] = game.blueprints.stack(clearId); wb.slotChanged(id);
  assert.equal(wb.command(game, benchAt, 'confirm', true, host), null);
  const junk = [P(dx + 1, dz + 1, 2), P(dx + 6, dz + 2, 2)];
  for (const p of junk) set(p, BLOCK.DIRT);
  run(TICK_RATE * 15);
  assert.ok(junk.every((p) => get(p) === BLOCK.DIRT), 'hammerless builders cleared junk');
  assert.match(`${a.status} ${b.status}`, /hammer|Built/, `hammerless builders' status: ${a.status} / ${b.status}`);
  b.gear[0] = { item: ITEM.IRON_HAMMER, count: 1 };
  assert.ok(run(TICK_RATE * 60, () => junk.every((p) => get(p) === BLOCK.AIR)), `the builder with a hammer did not clear (${b.status})`);
  assert.ok(run(TICK_RATE * 30, () => count(supplyB.slots, BLOCK.DIRT) === 2), 'cleared junk did not go to the clearing builder\'s supply');
  game.npcs.delete(a.id); game.npcs.delete(b.id);
  for (const p of [benchAt, P(dx - 2, dz + 6), P(dx + 9, dz + 6)]) world.tileEntities.delete(`${p.x},${p.y},${p.z}`);
  clearArea(10, 0, 30, 10);
}

// ---- Blueprint editor: saving checks new block types are held; whole-blueprint operations ----
{
  const size = [3, 2, 2], cells = new Uint8Array(12);
  cells[0] = BLOCK.STONE; cells[1] = BLOCK.PLANKS; cells[2] = facedBlock(BLOCK.FURNACE, 1);
  const src = game.blueprints.addCustom({ name: 'Src', tip: '', clear: false, size, blocks: encodeCells(cells) });
  const benchAt = P(30, 30), wb = benchWith(benchAt, src);
  const edit = (c, extra = {}) => wb.command(game, benchAt, 'edit', { source: src, name: 'Edited', tip: 'x', clear: false, size, blocks: encodeCells(c), ...extra }, host);
  const blueprintsHeld = () => host.inventory.slots.filter((s) => s?.item === ITEM.BLUEPRINT).length;
  const wasCreative = host.creative, wasInfinite = host.infiniteItems;
  host.creative = false; host.infiniteItems = false;
  host.inventory.slots.fill(null);
  for (const { item, count } of BLUEPRINT_SAVE_COST) host.inventory.add(item, count * 3);
  // Rearranged (and turned) existing types: accepted, paid, a new id.
  const moved = new Uint8Array(12);
  moved[5] = BLOCK.PLANKS; moved[11] = BLOCK.STONE; moved[7] = facedBlock(BLOCK.FURNACE, 3); moved[8] = BLOCK.STONE;
  const before = game.blueprints.custom.size;
  assert.equal(edit(moved), 'Saved "Edited"', 'rearranging existing block types was refused');
  assert.equal(game.blueprints.custom.size, before + 1, 'an edit made no new blueprint');
  assert.equal(blueprintsHeld(), 1, 'the edited Blueprint was not given');
  assert.equal(game.blueprints.idOf(wb.slots[0]), src, 'the edit changed the Blueprint in the workbench');
  const made = game.blueprints.get(game.blueprints.idOf(host.inventory.slots.find((s) => s?.item === ITEM.BLUEPRINT)));
  assert.deepEqual([...decodeCells(made.blocks)], [...moved], 'the saved blueprint has the wrong cells');
  // A new type the player doesn't hold: refused, nothing paid.
  const glass = moved.slice(); glass[0] = BLOCK.GLASS;
  const paid = host.inventory.slots.reduce((n, s) => n + (s?.count ?? 0), 0);
  assert.match(edit(glass), /hold: glass/i, 'saved a block type the player does not hold');
  assert.equal(host.inventory.slots.reduce((n, s) => n + (s?.count ?? 0), 0), paid, 'a refused edit took the cost');
  host.inventory.add(BLOCK.GLASS, 1);
  assert.equal(edit(glass), 'Saved "Edited"', 'a held new type was refused');
  // Not a blueprint's block (water), empty, or another blueprint's source.
  const lit = moved.slice(); lit[0] = BLOCK.WATER;
  assert.match(edit(lit), /can't hold/i, 'saved a block a blueprint never holds');
  assert.match(edit(new Uint8Array(12)), /empty/i);
  assert.match(edit(moved, { source: 'premade:watchtower' }), /back in the workbench/i, 'an edit borrowed another blueprint\'s blocks');
  // A blank blueprint (no source): every type must be held.
  assert.match(edit(moved, { source: null }), /hold/i, 'a blank blueprint skipped the held check');
  // Creative with infinite items: anything, free.
  host.creative = true; host.infiniteItems = true;
  const gold = moved.slice(); gold[0] = BLOCK.OBSIDIAN;
  assert.equal(edit(gold, { source: null }), 'Saved "Edited"', 'creative infinite items could not save a new type');
  host.creative = wasCreative; host.infiniteItems = wasInfinite;
  // Whole-blueprint operations.
  const t4 = [0, 1, 2, 3].reduce((s) => turned(s.size, s.cells, 1, false), { size, cells: moved });
  assert.deepEqual([...t4.cells], [...moved], 'four quarter turns are not the identity');
  const mm = turned(...Object.values(turned(size, moved, 0, true)), 0, true);
  assert.deepEqual([...mm.cells], [...moved], 'mirroring twice is not the identity');
  assert.deepEqual(turned(size, moved, 1, false).size, [2, 2, 3]);
  const grown = resized(size, moved, [4, 3, 2]), back = resized(grown.size, grown.cells, size);
  assert.deepEqual([...back.cells], [...moved], 'resizing up and back lost blocks');
  const sh = shifted(size, moved, 1, 0, 0);
  assert.equal(sh.cells[cellIndex(size, 2, 1, 1)], moved[cellIndex(size, 1, 1, 1)], 'shift moved the wrong way');
  // Warnings: an unsupported torch, a lone door half, a floating block.
  const wc = new Uint8Array(3 * 3 * 1);
  wc[cellIndex([3, 3, 1], 0, 0, 0)] = BLOCK.STONE; wc[cellIndex([3, 3, 1], 1, 0, 0)] = doorBlock(0, false, false);
  wc[cellIndex([3, 3, 1], 2, 2, 0)] = BLOCK.TORCH;
  assert.deepEqual(blueprintWarnings([3, 3, 1], wc), { unsupported: 1, doorHalves: 1, floating: 1 });
  // Top-down pictures: each column's highest block and its height, made once per id.
  const top = game.blueprints.topView(src);
  const data = decodeCells(top.top);
  assert.deepEqual(top.size, size);
  assert.deepEqual([...data.subarray(0, 6)], [BLOCK.STONE, BLOCK.PLANKS, facedBlock(BLOCK.FURNACE, 1), 0, 0, 0], 'wrong top blocks');
  assert.deepEqual([...data.subarray(6)], [1, 1, 1, 0, 0, 0], 'wrong top heights');
  assert.equal(game.blueprints.topView(src), top, 'a top view was made twice');
  assert.equal(game.blueprints.topView('c999999'), null);
  host.inventory.slots.fill(null);
  world.tileEntities.delete(`${benchAt.x},${benchAt.y},${benchAt.z}`);
  world.setBlock(benchAt.x, benchAt.y, benchAt.z, BLOCK.AIR);
}

// ---- Repeats: copies along the blueprint's own axes, gaps, turned; a far copy built right ----
{
  // jobPlan with repeats equals the same job drawn as one big blueprint.
  const size = [3, 2, 2], cells = Uint8Array.from({ length: 12 }, (_, i) => [BLOCK.STONE, BLOCK.PLANKS, BLOCK.AIR, BLOCK.GLASS][i % 4]);
  const bp = { size, clear: false, blocks: encodeCells(cells) };
  for (const repeat of [{ count: [3, 1, 2], gap: [0, 0, 0] }, { count: [2, 2, 3], gap: [2, 1, 1] }]) {
    const total = repeatSize(bp, repeat), big = new Uint8Array(total[0] * total[1] * total[2]);
    for (let y = 0; y < total[1]; y++) for (let z = 0; z < total[2]; z++) for (let x = 0; x < total[0]; x++) {
      const p = [x, y, z].map((v, i) => v % (size[i] + repeat.gap[i]));
      if (p.every((v, i) => v < size[i])) big[x + total[0] * (z + total[2] * y)] = cells[p[0] + size[0] * (p[2] + size[2] * p[1])];
    }
    for (const rot of [0, 1, 3]) for (const mirror of [false, true]) {
      const place = { x: 3, y: 1, z: -2, rot, mirror }, a = jobPlan(bp, { ...place, repeat }), b = jobPlan({ size: total, clear: false, blocks: encodeCells(big) }, place);
      assert.deepEqual(a.box, b.box, 'a repeated job has the wrong box');
      for (let x = a.box.x0; x <= a.box.x1; x++) for (let y = a.box.y0; y <= a.box.y1; y++) for (let z = a.box.z0; z <= a.box.z1; z++)
        assert.equal(a.want(x, y, z), b.want(x, y, z), `repeat ${JSON.stringify(repeat)} rot ${rot}${mirror ? ' mirrored' : ''}: wrong block at ${x},${y},${z}`);
    }
  }
  // A builder builds a turned, gapped row of copies, the far one included.
  clearArea(10, 0, 30, 12);
  const id = game.blueprints.addCustom({ name: 'Tile', tip: '', clear: false, size: [2, 1, 2], blocks: encodeCells(Uint8Array.from([BLOCK.STONE, BLOCK.PLANKS, BLOCK.GLASS, BLOCK.STONE])) });
  const benchAt = P(10, 1), place = { x: ox + 14, y: Y + 1, z: oz + 2, rot: 1, mirror: true };
  const wb = benchWith(benchAt, id, place);
  assert.equal(wb.command(game, benchAt, 'repeat', { count: [3, 1, 2], gap: [1, 0, 2] }, host), null);
  assert.match(wb.command(game, benchAt, 'repeat', { count: [16, 1, 16], gap: [16, 0, 16] }, host), /big/i, 'a job over the footprint cap was accepted');
  assert.equal(wb.command(game, benchAt, 'confirm', true, host), null);
  const supply = chestAt(P(11, 9));
  supply.slots[0] = { item: BLOCK.STONE, count: 32 }; supply.slots[1] = { item: BLOCK.PLANKS, count: 32 }; supply.slots[2] = { item: BLOCK.GLASS, count: 32 };
  const m = monkey(12, 9, { role: 'builder', bench: benchAt, supply: P(11, 9) });
  const plan = jobPlan(game.blueprints.get(id), wb.job), wanted = [];
  for (let x = plan.box.x0; x <= plan.box.x1; x++) for (let z = plan.box.z0; z <= plan.box.z1; z++) { const w = plan.want(x, Y + 1, z); if (w !== null) wanted.push({ x, y: Y + 1, z, id: w }); }
  assert.equal(wanted.length, 24, 'six copies of a 2x2 tile are 24 blocks');
  const done = () => wanted.filter((c) => get(c) === c.id).length;
  assert.ok(run(TICK_RATE * 120, () => done() === wanted.length), `repeated job built ${done()} of ${wanted.length} (${m.status})`);
  // Nothing in the gaps.
  for (let x = plan.box.x0; x <= plan.box.x1; x++) for (let z = plan.box.z0; z <= plan.box.z1; z++)
    if (plan.want(x, Y + 1, z) === null) assert.equal(get({ x, y: Y + 1, z }), BLOCK.AIR, 'a builder built in a gap');
  game.npcs.delete(m.id);
  for (const p of [benchAt, P(11, 9)]) world.tileEntities.delete(`${p.x},${p.y},${p.z}`);
  clearArea(10, 0, 30, 12);
}

// ---- Blueprint Workbench: team lock, job range, never another team's island or keep ----
{
  const at = P(4, 30), key = `${at.x},${at.y},${at.z}`;
  const wb = benchWith(at, custom, null);
  assert.equal(wb.team, host.team, 'a placed bench has no team');
  // Job range: the job's nearest column within BLUEPRINT.jobRange.
  assert.match(wb.command(game, at, 'job', { x: at.x + BLUEPRINT.jobRange + 2, y: at.y, z: at.z }, host), /far/i, 'a job out of range was accepted');
  assert.equal(wb.command(game, at, 'job', { x: at.x + BLUEPRINT.jobRange - 1, y: at.y, z: at.z }, host), null, 'a job in range was refused');
  assert.equal(wb.command(game, at, 'job', { x: at.x + 2, y: at.y, z: at.z }, host), null);
  // Team lock: another team can't open it or use its controls.
  park(enemy, 4, 32);
  game.openContainer(enemy, at);
  assert.notEqual(enemy.viewing, key, 'another team opened the bench');
  enemy.viewing = key;
  game.machineAction(enemy, { action: 'cancel' });
  assert.ok(wb.job, 'another team removed the bench\'s job');
  enemy.viewing = null; park(enemy, 46, 46);
  // A bench by the enemy keep: no job on it, no copying it.
  const keep = world.keeps[game.occupiedTeams.indexOf(enemy.team)];
  const y = keep.floorY + 1, near = { x: keep.cx + 30, y, z: keep.cz };
  game.placeBuilt(near.x, near.y, near.z, BLOCK.BLUEPRINT_BENCH, host.team);
  const far = world.tileEntities.get(`${near.x},${near.y},${near.z}`);
  far.slots[0] = game.blueprints.stack(custom);
  assert.equal(far.command(game, near, 'job', { x: keep.cx, y, z: keep.cz }, host), ENEMY_GROUND, 'a job on the enemy keep was accepted');
  far.command(game, near, 'box', { offset: [-30, 0, -1], size: [3, 3, 3] });
  host.inventory.slots.fill(null);
  for (const { item, count: n } of BLUEPRINT_SAVE_COST) host.inventory.add(item, n);
  assert.equal(far.command(game, near, 'save', null, host), ENEMY_GROUND, 'the enemy keep was copied');
  // Remote placement (the Build tab's Place, picked out in the world).
  park(host, 4, 40);
  game.machineAction(host, { action: 'job', at, value: { x: at.x + 6, y: at.y, z: at.z + 2, rot: 1 } });
  assert.ok(wb.job.x === at.x + 6 && wb.job.rot === 1 && !wb.job.confirmed, 'a remote placement was not taken');
  park(host, 2, 46);
  world.tileEntities.delete(`${near.x},${near.y},${near.z}`); world.setBlock(near.x, near.y, near.z, BLOCK.AIR);
  world.tileEntities.delete(key); set(at, BLOCK.AIR);
}

// ---- Quarry lots: two monkeys share one pit, layer by layer; a strong tool takes what a weak one can't ----
{
  const x0 = 30, z0 = 30, x1 = 37, z1 = 37, top = 2, ores = [P(31, 31, 2), P(35, 33, 2), P(33, 36, 1)];
  for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) for (let y = 1; y <= top; y++) set(P(x, z, y), BLOCK.DIRT);
  for (const p of ores) set(p, BLOCK.IRON_ORE);
  const weakBox = chestAt(P(28, 33)), strongBox = chestAt(P(39, 33));
  const area = { cornerA: P(x0, z0, top), cornerB: P(x1, z1, top), quarry: { ...defaultMonkeyConfig().quarry, depth: 2, returnAt: 8 }, collect: true };
  const weak = monkey(28, 31, { role: 'quarry', ...area, dests: [P(28, 33)] });
  const strong = monkey(39, 31, { role: 'quarry', ...area, dests: [P(39, 33)] });
  weak.gear[0] = { item: ITEM.WOOD_HAMMER, count: 1 }; strong.gear[0] = { item: ITEM.IRON_HAMMER, count: 1 };
  // Watch every block the pit loses: a bottom block may only go once the
  // lot above it (world-aligned 4x4) is dug out.
  const size = MONKEY_WORK.quarryLot.size, lotOf = (v) => Math.floor(v / size);
  const set0 = world.setBlock.bind(world); let early = null, both = false;
  world.setBlock = (x, y, z, id) => {
    if (id === BLOCK.AIR && y === Y + 1 && x >= ox + x0 && x <= ox + x1 && z >= oz + z0 && z <= oz + z1) {
      for (let ax = ox + x0; ax <= ox + x1; ax++) for (let az = oz + z0; az <= oz + z1; az++)
        if (lotOf(ax) === lotOf(x) && lotOf(az) === lotOf(z) && world.getBlock(ax, Y + 2, az) !== BLOCK.AIR) early ??= `${x},${z} under ${ax},${az}`;
    }
    return set0(x, y, z, id);
  };
  const left = () => { let n = 0; for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) for (let y = 1; y <= top; y++) if (get(P(x, z, y)) !== BLOCK.AIR) n++; return n; };
  const claimsNow = () => [...(game.monkeys.lots.tables.get(host.team)?.entries() ?? [])].filter(([, e]) => e.claims.size).map(([k]) => k);
  const done = run(TICK_RATE * 400, () => {
    if (claimsNow().length >= 2 && weak.task?.lot && strong.task?.lot && weak.task.lot !== strong.task.lot) both = true;
    return left() === 0 && !game.monkeys.carried(weak) && !game.monkeys.carried(strong);
  });
  world.setBlock = set0;
  assert.ok(done, `two quarry monkeys did not clear their pit (${left()} left; ${weak.status} / ${strong.status})`);
  assert.equal(early, null, `a bottom block was dug before the lot above it was clear: ${early}`);
  assert.ok(both, 'the two quarry monkeys never dug separate lots at once');
  const dirtOf = (c) => count(c.slots, BLOCK.DIRT), otherOf = (c) => c.slots.reduce((n, s) => n + (s && s.item !== BLOCK.DIRT ? s.count : 0), 0);
  assert.equal(otherOf(weakBox), 0, 'the weak monkey broke ore its tool can\'t break');
  assert.ok(otherOf(strongBox) >= ores.length, 'the strong monkey did not take the ore');
  assert.ok(dirtOf(weakBox) >= 30 && dirtOf(strongBox) >= 30, `the pit was not shared: ${dirtOf(weakBox)} / ${dirtOf(strongBox)} dirt`);
  assert.equal(dirtOf(weakBox) + dirtOf(strongBox), 128 - ores.length, 'dirt went missing or was dug twice');
  // Never under another monkey; claims end with a role change or death.
  set(P(33, 33, 1), BLOCK.DIRT); park(strong, 33, 33); strong.state.y = Y + 2;
  assert.ok(!game.monkeys.safeToDig(weak, P(33, 33, 1)), 'a quarry monkey may dig the block another stands on');
  run(1);
  assert.ok(!game.monkeys.safeToDig(weak, P(33, 33, 6)), 'a quarry monkey may dig over another\'s head');
  assert.ok(game.monkeys.safeToDig(strong, P(33, 33, 1)), 'its own block counted as another monkey\'s');
  park(strong, 39, 31); run(1);
  for (const m of [weak, strong]) { m.task = null; m.idleUntil = 0; m.quarry.wrapAt = 0; for (const l of m.quarry.lots) l.clearUntil = 0; }
  game.monkeys.nextTask(weak);
  assert.ok(weak.claim, `no claim on a lot with work in it (${weak.status})`);
  game.monkeys.applyConfig(weak, { ...weak.config, role: 'idle' });
  assert.equal(claimsNow().length, 0, 'a role change kept the lot claimed');
  game.monkeys.applyConfig(weak, { ...weak.config, role: 'quarry' });
  game.monkeys.nextTask(weak); game.monkeys.died(weak);
  assert.equal(claimsNow().length, 0, 'a dead monkey kept its lot claimed');
  // One world-aligned lot, two layers: the layer below opens only once the
  // lot above holds nothing any of the crew can break, and a claim keeps
  // the other monkey off the cells it reserved (until the tool changes).
  game.monkeys.applyConfig(weak, { ...weak.config }); game.npcs.set(weak.id, weak); weak.dead = false;
  weak.gear[0] = { item: ITEM.WOOD_HAMMER, count: 1 }; strong.gear[0] = { item: ITEM.IRON_HAMMER, count: 1 };
  const align = (o) => 30 + ((-(o + 30)) % size + size) % size, lx = align(ox), lz = align(oz);
  for (let x = lx; x < lx + size; x++) for (let z = lz; z < lz + size; z++) { set(P(x, z, 1), BLOCK.DIRT); set(P(x, z, 2), BLOCK.AIR); }
  set(P(lx, lz, 2), BLOCK.IRON_ORE);
  const lot = { cornerA: P(lx, lz, 2), cornerB: P(lx + size - 1, lz + size - 1, 2), quarry: { ...area.quarry, depth: 2 } };
  for (const m of [weak, strong]) game.monkeys.applyConfig(m, { ...m.config, ...lot });
  const pick = (m) => { m.task = null; m.quarry.wrapAt = 0; m.failed.clear(); const t = game.monkeys.nextTask(m); game.monkeys.dropTask(m, true); return t; };
  assert.equal(pick(weak)?.kind === 'break' ? pick(weak).at.y : null, null, 'the layer below opened while the strong monkey could still dig the ore above');
  strong.gear[0] = null;
  assert.equal(pick(weak)?.at.y, Y + 1, 'the layer below stayed shut though no one could break what was left above');
  set(P(lx, lz, 2), BLOCK.AIR);
  for (let x = lx; x < lx + size; x++) for (let z = lz; z < lz + size; z++) set(P(x, z, 2), BLOCK.DIRT);
  strong.gear[0] = { item: ITEM.IRON_HAMMER, count: 1 };
  game.monkeys.releaseClaim(weak);
  for (const m of [weak, strong]) for (const l of m.quarry.lots) l.clearUntil = 0;
  assert.equal(pick(strong)?.at.y, Y + 2, 'the strong monkey did not take the top layer');
  assert.equal(pick(weak), null, 'a monkey took cells another had claimed');
  strong.gear[0] = { item: ITEM.STONE_HAMMER, count: 1 };
  assert.equal(pick(weak)?.at.y, Y + 2, 'a claim outlived its monkey\'s tool change');
  game.npcs.delete(weak.id); game.npcs.delete(strong.id);
  clearArea(27, 29, 40, 38);
}

// ---- Saves: signal settings, blueprints, calves, new monkey settings ----
{
  const clock = P(2, 6), lamp = P(3, 6);
  set(clock, signalBlock('clock', false)); set(lamp, BLOCK.LAMP); run(1);
  use(clock); use(clock);
  const period = game.signals.comps.get(`${clock.x},${clock.y},${clock.z}`).period;
  const herd = new Herd(game.nextId++), calf = new Cow(game.nextId++, herd, ox + 40.5, Y + 1, oz + 30.5);
  const mom = new Cow(game.nextId++, herd, ox + 41.5, Y + 1, oz + 30.5);
  calf.makeCalf(game.tick, 1000, mom); game.cows.set(calf.id, calf); game.cows.set(mom.id, mom);
  const op = monkey(20, 30, { role: 'operator', targets: [clock], herdSize: 7, bench: P(22, 40) });
  benchWith(P(22, 40), custom, { x: ox + 24, y: Y + 1, z: oz + 40, rot: 2, mirror: true });
  const a = P(20, 40);
  game.placeBuilt(a.x, a.y, a.z, BLOCK.STEAM_ASSEMBLER, host.team);
  world.tileEntities.get(`${a.x},${a.y},${a.z}`).command(game, a, 'recipe', 'planks');
  game.matchId = 'automation-check-tmp';
  const log2 = console.log; console.log = () => {};
  const file = writeSave(game);
  const next = new Game(); next.worldSize = 'small'; next.hostId = 1; next.nextId = 3; members(next);
  next.startMatch(next.members.get(1), { save: path.basename(file) });
  console.log = log2;
  fs.unlinkSync(file);
  assert.equal(next.signals.comps.get(`${clock.x},${clock.y},${clock.z}`)?.period, period, 'a clock\'s period was not saved');
  assert.ok(next.blueprints.get(custom)?.name === 'Little hut', 'a saved blueprint was lost');
  const calves = [...next.cows.values()].filter((c) => c.baby);
  assert.equal(calves.length, 1, 'the calf was not saved');
  assert.ok(calves[0].mother && !calves[0].mother.baby, 'a loaded calf has no mother');
  const op2 = [...next.npcs.values()].find((n) => n instanceof WorkMonkey && n.config.role === 'operator');
  assert.ok(op2 && op2.config.targets.length === 1 && op2.config.herdSize === 7 && op2.config.bench?.x === ox + 22, 'monkey settings were not saved');
  const bench2 = next.world.tileEntities.get(`${ox + 22},${Y + 1},${oz + 40}`);
  assert.ok(bench2?.job?.rot === 2 && bench2.job.confirmed && next.blueprints.idOf(bench2.slots[0]) === custom && bench2.team === host.team,
    'the bench\'s Blueprint, job or team was not saved');
  assert.equal(next.world.tileEntities.get(`${a.x},${a.y},${a.z}`)?.recipe, 'planks', 'the assembler\'s recipe was not saved');
  assert.ok(fs.existsSync(SAVE_DIR));
}

console.log('OK: wire (32-block range, gates restart it, two inputs on one line, same tick, cuts, no relays), doors (both halves, doorway, reinforced teams), TNT, powered blocks (through a wall, gates, team, no relay or fresh range, glass/chests/furnaces/leaves, plates, support removal), gates (AND, OR, XOR, NOT, '
  + 'one tick late, delay keeping pulse length, latch, extender hold, retrigger, setting and save, looped NOT), button, pressure plate, day sensor, clock, builders sharing a job in lots (own supplies, one lot of materials a trip, hammerless builders leaving the clearing, lot repair), blueprint editor saves (rearranged types kept, new types must be held, creative infinite, source check, operations, warnings, top views), repeats (gap 0 and gaps, turned and mirrored, a far copy built, footprint cap), Blueprint Workbench (team lock, job range, never an enemy island or keep, remote placement, saved job), Steam Assembler (chests, output side, steam, no signals; a furnace feeding it, two chained, output side never an input, buffer into a furnace\'s ports, buffer dropped), '
  + 'Monkey Signal (sitting at home, guards still defend, rounds: courier load and one-pulse round, operator lap, farmer ripe crops, lumberjack tree, quarry batch, collector, fisherman line, rancher pair, builder trip), Operator (lever, door, harvest to deposit, whitelist, lighter, buckets), calves, '
  + 'Rancher (breeds to size, culls the oldest, spares calves), blueprints (saving, cost, chests, turning, library), Builder (materials, waiting at home, '
  + 'repairs, one per placement, clearing), saves');
process.exit(0);
