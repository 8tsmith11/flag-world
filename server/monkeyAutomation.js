// The automation monkey roles (shared/monkeys.js): Operator, Rancher and
// Builder, plus the Monkey Signal switch. Mixed into MonkeyWorkers (see the
// end of server/monkeyWorkers.js), so `this` is the MonkeyWorkers and these
// use its movement, task and inventory helpers.
//
// Monkey Signal: a monkey whose home block (or the cell above it) touches a
// Monkey Signal only works while one of those signals is powered. Switched
// off it starts no new round of work but finishes the one it's on (the rest
// of an Operator's lap, a Rancher's feeding pair or cull, everything a
// Builder's supply trip brought), delivers or deposits, then walks home and
// sits. Tasks that begin a round are marked `starts` (see nextTask in
// server/monkeyWorkers.js; a pulse between thinks wakes it for one round).
// A guard still fights whatever hurts it or comes within
// MONKEY_SIGNAL.alertRange, then sits down again.
//
// Operator: walks its targets in order and right clicks each with its tool
// (operatorTool: the whitelist), pausing OPERATOR.pauseSeconds at each.
// Anything it gains (harvests) goes to its deposit (or the ground there).
//
// Rancher: counts the grown cows and calves in its pen. Calves and pairs
// already in love count toward the herd size. Too few: it feeds wheat (from
// its supply, else its deposit) to breedable grown cows, two at a time. Too
// many grown cows: it culls the oldest (Cow.born) with its tool, keeping the
// drops for its deposit. It never targets a calf.
//
// Builder: builds the confirmed job of the Blueprint Workbench it targets
// (config.bench; the Blueprint and its placement live in the bench, see
// server/blueprints.js; only its own team's bench). Builders on one job
// share it in lots (see "Build lots" below): each claims the lot it scores
// best (the quarry's score), reserving only the cells it can do itself:
// breaks with a hammer when the blueprint clears, placements of materials
// it carries or its own supply chest holds. In its lot it breaks first,
// then places, fetching from its supply chest only what the lot needs.
// With nothing it can do it waits at home and looks again. Done, the job's
// lots are rechecked every BLUEPRINT.recheckSeconds and repaired. What it
// breaks goes back into its supply chest.
import { BLOCK, getBlockDef, isDoor, doorState, doorBlock, isMatureCrop, isLiquid, isSolid, isCrop, canBreak }
  from '../shared/blocks.js';
import { ITEM, getItemDef } from '../shared/items.js';
import { OPERATOR, RANCHER, BLUEPRINT, MONKEY_SIGNAL, MONKEY_WORK as C, TICK_RATE } from '../shared/config.js';
import { penBox } from '../shared/monkeys.js';
import { signalInfo } from '../shared/signals.js';
import { attackStats, breakingStats } from '../shared/tools.js';
import { blueprintMatches, blueprintMaterial, buildReplaceable, jobPlan } from '../shared/blueprints.js';
import { lotScore } from './workLots.js';
import { hostileCandidates } from './hostility.js';
import { canSee } from './provocation.js';

const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const key = (p) => `${p.x},${p.y},${p.z}`;
const cellOf = (e) => ({ x: Math.floor(e.state.x), y: Math.floor(e.state.y + 0.01), z: Math.floor(e.state.z) });
const cloneStack = (s, count = s.count) => ({ ...s, count, ...(s.mods ? { mods: s.mods.map((m) => ({ ...m })) } : {}) });
const PAUSE_TICKS = Math.round(OPERATOR.pauseSeconds * TICK_RATE);
const RECHECK_TICKS = Math.round(BLUEPRINT.recheckSeconds * TICK_RATE);
// Build lots are BUILD_LOT x BUILD_LOT x 1, world-aligned.
const BUILD_LOT = BLUEPRINT.lot;

