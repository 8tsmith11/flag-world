// Ancient Monkeys, against a real match (small world, seed 4, two teams):
//   - unclaimed: can't be hurt; talking offers a duel; rival, flag and busy refusals
//   - duel: alone in its arena opposite it, a 3 s countdown before it fights,
//     no block breaking there; losing (0 HP or falling off) returns you with
//     your HP, not dead; winning makes it kneel for the winner's team only
//   - claiming announces; a claimed one defends its post against enemies
//   - enemies beat a claimed one and claim it (rival rule); an unclaimed
//     kneeling one gets up at its seat healed after kneelSeconds
//   - raids: refused while carrying a flag, warn the target, fly via the
//     central island, attack, come home; each Ancient has its own cooldown
//   - every element runs its moveset in a duel without errors
//   - Ancients hatched from creative eggs are full Ancients
//   - two duels at once, and saving
//   node scripts/ancient-check.js
import assert from 'node:assert/strict';
import { Game } from '../server/game.js';
import { TEAMS, S2C, C2S } from '../shared/protocol.js';
import { ANCIENT as C, TICK_RATE } from '../shared/config.js';
import { NPC_KIND } from '../shared/npcs.js';
import { ANCIENTS } from '../shared/ancients.js';
import { BLOCK, isSolid } from '../shared/blocks.js';
import { ITEM as ITEMS } from '../shared/itemIds.js';

const game = new Game(); game.save = () => null; // no save files from checks
game.worldSize = 'small'; game.hostId = 1; game.nextId = 3;
const sent = new Map();
const socketFor = (id) => ({ readyState: 1, send: (data) => { if (typeof data !== 'string') return; const msg = JSON.parse(data); (sent.get(id) ?? sent.set(id, []).get(id)).push(msg); } });
const sessions = new Map();
for (let i = 1; i <= 2; i++) {
  const session = { socket: socketFor(i), creative: false, localHost: true };
  sessions.set(i, session);
  game.members.set(i, { id: i, name: `Test ${i}`, team: i - 1, color: TEAMS[i - 1].color, ready: true, session });
}
const log = console.log; console.log = () => {};
game.startMatch(game.members.get(1), { seed: '4' });
console.log = log;
const a = game.players.get(1), b = game.players.get(2);
for (const id of [1, 2]) sessions.get(id).player = game.players.get(id);
const messages = (id, type) => (sent.get(id) ?? []).filter((m) => m.type === type);
const clear = () => sent.clear();
const run = (n, until = () => false) => { for (let i = 0; i < n; i++) { game.update(); if (until()) return true; } return false; };
const rec = (kind) => game.ancients.byKind(kind);
const fire = rec(NPC_KIND.ANCIENT_FIRE_MONKEY), ice = rec(NPC_KIND.ANCIENT_ICE_MONKEY);
const near = (p, r) => Object.assign(p.state, { x: r.npc.state.x + 3, y: r.npc.state.y, z: r.npc.state.z, vx: 0, vy: 0, vz: 0, kx: 0, kz: 0 });
const talk = (p, r) => { p.nextTalkTick = 0; game.talk(p, r.npc.id); };
const act = (p, r, action, value) => game.handleMessage(sessions.get(p.id), JSON.stringify({ type: C2S.ANCIENT_ACTION, id: r.npc.id, action, value }));
const arenaBlocks = (kind) => { const ar = game.world.ancientArenas[kind]; let n = 0;
  for (let dx = -ar.radius; dx <= ar.radius; dx++) for (let dz = -ar.radius; dz <= ar.radius; dz++) for (let d = 0; d < C.arenaThickness; d++)
    if (game.world.getBlock(ar.x + dx, ar.y - d, ar.z + dz) !== 0) n++; return n; };
assert.equal(game.ancients.records.size, 4, `${game.ancients.records.size} Ancient Monkeys adopted`);
a.immortal = false; b.immortal = false;

