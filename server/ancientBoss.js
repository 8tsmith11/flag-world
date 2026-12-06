// How an Ancient Monkey fights (server/ancients.js decides when and whom).
// One AncientBoss per Ancient; it drives that Ancient's NPC body while it
// fights: in its duel arena against one player, defending its team's ground,
// or on a raid.
//
// Movement: very fast on the ground and in the air. It flies whenever it
// likes (to chase across a gap, hover above a target, or when nothing is
// under it) and lands to brawl. In the open world, when `ctx.breakBlocks`,
// its body smashes through blocks of hardness up to breakStrength in its way
// (never keeps or anything harder); otherwise it climbs over or flies round.
//
// Attacks are actions with telegraphs (`marks`, drawn on the ground about a
// second before they land): the common moveset (melee, the throw then a
// volley at the thrown player in the air, a dash, a jumpable shockwave, a
// growing orb held overhead and slammed down) plus each element's own:
//   fire       charged nova explosion, burning ground
//   lightning  strikes marked under targets, teleporting in a flash, storm lines
//   ice        illusions of itself, frost breath, ice walls, hail
//   water      tidal wave, whirlpool, a bubble that traps and lifts a player
// Phases at ANCIENT.phaseAt of its HP add abilities and quicken it.
// ctx: { targets() -> entities, arena?, breakBlocks, turret?, raid?, post? }.
import { ANCIENT as C, TICK_RATE, TICK_DT, GRAVITY, KNOCKBACK_SPEED, KNOCKBACK_UP } from '../shared/config.js';
import { BLOCK, isSolid, getBlockDef } from '../shared/blocks.js';
import { DEATH_CAUSE } from '../shared/protocol.js';
import { playerBoxOf } from '../shared/physics.js';
import { ANCIENTS } from '../shared/ancients.js';
import { keepAt } from '../shared/structures.js';

const ticks = (seconds) => Math.max(1, Math.round(seconds * TICK_RATE));
const flat = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);
const rand = (lo, hi) => lo + Math.random() * (hi - lo);
const center = (e) => ({ x: e.state.x, y: e.state.y + (playerBoxOf(e.state).height ?? 1.8) / 2, z: e.state.z });

export class AncientBoss {
  constructor(system, rec) {
    this.system = system; this.game = system.game; this.rec = rec; this.npc = rec.npc;
    this.element = ANCIENTS[rec.kind].element;
    this.reset();
  }

  reset() {
    this.ctx = null; this.action = null; this.target = null; this.flying = false; this.hidden = false;
    this.marks = []; this.projectiles = []; this.waves = []; this.pools = []; this.bubbles = []; this.walls = [];
    this.illusions = []; this.burns = []; this.fx = []; this.orb = null; this.cooldowns = new Map(); this.nextId = 1;
    this.nextActionTick = 0; this.lastHurtTick = -Infinity; this.held = null;
    this.releasePinned();
  }

  get body() { return this.npc.state; }
  get box() { return this.npc.def.box; }
  get tick() { return this.game.tick; }
  get phase() { const f = this.npc.hp / this.npc.maxHp; return f <= C.phaseAt[1] ? 3 : f <= C.phaseAt[0] ? 2 : 1; }
  // Gaps between attacks shrink as it gets angrier.
  get pace() { return [1, 0.75, 0.55][this.phase - 1]; }

  begin(ctx) { this.reset(); this.ctx = ctx; this.nextActionTick = this.tick + ticks(0.6); }
  // Ends the fight. Asked mid-tick (a hit just ended the duel), it waits for the tick to finish.
  stop() {
    if (this.stepping) { this.stopAsked = true; return; }
    this.removeWalls(); this.clearIllusions(); this.reset(); this.npc.pose = 'stand';
  }

  // ---- Bodies and blocks ----

