// Ancient Monkeys: duels, claiming, defense and raids (data in
// shared/ancients.js, fighting in server/ancientBoss.js, tuning in ANCIENT).
//
// Unclaimed: an Ancient sits at its seat and can't be hurt. Talking to it
// offers a duel (refused while your team holds its rival, while you carry a
// flag, or while it is dueling someone). Accepting takes you alone to its
// arena, a platform far out in the void, opposite it; the fight starts after
// countdownSeconds. Losing (0 HP, falling off, leaving) isn't a death: you
// go back where you were with the HP you had. Winning brings you both back
// and it kneels at its seat; only the winner's team can claim it, by right
// clicking it, within kneelSeconds, or it gets up unclaimed and healed.
//
// Claimed: it fights for its team. Its screen (its own team, right click)
// sets turret (stand at its post; ranged attacks, melee only in melee reach)
// or patrol (fly between points), whether it breaks blocks while defending,
// and sends it on raids. Enemies fight it in the open like any creature; at
// 0 HP it kneels and any enemy team not holding its rival may claim it; if
// nobody does, it leaves its team and returns to its seat. A kneeling
// Ancient can't be hurt, defend or raid. Out of a fight it heals quickly.
//
// Rivals: Fire and Ice, Water and Lightning. A team holds at most one of
// each pair.
//
// Raids: the target team is warned warningSeconds ahead; it flies by the
// central island to their island, bombards it from above and attacks their
// players and monkeys near their keep for raidSeconds, striking their walls
// when nobody is in reach, and comes home early at retreatAt of its HP.
// Each Ancient has its own cooldown. Not while you carry a flag.
import { ANCIENT as C, TICK_RATE } from '../shared/config.js';
import { ANCIENTS, isAncient } from '../shared/ancients.js';
import { S2C, TEAMS } from '../shared/protocol.js';
import { NPC_KIND } from '../shared/npcs.js';
import { Npc } from './npcs.js';
import { AncientBoss } from './ancientBoss.js';
import { isHostileTo, hostileCandidates } from './hostility.js';
import { canSee } from './provocation.js';
import { isSolid } from '../shared/blocks.js';

const ticks = (seconds) => Math.max(1, Math.round(seconds * TICK_RATE));
const flat = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);
const MAX_POINTS = 8;

export class AncientSystem {
  constructor(game) {
    this.game = game;
    // npc id -> record (see adopt()).
    this.records = new Map();
    this.illusions = new Set();
  }

  // After the NPCs spawn: every Ancient Monkey gets its record and boss.
  adopt() {
    for (const npc of this.game.npcs.values()) if (isAncient(npc.npc) && !npc.illusion && !npc.ancient) this.add(npc);
  }
  add(npc) {
    const rec = { npc, kind: npc.npc, status: 'seated', team: null, claimTeam: null, kneelUntil: 0, duel: null,
      mode: 'turret', points: [], destroy: false, raid: null, cooldownUntil: 0, patrolIndex: 0, fightUntil: 0, provoker: null };
    npc.ancient = rec;
    npc.maxHp = C.hp; npc.hp = C.hp;
    rec.seat = { ...npc.home };
    rec.boss = new AncientBoss(this, rec);
    this.records.set(npc.id, rec);
    return rec;
  }
  byKind(kind) { return [...this.records.values()].find((r) => r.kind === kind) ?? null; }
  teamHolds(team, kind) { return [...this.records.values()].some((r) => r.team === team && r.kind === kind && r.status === 'claimed'); }
  speak(player, rec, text, sound = null) {
    this.game.send(player, { type: S2C.SPEAK, id: rec.npc.id, name: rec.npc.name, voice: 'ancientMonkey', text, ...(sound ? { sound } : {}) });
  }
  view(player, data) { this.game.send(player, { type: S2C.ANCIENT, ...data }); }

  // ---- Talking (right click) ----