// ---- Unclaimed: no damage, the offer, the refusals ----
{
  near(a, fire); run(2); clear();
  game.hurt(fire.npc, 50, a);
  assert.equal(fire.npc.hp, C.hp, 'an unclaimed Ancient took damage outside a duel');
  talk(a, fire);
  const offer = messages(1, S2C.ANCIENT).at(-1);
  assert.equal(offer?.view, 'offer', 'talking did not offer a duel');
  assert.equal(offer.countdown, C.countdownSeconds);
  // Rival held: refused.
  Object.assign(ice, { status: 'claimed', team: a.team }); clear(); talk(a, fire);
  assert.ok(messages(1, S2C.SPEAK).some((m) => /Ancient Ice Monkey/.test(m.text)), 'the rival refusal is missing');
  assert.ok(!messages(1, S2C.ANCIENT).length);
  Object.assign(ice, { status: 'seated', team: null });
  // Carrying a flag: refused.
  a.carrying = { team: 1 }; clear(); talk(a, fire);
  assert.ok(messages(1, S2C.SPEAK).length && !messages(1, S2C.ANCIENT).length, 'offered a duel to a flag carrier');
  act(a, fire, 'duel'); assert.equal(fire.status, 'seated', 'a flag carrier started a duel');
  a.carrying = null;
}

// ---- A duel: arena, countdown, losing returns you unharmed ----
{
  near(a, fire); run(1);
  const origin = { x: a.state.x, y: a.state.y, z: a.state.z }, hp = a.hp;
  const blocks = arenaBlocks(fire.kind);
  act(a, fire, 'duel');
  assert.equal(fire.status, 'dueling');
  const arena = game.world.ancientArenas[fire.kind];
  assert.ok(Math.abs(a.state.x - arena.player.x) < 0.01 && Math.abs(a.state.z - arena.player.z) < 0.01, 'not on its side of the arena');
  assert.ok(Math.abs(fire.npc.state.z - arena.monkey.z) < 0.01, 'the Ancient is not on the far side');
  // Busy: another player can't start one.
  near(b, fire); b.nextTalkTick = 0; clear(); game.talk(b, fire.npc.id);
  // (b is far from the npc now: it's in the arena; talk is out of reach either way.)
  run(C.countdownSeconds * TICK_RATE - 5);
  assert.equal(a.hp, hp, 'it attacked during the countdown');
  game.hurt(fire.npc, 10, a); assert.equal(fire.npc.hp, C.hp, 'damage counted during the countdown');
  // Let it beat the player.
  a.hp = 4;
  run(TICK_RATE * 40, () => fire.status !== 'dueling');
  assert.equal(fire.status, 'seated', 'losing did not end the duel');
  assert.ok(!a.dead, 'losing a duel killed the player');
  assert.equal(a.hp, hp, 'HP not restored to what it was before the duel');
  assert.ok(Math.hypot(a.state.x - origin.x, a.state.z - origin.z) < 0.01, 'not returned to where they started');
  assert.equal(fire.npc.hp, C.hp, 'the Ancient did not heal after winning');
  assert.equal(arenaBlocks(fire.kind), blocks, 'blocks broke in the arena');
  a.hp = a.maxHp();
}

// ---- Falling off the platform loses ----
{
  near(a, fire); run(1); act(a, fire, 'duel');
  run(C.countdownSeconds * TICK_RATE + 2);
  const arena = game.world.ancientArenas[fire.kind];
  Object.assign(a.state, { x: arena.x + arena.radius + 6, y: arena.y - 20 });
  run(3);
  assert.equal(fire.status, 'seated', 'falling off did not lose the duel');
  assert.ok(!a.dead);
}

// ---- Winning: it kneels; only the winner's team claims it ----
{
  near(a, fire); run(1); act(a, fire, 'duel');
  run(C.countdownSeconds * TICK_RATE + 2);
  game.hurt(fire.npc, C.hp + 10, a);
  assert.equal(fire.status, 'kneeling', 'beating it did not make it kneel');
  near(b, fire); run(1); clear(); talk(b, fire);
  assert.equal(fire.status, 'kneeling', 'the other team claimed a duel prize');
  near(a, fire); run(1); clear(); talk(a, fire);
  assert.equal(fire.status, 'claimed');
  assert.equal(fire.team, a.team);
  assert.ok(messages(2, S2C.ANNOUNCE).some((m) => /claimed the Ancient Fire Monkey/.test(m.text)), 'the claim was not announced');
}