  fits(x, y, z, halfW = this.box.halfW, height = this.box.height) {
    const w = this.game.world;
    for (let bx = Math.floor(x - halfW + 0.01); bx <= Math.floor(x + halfW - 0.01); bx++)
      for (let by = Math.floor(y + 0.01); by <= Math.floor(y + height - 0.01); by++)
        for (let bz = Math.floor(z - halfW + 0.01); bz <= Math.floor(z + halfW - 0.01); bz++)
          if (isSolid(w.getBlock(bx, by, bz))) return false;
    return true;
  }
  // Whether its impacts may break the block at x, y, z: soft enough, not in
  // a keep, and never in a duel arena.
  breakable(x, y, z) {
    const w = this.game.world, id = w.getBlock(x, y, z), def = getBlockDef(id);
    if (!isSolid(id) || !def.breakable || def.hardness > C.breakStrength || def.tileEntity) return false;
    return !keepAt(w, x, y, z) && !this.ctx?.arena;
  }
  // Smashes through what's in the box at x, y, z (if allowed). True if the box is clear after.
  smash(x, y, z) {
    if (!this.ctx?.breakBlocks) return false;
    const w = this.game.world, h = this.box.halfW, cells = [];
    for (let bx = Math.floor(x - h + 0.01); bx <= Math.floor(x + h - 0.01); bx++)
      for (let by = Math.floor(y + 0.01); by <= Math.floor(y + this.box.height - 0.01); by++)
        for (let bz = Math.floor(z - h + 0.01); bz <= Math.floor(z + h - 0.01); bz++)
          if (isSolid(w.getBlock(bx, by, bz))) { if (!this.breakable(bx, by, bz)) return false; cells.push([bx, by, bz]); }
    for (const [bx, by, bz] of cells) this.game.breakBlock(bx, by, bz, null, { dropChance: 0.25 });
    return true;
  }
  // Breaks soft blocks in a sphere (impacts: slams, orbs, shockwaves).
  crater(x, y, z, radius) {
    if (!this.ctx?.breakBlocks) return;
    const r = Math.ceil(radius);
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) for (let dz = -r; dz <= r; dz++) {
      if (Math.hypot(dx, dy, dz) > radius) continue;
      const bx = Math.floor(x + dx), by = Math.floor(y + dy), bz = Math.floor(z + dz);
      if (this.breakable(bx, by, bz)) this.game.breakBlock(bx, by, bz, null, { dropChance: 0.2 });
    }
  }
  // Explosive attacks (orb slams, the nova, raid bombs) damage blocks through
  // the explosion system: by hardness, so walls wear down over several hits.
  blast(x, y, z, power, radius) {
    if (!this.ctx?.breakBlocks || this.ctx?.arena) return;
    this.game.explosives?.blastBlocks(x, y, z, { power, blastRadius: radius, dropChance: 0.25 });
  }
  // Air it may fill (ice walls): in bounds and outside every keep.
  openCell(x, y, z) {
    const w = this.game.world;
    return w.getBlock(x, y, z) === BLOCK.AIR && w.inBounds(x, y, z) && !keepAt(w, x, y, z);
  }
  // Feet height of the ground under (x, z) near y, or null over the void.
  groundBelow(x, z, y) {
    const w = this.game.world;
    for (let by = Math.floor(y); by >= Math.max(w.minY, Math.floor(y) - 48); by--)
      if (isSolid(w.getBlock(Math.floor(x), by, Math.floor(z)))) return by + 1;
    return null;
  }

  // Moves toward `goal` ({x, y?, z}) at `speed` blocks/s; flying moves in 3D.
  // Returns the distance left.
  moveToward(goal, speed, fly = this.flying) {
    if (this.ctx?.turret && !this.ctx.raid) return flat(this.body, goal);
    this.unembed();
    const s = this.body, dx = goal.x - s.x, dz = goal.z - s.z;
    const dy = fly ? (goal.y ?? s.y) - s.y : 0;
    const d = Math.hypot(dx, dy, dz);
    if (d < 0.05) return 0;
    const step = Math.min(d, speed * TICK_DT);
    let nx = s.x + dx / d * step, ny = s.y + dy / d * step, nz = s.z + dz / d * step;
    if (this.ctx?.arena) {
      const a = this.ctx.arena, r = Math.hypot(nx - a.x - 0.5, nz - a.z - 0.5), max = a.radius - this.box.halfW - 1;
      if (r > max) { nx = a.x + 0.5 + (nx - a.x - 0.5) * max / r; nz = a.z + 0.5 + (nz - a.z - 0.5) * max / r; }
    }
    if (Math.hypot(dx, dz) > 0.05) s.yaw = Math.atan2(-dx, -dz);
    if (this.fits(nx, ny, nz) || this.smash(nx, ny, nz)) { s.x = nx; s.y = ny; s.z = nz; }
    else if (!fly && (this.fits(nx, s.y + 1.1, nz) || this.smash(nx, s.y + 1.1, nz))) { s.x = nx; s.y += 1.1; s.z = nz; }
    // Over it, but never more than maxFlyHeight above where it's going (or
    // the ground): blocked higher than that, it stays put and counts as stuck.
    else if (s.y < Math.max(goal.y ?? s.y, this.groundBelow(s.x, s.z, s.y + 0.5) ?? s.y) + C.maxFlyHeight
      && this.fits(s.x, s.y + step, s.z)) { this.flying = true; s.y += step; }
    if (fly) this.flying = true;
    return d - step;
  }
  // A flight route from where it is toward `goal` through cells its body
  // fits in (A*, up to maxNodes): to the goal itself, or (for a long trip) to
  // the first spot at least `escape` blocks off with open sky above it, from
  // where it can fly straight. Returns the points to fly through, or null.
  flightPath(goal, maxNodes = 12000, escape = 8) {
    const s = this.body, start = { x: Math.floor(s.x), y: Math.floor(s.y), z: Math.floor(s.z) };
    const G = { x: Math.floor(goal.x), y: Math.floor(goal.y), z: Math.floor(goal.z) };
    const id = (p) => `${p.x},${p.y},${p.z}`, near = flat(start, G) < 40;
    const h = (p) => Math.hypot(p.x - G.x, p.y - G.y, p.z - G.z);
    const openSky = (p) => { for (let y = p.y; y < p.y + 12; y++) if (!this.fits(p.x + 0.5, y, p.z + 0.5)) return false; return true; };
    const open = [{ p: start, g: 0, f: h(start) }], parent = new Map([[id(start), null]]), cost = new Map([[id(start), 0]]);
    const DIRS = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0], [1, 0, 1], [1, 0, -1], [-1, 0, 1], [-1, 0, -1]];
    for (let n = 0; open.length && n < maxNodes; n++) {
      let bi = 0; for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
      const { p, g } = open[bi]; open[bi] = open[open.length - 1]; open.pop();
      const done = near ? h(p) < 2 : flat(p, start) >= escape && openSky(p);
      if (done) {
        const path = [];
        for (let k = id(p); k; k = parent.get(k)) { const [x, y, z] = k.split(',').map(Number); path.unshift({ x: x + 0.5, y, z: z + 0.5 }); }
        return path.slice(1);
      }
      for (const [dx, dy, dz] of DIRS) {
        const q = { x: p.x + dx, y: p.y + dy, z: p.z + dz }, k = id(q), c = g + Math.hypot(dx, dy, dz);
        if (c >= (cost.get(k) ?? Infinity) || !this.fits(q.x + 0.5, q.y, q.z + 0.5)) continue;
        // Diagonals only where both sides are open (its wide body would clip the corner).
        if (dx && dz && (!this.fits(p.x + dx + 0.5, p.y, p.z + 0.5) || !this.fits(p.x + 0.5, p.y, p.z + dz + 0.5))) continue;
        cost.set(k, c); parent.set(k, id(p)); open.push({ p: q, g: c, f: c + h(q) * 1.2 });
      }
    }
    return null;
  }
  // Its body overlapping blocks (landed into a slope, a block placed on it):
  // it rises until clear, so it can move again.
  unembed() {
    const s = this.body;
    if (this.fits(s.x, s.y, s.z)) return;
    for (let up = 0.5; up <= 8; up += 0.5) if (this.fits(s.x, s.y + up, s.z)) { s.y += up; this.flying = true; return; }
  }
  // Ground mode: settle onto the ground under it (it never falls; over the
  // void it simply flies).
  settle() {
    const s = this.body;
    if (this.flying) return;
    const ground = this.groundBelow(s.x, s.z, s.y + 0.5);
    if (ground === null) { this.flying = true; return; }
    if (ground < s.y) s.y = Math.max(ground, s.y - 18 * TICK_DT);
    else if (ground - s.y < 1.2) s.y = ground;
  }
  // Lands: drops toward the ground and switches to ground mode on arrival.
  land(speed = C.flySpeed * 1.6) {
    const s = this.body, ground = this.groundBelow(s.x, s.z, s.y + 0.5);
    if (ground === null) return false;
    if (s.y - ground > 0.1) { const step = Math.min(s.y - ground, speed * TICK_DT); if (this.fits(s.x, s.y - step, s.z)) s.y -= step; else { s.y = Math.ceil(s.y - step); } }
    if (s.y - ground <= 0.1) { s.y = ground; this.flying = false; return true; }
    return false;
  }
  hoverY(at) { return (this.groundBelow(at.x, at.z, (at.y ?? this.body.y) + 2) ?? this.body.y) + (this.ctx?.raid ? C.raid.hoverHeight : C.hoverHeight); }
  face(p) { this.body.yaw = Math.atan2(-(p.x - this.body.x), -(p.z - this.body.z)); }

  // ---- Hurting ----

  // Gap between its body and a target's body (blocks), horizontally.
  gap(t) { return Math.max(0, flat(this.body, t.state) - this.box.halfW - playerBoxOf(t.state).halfW); }
  hit(t, amount, from = this.body, knockback = 0, up = 0) {
    if (!t || t.dead) return;
    if (knockback && !t.state.pinned) {
      const dx = t.state.x - from.x, dz = t.state.z - from.z, d = Math.hypot(dx, dz) || 1;
      t.state.kx = (t.state.kx ?? 0) + dx / d * KNOCKBACK_SPEED * knockback;
      t.state.kz = (t.state.kz ?? 0) + dz / d * KNOCKBACK_SPEED * knockback;
      t.state.vy = Math.max(t.state.vy ?? 0, KNOCKBACK_UP * Math.min(1.6, up || knockback * 0.6));
      t.state.onGround = false;
    }
    this.game.hurt(t, amount, this.npc, DEATH_CAUSE.MOB);
  }
  // Everything it may hit within radius of p (3D, to body centers).
  around(p, radius) {
    return this.ctx.targets().filter((t) => !t.dead && Math.hypot(center(t).x - p.x, center(t).y - p.y, center(t).z - p.z) <= radius + 0.6);
  }
  hurt(amount) { this.lastHurtTick = this.tick; }

  // ---- Telegraphs, projectiles, effects ----

  mark(kind, p, radius, delay, extra = {}) {
    const m = { id: this.nextId++, kind, x: p.x, y: p.y, z: p.z, r: radius, start: this.tick, at: this.tick + ticks(delay), ...extra };
    this.marks.push(m);
    return m;
  }
  effect(kind, p, seconds = 0.6, extra = {}) {
    this.fx.push({ id: this.nextId++, kind, x: p.x, y: p.y, z: p.z, start: this.tick, until: this.tick + ticks(seconds), ...extra });
  }
  shoot(kind, from, to, speed, damage, extra = {}) {
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z, d = Math.hypot(dx, dy, dz) || 1;
    this.projectiles.push({ id: this.nextId++, kind, x: from.x, y: from.y, z: from.z, vx: dx / d * speed, vy: dy / d * speed,
      vz: dz / d * speed, damage, r: 0.7, life: ticks(4), ...extra });
  }
  // Where a target will be after `seconds` (straight line from its velocity).
  lead(t, seconds) {
    const s = t.state, c = center(t);
    return { x: c.x + ((s.vx ?? 0) + (s.kx ?? 0)) * seconds, y: c.y + (s.vy ?? 0) * seconds - GRAVITY * seconds * seconds / 2,
      z: c.z + ((s.vz ?? 0) + (s.kz ?? 0)) * seconds };
  }
  handOrigin() { const s = this.body; return { x: s.x - Math.sin(s.yaw) * 1.6, y: s.y + 3.2, z: s.z - Math.cos(s.yaw) * 1.6 }; }

  // ---- Choosing ----

  chooseTarget() {
    const s = this.body, list = this.ctx.targets().filter((t) => !t.dead);
    if (this.target && list.includes(this.target)) return this.target;
    return list.sort((a, b) => flat(s, a.state) - flat(s, b.state))[0] ?? null;
  }
  ready(name, seconds) {
    if ((this.cooldowns.get(name) ?? 0) > this.tick) return false;
    this.cooldowns.set(name, this.tick + ticks(seconds * this.pace));
    return true;
  }
  // Picks the next action for a target t (weighted by range, phase and mode).
  choose(t) {
    const d = flat(this.body, t.state), gap = this.gap(t), p = this.phase, turret = this.ctx.turret && !this.ctx.raid;
    const raid = !!this.ctx.raid, options = [];
    const add = (kind, weight, cooldown) => { if (weight > 0 && (this.cooldowns.get(kind) ?? 0) <= this.tick) options.push({ kind, weight, cooldown }); };
    // (The Lightning Monkey would rather strike than brawl.)
    const brawl = this.element === 'lightning' ? 0.4 : 1;
    if (gap <= C.melee.reach) { add('melee', 6 * brawl, C.melee.cooldown); add('throw', 3, 9); }
    if (!turret) {
      if (d > 6 && d < 24 && !raid) add('dash', 2, 5);
      if (d > C.melee.reach + 2) add('chase', raid ? 0 : 3, 0);
      add('reposition', raid ? 3 : 1.5, 2.5);
    }
    const e = this.element, lightning = e === 'lightning';
    // A target well above it (flying, on a ledge): shockwaves can't reach,
    // so it shoots instead.
    const above = t.state.y - this.body.y > 3;
    if (d < C.shockwave.reach && !raid && !above) add('shockwave', 2 * brawl, 7);
    if (above) add('volley', 4, 3);
    // The Lightning Monkey leans on its strikes instead of the orb.
    add('orb', (raid ? 5 : p >= 2 ? 3 : 2) * (lightning ? 0.3 : 1), raid ? 5 : 10);
    if (e === 'fire') { if (d < C.fire.novaRadius + 4) add('nova', p >= 2 ? 3 : 1.5, 12); add('volley', 2, 6); }
    if (lightning) {
      add('strikes', raid ? 9 : 7, raid ? 2.5 : 2.5);
      if (p >= 2 || raid) add('stormLine', raid ? 5 : 4, raid ? 5 : 8);
      if (!turret && !raid) add('teleport', p >= 2 ? 3 : 1.5, 8);
      add('volley', 1.5, 6);
    }
    if (e === 'ice') { if (p >= 2 && this.illusions.length === 0) add('illusions', 4, 25); if (d < C.ice.breathRange) add('breath', 2, 8); add('walls', p >= 2 ? 2 : 1, 14); add('hail', raid ? 4 : 2, 8); }
    if (e === 'water') { add('wave', 2.5, 12); if (d < C.water.poolRadius + 2) add('whirlpool', 2, 13); add('bubble', p >= 2 ? 2.5 : 1.5, 15); add('volley', 1.5, 6); }
    if (raid) add('volley', 3, 4);
    const total = options.reduce((n, o) => n + o.weight, 0);
    let pick = Math.random() * total;
    for (const o of options) { pick -= o.weight; if (pick <= 0) { if (o.cooldown) this.cooldowns.set(o.kind, this.tick + ticks(o.cooldown * this.pace)); return o.kind; } }
    return turret ? null : 'chase';
  }

  // ---- The tick ----

  step() {
    if (!this.ctx) return;
    this.stepping = true;
    try { this.stepFight(); } finally {
      this.stepping = false;
      if (this.stopAsked) { this.stopAsked = false; this.stop(); }
    }
  }
  stepFight() {
    const ctx = this.ctx;
    this.fx = this.fx.filter((f) => f.until > this.tick);
    this.stepProjectiles(); this.stepMarks(); this.stepWaves(); this.stepPools(); this.stepBubbles(); this.stepIllusions(); this.stepBurns(); this.stepWalls();
    if (ctx.paused?.()) { const t = this.chooseTarget(); if (t) this.face(t.state); this.npc.pose = 'stand'; return; }
    const t = this.target = this.chooseTarget();
    if (!this.action) {
      if (!t) { this.idle(); return; }
      if (this.tick >= this.nextActionTick) {
        const kind = this.choose(t);
        if (kind) this.action = { kind, start: this.tick, t: 0, target: t };
      } else this.drift(t);
    }
    if (this.action) {
      const a = this.action;
      a.t = this.tick - a.start;
      const done = this[`act_${a.kind}`](a, a.target && !a.target.dead ? a.target : t);
      if (done) { this.action = null; this.nextActionTick = this.tick + ticks(rand(0.25, 0.7) * this.pace); }
    }
    if (!this.action && !this.flying) this.settle();
    this.npc.pose = this.action?.pose ?? (this.flying ? 'fly' : 'ready');
  }
  // Between attacks: keep facing and close in a little (or hover).
  drift(t) {
    this.face(t.state);
    if (this.flying && !this.ctx.raid && Math.random() < 0.02) this.flying = !this.land();
  }
  idle() {
    if (this.flying) this.land();
    else this.settle();
    this.npc.pose = this.flying ? 'fly' : 'ready';
  }

  // ---- Common actions (true when finished) ----

  act_chase(a, t) {
    a.pose = this.flying ? 'fly' : 'walk';
    if (!t) return true;
    const ground = this.groundBelow(t.state.x, t.state.z, t.state.y + 1);
    // Over the void or far above/below it, it flies; otherwise it runs.
    const fly = ground === null || Math.abs(t.state.y - this.body.y) > 3 || this.flying;
    const goal = { x: t.state.x, y: fly ? t.state.y + 1 : this.body.y, z: t.state.z };
    this.moveToward(goal, fly ? C.flySpeed : C.speed, fly);
    if (fly && !this.flying) this.flying = true;
    if (this.flying && ground !== null && Math.abs(t.state.y - ground) < 1 && this.gap(t) < 6) this.land();
    return this.gap(t) <= C.melee.reach || a.t > ticks(2.5);
  }
  act_reposition(a, t) {
    a.pose = 'fly';
    if (!t) return true;
    if (!a.goal) {
      const angle = Math.random() * Math.PI * 2, r = rand(7, 12), base = this.ctx.raid ? this.raidCenter() : t.state;
      a.goal = { x: base.x + Math.cos(angle) * r, z: base.z + Math.sin(angle) * r };
      a.goal.y = this.hoverY(a.goal);
    }
    const left = this.moveToward(a.goal, C.flySpeed, true);
    this.face(t.state);
    return left < 0.5 || a.t > ticks(1.8);
  }
  raidCenter() { return this.ctx.raid?.over ?? this.body; }

  act_melee(a, t) {
    a.pose = 'swipe';
    if (!t) return true;
    this.face(t.state);
    if (a.t === ticks(C.melee.windup)) {
      for (const e of this.ctx.targets()) if (this.gap(e) <= C.melee.reach && Math.abs(e.state.y - this.body.y) < 3.5) this.hit(e, C.melee.damage, this.body, C.melee.knockback);
      this.effect('swipe', this.handOrigin(), 0.3, { yaw: this.body.yaw });
    }
    return a.t >= ticks(C.melee.windup + 0.25);
  }

  // Grab (a short dodgeable wind-up), lift, hurl across, then fire at them in the air.
  act_throw(a, t) {
    const T = C.throw;
    if (!t) { this.releasePinned(); return true; }
    if (a.t < ticks(T.windup)) { a.pose = 'grab'; this.face(t.state); return false; }
    if (a.t === ticks(T.windup)) {
      if (this.gap(t) > T.reach || t.state.pinned) return true; // dodged
      this.held = t; t.state.pinned = true;
    }
    const held = this.held;
    if (!held || held.dead) { this.releasePinned(); return true; }
    if (a.t < ticks(T.windup + T.hold)) {
      a.pose = 'hold';
      const h = this.handOrigin();
      Object.assign(held.state, { x: h.x, y: h.y - 0.6, z: h.z });
      return false;
    }
    if (a.t === ticks(T.windup + T.hold)) {
      // Hurled across: in a duel back over the platform (so it only sends you
      // off if you were near the edge), elsewhere straight away from it.
      let dir;
      if (this.ctx.arena) {
        const ar = this.ctx.arena, cx = ar.x + 0.5 - held.state.x, cz = ar.z + 0.5 - held.state.z, n = Math.hypot(cx, cz);
        dir = n > 2 ? { x: cx / n, z: cz / n } : { x: -Math.sin(this.body.yaw), z: -Math.cos(this.body.yaw) };
      } else {
        const dx = held.state.x - this.body.x, dz = held.state.z - this.body.z, n = Math.hypot(dx, dz) || 1;
        dir = { x: dx / n, z: dz / n };
      }
      this.releasePinned();
      const airtime = 2 * T.lift / GRAVITY, speed = T.distance / airtime;
      Object.assign(held.state, { kx: dir.x * speed, kz: dir.z * speed, vx: 0, vz: 0, vy: T.lift, onGround: false });
      this.game.hurt(held, 2, this.npc, DEATH_CAUSE.MOB);
      a.thrown = held; a.shots = 0;
    }
    // The volley, aimed where they'll be.
    a.pose = 'cast';
    const every = ticks(0.2), since = a.t - ticks(T.windup + T.hold);
    if (a.thrown && since > 0 && since % every === 0 && a.shots < T.volley) {
      a.shots++;
      const from = this.handOrigin(), target = this.lead(a.thrown, 0.35);
      this.shoot(this.volleyKind(), from, target, T.volleySpeed, T.volleyDamage, { frost: this.element === 'ice', push: this.element === 'water' ? 1.2 : 0 });
    }
    return !a.thrown || a.shots >= T.volley;
  }
  releasePinned() {
    if (this.held) { this.held.state.pinned = false; this.held = null; }
  }
  volleyKind() { return { fire: 'fireball', lightning: 'bolt', ice: 'shard', water: 'jet' }[this.element]; }

  act_volley(a, t) {
    a.pose = 'cast';
    if (!t) return true;
    this.face(t.state);
    const count = this.ctx.raid ? 6 : 3 + this.phase;
    if (a.t % ticks(0.22) === 0 && (a.shots ?? 0) < count) {
      a.shots = (a.shots ?? 0) + 1;
      const victims = this.ctx.raid ? this.ctx.targets() : [t];
      const v = victims[a.shots % victims.length] ?? t;
      this.shoot(this.volleyKind(), this.handOrigin(), this.lead(v, flat(this.body, v.state) / 24), 24, C.throw.volleyDamage + 1,
        { frost: this.element === 'ice', push: this.element === 'water' ? 1.2 : 0, blast: this.ctx.raid ? 1.5 : 0 });
    }
    return (a.shots ?? 0) >= count && a.t > ticks(0.3);
  }

  act_dash(a, t) {
    a.pose = 'walk';
    if (!t) return true;
    if (!a.dir) { const dx = t.state.x - this.body.x, dz = t.state.z - this.body.z, n = Math.hypot(dx, dz) || 1; a.dir = { x: dx / n, z: dz / n }; a.hitIds = new Set(); }
    const goal = { x: this.body.x + a.dir.x * 4, y: this.body.y, z: this.body.z + a.dir.z * 4 };
    this.moveToward(goal, C.dashSpeed, this.flying);
    for (const e of this.ctx.targets()) if (!a.hitIds.has(e.id) && this.gap(e) < 0.6) { a.hitIds.add(e.id); this.hit(e, C.dash.damage, this.body, C.dash.knockback); }
    return a.t >= ticks(C.dash.seconds);
  }

  // Slam: from the air it drops first; a ring then runs out along the ground.
  act_shockwave(a, t) {
    a.pose = 'slam';
    if (this.flying) { this.land(C.flySpeed * 2.5); if (a.t > ticks(2)) return true; a.start = this.tick; return false; }
    if (!a.marked) { a.marked = true; this.mark('shock', { x: this.body.x, y: this.body.y, z: this.body.z }, C.shockwave.reach, C.shockwave.windup); }
    if (a.t === ticks(C.shockwave.windup)) {
      this.waves.push({ id: this.nextId++, kind: 'ring', x: this.body.x, y: this.body.y, z: this.body.z, start: this.tick, hit: new Set() });
      this.crater(this.body.x, this.body.y - 0.5, this.body.z, 2.5);
    }
    return a.t >= ticks(C.shockwave.windup + 0.3);
  }

  // Rise, grow an orb overhead while a ring follows the target, lock it, then slam it down there.
  act_orb(a, t) {
    const O = C.orb;
    a.pose = 'cast';
    if (!t) { this.orb = null; return true; }
    const raid = this.ctx.raid, turret = this.ctx.turret && !raid;
    // Where it will land: follows the target until it locks. Not drawn on the
    // ground (players read the orb itself); the Fire Monkey's is bigger.
    const scale = this.element === 'fire' ? O.fireScale : 1;
    if (!a.ring) {
      a.ring = { x: t.state.x, y: t.state.y, z: t.state.z };
      if (raid && this.ctx.raid.wall && Math.random() < 0.5) Object.assign(a.ring, this.ctx.raid.wall);
    }
    if (!turret && a.t < ticks(O.rise)) this.moveToward({ x: t.state.x, y: this.hoverY(t.state), z: t.state.z }, C.flySpeed, true);
    this.face(a.ring);
    const growing = Math.min(1, Math.max(0, (a.t - ticks(O.rise)) / ticks(O.grow)));
    const h = this.handOrigin();
    this.orb = { x: this.body.x, y: this.body.y + this.box.height + 0.6 + growing * 1.6 * scale, z: this.body.z,
      size: (0.5 + growing * 2.6) * scale, element: this.element };
    // The ring tracks the target until it locks.
    if (a.t < ticks(O.rise + O.grow) && !(raid && a.ring.wallTarget)) Object.assign(a.ring, { x: t.state.x, y: t.state.y, z: t.state.z });
    if (a.t === ticks(O.rise + O.grow)) {
      const orb = this.orb;
      const flight = O.lock;
      this.projectiles.push({ id: this.nextId++, kind: 'orb', x: orb.x, y: orb.y, z: orb.z,
        vx: (a.ring.x - orb.x) / flight, vy: (a.ring.y + 0.5 - orb.y) / flight, vz: (a.ring.z - orb.z) / flight,
        damage: O.damage, r: orb.size * 0.5, life: ticks(flight) + 1, size: orb.size, aoe: O.radius * scale, knockback: O.knockback,
        power: O.power * (raid ? 1.5 : 1), noCollide: true, landAt: this.tick + ticks(flight) });
      this.orb = null;
      return true;
    }
    return false;
  }

  // ---- Fire ----
  act_nova(a, t) {
    const F = C.fire;
    a.pose = 'crouch';
    if (this.flying && !this.land(C.flySpeed * 2)) { a.start = this.tick; return a.t > ticks(2); }
    if (!a.ring) a.ring = this.mark('nova', { x: this.body.x, y: this.body.y, z: this.body.z }, F.novaRadius, F.novaCharge);
    if (a.t === ticks(F.novaCharge)) {
      const c = { x: this.body.x, y: this.body.y + 1.5, z: this.body.z };
      for (const e of this.around(c, F.novaRadius)) {
        const d = Math.hypot(e.state.x - c.x, e.state.z - c.z);
        this.hit(e, F.novaDamage * (1 - 0.5 * d / F.novaRadius), c, F.novaKnockback, 1.4);
      }
      this.effect('nova', c, 0.9, { r: F.novaRadius });
      this.blast(c.x, c.y, c.z, F.novaPower, F.novaRadius);
      for (let i = 0; i < 3; i++) {
        const angle = Math.random() * Math.PI * 2, r = rand(2, F.novaRadius);
        this.burns.push({ id: this.nextId++, x: c.x + Math.cos(angle) * r, y: this.body.y, z: c.z + Math.sin(angle) * r, r: 1.8, until: this.tick + ticks(F.burnSeconds) });
      }
      return true;
    }
    return false;
  }
  stepBurns() {
    this.burns = this.burns.filter((b) => b.until > this.tick);
    if (this.tick % TICK_RATE !== 0 || !this.ctx) return;
    for (const b of this.burns) for (const e of this.ctx.targets())
      if (!e.dead && Math.hypot(e.state.x - b.x, e.state.z - b.z) < b.r && Math.abs(e.state.y - b.y) < 1.2) this.hit(e, C.fire.burnDamage);
  }

  // ---- Lightning ----
  act_strikes(a, t) {
    a.pose = 'cast';
    if (!a.done) {
      a.done = true;
      const L = C.lightning, victims = this.ctx.targets().filter((e) => !e.dead);
      for (const e of victims) this.mark('strike', { x: e.state.x, y: e.state.y, z: e.state.z }, L.strikeRadius, C.telegraph);
      const extra = this.ctx.raid ? 6 : this.phase === 1 ? 2 : this.phase === 2 ? 4 : 6;
      for (let i = 0; i < extra && t; i++) {
        const angle = Math.random() * Math.PI * 2, r = rand(2, 7), p = { x: t.state.x + Math.cos(angle) * r, z: t.state.z + Math.sin(angle) * r };
        p.y = (this.groundBelow(p.x, p.z, t.state.y + 3) ?? t.state.y);
        this.mark('strike', p, L.strikeRadius, C.telegraph + i * 0.12);
      }
    }
    return a.t >= ticks(0.6);
  }
  act_stormLine(a, t) {
    a.pose = 'cast';
    if (!t) return true;
    if (!a.done) {
      a.done = true;
      const dx = t.state.x - this.body.x, dz = t.state.z - this.body.z, n = Math.hypot(dx, dz) || 1;
      for (let i = 1; i <= C.lightning.lineStrikes; i++) {
        const p = { x: this.body.x + dx / n * i * 3, z: this.body.z + dz / n * i * 3 };
        p.y = this.groundBelow(p.x, p.z, t.state.y + 4) ?? t.state.y;
        this.mark('strike', p, C.lightning.strikeRadius + 0.4, C.telegraph + i * 0.15);
      }
    }
    return a.t >= ticks(0.8);
  }
  // Vanishes in a bolt and reappears behind the target, swinging.
  act_teleport(a, t) {
    const L = C.lightning;
    if (!t) { this.hidden = false; return true; }
    if (a.t === 0) { this.effect('flash', { x: this.body.x, y: this.body.y + 1.8, z: this.body.z }, 0.5); this.hidden = true; }
    a.pose = 'ready';
    if (a.t === ticks(L.teleportDelay)) {
      const yaw = t.state.yaw ?? 0, behind = { x: t.state.x + Math.sin(yaw) * L.teleportDistance, z: t.state.z + Math.cos(yaw) * L.teleportDistance };
      let spot = { ...behind, y: t.state.y };
      if (this.ctx.arena) { const ar = this.ctx.arena, r = Math.hypot(spot.x - ar.x - 0.5, spot.z - ar.z - 0.5), max = ar.radius - 3;
        if (r > max) spot = { x: ar.x + 0.5 + (spot.x - ar.x - 0.5) * max / r, y: ar.y + 1, z: ar.z + 0.5 + (spot.z - ar.z - 0.5) * max / r }; }
      if (this.fits(spot.x, spot.y, spot.z)) Object.assign(this.body, { x: spot.x, y: spot.y, z: spot.z });
      this.flying = this.groundBelow(this.body.x, this.body.z, this.body.y + 0.5) === null || this.body.y - (this.groundBelow(this.body.x, this.body.z, this.body.y + 0.5) ?? 0) > 1;
      this.hidden = false;
      this.face(t.state);
      this.effect('flash', { x: this.body.x, y: this.body.y + 1.8, z: this.body.z }, 0.5);
      this.effect('bolt', { x: this.body.x, y: this.body.y, z: this.body.z }, 0.35);
      this.action = { kind: 'melee', start: this.tick, t: 0, target: t };
      return false;
    }
    return false;
  }

  // ---- Ice ----
  act_illusions(a) {
    a.pose = 'cast';
    if (a.t === ticks(0.6)) {
      const n = C.ice.illusions[this.phase - 1] ?? 2;
      for (let i = 0; i < n; i++) {
        const angle = (i + 1) / (n + 1) * Math.PI * 2 + this.body.yaw;
        const p = { x: this.body.x + Math.sin(angle) * 4, y: this.body.y, z: this.body.z + Math.cos(angle) * 4 };
        const npc = this.system.spawnIllusion(this.rec, p);
        if (npc) this.illusions.push({ npc, until: this.tick + ticks(C.ice.illusionSeconds), angle, swing: 0 });
        this.effect('frostPuff', p, 0.6);
      }
      // The real one slips away among them.
      const angle = Math.random() * Math.PI * 2;
      const spot = { x: this.body.x + Math.sin(angle) * 3, y: this.body.y, z: this.body.z + Math.cos(angle) * 3 };
      if (this.fits(spot.x, spot.y, spot.z)) Object.assign(this.body, spot);
    }
    return a.t >= ticks(0.9);
  }
  stepIllusions() {
    const t = this.target;
    for (const ill of this.illusions) {
      const s = ill.npc.state;
      if (t && !t.dead) {
        ill.angle += 0.025;
        const goal = { x: t.state.x + Math.sin(ill.angle) * 4.5, z: t.state.z + Math.cos(ill.angle) * 4.5 };
        const dx = goal.x - s.x, dz = goal.z - s.z, d = Math.hypot(dx, dz);
        if (d > 0.1) { const step = Math.min(d, C.speed * 0.8 * TICK_DT); s.x += dx / d * step; s.z += dz / d * step; }
        s.y = this.groundBelow(s.x, s.z, s.y + 1) ?? s.y;
        s.yaw = Math.atan2(-(t.state.x - s.x), -(t.state.z - s.z));
        // A harmless swing now and then, to keep you guessing.
        ill.npc.pose = (this.tick + ill.npc.id * 7) % ticks(2.4) < ticks(0.4) ? 'swipe' : 'ready';
      }
    }
    for (const ill of [...this.illusions]) if (ill.until <= this.tick || ill.npc.dead) this.shatter(ill);
  }
  shatter(ill) {
    this.illusions = this.illusions.filter((x) => x !== ill);
    this.effect('shatter', { x: ill.npc.state.x, y: ill.npc.state.y + 1.8, z: ill.npc.state.z }, 0.7);
    this.system.removeIllusion(ill.npc);
  }
  clearIllusions() { for (const ill of [...this.illusions]) this.shatter(ill); }
  act_breath(a, t) {
    const I = C.ice;
    a.pose = 'breath';
    if (!t) return true;
    if (a.t < ticks(0.4)) { this.face(t.state); return false; }
    if (a.t % ticks(0.5) === 0) {
      const fx = -Math.sin(this.body.yaw), fz = -Math.cos(this.body.yaw);
      for (const e of this.ctx.targets()) {
        const dx = e.state.x - this.body.x, dz = e.state.z - this.body.z, d = Math.hypot(dx, dz);
        if (d > I.breathRange || d < 0.1 || (dx * fx + dz * fz) / d < Math.cos(I.breathAngle)) continue;
        this.hit(e, I.breathDamage);
        e.state.slowTicks = Math.max(e.state.slowTicks ?? 0, I.frostTicks);
      }
    }
    // Slowly sweeps toward its target.
    const want = Math.atan2(-(t.state.x - this.body.x), -(t.state.z - this.body.z));
    this.body.yaw += Math.atan2(Math.sin(want - this.body.yaw), Math.cos(want - this.body.yaw)) * 0.06;
    return a.t >= ticks(0.4 + I.breathSeconds);
  }
  // A wall of ice across the target's way, melting after wallSeconds.
  act_walls(a, t) {
    a.pose = 'slam';
    if (!t) return true;
    if (a.t === ticks(0.5)) {
      const I = C.ice, w = this.game.world, dx = t.state.x - this.body.x, dz = t.state.z - this.body.z, n = Math.hypot(dx, dz) || 1;
      const side = { x: -dz / n, z: dx / n }, base = { x: t.state.x + dx / n * 2.5, z: t.state.z + dz / n * 2.5 };
      for (let i = -Math.floor(I.wallLength / 2); i <= Math.floor(I.wallLength / 2); i++) {
        const x = Math.floor(base.x + side.x * i), z = Math.floor(base.z + side.z * i);
        const ground = this.groundBelow(x + 0.5, z + 0.5, t.state.y + 2);
        if (ground === null) continue;
        for (let y = ground; y < ground + I.wallHeight; y++) if (this.openCell(x, y, z)) {
          w.setBlock(x, y, z, BLOCK.ICE); this.walls.push({ x, y, z, until: this.tick + ticks(I.wallSeconds) });
        }
      }
    }
    return a.t >= ticks(0.8);
  }
  stepWalls() {
    const w = this.game.world;
    for (const c of this.walls) if (c.until <= this.tick && w.getBlock(c.x, c.y, c.z) === BLOCK.ICE) w.setBlock(c.x, c.y, c.z, BLOCK.AIR);
    this.walls = this.walls.filter((c) => c.until > this.tick);
  }
  removeWalls() { for (const c of this.walls) c.until = 0; this.stepWalls(); }
  act_hail(a, t) {
    a.pose = 'cast';
    if (!t) return true;
    if (!this.flying && a.t < ticks(0.6) && !(this.ctx.turret && !this.ctx.raid)) this.moveToward({ x: this.body.x, y: this.hoverY(this.body), z: this.body.z }, C.flySpeed, true);
    if (a.t === ticks(0.6)) {
      const I = C.ice, victims = this.ctx.raid ? this.ctx.targets() : [t];
      for (let i = 0; i < I.hail * (this.ctx.raid ? 1.5 : 1); i++) {
        const v = victims[i % victims.length] ?? t, angle = Math.random() * Math.PI * 2, r = i < victims.length ? 0 : rand(1, 6);
        const p = { x: v.state.x + Math.cos(angle) * r, z: v.state.z + Math.sin(angle) * r };
        p.y = this.groundBelow(p.x, p.z, v.state.y + 3) ?? v.state.y;
        this.mark('hail', p, I.hailRadius, C.telegraph + i * 0.1);
      }
    }
    return a.t >= ticks(1);
  }

  // ---- Water ----
  act_wave(a, t) {
    const W = C.water;
    a.pose = 'slam';
    if (!t) return true;
    if (a.t === 0) {
      // From behind the target's far side (or from itself), rolling through them.
      const dx = t.state.x - this.body.x, dz = t.state.z - this.body.z, n = Math.hypot(dx, dz) || 1;
      const dir = { x: dx / n, z: dz / n }, from = { x: this.body.x - dir.x * 2, z: this.body.z - dir.z * 2 };
      const y = this.groundBelow(from.x, from.z, this.body.y + 1) ?? this.body.y;
      this.waves.push({ id: this.nextId++, kind: 'tide', x: from.x, y, z: from.z, dx: dir.x, dz: dir.z, start: this.tick + ticks(C.telegraph),
        width: W.waveWidth, height: W.waveHeight, travel: 34, hit: new Set() });
    }
    return a.t >= ticks(0.6);
  }
  act_whirlpool(a) {
    const W = C.water;
    a.pose = 'cast';
    if (this.flying && !this.land(C.flySpeed * 2)) { a.start = this.tick; return a.t > ticks(2); }
    if (a.t === 0) this.pools.push({ id: this.nextId++, x: this.body.x, y: this.body.y, z: this.body.z, r: W.poolRadius,
      start: this.tick, burst: this.tick + ticks(W.poolSeconds) });
    return a.t >= ticks(W.poolSeconds + 0.3);
  }
  act_bubble(a, t) {
    a.pose = 'cast';
    if (!t) return true;
    this.face(t.state);
    if (a.t === ticks(0.5)) this.shoot('bubble', this.handOrigin(), center(t), C.water.bubbleSpeed, 0, { r: 1, bubble: true, life: ticks(3) });
    return a.t >= ticks(0.8);
  }
  stepBubbles() {
    const W = C.water;
    for (const b of [...this.bubbles]) {
      const p = b.player;
      if (p.dead || b.hp <= 0 || this.tick >= b.until || !this.ctx) { this.popBubble(b); continue; }
      b.y += W.bubbleRise * TICK_DT;
      Object.assign(p.state, { x: b.x, y: b.y - 0.9, z: b.z });
    }
  }
  popBubble(b) {
    this.bubbles = this.bubbles.filter((x) => x !== b);
    b.player.state.pinned = false;
    b.player.state.vy = 0;
    this.effect('splash', { x: b.x, y: b.y, z: b.z }, 0.6);
  }
  // A trapped player's attack hits the bubble instead (they have to break out).
  bubbleAttack(player, damage) {
    const b = this.bubbles.find((x) => x.player === player);
    if (!b) return false;
    b.hp -= Math.max(1, damage);
    this.effect('bubbleHit', { x: b.x, y: b.y, z: b.z }, 0.3);
    return true;
  }

  // ---- Simulation of what's in flight or on the ground ----

  stepProjectiles() {
    const w = this.game.world, keep = [];
    for (const p of this.projectiles) {
      p.x += p.vx * TICK_DT; p.y += p.vy * TICK_DT; p.z += p.vz * TICK_DT; p.life--;
      if (p.kind === 'orb') {
        if (this.tick >= p.landAt) { this.impact(p); continue; }
        keep.push(p); continue;
      }
      let hitSomething = false;
      for (const e of this.ctx?.targets() ?? []) {
        if (e.dead) continue;
        const c = center(e);
        if (Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z) > p.r + 0.6) continue;
        if (p.bubble) {
          if (!this.bubbles.some((b) => b.player === e) && !e.state.pinned && this.game.players.get(e.id) === e) {
            e.state.pinned = true;
            this.bubbles.push({ id: this.nextId++, player: e, x: e.state.x, y: e.state.y + 0.9, z: e.state.z, hp: C.water.bubbleHp,
              until: this.tick + ticks(C.water.bubbleSeconds) });
          }
        } else {
          this.hit(e, p.damage, p, p.push || 0.6, 0.4);
          if (p.frost) e.state.slowTicks = Math.max(e.state.slowTicks ?? 0, C.ice.frostTicks);
        }
        hitSomething = true; break;
      }
      if (!hitSomething && isSolid(w.getBlock(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)))) {
        hitSomething = true;
        if (p.blast) this.blast(p.x, p.y, p.z, 3, p.blast);
      }
      if (hitSomething) { this.effect(`${p.kind}Hit`, p, 0.4); continue; }
      if (p.life > 0) keep.push(p);
    }
    this.projectiles = keep;
  }
  // An orb lands: area damage, a crater, and a blast in the open world.
  impact(p) {
    const at = { x: p.x, y: p.y, z: p.z };
    for (const e of this.around(at, p.aoe)) {
      const d = Math.hypot(e.state.x - at.x, e.state.z - at.z);
      this.hit(e, p.damage * (1 - 0.5 * Math.min(1, d / p.aoe)), at, p.knockback, 1.2);
      if (this.element === 'ice') e.state.slowTicks = Math.max(e.state.slowTicks ?? 0, C.ice.frostTicks);
    }
    this.effect('orbImpact', at, 1, { r: p.aoe, element: this.element });
    this.crater(at.x, at.y - 0.5, at.z, 2.2);
    this.blast(at.x, at.y, at.z, p.power ?? C.orb.power, p.aoe);
    if (this.element === 'fire') this.burns.push({ id: this.nextId++, x: at.x, y: at.y - 0.5, z: at.z, r: 2.4, until: this.tick + ticks(C.fire.burnSeconds) });
  }
  stepMarks() {
    const keep = [];
    for (const m of this.marks) {
      if (this.tick < m.at) { keep.push(m); continue; }
      if (m.kind === 'strike') {
        for (const e of this.around({ x: m.x, y: m.y + 1, z: m.z }, m.r + 0.4)) {
          this.hit(e, C.lightning.strikeDamage, m, 0.5, 0.6);
          // Phase 3: it arcs to anyone standing close.
          if (this.phase >= 3) for (const o of this.ctx.targets()) if (o !== e && !o.dead && flat(o.state, e.state) < C.lightning.chainRange) {
            this.hit(o, C.lightning.strikeDamage * 0.5); this.effect('arc', center(e), 0.3, { to: center(o) });
          }
        }
        this.effect('bolt', m, 0.35);
        this.crater(m.x, m.y - 0.5, m.z, 1.2);
        if (this.ctx?.raid) this.blast(m.x, m.y, m.z, 4, 2);
      } else if (m.kind === 'hail') {
        for (const e of this.around({ x: m.x, y: m.y + 0.8, z: m.z }, m.r)) { this.hit(e, C.ice.hailDamage, m, 0.3); e.state.slowTicks = Math.max(e.state.slowTicks ?? 0, 20); }
        this.effect('shardHit', m, 0.4);
        if (this.ctx?.raid) this.blast(m.x, m.y, m.z, 2.5, 1.5);
      }
      // 'orb', 'shock' and 'nova' marks are only warnings; their attacks resolve themselves.
      if (m.kind === 'orb' || m.kind === 'nova' || m.kind === 'shock') { if (this.tick < m.at + ticks(0.3)) keep.push(m); }
    }
    this.marks = keep;
  }
  stepWaves() {
    const S = C.shockwave, W = C.water, keep = [];
    for (const wv of this.waves) {
      const age = (this.tick - wv.start) * TICK_DT;
      if (age < 0) { keep.push(wv); continue; }
      if (wv.kind === 'ring') {
        const r = age * S.speed;
        if (r > S.reach) continue;
        for (const e of this.ctx?.targets() ?? []) {
          if (e.dead || wv.hit.has(e.id)) continue;
          const d = Math.hypot(e.state.x - wv.x, e.state.z - wv.z);
          // Jumping over it (feet well off the ground) avoids it.
          if (Math.abs(d - r) < S.width && e.state.y - wv.y < 0.8) { wv.hit.add(e.id); this.hit(e, S.damage, wv, S.knockback, 0.9); }
        }
        keep.push(wv);
      } else if (wv.kind === 'tide') {
        const along = age * W.waveSpeed;
        if (along > wv.travel) continue;
        const fx = wv.x + wv.dx * along, fz = wv.z + wv.dz * along;
        for (const e of this.ctx?.targets() ?? []) {
          if (e.dead) continue;
          const rx = e.state.x - fx, rz = e.state.z - fz, ahead = rx * wv.dx + rz * wv.dz, side = Math.abs(-rx * wv.dz + rz * wv.dx);
          if (Math.abs(ahead) > 1.2 || side > wv.width / 2 || e.state.y - wv.y > wv.height) continue;
          // Carried along with the wave.
          e.state.kx = wv.dx * KNOCKBACK_SPEED * W.wavePush; e.state.kz = wv.dz * KNOCKBACK_SPEED * W.wavePush;
          if (!wv.hit.has(e.id)) { wv.hit.add(e.id); this.hit(e, W.waveDamage); }
        }
        keep.push(wv);
      }
    }
    this.waves = keep;
  }
  stepPools() {
    const W = C.water, keep = [];
    for (const pool of this.pools) {
      if (this.tick < pool.burst) {
        for (const e of this.ctx?.targets() ?? []) {
          if (e.dead || e.state.pinned) continue;
          const dx = pool.x - e.state.x, dz = pool.z - e.state.z, d = Math.hypot(dx, dz);
          if (d > pool.r || d < 0.5) continue;
          e.state.kx = dx / d * W.poolPull; e.state.kz = dz / d * W.poolPull;
        }
        keep.push(pool);
      } else {
        for (const e of this.around({ x: pool.x, y: pool.y + 1, z: pool.z }, pool.r * 0.6)) this.hit(e, W.poolDamage, pool, 2.2, 1.3);
        this.effect('splash', { x: pool.x, y: pool.y + 1, z: pool.z }, 0.9, { r: pool.r * 0.6 });
      }
    }
    this.pools = keep;
  }

  // What clients draw: HP, phase, current action and everything in play.
  snapshot() {
    const n = this.npc, a = this.action;
    return { id: n.id, kind: this.rec.kind, element: this.element, hp: Math.ceil(n.hp), maxHp: n.maxHp, phase: this.phase,
      flying: this.flying, hidden: this.hidden, tick: this.tick,
      action: a ? { kind: a.kind, start: a.start } : null, orb: this.orb,
      marks: this.marks.map(({ id, kind, x, y, z, r, start, at }) => ({ id, kind, x, y, z, r, start, at })),
      projectiles: this.projectiles.map(({ id, kind, x, y, z, vx, vy, vz, size }) => ({ id, kind, x, y, z, vx, vy, vz, size })),
      waves: this.waves.map(({ id, kind, x, y, z, dx, dz, start, width, height, travel }) => ({ id, kind, x, y, z, dx, dz, start, width, height, travel })),
      pools: this.pools.map(({ id, x, y, z, r, start, burst }) => ({ id, x, y, z, r, start, burst })),
      bubbles: this.bubbles.map(({ id, player, x, y, z, hp }) => ({ id, playerId: player.id, x, y, z, hp })),
      burns: this.burns.map(({ id, x, y, z, r, until }) => ({ id, x, y, z, r, until })),
      fx: this.fx.map((f) => ({ ...f })) };
  }
}