  // True if it handled the click (every Ancient does).
  talk(player, npc) {
    const rec = npc.ancient;
    if (!rec) return false;
    const a = ANCIENTS[rec.kind];
    if (rec.status === 'kneeling') { this.claim(player, rec); return true; }
    if (rec.status === 'dueling') { this.speak(player, rec, 'I am already fighting someone.', 'grunt'); return true; }
    if (rec.status === 'claimed') {
      if (rec.team === player.team) this.view(player, this.controls(rec));
      else this.speak(player, rec, `I serve the ${TEAMS[rec.team]?.name ?? 'other'} team.`, 'huff');
      return true;
    }
    // Seated and unclaimed: a duel, unless something stands in the way.
    const refusal = this.refusal(player, rec);
    if (refusal) { this.speak(player, rec, refusal, 'grunt'); return true; }
    this.view(player, { view: 'offer', id: npc.id, kind: rec.kind, name: a.name, element: a.element, countdown: C.countdownSeconds });
    return true;
  }
  refusal(player, rec) {
    const rival = ANCIENTS[rec.kind].rival;
    if (this.teamHolds(player.team, rival)) return `I will not join one who works with the Ancient ${ANCIENTS[rival].short} Monkey.`;
    if (player.carrying) return 'Come back without the flag.';
    if (rec.status !== 'seated') return 'Not now.';
    if (player.duel) return 'You are already dueling.';
    return null;
  }

  // ---- The client's actions ----

  action(player, msg) {
    const rec = this.records.get(msg.id);
    if (!rec || player.dead) return;
    if (msg.action === 'duel') {
      const refusal = this.refusal(player, rec);
      if (refusal) { this.speak(player, rec, refusal, 'grunt'); return; }
      if (flat(player.state, rec.npc.state) > 12) return;
      this.startDuel(player, rec);
      return;
    }
    if (rec.status !== 'claimed' || rec.team !== player.team) return;
    if (msg.action === 'mode' && ['turret', 'patrol'].includes(msg.value)) { rec.mode = msg.value; rec.patrolIndex = 0; rec.waitUntil = 0; }
    else if (msg.action === 'destroy') rec.destroy = msg.value === true;
    else if (msg.action === 'points' && Array.isArray(msg.value) && msg.value.length <= MAX_POINTS) {
      const pts = msg.value.filter((p) => p && ['x', 'y', 'z'].every((k) => Number.isInteger(p[k])) && this.game.world.inBounds(p.x, p.y, p.z));
      const far = pts.filter((p) => !this.inZone(rec, { x: p.x + 0.5, z: p.z + 0.5 }));
      rec.points = pts.filter((p) => !far.includes(p)).map(({ x, y, z }) => ({ x, y, z })); rec.patrolIndex = 0; rec.route = null;
      if (far.length) { this.view(player, { ...this.controls(rec), message: 'Points too far from your island were left out.' }); return; }
    } else if (msg.action === 'raid') {
      const error = this.startRaid(player, rec, msg.value);
      if (error) { this.view(player, { ...this.controls(rec), message: error }); return; }
    } else if (msg.action !== 'refresh') return;
    this.view(player, this.controls(rec));
  }
  controls(rec) {
    const teams = this.game.occupiedTeams.filter((t) => t !== rec.team);
    return { view: 'controls', id: rec.npc.id, kind: rec.kind, name: ANCIENTS[rec.kind].name, element: ANCIENTS[rec.kind].element,
      hp: Math.ceil(rec.npc.hp), maxHp: rec.npc.maxHp, mode: rec.mode, points: rec.points, destroy: rec.destroy, teams,
      raid: rec.raid ? { team: rec.raid.team, phase: rec.raid.phase } : null,
      cooldown: Math.max(0, Math.ceil((rec.cooldownUntil - this.game.tick) / TICK_RATE)) };
  }

  // ---- Duels ----