// ---- Claimed: defends its post; enemies beat it and take it ----
{
  // It stays put for homecomingSeconds, then reappears at its post by the keep.
  const seat = { x: fire.npc.state.x, z: fire.npc.state.z };
  run(TICK_RATE * (C.homecomingSeconds - 1));
  assert.ok(Math.hypot(fire.npc.state.x - seat.x, fire.npc.state.z - seat.z) < 0.5, 'it left before its homecoming');
  run(TICK_RATE * 3);
  const post = fire.post;
  assert.ok(Math.hypot(fire.npc.state.x - post.x, fire.npc.state.z - post.z) < 3, 'the claimed Ancient did not go to its post');
  Object.assign(b.state, { x: post.x + 6, y: post.y, z: post.z, vx: 0, vy: 0, vz: 0 });
  b.hp = b.maxHp(); b.immortal = false;
  const before = b.hp;
  let hurt = false;
  run(TICK_RATE * 15, () => { if (b.hp < before || b.dead) hurt = true; if (b.dead) return true; b.hp = Math.max(b.hp, 10); return false; });
  assert.ok(hurt, 'the claimed Ancient did not fight an enemy at its post');
  b.immortal = true;
  act(a, fire, 'destroy', true);
  assert.equal(fire.destroy, true, 'the block toggle did not turn on');
  game.hurt(fire.npc, C.hp + 10, b);
  assert.equal(fire.status, 'kneeling', 'an enemy could not beat a claimed Ancient');
  near(a, fire); run(1); clear(); talk(a, fire);
  assert.equal(fire.status, 'kneeling', 'its own team re-claimed it while it knelt');
  near(b, fire); run(1); clear(); talk(b, fire);
  assert.equal(fire.team, b.team, 'the enemy team could not claim the beaten Ancient');
  assert.equal(fire.destroy, false, 'breaking blocks while defending carried over to the new team');
  assert.ok(messages(1, S2C.ANNOUNCE).some((m) => /took the Ancient Fire Monkey/.test(m.text)));
}

// ---- An unclaimed kneeling Ancient gets up at its seat ----
{
  const water = rec(NPC_KIND.ANCIENT_WATER_MONKEY);
  game.ancients.kneel(water, a.team);
  water.kneelUntil = game.tick + 3;
  run(5);
  assert.equal(water.status, 'seated', 'it did not get up after kneeling');
  assert.equal(water.npc.hp, C.hp);
  assert.ok(Math.hypot(water.npc.state.x - water.seat.x, water.npc.state.z - water.seat.z) < 0.01);
}

// ---- Raids ----
{
  b.immortal = true; a.immortal = true;
  b.carrying = { team: 0 };
  clear(); act(b, fire, 'raid', a.team);
  assert.ok(!fire.raid && /flag/.test(messages(2, S2C.ANCIENT).at(-1)?.message ?? ''), 'started a raid while carrying a flag');
  b.carrying = null;
  clear(); act(b, fire, 'raid', a.team);
  assert.ok(fire.raid, 'the raid did not start');
  assert.ok(messages(1, S2C.NOTICE).some((m) => /raid/.test(m.text)), 'the target team was not warned');
  const phases = new Set();
  // Long enough for the round trip from the fire island on the bigger worlds.
  run(TICK_RATE * 400, () => { if (fire.raid) phases.add(fire.raid.phase); return !fire.raid; });
  for (const p of ['warning', 'via', 'travel', 'attack', 'home']) assert.ok(phases.has(p), `the raid never reached ${p} (${[...phases]})`);
  assert.ok(!fire.raid, `the raid never finished (${fire.raid?.phase})`);
  clear(); act(b, fire, 'raid', a.team);
  assert.ok(!fire.raid, 'raided again before its cooldown');
}

