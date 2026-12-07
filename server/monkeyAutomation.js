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
// server/blueprints.js; only its own team's bench), one layer at a time
// from the bottom: in a layer it first
// breaks what doesn't belong (only with a hammer and the blueprint's clear
// flag), then places what it has materials for. Materials come from its
// supply chest; when the layer's are missing everywhere it waits at home and
// looks again. Done, it rechecks the build every BLUEPRINT.recheckSeconds
// and repairs it. What it breaks goes back into its supply chest.
import { BLOCK, getBlockDef, isDoor, doorState, doorBlock, isMatureCrop, isLiquid, isSolid, isCrop, canBreak }
  from '../shared/blocks.js';
import { ITEM, getItemDef } from '../shared/items.js';
import { OPERATOR, RANCHER, BLUEPRINT, MONKEY_SIGNAL, MONKEY_WORK as C, TICK_RATE } from '../shared/config.js';
import { penBox } from '../shared/monkeys.js';
import { signalInfo } from '../shared/signals.js';
import { attackStats, breakingStats } from '../shared/tools.js';
import { placementCells, blueprintMatches, blueprintMaterial, buildReplaceable } from '../shared/blueprints.js';
import { hostileCandidates } from './hostility.js';
import { canSee } from './provocation.js';

const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const key = (p) => `${p.x},${p.y},${p.z}`;
const cellOf = (e) => ({ x: Math.floor(e.state.x), y: Math.floor(e.state.y + 0.01), z: Math.floor(e.state.z) });
const cloneStack = (s, count = s.count) => ({ ...s, count, ...(s.mods ? { mods: s.mods.map((m) => ({ ...m })) } : {}) });
const PAUSE_TICKS = Math.round(OPERATOR.pauseSeconds * TICK_RATE);
const RECHECK_TICKS = Math.round(BLUEPRINT.recheckSeconds * TICK_RATE);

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
  // What the build still needs: the lowest layer with work, as
  // { y, breaks: [cell], places: [cell] }, plus every remaining material.
  buildPlan(m, bp, cells) {
    const w = this.game.world, clear = this.canClear(m, bp), strength = breakingStats(m.tool).strength;
    const needs = new Map();
    let layer = null;
    for (const cell of cells) {
      const cur = w.getBlock(cell.x, cell.y, cell.z);
      let action = null;
      if (cell.id === BLOCK.AIR) {
        if (!this.replaceable(cur) && clear && canBreak(cur, strength) && !getBlockDef(cur).tileEntity) action = 'break';
      } else if (!blueprintMatches(cur, cell.id)) {
        if (this.replaceable(cur)) action = blueprintMaterial(cell.id) === null ? null : 'place';
        else if (clear && canBreak(cur, strength) && !getBlockDef(cur).tileEntity) action = 'break';
      }
      if (!action) continue;
      if (action === 'place') { const item = blueprintMaterial(cell.id); needs.set(item, (needs.get(item) ?? 0) + 1); }
      if (!layer || cell.y < layer.y) layer = { y: cell.y, breaks: [], places: [] };
      if (cell.y === layer.y) layer[action === 'break' ? 'breaks' : 'places'].push(cell);
    }
    return { layer, needs };
  },
  builderWork(m) {
    const found = this.benchJob(m), g = this.game;
    if (typeof found === 'string') { m.status = found; m.buildNeeds = null; return null; }
    const place = found.job;
    if (!m.config.supply) { m.status = 'Select a supply chest'; return null; }
    const sig = JSON.stringify([found.id, place]);
    if (m.build?.sig !== sig) m.build = { sig, cells: placementCells(found.bp, place) };
    const { layer, needs } = this.buildPlan(m, found.bp, m.build.cells);
    m.buildNeeds = new Set(needs.keys());
    // What it broke goes back to the supply chest.
    const junk = this.deliverable(m);
    if (junk.length && (!this.room(m) || !layer)) {
      const d = this.depositTask(m, m.config.supply, 'its supply');
      if (d) return d;
    }
    if (!layer) { m.status = 'Built; watching for damage'; m.idleUntil = g.tick + RECHECK_TICKS; return null; }
    const near = (c) => Math.hypot(c.x + 0.5 - m.state.x, c.y - m.state.y, c.z + 0.5 - m.state.z);
    const free = (c) => this.tryable(m, c) && !g.entityIn(c.x, c.y, c.z);
    // Clearing and supply trips start rounds; placing what it carries
    // finishes one (switched off, it still places everything it fetched).
    const breakCell = m.mayStart && layer.breaks.filter(free).sort((a, b) => near(a) - near(b))[0];
    if (breakCell) return { kind: 'break', at: breakCell, cells: [breakCell], what: 'a block in the way', going: 'Clearing the site',
      starts: true, check: (c, id) => !this.replaceable(id) && !blueprintMatches(id, c.id ?? BLOCK.AIR) };
    const placeable = layer.places.filter((c) => free(c) && this.supported(c));
    const ready = placeable.filter((c) => m.count((i) => i === blueprintMaterial(c.id)) > 0).sort((a, b) => near(a) - near(b))[0];
    if (ready) return { kind: 'build', at: ready, cell: ready, what: 'the build', going: 'Building' };
    // Fetch this layer's materials (and whatever else of the build fits),
    // only if the chest holds something it still lacks: otherwise it waits
    // at home, not by the chest.
    const supply = this.container(m.config.supply);
    const want = new Map(layer.places.map((c) => [blueprintMaterial(c.id), 0]));
    const lacks = (item) => m.count((i) => i === item) < (needs.get(item) ?? 0);
    if (supply && m.mayStart && this.tryable(m, m.config.supply) && this.room(m)
      && supply.slots.some((s) => s && !s.mods?.length && lacks(s.item)))
      return { kind: 'fetchMaterials', at: m.config.supply, needs, what: 'its supply chest', going: 'Fetching materials', starts: true };
    const name = getItemDef([...want.keys()].find((item) => !m.count((i) => i === item)) ?? [...want.keys()][0]).name;
    m.status = !supply ? 'Its supply chest is missing' : placeable.length ? `Waiting for materials: ${name}` : 'Waiting for room to build';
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