  startDuel(player, rec) {
    const arena = this.game.world.ancientArenas?.[rec.kind];
    if (!arena) return;
    const s = player.state;
    player.duel = { rec, origin: { x: s.x, y: s.y, z: s.z, yaw: s.yaw, pitch: s.pitch }, hp: player.hp };
    rec.status = 'dueling';
    rec.duel = { player, fightAt: this.game.tick + ticks(C.countdownSeconds), arena };
    this.place(player, arena.player, Math.PI);
    Object.assign(rec.npc.state, { x: arena.monkey.x, y: arena.monkey.y, z: arena.monkey.z, yaw: 0 });
    rec.npc.hp = rec.npc.maxHp;
    // Only its duelist, and only while the duel lasts.
    rec.boss.begin({ arena, breakBlocks: false,
      targets: () => (rec.duel?.player === player && !player.dead && player.connected && player.duel ? [player] : []),
      paused: () => !rec.duel || this.game.tick < rec.duel.fightAt });
    this.view(player, { view: 'duel', id: rec.npc.id, kind: rec.kind, name: ANCIENTS[rec.kind].name, element: ANCIENTS[rec.kind].element,
      fightAt: rec.duel.fightAt, tick: this.game.tick });
  }
  place(player, at, yaw = null) {
    Object.assign(player.state, { x: at.x, y: at.y, z: at.z, vx: 0, vy: 0, vz: 0, kx: 0, kz: 0, ix: 0, iz: 0,
      onGround: false, grapple: null, pinned: false, gliding: false, springCharge: 0, springBouncing: false,
      ...(yaw !== null ? { yaw } : {}) });
    player.fallTop = null;
    player.forceTeleport = true;
  }
  // Ends a duel. won: the player beat it.
  endDuel(rec, won) {
    const duel = rec.duel, player = duel?.player;
    if (!duel) return;
    rec.duel = null;
    rec.boss.stop();
    // Back where they were, with the HP they had (win or lose).
    if (player?.duel) {
      const { origin, hp } = player.duel;
      player.duel = null;
      if (!player.dead) { this.place(player, origin); player.hp = Math.max(1, Math.min(player.maxHp(), hp)); }
    }
    Object.assign(rec.npc.state, { x: rec.seat.x, y: rec.seat.y, z: rec.seat.z, yaw: rec.seat.yaw });
    if (won) this.kneel(rec, player?.team ?? null);
    else { rec.status = 'seated'; rec.npc.hp = rec.npc.maxHp; rec.npc.pose = 'sit'; }
    if (player) this.view(player, { view: 'duelEnd', id: rec.npc.id, won, name: ANCIENTS[rec.kind].name });
  }
  // Damage that would drop a dueling player to 0 ends the duel instead.
  duelDamage(player, amount) {
    const duel = player.duel;
    if (!duel) return false;
    if (player.hp - amount > 0) return false;
    this.endDuel(duel.rec, false);
    return true;
  }

  // ---- Kneeling and claiming ----

  // Beaten: it kneels at kneelSeconds; claimTeam (the duel winner's team) or,
  // for a claimed one beaten in the open, any enemy team may claim it.
  kneel(rec, claimTeam) {
    rec.boss.stop();
    rec.status = 'kneeling';
    rec.claimTeam = claimTeam;
    rec.kneelUntil = this.game.tick + ticks(C.kneelSeconds);
    rec.npc.hp = 0;
    rec.npc.pose = 'kneel';
    if (rec.raid) this.endRaid(rec, 'beaten');
    this.releasePinned(rec);
  }
  claim(player, rec) {
    const a = ANCIENTS[rec.kind];
    if (player.team === null || player.team === undefined) return;
    if (rec.claimTeam !== null && rec.claimTeam !== player.team) { this.speak(player, rec, 'I bow only to the one who beat me.', 'huff'); return; }
    if (rec.claimTeam === null && rec.team === player.team) { this.speak(player, rec, 'I am yours still. Let me rest.', 'grunt'); return; }
    if (this.teamHolds(player.team, a.rival)) { this.speak(player, rec, `I will not join one who works with the Ancient ${ANCIENTS[a.rival].short} Monkey.`, 'grunt'); return; }
    const before = rec.team;
    rec.team = player.team; rec.npc.team = player.team;
    rec.status = 'claimed'; rec.claimTeam = null;
    rec.npc.hp = rec.npc.maxHp; rec.mode = 'turret'; rec.points = []; rec.destroy = false; rec.raid = null;
    rec.post = this.defaultPost(player.team); rec.zone = this.zone(player.team); rec.route = null;
    // It doesn't make the trip: a few seconds after it's claimed it vanishes
    // and reappears at its post.
    rec.homecoming = this.game.tick + ticks(C.homecomingSeconds);
    this.game.broadcast({ type: S2C.ANNOUNCE, text: before !== null && before !== player.team
      ? `The ${TEAMS[player.team]?.name ?? ''} team took the ${a.name} from the ${TEAMS[before]?.name ?? ''} team!`
      : `The ${TEAMS[player.team]?.name ?? ''} team claimed the ${a.name}!` });
    this.view(player, this.controls(rec));
  }
  // Creative Taming Rod: claims an Ancient for the player's team at once
  // (ending any duel it's in), still never alongside its rival.
  forceClaim(player, rec) {
    if (rec.team === player.team && rec.status === 'claimed') { this.view(player, this.controls(rec)); return; }
    const rival = ANCIENTS[rec.kind].rival;
    if (this.teamHolds(player.team, rival)) { this.speak(player, rec, `I will not join one who works with the Ancient ${ANCIENTS[rival].short} Monkey.`, 'grunt'); return; }
    if (rec.status === 'dueling') this.endDuel(rec, false);
    rec.status = 'kneeling'; rec.claimTeam = player.team; rec.npc.pose = 'kneel';
    this.claim(player, rec);
  }
  // Near the team's keep: where a newly claimed Ancient stands guard.
  defaultPost(team) {
    const keep = this.game.world.keeps?.[this.game.occupiedTeams.indexOf(team)];
    if (!keep) return { ...this.records.values().next().value?.seat };
    const x = keep.cx + 7, z = keep.cz, ground = this.game.world.getSurfaceY(x, z, isSolid);
    return { x: x + 0.5, y: (ground > this.game.world.minY ? ground : keep.floorY) + 1, z: z + 0.5 };
  }
  // Gets up unclaimed at its seat, fully healed (and leaves any old team).
  returnHome(rec) {
    rec.boss.stop();
    rec.status = 'seated'; rec.team = null; rec.npc.team = null; rec.claimTeam = null; rec.raid = null;
    rec.npc.hp = rec.npc.maxHp; rec.npc.pose = 'sit';
    Object.assign(rec.npc.state, { x: rec.seat.x, y: rec.seat.y, z: rec.seat.z, yaw: rec.seat.yaw });
    rec.npc.home = { ...rec.seat };
  }
  releasePinned(rec) { rec.boss.releasePinned(); for (const b of [...rec.boss.bubbles]) rec.boss.popBubble(b); }