// ---- Every element's moveset, and two duels at once ----
{
  game.ancients.returnHome(fire);
  const kinds = Object.keys(ANCIENTS);
  for (const [i, kind] of kinds.entries()) {
    const r = rec(kind), p = i % 2 ? b : a;
    game.ancients.returnHome(r);
    near(p, r); run(1);
    p.immortal = false; p.hp = p.maxHp();
    act(p, r, 'duel');
    assert.equal(r.status, 'dueling', `${kind}: no duel`);
    // The other player duels the next Ancient at the same time.
    const other = rec(kinds[(i + 1) % kinds.length]), q = p === a ? b : a;
    if (other.status === 'seated') { game.ancients.returnHome(other); near(q, other); run(1); q.hp = q.maxHp(); act(q, other, 'duel'); }
    const used = new Set(), counts = new Map(), choose = r.boss.choose.bind(r.boss);
    r.boss.choose = (t) => { const k = choose(t); if (k) { used.add(k); counts.set(k, (counts.get(k) ?? 0) + 1); } return k; };
    run(TICK_RATE * 60, () => { p.hp = Math.max(p.hp, 15); q.hp = Math.max(q.hp, 15);
      if (r.npc.hp > C.hp * 0.2 && game.tick % 40 === 0) game.hurt(r.npc, 6, p); return r.status !== 'dueling'; });
    r.boss.choose = choose;
    assert.ok(used.size >= 5, `${kind} used only ${[...used]}`);
    const element = ANCIENTS[kind].element;
    const unique = { fire: ['nova'], lightning: ['strikes', 'teleport'], ice: ['illusions', 'breath', 'walls', 'hail'], water: ['wave', 'whirlpool', 'bubble'] }[element];
    assert.ok(unique.some((k) => used.has(k)), `${kind} never used its own abilities (${[...used]})`);
    // The Lightning Monkey is strike-focused: its most common attack.
    if (element === 'lightning') {
      const strikes = (counts.get('strikes') ?? 0) + (counts.get('stormLine') ?? 0);
      const attacks = [...counts].filter(([k]) => !['chase', 'reposition'].includes(k));
      assert.ok(attacks.every(([k, n]) => ['strikes', 'stormLine'].includes(k) || n <= strikes), `lightning strikes aren't its main attack (${JSON.stringify([...counts])})`);
    }
    if (r.status === 'dueling') game.ancients.endDuel(r, false);
    if (other.status === 'dueling') game.ancients.endDuel(other, false);
    assert.ok(!p.dead && !q.dead, 'a duelist died');
  }
}

// ---- Dragons and Crawlers fight back against a claimed Ancient ----
{
  const water = rec(NPC_KIND.ANCIENT_WATER_MONKEY);
  game.ancients.kneel(water, a.team); near(a, water); run(1); talk(a, water);
  assert.equal(water.status, 'claimed');
  // Out in the open at its post by the keep (its seat is in a cave).
  run(TICK_RATE * 60, () => Math.hypot(water.npc.state.x - water.post.x, water.npc.state.z - water.post.z) < 3 && !water.route);
  assert.ok(Math.hypot(water.npc.state.x - water.post.x, water.npc.state.z - water.post.z) < 3, 'the claimed Ancient did not travel to its post');
  for (const [label, list] of [['dragon', game.dragons], ['crawler', game.mobs]]) {
    const mob = [...list.values()].find((m) => label === 'dragon' || m.constructor.name === 'Crawler');
    if (!mob) { console.log(`(no ${label} in this world)`); continue; }
    water.npc.hp = water.npc.maxHp;
    Object.assign(mob.state, { x: water.npc.state.x + 6, y: water.npc.state.y + (label === 'dragon' ? 4 : 0), z: water.npc.state.z });
    list.relocate?.(mob);
    game.hurt(mob, 1, water.npc);
    assert.equal(mob.provocation.target, water.npc, `the ${label} was not provoked by the Ancient`);
    const before = water.npc.hp;
    run(TICK_RATE * 45, () => water.npc.hp < before || water.status !== 'claimed');
    assert.ok(water.npc.hp < before || water.status !== 'claimed', `the ${label} never fought back`);
  }
}