// The Operator's whitelist: what it does with the item in its tool slot.
//   hand        (empty) doors, levers, buttons, your drawbridges, ripe crops
//   lighter     TNT (explosive barrels) and anything else a lighter lights
//   hoe         tills grass or dirt
//   bucket      scoops up a water or lava source
//   waterBucket, lavaBucket   pours it on top of the target
// Anything else: it can't operate.
export const OPERATOR_TOOLS = { [ITEM.EMPTY_BUCKET]: 'bucket', [ITEM.WATER_BUCKET]: 'waterBucket', [ITEM.LAVA_BUCKET]: 'lavaBucket' };
export function operatorTool(stack) {
  if (!stack) return 'hand';
  if (OPERATOR_TOOLS[stack.item]) return OPERATOR_TOOLS[stack.item];
  const tool = getItemDef(stack.item).tool;
  return tool === 'lighter' || tool === 'hoe' ? tool : null;
}
// Items the tool slot takes besides tools (the Operator's buckets).
export const extraToolItems = new Set(Object.keys(OPERATOR_TOOLS).map(Number));

export const automationRoles = {
  // ---- Monkey Signal ----

  switchedOff(m) {
    const home = m.config.home;
    if (!home) return false;
    const w = this.game.world;
    let found = false;
    for (const base of [home, { x: home.x, y: home.y + 1, z: home.z }]) for (const [dx, dy, dz] of SIDES) {
      const info = signalInfo(w.getBlock(base.x + dx, base.y + dy, base.z + dz));
      if (info?.kind !== 'monkeySignal') continue;
      if (info.on) return false;
      found = true;
    }
    return found;
  },
  // A switched-off guard: hostile things that come too close count as
  // attacking it.
  offGuardAlert(m) {
    if (m.provoker) return;
    for (const t of hostileCandidates(this.game)) {
      if (t.team === m.team || t === m) continue;
      const d = Math.hypot(t.state.x - m.state.x, t.state.y - m.state.y, t.state.z - m.state.z);
      if (d <= MONKEY_SIGNAL.alertRange && canSee(this.game.world, { x: m.state.x, y: m.state.y + C.box.height * 0.85, z: m.state.z }, t)) {
        m.provoker = t; return;
      }
    }
  },

  // ---- Deposits ----

  depositTask(m, at = m.config.deposit, what = 'its deposit') {
    if (!at || !this.carried(m) || !this.tryable(m, at)) return null;
    if (!this.accepts(at, this.deliverable(m))) { m.status = what === 'its deposit' ? 'Deposit is full' : 'Supply chest is full'; return null; }
    return { kind: 'deposit', at, what, going: `Taking things to ${what}` };
  },
  act_deposit(m, t) {
    const c = this.container(t.at);
    let moved = 0;
    this.gesture(m);
    for (const { slot, stack, count } of this.deliverable(m)) {
      const load = cloneStack(stack, count);
      if (c) moved += this.insertInto(c, load);
      else {
        const e = this.game.spawnItem(load.item, load.count, t.at.x + 0.5, t.at.y + 1.15, t.at.z + 0.5, 0, 0, 0, 0.5, load.mods);
        if (e) e.monkeyDrop = m.id;
        moved += load.count; load.count = 0;
      }
      stack.count -= count - load.count;
      if (!stack.count) m.inventory.slots[slot] = null;
    }
    m.status = moved ? 'Delivered' : 'Deposit is full';
    return true;
  },
  // Items an Operator gains: kept for its deposit, or left where it got them.
  operatorGain(m, stack, p) {
    if (m.config.deposit) this.store(m, stack);
    else this.game.dropAt(stack.item, p.x, p.y, p.z, stack.count, stack.mods ?? null);
  },

  // ---- Operator ----

  operatorWork(m) {
    const targets = m.config.targets;
    if (!targets.length) { m.status = 'Select targets'; return null; }
    const deposit = this.depositTask(m);
    if (deposit) return deposit;
    if (!operatorTool(m.tool)) { m.status = `Can't operate anything with a ${getItemDef(m.tool.item).name}`; return null; }
    for (let i = 0; i < targets.length; i++) {
      const index = ((m.opIndex ?? 0) + i) % targets.length;
      if (!this.tryable(m, targets[index])) continue;
      // Wrapping round to an earlier target begins a new lap (a round).
      const starts = m.opLast === undefined || index <= m.opLast;
      if (starts && !m.mayStart) return null;
      return { kind: 'operate', at: targets[index], index, what: 'its target', going: 'Going to its next target', starts };
    }
    return null;
  },
  act_operate(m, t) {
    if (t.waitUntil !== undefined) return this.game.tick >= t.waitUntil;
    m.opIndex = (t.index + 1) % Math.max(1, m.config.targets.length); m.opLast = t.index;
    m.status = this.operate(m, t.at);
    this.gesture(m);
    this.game.teamProgress?.discover(m.team, 'operatorUsed');
    t.waitUntil = this.game.tick + PAUSE_TICKS;
    return false;
  },
  // One right click on block p with its tool. Returns its status.
  operate(m, p) {
    const g = this.game, w = g.world, id = w.getBlock(p.x, p.y, p.z), kind = operatorTool(m.tool);
    if (kind === 'hand') {
      const signal = signalInfo(id);
      if (signal?.kind === 'lever' || signal?.kind === 'button') {
        g.signals.use(p.x, p.y, p.z);
        return signal.kind === 'lever' ? 'Flipped a lever' : 'Pressed a button';
      }
      if (isDoor(id)) {
        const { facing, open, upper, reinforced } = doorState(id), lower = upper ? p.y - 1 : p.y;
        if (reinforced && w.doorTeams.get(`${p.x},${lower},${p.z}`) !== m.team) return 'That door is locked to it';
        if (open && (g.entityIn(p.x, lower, p.z) || g.entityIn(p.x, lower + 1, p.z))) return 'Someone is in the doorway';
        w.setBlock(p.x, lower, p.z, doorBlock(facing, !open, false, reinforced));
        w.setBlock(p.x, lower + 1, p.z, doorBlock(facing, !open, true, reinforced));
        return open ? 'Closed a door' : 'Opened a door';
      }
      if (id === BLOCK.DRAWBRIDGE) {
        const bridge = w.tileEntities.get(key(p));
        if (!bridge || bridge.team !== null && bridge.team !== m.team) return 'That drawbridge belongs to another team';
        const error = bridge.command(g, g.fluids.nodes.get(key(p)) ?? p, 'toggle');
        return error ?? 'Ran the drawbridge';
      }
      if (isMatureCrop(id)) {
        g.harvestCrop(p.x, p.y, p.z, (stack) => this.operatorGain(m, stack, p));
        return 'Harvested a crop';
      }
      return 'Nothing to do there with bare hands';
    }
    if (kind === 'lighter') {
      if (getBlockDef(id).ignite && g.explosives.light(p.x, p.y, p.z, m)) return 'Lit it';
      return 'Nothing to light there';
    }
    if (kind === 'hoe') {
      const above = w.getBlock(p.x, p.y + 1, p.z);
      if (id !== BLOCK.GRASS && id !== BLOCK.DIRT || isSolid(above) || isLiquid(above)) return 'Nothing to till there';
      if (getBlockDef(above).shape === 'plant') g.breakBlock(p.x, p.y + 1, p.z, 'hoe');
      w.setBlock(p.x, p.y, p.z, BLOCK.FARMLAND);
      return 'Tilled the soil';
    }
    if (kind === 'bucket') {
      if (id !== BLOCK.WATER && id !== BLOCK.LAVA) return 'No water or lava source there';
      w.setBlock(p.x, p.y, p.z, BLOCK.AIR);
      m.gear[0] = { item: id === BLOCK.LAVA ? ITEM.LAVA_BUCKET : ITEM.WATER_BUCKET, count: 1 };
      g.markNpcChanged?.(m); this.viewAll(m);
      return 'Filled its bucket';
    }
    // A full bucket pours on top of the target.
    const above = w.getBlock(p.x, p.y + 1, p.z);
    if (above !== BLOCK.AIR && !(isLiquid(above) && above !== BLOCK.WATER && above !== BLOCK.LAVA)) return 'No room to pour there';
    w.setBlock(p.x, p.y + 1, p.z, kind === 'lavaBucket' ? BLOCK.LAVA : BLOCK.WATER);
    m.gear[0] = { item: ITEM.EMPTY_BUCKET, count: 1 };
    g.markNpcChanged?.(m); this.viewAll(m);
    return 'Poured its bucket';
  },

  // ---- Rancher ----

  penCows(m, box) {
    const out = [];
    const center = { x: (box.x0 + box.x1 + 1) / 2, z: (box.z0 + box.z1 + 1) / 2 };
    const radius = Math.hypot(box.x1 - box.x0, box.z1 - box.z0) / 2 + 2;
    for (const cow of this.game.cows.nearbyValues?.(center, radius) ?? this.game.cows.values()) {
      if (cow.dead) continue;
      const c = cellOf(cow);
      if (c.x >= box.x0 && c.x <= box.x1 && c.z >= box.z0 && c.z <= box.z1 && c.y >= box.y0 && c.y <= box.y1) out.push(cow);
    }
    return out;
  },
  rancherWork(m) {
    const box = penBox(m.config), g = this.game, tick = g.tick;
    if (!box) { m.status = 'Select the pen'; return null; }
    if (box.x1 - box.x0 >= RANCHER.maxPen || box.z1 - box.z0 >= RANCHER.maxPen) { m.status = 'The pen is too big'; return null; }
    const deposit = this.depositTask(m);
    if (deposit && (!this.room(m) || this.carried(m) >= C.capacity)) return deposit;
    const cows = this.penCows(m, box), adults = cows.filter((c) => !c.baby), calves = cows.length - adults.length;
    const target = m.config.herdSize, near = (c) => Math.hypot(c.state.x - m.state.x, c.state.z - m.state.z);
    const loving = adults.filter((c) => (c.loveUntil ?? 0) > tick).length;
    // A count has to hold for a few thinks before it acts (a cow wandering
    // in or out of the pen for a moment doesn't start breeding or culling).
    const want = adults.length > target ? 'cull' : adults.length + calves + Math.floor(loving / 2) < target ? 'breed' : null;
    m.herdTrend = want && m.herdTrend?.want === want ? { want, n: m.herdTrend.n + 1 } : { want, n: 1 };
    const sure = m.herdTrend.n >= RANCHER.settleThinks || m.task?.kind === 'feed';
    if (want && !sure) { m.status = 'Counting the herd'; return deposit; }
    if (adults.length > target && m.mayStart) {
      const oldest = adults.filter((c) => this.tryable(m, cellOf(c))).sort((a, b) => a.born - b.born || a.id - b.id)[0];
      if (oldest) return { kind: 'cull', id: oldest.id, at: cellOf(oldest), what: 'a cow', going: 'Going to cull the oldest cow', starts: true };
    }
    // Feeding a pair: the first cow starts a round, its partner finishes it.
    const pairStart = loving % 2 === 0;
    if (adults.length + calves + Math.floor(loving / 2) < target && (m.mayStart || !pairStart)) {
      const ready = adults.filter((c) => g.canFeedCow(c) && this.tryable(m, cellOf(c)));
      if (ready.length >= (loving % 2 ? 1 : 2)) {
        if (m.count((i) => i === ITEM.WHEAT)) {
          const cow = ready.sort((a, b) => near(a) - near(b))[0];
          return { kind: 'feed', id: cow.id, at: cellOf(cow), what: 'a cow', going: 'Bringing wheat to a cow', starts: pairStart };
        }
        for (const at of [m.config.supply, m.config.deposit]) {
          const c = this.container(at);
          if (c && this.tryable(m, at) && this.sourceSlots(c).some((j) => c.slots[j]?.item === ITEM.WHEAT && !c.slots[j].mods?.length))
            return { kind: 'fetch', at, item: ITEM.WHEAT, count: RANCHER.wheatFetch, what: 'its wheat supply', going: 'Fetching wheat', starts: pairStart };
        }
        if (deposit) return deposit;
        m.status = m.config.supply ? 'Needs wheat in its supply' : 'Select a wheat supply';
        return null;
      }
      if (deposit) return deposit;
      m.status = adults.length < 2 ? 'Needs at least two grown cows in its pen' : 'Waiting for cows to be ready to breed';
      return null;
    }
    if (deposit) return deposit;
    m.status = `Herd is at its size (${adults.length} grown, ${calves} calves)`;
    return null;
  },
  // Keeps up with a moving cow; true once it's in reach (the act may run).
  nearCow(m, t, cow) {
    if (Math.hypot(cow.state.x - m.state.x, cow.state.y - m.state.y, cow.state.z - m.state.z) <= RANCHER.reach) return true;
    t.at = cellOf(cow); m.pathKey = null;
    return false;
  },
  act_feed(m, t) {
    const cow = this.game.cows.get(t.id);
    if (!cow || cow.baby || !this.game.canFeedCow(cow) || !m.count((i) => i === ITEM.WHEAT)) return true;
    if (!this.nearCow(m, t, cow)) return false;
    m.take(ITEM.WHEAT, 1);
    this.game.wheatCow(cow);
    this.gesture(m);
    m.status = 'Fed a cow';
    return true;
  },
  act_cull(m, t) {
    const cow = this.game.cows.get(t.id);
    if (!cow || cow.dead || cow.baby) return true;
    if (!this.nearCow(m, t, cow)) return false;
    const damage = m.tool ? attackStats(m.tool).damage : RANCHER.handDamage;
    m.state.yaw = Math.atan2(-(cow.state.x - m.state.x), -(cow.state.z - m.state.z));
    m.working = true; this.gesture(m);
    this.game.hurtCow(cow, damage, m, (stack) => this.store(m, stack));
    m.status = 'Culling a cow';
    if (cow.dead) { this.game.teamProgress?.event(m.team, 'rancherCulled'); return true; }
    return false;
  },

  // ---- Builder ----

  // A workbench changed: its Builders' screens show the new job.
  benchChanged(benchKey) {
    for (const p of this.game.players.values()) {
      const m = p.monkeyViewing != null && this.game.npcs.get(p.monkeyViewing);
      if (m?.config?.role === 'builder' && m.config.bench && key(m.config.bench) === benchKey) this.view(p, m);
    }
  },
  // The workbench it targets, if it is still there and its team's.
  benchOf(m) {
    const c = m.config.bench && this.container(m.config.bench);
    return c?.kind === 'blueprintBench' && (c.team == null || c.team === m.team) ? c : null;
  },
  // The job it builds: { id, bp, job } or why it can't (a status).
  benchJob(m) {
    if (!m.config.bench) return 'Select a blueprint workbench';
    const bench = this.benchOf(m);
    return bench ? bench.activeJob() : 'Its blueprint workbench is missing';
  },
  canClear(m, bp) { return !!bp.clear && getItemDef(m.tool?.item).tool === 'hammer'; },
  // Whether a block may be built over (air, liquids, loose plants).
  replaceable(id) { return buildReplaceable(id); },
  // Whether a block with a `support` (torches, levers) has it.
  supported(cell) {
    const s = getBlockDef(cell.id).support;
    if (!s) return true;
    const id = this.game.world.getBlock(cell.x + s[0], cell.y + s[1], cell.z + s[2]);
    return isSolid(id) && !isDoor(id);
  },
  // ---- Build lots ----
  // A workbench job is split into lots of BUILD_LOT x BUILD_LOT columns one
  // block tall (world-aligned), shared by every Builder targeting the bench
  // (server/workLots.js, one table per job). Each column of lots goes
  // bottom-up: only its lowest lot with work its crew can do is open (the
  // column's frontier), and the frontiers drop back to the bottom every
  // BLUEPRINT.recheckSeconds, which is how finished lots get repaired.

  // The bench's job with its columns, shared by its builders; rebuilt when
  // the Blueprint or placement changes (confirmation doesn't count).
  buildJob(found, benchKey) {
    this.buildJobs ??= new Map();
    const { x, y, z, rot, mirror, repeat } = found.job, sig = JSON.stringify([found.id, x, y, z, rot, mirror, repeat ?? null]);
    let j = this.buildJobs.get(benchKey);
    if (j?.sig === sig) return j;
    const plan = jobPlan(found.bp, found.job), b = plan.box, columns = [];
    for (let lx = Math.floor(b.x0 / BUILD_LOT); lx <= Math.floor(b.x1 / BUILD_LOT); lx++)
      for (let lz = Math.floor(b.z0 / BUILD_LOT); lz <= Math.floor(b.z1 / BUILD_LOT); lz++)
        columns.push({ lx, lz, x0: Math.max(lx * BUILD_LOT, b.x0), x1: Math.min(lx * BUILD_LOT + BUILD_LOT - 1, b.x1),
          z0: Math.max(lz * BUILD_LOT, b.z0), z1: Math.min(lz * BUILD_LOT + BUILD_LOT - 1, b.z1), y: b.y0 });
    this.jobSerial = (this.jobSerial ?? 0) + 1;
    j = { sig, scope: `build:${benchKey}:${this.jobSerial}`, bp: found.bp, plan, columns, rescanAt: this.game.tick + RECHECK_TICKS };
    this.buildJobs.set(benchKey, j);
    return j;
  },
  lotKey(col, y) { return `${col.lx}:${col.lz}:${y}`; },
  // The work a cell of the job needs now: null, { kind: 'break', cur } or
  // { kind: 'place', item } (a door's upper half comes with its lower half).
  cellWork(want, cur, clear) {
    if (want === BLOCK.AIR) return !this.replaceable(cur) && !getBlockDef(cur).tileEntity ? { kind: 'break', cur } : null;
    if (blueprintMatches(cur, want)) return null;
    if (this.replaceable(cur)) { const item = blueprintMaterial(want); return item === null ? null : { kind: 'place', item }; }
    return clear && !getBlockDef(cur).tileEntity ? { kind: 'break', cur } : null;
  },
  // Every cell of the job in lot (col, y): fn(cell, work) for those with work.
  eachLotCell(j, col, y, fn) {
    const w = this.game.world, clear = !!j.bp.clear;
    for (let x = col.x0; x <= col.x1; x++) for (let z = col.z0; z <= col.z1; z++) {
      const want = j.plan.want(x, y, z);
      if (want === null) continue;
      const work = this.cellWork(want, w.getBlock(x, y, z), clear);
      if (work && fn({ x, y, z, id: want }, work) === false) return;
    }
  },
  // The builders on this bench's job and what they can do between them
  // (the strongest hammer, if it clears; every material carried or in their
  // supply chests). Once per tick per job.
  buildCrew(j, benchKey, team) {
    const tick = this.game.tick;
    if (j.crewTick === tick) return j.crew;
    let hammer = -1;
    const materials = new Set();
    for (const o of this.game.npcs.values()) {
      if (o.dead || o.baby || o.team !== team || o.config?.role !== 'builder' || !o.config.bench || key(o.config.bench) !== benchKey) continue;
      if (this.canClear(o, j.bp)) hammer = Math.max(hammer, breakingStats(o.tool).strength);
      for (const s of o.inventory.slots) if (s && !s.mods?.length) materials.add(s.item);
      const supply = o.config.supply && this.container(o.config.supply);
      for (const s of supply?.slots ?? []) if (s && !s.mods?.length) materials.add(s.item);
    }
    j.crew = { hammer, materials }; j.crewTick = tick;
    return j.crew;
  },
  // The lowest lot of a column with work its crew can do, or null. Lots it
  // passes that still have work no one can do (missing materials, no
  // hammer, no support yet) leave a note in col.unmet: an item id, or
  // 'clear' for blocks in the way; they come back at the next recheck.
  frontier(j, col, crew) {
    const top = j.plan.box.y1;
    while (col.y <= top) {
      let holds = false;
      this.eachLotCell(j, col, col.y, (cell, work) => {
        holds = work.kind === 'break' ? crew.hammer >= 0 && canBreak(work.cur, crew.hammer)
          : crew.materials.has(work.item) && this.supported(cell);
        if (!holds) col.unmet ??= work.kind === 'break' ? 'clear' : crew.materials.has(work.item) ? 'support' : work.item;
        return !holds;
      });
      if (holds) return col.y;
      col.y++;
    }
    return null;
  },
  // A build claim counts while its monkey still builds this bench's job with
  // the same tool (death, a role, team, bench or tool change end it).
  liveBuildClaim(benchKey, team, id, c) {
    const o = this.game.npcs.get(id);
    return !!o && !o.dead && o.team === team && o.config?.role === 'builder' && !!o.config.bench && key(o.config.bench) === benchKey
      && breakingStats(o.tool).strength === c.strength;
  },
  builderWork(m) {
    const found = this.benchJob(m), g = this.game, tick = g.tick;
    if (typeof found === 'string') { m.status = found; m.buildNeeds = null; this.releaseClaim(m); return null; }
    if (!m.config.supply) { m.status = 'Select a supply chest'; return null; }
    const benchKey = key(m.config.bench), j = this.buildJob(found, benchKey), crew = this.buildCrew(j, benchKey, m.team);
    if (tick >= j.rescanAt) { for (const col of j.columns) { col.y = j.plan.box.y0; col.unmet = null; } j.rescanAt = tick + RECHECK_TICKS; }
    const strength = breakingStats(m.tool).strength, clears = this.canClear(m, j.bp) && m.mayStart;
    const supply = this.container(m.config.supply);
    const inSupply = new Set(m.mayStart ? (supply?.slots ?? []).filter((s) => s && !s.mods?.length).map((s) => s.item) : []);
    const carries = (item) => m.count((i) => i === item) > 0;
    const { reserved, claimed } = this.lots.others(j.scope, m, (id, c) => this.liveBuildClaim(benchKey, m.team, id, c));
    let best = null, anyWork = false, lacking = null, needsHammer = false;
    for (const col of j.columns) {
      const y = this.frontier(j, col, crew);
      if (col.unmet != null) {
        anyWork = true;
        if (col.unmet === 'clear') needsHammer = true; else if (col.unmet !== 'support') lacking ??= col.unmet;
      }
      if (y === null) continue;
      anyWork = true;
      const mine = [];
      this.eachLotCell(j, col, y, (cell, work) => {
        if (reserved.has(key(cell))) return;
        if (work.kind === 'break') {
          if (!clears || !canBreak(work.cur, strength)) { needsHammer ||= !this.canClear(m, j.bp); return; }
          if (g.entityIn(cell.x, cell.y, cell.z) || !this.tryable(m, cell)) return;
          mine.push({ ...cell, kind: 'break' });
        } else {
          if (!carries(work.item) && !inSupply.has(work.item)) { lacking ??= work.item; return; }
          if (!this.supported(cell) || g.entityIn(cell.x, cell.y, cell.z) || !this.tryable(m, cell)) return;
          mine.push({ ...cell, kind: 'place', item: work.item });
        }
      });
      if (!mine.length) continue;
      const k = this.lotKey(col, y);
      const score = lotScore(m.state, mine[0], y - j.plan.box.y0, claimed, { last: k === m.lastBuildLot });
      if (!best || score < best.score) best = { k, mine, score };
    }
    // The materials its lot needs stay with it; anything else (what it
    // broke, leftovers) goes back to the supply chest.
    const needs = new Map();
    for (const c of best?.mine ?? []) if (c.kind === 'place') needs.set(c.item, (needs.get(c.item) ?? 0) + 1);
    m.buildNeeds = new Set(needs.keys());
    const junk = this.deliverable(m);
    if (junk.length && (!this.room(m) || !best)) {
      const d = this.depositTask(m, m.config.supply, 'its supply');
      if (d) return d;
    }
    if (!best) {
      this.releaseClaim(m);
      m.status = !anyWork ? 'Built; watching for damage' : lacking !== null ? `Waiting for materials: ${getItemDef(lacking).name}`
        : needsHammer ? (j.bp.clear ? 'Leaving the clearing to a Builder with a hammer' : 'Blocked: something is in the way')
          : 'Waiting for room to build';
      m.idleUntil = tick + (anyWork ? C.idleRecheckTicks : RECHECK_TICKS);
      return null;
    }
    // Claim the lot: only the cells it can do itself.
    const { k, mine } = best;
    this.lots.claim(m, j.scope, k, { strength, cells: new Set(mine.map(key)), at: mine[0] });
    m.lastBuildLot = k;
    const near = (c) => Math.hypot(c.x + 0.5 - m.state.x, c.y - m.state.y, c.z + 0.5 - m.state.z);
    // Clearing and supply trips start rounds; placing what it carries
    // finishes one (switched off, it still places everything it fetched).
    const breaks = mine.filter((c) => c.kind === 'break').sort((a, b) => near(a) - near(b));
    if (breaks.length) return { kind: 'break', at: breaks[0], cells: breaks.filter((c) => Math.hypot(c.x - breaks[0].x, c.y - breaks[0].y, c.z - breaks[0].z) <= 2).slice(0, 8).reverse(),
      lot: k, what: 'a block in the way', going: 'Clearing the site', starts: true,
      check: (c, id) => !this.replaceable(id) && !blueprintMatches(id, c.id ?? BLOCK.AIR) };
    const ready = mine.filter((c) => c.kind === 'place' && carries(c.item)).sort((a, b) => near(a) - near(b))[0];
    if (ready) return { kind: 'build', at: ready, cell: ready, lot: k, what: 'the build', going: 'Building' };
    // Fetch only what this lot needs (and that the chest has).
    if (supply && m.mayStart && this.tryable(m, m.config.supply) && this.room(m))
      return { kind: 'fetchMaterials', at: m.config.supply, needs, lot: k, what: 'its supply chest', going: 'Fetching materials', starts: true };
    this.releaseClaim(m);
    m.status = !supply ? 'Its supply chest is missing' : 'Waiting for room to carry materials';
    return null;
  },
  act_fetchMaterials(m, t) {
    const c = this.container(t.at);
    if (!c) { m.status = 'Its supply chest is missing'; return true; }
    this.gesture(m);
    let taken = 0;
    for (let i = 0; i < c.slots.length; i++) {
      const s = c.slots[i];
      if (!s || s.mods?.length || !t.needs.has(s.item)) continue;
      const want = Math.min(s.count, t.needs.get(s.item) - m.count((it) => it === s.item));
      if (want <= 0) continue;
      const n = want - m.inventory.add(s.item, want);
      if (!n) continue;
      s.count -= n; taken += n; c.dirty = true;
      if (!s.count) c.slots[i] = null;
    }
    m.status = taken ? 'Carrying materials' : 'Waiting for materials';
    return true;
  },
  act_build(m, t) {
    const g = this.game, c = t.cell, cur = g.world.getBlock(c.x, c.y, c.z), item = blueprintMaterial(c.id);
    if (!this.replaceable(cur) || blueprintMatches(cur, c.id) || !m.count((i) => i === item) || !this.supported(c)) return true;
    if (g.entityIn(c.x, c.y, c.z) || isDoor(c.id) && g.entityIn(c.x, c.y + 1, c.z)) { m.status = 'Waiting for room to build'; return true; }
    if (isDoor(c.id) && !this.replaceable(g.world.getBlock(c.x, c.y + 1, c.z))) return true;
    m.take(item, 1);
    g.placeBuilt(c.x, c.y, c.z, c.id, m.team);
    this.gesture(m);
    g.teamProgress?.event(m.team, 'builderPlaced');
    m.status = 'Building';
    return true;
  },
  // The data the monkey screen needs for ghost blocks and the placement panel.
  // (The bench's Blueprint and job, or why there is none.)
  builderView(m) {
    const bench = this.benchOf(m), found = bench?.blueprint();
    if (!found) return { problem: this.benchJob(m) };
    const { bp } = found;
    return { id: found.id, name: bp.name, tip: bp.tip, size: bp.size, clear: bp.clear, blocks: bp.blocks, canClear: this.canClear(m, bp),
      job: bench.job, problem: typeof bench.activeJob() === 'string' ? bench.activeJob() : null };
  },
};