  // ---- Damage ----

  // Damage to an Ancient (or one of its illusions). Returns nothing; only
  // duels and claimed Ancients take any.
  hurt(npc, amount, attacker) {
    if (npc.illusion) { const rec = npc.illusionOf; const ill = rec?.boss.illusions.find((i) => i.npc === npc); if (ill) rec.boss.shatter(ill); return; }
    const rec = npc.ancient;
    if (!rec) return;
    if (rec.status === 'dueling') {
      if (attacker !== rec.duel?.player || rec.boss.hidden || this.game.tick < rec.duel.fightAt) return;
    } else if (rec.status === 'claimed') {
      if (!attacker || attacker.team === rec.team || attacker === npc) return;
      rec.provoker = attacker; rec.fightUntil = this.game.tick + ticks(C.forgetSeconds);
    } else return;
    npc.hp = Math.max(0, npc.hp - amount);
    rec.boss.hurt(amount);
    this.game.broadcast({ type: S2C.DAMAGE, id: npc.id, attackerId: attacker?.id ?? null, hp: npc.hp });
    if (npc.hp > 0) return;
    if (rec.status === 'dueling') this.endDuel(rec, true);
    else this.kneel(rec, null);
  }
  // A player stuck in a water bubble attacks the bubble.
  trappedAttack(player, damage) {
    for (const rec of this.records.values()) if (rec.boss.bubbleAttack(player, damage)) return true;
    return false;
  }

  // ---- Illusions (ice) ----

  spawnIllusion(rec, p) {
    const npc = new Npc(this.game.nextId++, { npc: rec.kind, x: p.x, y: p.y, z: p.z, yaw: rec.npc.state.yaw }, null, this.game.tick);
    npc.illusion = true; npc.illusionOf = rec; npc.hp = 1; npc.maxHp = 1; npc.pose = 'ready';
    this.game.npcs.set(npc.id, npc);
    this.illusions.add(npc);
    return npc;
  }
  removeIllusion(npc) {
    if (!this.illusions.delete(npc)) return;
    npc.dead = true;
    this.game.npcs.delete(npc.id);
    this.game.broadcast({ type: S2C.ENTITY_DESPAWN, id: npc.id });
  }

  // ---- Every tick ----