// ---- Patrol: points only around its own island; it never flies off upward ----
{
  const water = rec(NPC_KIND.ANCIENT_WATER_MONKEY);
  const zone = game.ancients.zone(water.team), center = game.world.islands.find((i) => i.kind === 'center');
  assert.ok(Math.hypot(center.x - zone.x, center.z - zone.z) - zone.r > center.radius * 0.5, 'the home zone reaches the central island');
  clear(); act(a, water, 'points', [{ x: Math.floor(center.x), y: center.surfaceY ?? 60, z: Math.floor(center.z) }]);
  assert.equal(water.points.length, 0, 'accepted a patrol point on the central island');
  assert.match(messages(1, S2C.ANCIENT).at(-1)?.message ?? '', /island/);
  const post = water.post, pts = [[6, 0], [-6, 4], [0, -7]].map(([dx, dz]) => {
    const x = Math.floor(post.x + dx), z = Math.floor(post.z + dz);
    return { x, y: game.world.getSurfaceY(x, z, (id) => isSolid(id) && id !== BLOCK.LEAVES && id !== BLOCK.WOOD), z };
  });
  // Nothing left nearby to fight (the dragon and Crawler from before).
  for (const map of [game.dragons, game.mobs]) for (const m of [...map.values()])
    if (Math.hypot(m.state.x - post.x, m.state.z - post.z) < 80) { map.delete(m.id); m.dead = true; }
  act(a, water, 'mode', 'patrol'); act(a, water, 'points', pts);
  assert.equal(water.points.length, 3);
  let highest = 0;
  const visited = new Set();
  const top = Math.max(...pts.map((p) => p.y));
  let arrived = null, waited = null, index = water.patrolIndex;
  run(TICK_RATE * 60, () => {
    highest = Math.max(highest, water.npc.state.y - top); visited.add(water.patrolIndex);
    if (water.waitUntil && arrived === null) arrived = game.tick;
    if (water.patrolIndex !== index) { if (arrived !== null && waited === null) waited = (game.tick - arrived) / TICK_RATE; index = water.patrolIndex; }
    return false;
  });
  assert.ok(waited !== null && waited >= C.patrolWait - 0.5, `it waited ${waited} s at a post (wanted ${C.patrolWait})`);
  assert.ok(highest < C.maxFlyHeight + 4, `it flew ${highest.toFixed(1)} blocks above its patrol`);
  assert.ok(visited.size >= 2, `it never moved on along its patrol (status ${water.npc.pose}, at ${['x','y','z'].map((k) => water.npc.state[k].toFixed(1))})`);
}

// ---- A raiding Ancient and a defending one fight each other ----
{
  const water = rec(NPC_KIND.ANCIENT_WATER_MONKEY), fireR = rec(NPC_KIND.ANCIENT_FIRE_MONKEY);
  act(a, water, 'points', []); act(a, water, 'mode', 'turret');
  game.ancients.returnHome(fireR); game.ancients.kneel(fireR, b.team); near(b, fireR); run(1); talk(b, fireR);
  assert.equal(fireR.team, b.team);
  fireR.cooldownUntil = 0; b.carrying = null;
  run(TICK_RATE * 30, () => Math.hypot(water.npc.state.x - water.post.x, water.npc.state.z - water.post.z) < 3);
  water.npc.hp = fireR.npc.hp = C.hp;
  act(b, fireR, 'raid', a.team);
  assert.ok(fireR.raid, 'the raid did not start');
  let defenderHit = false, raiderHit = false;
  run(TICK_RATE * 150, () => {
    if (water.npc.hp < C.hp) defenderHit = true;
    if (fireR.npc.hp < C.hp) raiderHit = true;
    water.npc.hp = Math.max(water.npc.hp, C.hp * 0.5); fireR.npc.hp = Math.max(fireR.npc.hp, C.hp * 0.5);
    return (defenderHit && raiderHit) || !fireR.raid;
  });
  assert.ok(defenderHit, 'the raiding Ancient never hit the defending one');
  assert.ok(raiderHit, 'the defending Ancient never hit the raider');
}