  tick() {
    const tick = this.game.tick;
    for (const rec of this.records.values()) {
      const npc = rec.npc;
      if (rec.status === 'dueling') this.tickDuel(rec);
      else if (rec.status === 'kneeling') { npc.pose = 'kneel'; if (tick >= rec.kneelUntil) this.returnHome(rec); }
      else if (rec.status === 'claimed') this.tickClaimed(rec);
      this.game.npcs.relocate?.(npc);
    }
    if (tick % 2 === 0) this.publish();
  }
  tickDuel(rec) {
    const duel = rec.duel, player = duel.player, arena = duel.arena;
    // Gone, dead, or off the platform: the duel is lost.
    if (!player.connected || player.dead || !player.duel || player.state.y < arena.y - 8
      || flat(player.state, { x: arena.x + 0.5, z: arena.z + 0.5 }) > arena.radius + C.arenaMargin) { this.endDuel(rec, false); return; }
    rec.boss.step();
  }
  // Defending (turret or patrol) or raiding; heals quickly out of a fight.
  tickClaimed(rec) {
    const tick = this.game.tick, npc = rec.npc;
    if (rec.homecoming) {
      npc.pose = 'stand';
      if (tick < rec.homecoming) return;
      rec.homecoming = 0;
      this.warp(rec, this.homeSpot(rec));
      return;
    }
    if (rec.raid) { this.tickRaid(rec); return; }
    const home = this.homeSpot(rec), around = rec.mode === 'patrol' ? npc.state : home;
    const enemies = this.enemiesNear(rec, around, C.guardRadius);
    const fighting = enemies.length > 0 || tick < rec.fightUntil;
    if (fighting) {
      if (!rec.boss.ctx?.fight || rec.boss.ctx.raid) rec.boss.begin({ fight: true, breakBlocks: rec.destroy, turret: rec.mode === 'turret',
        targets: () => this.enemiesNear(rec, rec.mode === 'patrol' ? rec.npc.state : this.homeSpot(rec), C.leashRadius) });
      rec.boss.ctx.breakBlocks = rec.destroy; rec.boss.ctx.turret = rec.mode === 'turret';
      rec.boss.step();
      rec.lastFightTick = tick;
      return;
    }
    if (rec.boss.ctx?.fight) rec.boss.stop();
    // Out of a fight: back to its post or along its patrol, healing fast.
    if (tick - (rec.lastFightTick ?? -Infinity) > ticks(C.healDelay)) npc.hp = Math.min(npc.maxHp, npc.hp + C.healPerSecond / TICK_RATE);
    const goal = rec.mode === 'patrol' && rec.points.length ? this.patrolGoal(rec) : home;
    this.travel(rec, goal, C.flySpeed);
  }
  // Where it stands guard: its first point (turret) or the current patrol
  // point (blocks; it stands on top), else its post near the keep.
  homeSpot(rec) {
    if (rec.points.length) {
      const p = rec.mode === 'turret' ? rec.points[0] : rec.points[rec.patrolIndex % rec.points.length];
      return { x: p.x + 0.5, y: p.y + 1, z: p.z + 0.5 };
    }
    return rec.post ?? rec.seat;
  }
  // The post it's patrolling to; at each it waits patrolWait seconds, then moves on.
  patrolGoal(rec) {
    const p = rec.points[rec.patrolIndex % rec.points.length], goal = { x: p.x + 0.5, y: p.y + 1, z: p.z + 0.5 };
    const there = flat(rec.npc.state, goal) < 1.5 && Math.abs(rec.npc.state.y - goal.y) < 2;
    if (there && !rec.waitUntil) rec.waitUntil = this.game.tick + ticks(C.patrolWait);
    if (rec.waitUntil && this.game.tick >= rec.waitUntil) {
      rec.waitUntil = 0;
      rec.patrolIndex = (rec.patrolIndex + 1) % rec.points.length;
      const q = rec.points[rec.patrolIndex];
      return { x: q.x + 0.5, y: q.y + 1, z: q.z + 0.5 };
    }
    return goal;
  }
  // Getting somewhere out of a fight. It flies there, and when it stops
  // getting closer (shut in, like the fire temple's throne room, or blocked
  // higher than it may fly) it finds a way round (AncientBoss.flightPath) and
  // follows it; only if there is none does it vanish in a burst and reappear
  // where it's going.
  stuck(rec, goal) {
    const s = rec.npc.state, d = Math.hypot(s.x - goal.x, s.z - goal.z) + Math.abs(s.y - goal.y) * 0.5;
    if (rec.goalKey !== `${goal.x},${goal.y},${goal.z}` || d < (rec.bestDistance ?? Infinity) - 0.5) {
      rec.goalKey = `${goal.x},${goal.y},${goal.z}`; rec.bestDistance = d; rec.bestTick = this.game.tick;
      return false;
    }
    return this.game.tick - rec.bestTick > ticks(2.5);
  }
  reroute(rec, goal) {
    const boss = rec.boss;
    rec.bestDistance = Infinity;
    // After a couple of routes that went nowhere, it stops trying and warps.
    const path = (rec.routeFails ?? 0) < 2 ? boss.flightPath(goal) : null;
    if (path?.length) { rec.route = path; return; }
    rec.routeFails = 0;
    this.warp(rec, goal);
  }
  // Vanishes in a burst and reappears at `goal` (or just above it).
  warp(rec, goal) {
    const boss = rec.boss, s = rec.npc.state;
    for (let up = 0; up <= 12; up++) if (boss.fits(goal.x, goal.y + up, goal.z)) {
      boss.effect('warp', { x: s.x, y: s.y + 1.8, z: s.z }, 0.6);
      Object.assign(s, { x: goal.x, y: goal.y + up, z: goal.z });
      boss.effect('warp', { x: s.x, y: s.y + 1.8, z: s.z }, 0.6);
      boss.flying = up > 0;
      this.game.broadcast({ type: S2C.ANCIENT_FIGHT, fight: { id: rec.npc.id, warp: true, element: ANCIENTS[rec.kind].element,
        fx: boss.fx.slice(-2) } });
      return;
    }
  }
  // Follows a found route; true while there is one.
  followRoute(rec, speed) {
    const route = rec.route;
    if (!route?.length) return false;
    const s = rec.npc.state, next = route[0], before = { x: s.x, y: s.y, z: s.z };
    rec.boss.moveToward(next, speed, true);
    rec.npc.pose = 'fly';
    if (Math.hypot(s.x - next.x, s.y - next.y, s.z - next.z) < 0.6) route.shift();
    // A route it can't follow any more is dropped (travel finds another, or it warps).
    const moved = Math.hypot(s.x - before.x, s.y - before.y, s.z - before.z);
    rec.routeStall = moved < 0.01 ? (rec.routeStall ?? 0) + 1 : 0;
    if (rec.routeStall > ticks(1.5)) { rec.route = null; rec.routeStall = 0; rec.routeFails = (rec.routeFails ?? 0) + 1; }
    if (route && !route.length) { rec.route = null; rec.routeFails = 0; }
    return true;
  }
  // Flies (or walks) to `goal`, landing when there.
  travel(rec, goal, speed) {
    const boss = rec.boss, s = rec.npc.state, d = flat(s, goal);
    if (!boss.ctx || boss.ctx.fight) boss.ctx = { breakBlocks: false, targets: () => [] };
    if (this.followRoute(rec, speed)) return;
    if (d > 1.2 || Math.abs(s.y - goal.y) > 1.5) {
      if (this.stuck(rec, goal)) { this.reroute(rec, goal); return; }
      const ground = boss.groundBelow(goal.x, goal.z, goal.y + 2);
      const fly = d > 6 || ground === null || Math.abs(goal.y - s.y) > 2 || boss.flying;
      const y = fly ? Math.max(goal.y, (boss.groundBelow(s.x, s.z, s.y + 2) ?? s.y) + (d > 10 ? 6 : 1)) : s.y;
      boss.moveToward({ x: goal.x, y, z: goal.z }, speed, fly);
      rec.npc.pose = boss.flying ? 'fly' : 'walk';
    } else {
      rec.bestDistance = Infinity;
      if (boss.flying) boss.land(); else boss.settle();
      rec.npc.pose = boss.flying ? 'fly' : 'stand';
    }
  }
  // Where a claimed Ancient's patrol and turret points may go: its team's
  // island plus half the gap to the central island all round (room for the
  // island to grow; never the middle island). It may still chase an enemy
  // past it in a fight. { x, z, r }.
  zone(team) {
    const w = this.game.world, keep = w.keeps?.[this.game.occupiedTeams.indexOf(team)];
    if (!keep) return null;
    const teams = (w.islands ?? []).filter((i) => i.kind === 'team');
    const island = teams.sort((a, b) => flat(a, { x: keep.cx, z: keep.cz }) - flat(b, { x: keep.cx, z: keep.cz }))[0];
    const center = (w.islands ?? []).find((i) => i.kind === 'center');
    if (!island) return { x: keep.cx + 0.5, z: keep.cz + 0.5, r: C.guardRadius * 2 };
    const gap = center ? Math.max(0, flat(island, center) - center.radius - island.radius) : island.radius;
    return { x: island.x + 0.5, z: island.z + 0.5, r: island.radius + gap / 2 };
  }
  inZone(rec, p) { const z = rec.zone ??= this.zone(rec.team); return !z || flat(p, z) <= z.r; }
  // Enemies of its team within `radius` of `around` that it can see (or that hit it).
  enemiesNear(rec, around, radius) {
    const out = [], eye = { x: rec.npc.state.x, y: rec.npc.state.y + 3, z: rec.npc.state.z };
    for (const t of hostileCandidates(this.game)) {
      if (!isHostileTo(rec.team, t) || t === rec.npc) continue;
      if (flat(t.state, around) > radius || Math.abs(t.state.y - around.y) > 24) continue;
      // Players further off must be in sight (close by, it senses them).
      if (t !== rec.provoker && t.type === 'player' && flat(t.state, rec.npc.state) > 8 && !canSee(this.game.world, eye, t)) continue;
      out.push(t);
    }
    return out;
  }