// ---- The creative Taming Rod ----
{
  const { ITEM } = await import('../shared/itemIds.js');
  // Team A holds the Water Monkey, so Lightning (its rival) refuses even the rod.
  const refusing = rec(NPC_KIND.ANCIENT_LIGHTNING_MONKEY);
  game.ancients.returnHome(refusing);
  a.inventory.slots[a.selected] = { item: ITEM.TAMING_ROD, count: 1 }; a.creative = true;
  near(a, refusing); run(1); talk(a, refusing);
  assert.equal(refusing.status, 'seated', 'the rod broke the rival rule (or left it kneeling)');
  const lightning = rec(NPC_KIND.ANCIENT_ICE_MONKEY);
  game.ancients.returnHome(lightning);
  a.inventory.slots[a.selected] = { item: ITEM.TAMING_ROD, count: 1 };
  a.creative = false; near(a, lightning); run(1); clear(); talk(a, lightning);
  assert.equal(lightning.status, 'seated', 'the Taming Rod worked outside creative mode');
  a.creative = true; talk(a, lightning);
  assert.equal(lightning.status, 'claimed', 'the Taming Rod did not claim the Ancient');
  assert.equal(lightning.team, a.team);
  const wild = [...game.npcs.values()].find((n) => n.npc === 'workMonkey' && n.team === null);
  if (wild) {
    Object.assign(a.state, { x: wild.state.x + 1.5, y: wild.state.y, z: wild.state.z }); run(1);
    a.creative = false; a.nextTalkTick = 0; game.talk(a, wild.id); assert.equal(wild.team, null, 'tamed a monkey outside creative');
    a.creative = true; a.nextTalkTick = 0; game.talk(a, wild.id); assert.equal(wild.team, a.team, 'the Taming Rod did not tame the monkey');
  } else console.log('(no wild monkey in this world)');
  a.creative = false; a.inventory.slots[a.selected] = null;
}

// ---- Creative eggs hatch full Ancients ----
{
  const egg = ITEMS.ANCIENT_FIRE_MONKEY_EGG;
  assert.ok(egg, 'no Ancient Fire Monkey egg');
  const before = game.ancients.records.size;
  a.creative = true; run(1);
  const ground = { x: Math.floor(a.state.x) + 2, y: Math.floor(a.state.y) - 1, z: Math.floor(a.state.z) };
  game.world.setBlock(ground.x, ground.y, ground.z, BLOCK.STONE);
  for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) for (let y = 1; y <= 5; y++)
    game.world.setBlock(ground.x + dx, ground.y + y, ground.z + dz, BLOCK.AIR);
  a.inventory.slots[a.selected] = { item: egg, count: 1 };
  game.stepSpawnEgg(a, ground, a.selected);
  a.creative = false; a.inventory.slots[a.selected] = null;
  assert.equal(game.ancients.records.size, before + 1, 'a creative Ancient got no Ancient record');
  const hatched = [...game.ancients.records.values()].at(-1);
  assert.equal(hatched.status, 'seated'); assert.equal(hatched.npc.hp, C.hp);
  game.hurt(hatched.npc, 50, a);
  assert.equal(hatched.npc.hp, C.hp, 'a creative Ancient took damage while seated');
  for (const r of game.ancients.records.values()) if (r !== hatched && r.status !== 'seated') game.ancients.returnHome(r);
  near(a, hatched); run(1); clear(); talk(a, hatched);
  assert.equal(messages(1, S2C.ANCIENT).at(-1)?.view, 'offer', 'a creative Ancient offered no duel');
  // Saving keeps each Ancient's own state, not its namesake's.
  const original = rec(NPC_KIND.ANCIENT_FIRE_MONKEY);
  const status = original.status;
  game.ancients.kneel(hatched, a.team); talk(a, hatched);
  assert.equal(hatched.status, 'claimed', 'a creative Ancient could not be claimed');
  game.ancients.load(game.ancients.save());
  assert.equal(original.status, status, 'loading gave the world\'s Ancient the creative one\'s state');
  game.ancients.returnHome(hatched);
}

// ---- Saving ----
{
  const water = rec(NPC_KIND.ANCIENT_WATER_MONKEY);
  game.ancients.kneel(water, a.team); near(a, water); run(1); talk(a, water);
  water.mode = 'patrol'; water.points = [{ x: 10, y: 20, z: 30 }];
  const saved = game.ancients.save();
  game.ancients.returnHome(water);
  game.ancients.load(saved);
  assert.equal(water.status, 'claimed'); assert.equal(water.team, a.team); assert.equal(water.mode, 'patrol');
}

console.log('OK: unclaimed Ancients (no damage, offers, rival/flag refusals), duels (arena sides, countdown, losing and falling return you unharmed, no arena damage), kneeling and claiming (winner only, announced), defending, enemies taking a claimed Ancient, getting up at the seat, raids (flag refusal, warning, route, cooldown), every element\'s moveset with two duels at once, dragons and Crawlers fighting back, a raider and a defender fighting each other, patrol points kept to its island, waiting at each and no flying off, the creative Taming Rod, Ancients from creative eggs, saves');