  // ---- Raids ----

  startRaid(player, rec, team) {
    if (player.carrying) return 'You can\'t send a raid while carrying a flag.';
    if (!this.game.occupiedTeams.includes(team) || team === rec.team) return 'Pick an enemy team.';
    if (this.game.tick < rec.cooldownUntil) return `Resting: it can raid again in ${Math.ceil((rec.cooldownUntil - this.game.tick) / TICK_RATE / 60)} min.`;
    const keep = this.game.world.keeps?.[this.game.occupiedTeams.indexOf(team)];
    const center = this.game.world.islands?.find((i) => i.kind === 'center');
    if (!keep) return 'That team has no keep.';
    const over = { x: keep.cx + 0.5, y: keep.floorY + 1, z: keep.cz + 0.5 };
    rec.raid = { team, phase: 'warning', start: this.game.tick, over, keep,
      via: center ? { x: center.x + 0.5, y: center.topY ?? over.y, z: center.z + 0.5 } : null };
    rec.cooldownUntil = this.game.tick + ticks(C.raid.cooldownSeconds);
    rec.boss.stop(); rec.route = null; rec.bestDistance = Infinity;
    this.game.teamNotice(team, `The ${ANCIENTS[rec.kind].name} of the ${TEAMS[rec.team]?.name ?? ''} team is coming to raid you! (${C.raid.warningSeconds} s)`, 'danger');
    this.game.teamNotice(rec.team, `The ${ANCIENTS[rec.kind].name} sets out to raid the ${TEAMS[team]?.name ?? ''} team.`, 'monkey');
    return null;
  }
  tickRaid(rec) {
    const r = rec.raid, tick = this.game.tick, s = rec.npc.state, boss = rec.boss;
    const cruise = (p) => ({ x: p.x, y: Math.max(p.y, (boss.groundBelow(p.x, p.z, p.y + 40) ?? p.y)) + C.raid.cruiseHeight, z: p.z });
    if (r.phase === 'warning') { if (tick - r.start >= ticks(C.raid.warningSeconds)) r.phase = r.via ? 'via' : 'travel'; this.travel(rec, this.homeSpot(rec), C.flySpeed); return; }
    if (r.phase === 'via') { this.flyTo(rec, cruise(r.via)); if (flat(s, r.via) < 6) r.phase = 'travel'; return; }
    if (r.phase === 'travel') {
      this.flyTo(rec, cruise(r.over));
      if (flat(s, r.over) < 10) { r.phase = 'attack'; r.attackEnd = tick + ticks(C.raid.raidSeconds);
        boss.begin({ breakBlocks: true, raid: r, targets: () => this.raidTargets(rec) }); }
      return;
    }
    if (r.phase === 'attack') {
      // No defenders in reach: it strikes their walls and buildings.
      r.wall = this.raidTargets(rec).length ? null : this.wallTarget(r);
      if (!this.raidTargets(rec).length && r.wall && !boss.action) {
        // The Lightning Monkey calls strikes down on them; the others drop orbs.
        const kind = ANCIENTS[rec.kind].element === 'lightning' ? 'strikes' : 'orb';
        boss.action = { kind, start: tick, t: 0, target: { state: r.wall, dead: false, id: -1 } };
      }
      boss.step();
      if (tick >= r.attackEnd || rec.npc.hp <= rec.npc.maxHp * C.raid.retreatAt) { r.phase = 'home'; boss.stop(); }
      return;
    }
    if (r.phase === 'home') {
      const home = this.homeSpot(rec);
      this.flyTo(rec, flat(s, home) > 12 ? cruise(home) : home);
      if (flat(s, home) < 2) this.endRaid(rec, 'done');
    }
  }
  flyTo(rec, goal) {
    if (!rec.boss.ctx || rec.boss.ctx.fight) rec.boss.ctx = { breakBlocks: false, targets: () => [] };
    if (this.followRoute(rec, C.flySpeed * 1.4)) return;
    if (this.stuck(rec, goal)) { this.reroute(rec, goal); return; }
    rec.boss.moveToward(goal, C.flySpeed * 1.4, true); rec.npc.pose = 'fly';
  }
  raidTargets(rec) {
    const r = rec.raid, out = [];
    for (const t of hostileCandidates(this.game)) {
      if (t.team !== r.team || !isHostileTo(rec.team, t)) continue;
      if (flat(t.state, r.over) > C.guardRadius + 10) continue;
      out.push(t);
    }
    return out;
  }
  // A solid block of theirs near their keep to strike when nobody's about.
  wallTarget(r) {
    const w = this.game.world;
    for (let i = 0; i < 12; i++) {
      const angle = Math.random() * Math.PI * 2, d = 6 + Math.random() * 14;
      const x = Math.floor(r.over.x + Math.cos(angle) * d), z = Math.floor(r.over.z + Math.sin(angle) * d);
      const y = w.getSurfaceY(x, z, isSolid);
      if (y > w.minY) return { x: x + 0.5, y: y + 1, z: z + 0.5, wallTarget: true };
    }
    return null;
  }
  endRaid(rec, why) {
    const r = rec.raid;
    if (!r) return;
    rec.raid = null;
    rec.boss.stop();
    if (why === 'done') this.game.teamNotice(rec.team, `The ${ANCIENTS[rec.kind].name} is back from its raid.`, 'monkey');
  }

  // ---- What clients see ----

  // Fight state to the players near each fighting Ancient (in a duel, only the duelist).
  publish() {
    for (const rec of this.records.values()) {
      const b = rec.boss;
      if (!b.ctx || (rec.status !== 'dueling' && rec.status !== 'claimed')) {
        if (rec.published) { rec.published = false; this.game.broadcast({ type: S2C.ANCIENT_FIGHT, fight: { id: rec.npc.id, over: true } }); }
        continue;
      }
      if (rec.status === 'claimed' && !b.target && !b.projectiles.length && !b.marks.length && !b.waves.length && !rec.raid) {
        if (rec.published) { rec.published = false; this.game.broadcast({ type: S2C.ANCIENT_FIGHT, fight: { id: rec.npc.id, over: true } }); }
        continue;
      }
      rec.published = true;
      const fight = { ...b.snapshot(), team: rec.team, duel: rec.status === 'dueling', raid: !!rec.raid };
      if (rec.status === 'dueling') this.game.send(rec.duel.player, { type: S2C.ANCIENT_FIGHT, fight });
      else for (const p of this.game.players.values()) if (flat(p.state, rec.npc.state) < 96) this.game.send(p, { type: S2C.ANCIENT_FIGHT, fight });
    }
  }
  // ---- Saves ----

  save() {
    return [...this.records.values()].map((r) => ({ kind: r.kind, status: r.status === 'dueling' ? 'seated' : r.status,
      team: r.team, claimTeam: r.claimTeam, kneelTicks: r.status === 'kneeling' ? Math.max(0, r.kneelUntil - this.game.tick) : 0,
      mode: r.mode, points: r.points, destroy: r.destroy, post: r.post ?? null,
      cooldownTicks: Math.max(0, r.cooldownUntil - this.game.tick), seat: r.seat,
      x: r.status === 'claimed' && !r.raid ? r.npc.state.x : r.seat.x, y: r.status === 'claimed' && !r.raid ? r.npc.state.y : r.seat.y,
      z: r.status === 'claimed' && !r.raid ? r.npc.state.z : r.seat.z }));
  }
  // Each saved Ancient goes back to the one of its kind with its seat (more
  // than one of a kind can exist: creative eggs hatch full Ancients).
  load(list) {
    const taken = new Set(), same = (a, b) => a && b && Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01 && Math.abs(a.z - b.z) < 0.01;
    for (const data of list ?? []) {
      const free = [...this.records.values()].filter((r) => r.kind === data.kind && !taken.has(r));
      const rec = data.seat ? free.find((r) => same(r.seat, data.seat)) : free[0];
      if (!rec) continue;
      taken.add(rec);
      rec.mode = data.mode === 'patrol' ? 'patrol' : 'turret';
      rec.points = Array.isArray(data.points) ? data.points.slice(0, MAX_POINTS) : [];
      rec.destroy = data.destroy === true; rec.post = data.post ?? null;
      rec.cooldownUntil = this.game.tick + (data.cooldownTicks ?? 0);
      if (data.status === 'claimed' && this.game.occupiedTeams.includes(data.team)) {
        rec.status = 'claimed'; rec.team = data.team; rec.npc.team = data.team; rec.post ??= this.defaultPost(data.team); rec.zone = this.zone(data.team);
        Object.assign(rec.npc.state, { x: data.x, y: data.y, z: data.z });
      } else if (data.status === 'kneeling') {
        rec.status = 'kneeling'; rec.claimTeam = data.claimTeam ?? null; rec.team = data.team ?? null; rec.npc.team = rec.team;
        rec.kneelUntil = this.game.tick + (data.kneelTicks ?? 0); rec.npc.hp = 0; rec.npc.pose = 'kneel';
      }
    }
  }
}
