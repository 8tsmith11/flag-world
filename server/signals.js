// Signals: wires, sources, gates and the blocks that react to power
// (block kinds in shared/signals.js, tuning in SIGNALS in shared/config.js).
//
// Range: every power input reaches wire up to SIGNALS.wireRange blocks away,
// counted along wire face to face (wire touching the input is at distance
// 1). There are no strength levels: wire in range is fully on, wire beyond
// it is off. Inputs are sources (lever, button, plate, day sensor, clock)
// and gates (from their top and bottom faces); every gate starts a fresh
// range. Each input's reach (the wire in range and the non-wire blocks
// touching it) is found by a flood fill whenever wire or a source or gate
// comes or goes, never per tick. At runtime each wire keeps a count of the
// on inputs reaching it, so a source flipping only walks its own reach, and
// a change arrives the same tick.
//
// Powered blocks: a lever, button or pressure plate powers the block it's
// attached to (the wall it hangs on, or the block under it) if that block
// conducts (conductsPower: solid full-cube building blocks). That block is
// part of the source: while the source is on it powers everything touching
// it, wire included (that wire is at distance 1 from the source). It never
// relays: wire and gate outputs never power a block, a powered block never
// powers another, and it never starts a fresh range. Powered blocks are
// found with the reaches, again when a source's support changes.
//
// What powers a block: a powered wire touching it, a source that's on
// touching it, a powered block touching it, or a lit gate directly above or
// below it. Ordinary blocks never pass power on, and gates only output from
// their top and bottom.
//
// Gates read their four sides and answer a tick later (a delay gate after
// its delay, both edges, so pulses keep their length; a latch flips on each
// rising edge; a Signal Extender turns on a tick after any side is powered
// and off only once its sides have been off for its hold time, a new input
// restarting the wait). That one-tick step is what
// keeps feedback loops from locking up: within a tick, power only flows from
// sources and gates to networks to receivers. A runaway circuit is also
// capped at SIGNALS.maxGateChangesPerTick gate changes a tick (the rest wait
// a tick).
//
// Reactors act on edges of their power (and once when first seen powered):
// doors open while powered and close after (both halves count), drawbridges
// extend and retract (Drawbridge.command), explosive barrels are lit
// (Explosives.ignite), lamps and Monkey Signals light. One that can't follow
// right now (a closing door with someone in it, a moving drawbridge) tries
// again every SIGNALS.retrySeconds. Reinforced doors and drawbridges only
// count power from signal blocks placed by their own team.
//
// On/off states live in the block ids (shared/signals.js), so they are saved,
// sent and drawn like any block; the rest (clock periods, delays, latch and
// button state, who placed what) is save()d.
import { SIGNALS, TICK_RATE } from '../shared/config.js';
import { BLOCK, isDoor, doorState, doorBlock, getBlockDef, conductsPower } from '../shared/blocks.js';
import { signalInfo, withSignal, SIGNAL_SOURCES, SIGNAL_GATES, SIGNAL_USABLE } from '../shared/signals.js';
import { playerBoxOf } from '../shared/physics.js';
import { S2C } from '../shared/protocol.js';

const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const FLAT = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
const key = (x, y, z) => `${x},${y},${z}`;
const parse = (k) => k.split(',').map(Number);
const RETRY_TICKS = Math.round(SIGNALS.retrySeconds * TICK_RATE);
// Sources and gates are power inputs: each has its own reach along wire.
const isInput = (kind) => SIGNAL_SOURCES.includes(kind) || SIGNAL_GATES.includes(kind);

export class SignalSystem {
  constructor(game) {
    this.game = game;
    this.wires = new Set();
    // Input (source or gate) position -> { wires }: the wire within its range.
    this.reach = new Map();
    // Wire position -> how many on inputs reach it (on while above 0).
    this.wireCount = new Map();
    // Support position -> the levers, buttons and plates attached to it;
    // powered block position -> those of them it conducts for.
    this.supportOf = new Map();
    this.poweredBlocks = new Map();
    // Sources, gates and lit blocks by position.
    this.comps = new Map();
    // Who placed each signal block (team index), for team-owned reactors.
    this.teams = new Map();
    // Reactor position -> the power it last followed.
    this.memory = new Map();
    this.retry = new Map();
    this.schedule = new Map();
    this.dirtyCells = new Set();
    this.topologyDirty = false;
    this.writing = false;
  }

  get world() { return this.game.world; }

  // ---- Blocks coming and going ----

  // The block hook (Game's onBlockChanged) for every change, and loading.
  changed(x, y, z, id, oldId) {
    if (this.writing) return;
    const k = key(x, y, z), now = signalInfo(id), old = signalInfo(oldId);
    // A source's support changed: whether it's a powered block may have.
    if (this.supportOf.has(k) && conductsPower(id) !== conductsPower(oldId)) { this.topologyDirty = true; this.neighboursDirty(x, y, z); }
    const same = now && old && now.kind === old.kind && now.attach === old.attach;
    if (old && !same) this.remove(k, old);
    if (now && !same) this.add(k, now);
    // Only signal blocks and reactors have anything to re-read (a blast
    // breaking hundreds of plain blocks shouldn't queue them all).
    if (now || isDoor(id) || id === BLOCK.DRAWBRIDGE || id === BLOCK.EXPLOSIVE_BARREL) this.dirtyCells.add(k);
    else { this.memory.delete(k); this.retry.delete(k); }
  }
  add(k, info) {
    const [x, y, z] = parse(k);
    if (info.kind === 'wire') { this.wires.add(k); this.topologyDirty = true; return; }
    const comp = { key: k, x, y, z, kind: info.kind, out: info.on && (SIGNAL_SOURCES.includes(info.kind) || SIGNAL_GATES.includes(info.kind)) };
    if (info.kind === 'clock') { comp.period = SIGNALS.defaultClock; comp.start = this.game.tick; }
    if (info.kind === 'delay') comp.delay = SIGNALS.defaultDelay;
    // gen: bumped whenever the hold starts or is cut short, so a scheduled
    // off from an older hold is ignored.
    if (info.kind === 'extender') { comp.hold = SIGNALS.defaultExtender; comp.gen = 0; }
    if (info.kind === 'latch') comp.state = comp.out;
    if (info.kind === 'button' && comp.out) comp.until = this.game.tick + SIGNALS.buttonTicks;
    const support = getBlockDef(this.world.getBlock(x, y, z)).support;
    if (support && SIGNAL_SOURCES.includes(info.kind)) {
      comp.support = key(x + support[0], y + support[1], z + support[2]);
      if (!this.supportOf.has(comp.support)) this.supportOf.set(comp.support, new Set());
      this.supportOf.get(comp.support).add(k);
    }
    this.comps.set(k, comp);
    if (isInput(comp.kind)) this.topologyDirty = true;
    this.neighboursDirty(x, y, z);
  }
  remove(k, info) {
    const [x, y, z] = parse(k);
    this.teams.delete(k);
    if (info.kind === 'wire') { this.wires.delete(k); this.topologyDirty = true; }
    else {
      const comp = this.comps.get(k);
      this.comps.delete(k);
      if (isInput(info.kind)) this.topologyDirty = true;
      if (comp?.support) {
        const set = this.supportOf.get(comp.support);
        set?.delete(k); if (!set?.size) this.supportOf.delete(comp.support);
        this.neighboursDirty(...parse(comp.support));
      }
    }
    this.neighboursDirty(x, y, z);
  }
  // Signal blocks placed by someone remember their team.
  placed(x, y, z, team) {
    if (team !== null && team !== undefined && signalInfo(this.world.getBlock(x, y, z))) this.teams.set(key(x, y, z), team);
  }
  neighboursDirty(x, y, z) {
    for (const [dx, dy, dz] of SIDES) {
      const n = key(x + dx, y + dy, z + dz);
      if (!this.wires.has(n)) this.dirtyCells.add(n);
    }
  }

  // ---- Reach ----

  // Whether comp (a source or gate at `from`) powers the cell `to` beside it.
  emits(comp, to) {
    if (!comp?.out) return false;
    if (SIGNAL_SOURCES.includes(comp.kind)) return true;
    return SIGNAL_GATES.includes(comp.kind) && to[0] === comp.x && to[2] === comp.z && Math.abs(to[1] - comp.y) === 1;
  }
  // The cells an input powers itself: a source every side, a gate its top
  // and bottom.
  outputCells(comp) {
    if (SIGNAL_GATES.includes(comp.kind)) return [[comp.x, comp.y + 1, comp.z], [comp.x, comp.y - 1, comp.z]];
    return SIDES.map(([dx, dy, dz]) => [comp.x + dx, comp.y + dy, comp.z + dz]);
  }
  // The block a lever, button or plate powers (its support, if it
  // conducts), else null.
  poweredBlockOf(comp) {
    return comp.support && conductsPower(this.world.getBlock(...parse(comp.support))) ? comp.support : null;
  }
  // Flood fill along wire from the input's own cells (and its powered
  // block's), out to wireRange (breadth first, so each wire gets its
  // shortest distance).
  findReach(comp) {
    const cells = this.outputCells(comp), block = this.poweredBlockOf(comp);
    if (block) { const [x, y, z] = parse(block); for (const [dx, dy, dz] of SIDES) cells.push([x + dx, y + dy, z + dz]); }
    const seeds = [...new Set(cells.map((c) => key(...c)))].filter((k) => this.wires.has(k));
    const dist = new Map(seeds.map((k) => [k, 1])), queue = [...seeds];
    for (let i = 0; i < queue.length; i++) {
      const k = queue[i], d = dist.get(k);
      if (d >= SIGNALS.wireRange) continue;
      const [x, y, z] = parse(k);
      for (const [dx, dy, dz] of SIDES) {
        const n = key(x + dx, y + dy, z + dz);
        if (this.wires.has(n) && !dist.has(n)) { dist.set(n, d + 1); queue.push(n); }
      }
    }
    return { wires: queue, block };
  }
  rebuild() {
    this.topologyDirty = false;
    this.reach.clear(); this.poweredBlocks.clear();
    const count = new Map();
    for (const comp of this.comps.values()) {
      if (!isInput(comp.kind)) continue;
      const r = this.findReach(comp);
      this.reach.set(comp.key, r);
      if (r.block) { if (!this.poweredBlocks.has(r.block)) this.poweredBlocks.set(r.block, []); this.poweredBlocks.get(r.block).push(comp.key); }
      if (comp.out) for (const w of r.wires) count.set(w, (count.get(w) ?? 0) + 1);
    }
    this.wireCount = count;
    for (const w of this.wires) this.showWire(w);
  }
  // Writes a wire's look from its count; true if it changed (its
  // neighbours then re-read their power).
  showWire(w) {
    const [x, y, z] = parse(w), id = this.world.getBlock(x, y, z), on = (this.wireCount.get(w) ?? 0) > 0;
    if (signalInfo(id)?.on === on) return false;
    this.write(x, y, z, withSignal(id, on));
    this.neighboursDirty(x, y, z);
    return true;
  }
  // An input switched on or off: count it in or out of its reach.
  inputChanged(comp, on) {
    const r = this.reach.get(comp.key);
    if (!r || this.topologyDirty) return;   // the coming rebuild counts it
    if (r.block) this.neighboursDirty(...parse(r.block));
    for (const w of r.wires) {
      const n = (this.wireCount.get(w) ?? 0) + (on ? 1 : -1);
      if (n > 0) this.wireCount.set(w, n); else this.wireCount.delete(w);
      if ((n > 0) !== (n - (on ? 1 : -1) > 0)) this.showWire(w);
    }
  }

  // ---- What a block receives ----

  // Whether the neighbour at n powers cell c. `team`: only signal blocks of
  // that team count (reinforced doors, drawbridges).
  powers(n, c, team = null) {
    const k = key(...n);
    // A powered block: on while a source it conducts for is, with that
    // source's team.
    const sources = this.poweredBlocks.get(k);
    if (sources) return sources.some((s) => this.comps.get(s)?.out && (team === null || team === undefined || this.teams.get(s) === team));
    if (team !== null && team !== undefined && this.teams.get(k) !== team) return false;
    if (this.wires.has(k)) return (this.wireCount.get(k) ?? 0) > 0;
    return this.emits(this.comps.get(k), c);
  }
  poweredAt(x, y, z, team = null) {
    return SIDES.some(([dx, dy, dz]) => this.powers([x + dx, y + dy, z + dz], [x, y, z], team));
  }
  // How many of a gate's four sides are powered.
  sidesPowered(comp) {
    const c = [comp.x, comp.y, comp.z];
    return FLAT.reduce((n, [dx, , dz]) => n + (this.powers([comp.x + dx, comp.y, comp.z + dz], c) ? 1 : 0), 0);
  }

  // ---- Per tick ----

  tick(tick) {
    if (this.topologyDirty) this.rebuild();
    this.gateChanges = 0;
    for (const comp of this.comps.values()) this.stepSource(comp, tick);
    const due = this.schedule.get(tick);
    if (due) {
      this.schedule.delete(tick);
      for (const [i, { key: k, value, gen }] of due.entries()) {
        const comp = this.comps.get(k);
        if (!comp || !SIGNAL_GATES.includes(comp.kind)) continue;
        if (gen !== undefined) { if (gen !== comp.gen) continue; comp.holding = false; }
        // A runaway circuit: the rest of this tick's changes wait a tick.
        if (this.gateChanges >= SIGNALS.maxGateChangesPerTick) { for (const e of due.slice(i)) this.later(1, e.key, e.value, e.gen); break; }
        if (comp.pending === value) delete comp.pending;
        if (comp.out !== value) { this.gateChanges++; this.setOut(comp, value); }
      }
    }
    for (const [k, at] of this.retry) if (tick >= at) { this.retry.delete(k); this.dirtyCells.add(k); }
    let budget = SIGNALS.maxCellsPerTick;
    while (this.dirtyCells.size && budget > 0) {
      const cells = [...this.dirtyCells]; this.dirtyCells.clear();
      for (const k of cells) { if (budget-- <= 0) { this.dirtyCells.add(k); continue; } this.evaluate(k, tick); }
    }
  }
  stepSource(comp, tick) {
    if (comp.kind === 'button') { if (comp.out && tick >= (comp.until ?? 0)) this.setOut(comp, false); }
    else if (comp.kind === 'plate') this.setOut(comp, this.plateOccupied(comp));
    else if (comp.kind === 'daySensor') { if (tick % 10 === 0 || comp.fresh !== false) { comp.fresh = false; this.setOut(comp, this.game.dayTime() < 0.5); } }
    else if (comp.kind === 'clock') {
      const period = Math.max(1, Math.round(comp.period * TICK_RATE));
      this.setOut(comp, ((tick - comp.start) % period + period) % period < SIGNALS.clockPulseTicks);
    }
  }
  plateOccupied(comp) {
    const g = this.game, x = comp.x, y = comp.y, z = comp.z, at = { x: x + 0.5, z: z + 0.5 };
    const on = (e) => {
      if (!e || e.dead || e.connected === false) return false;
      const s = e.state, box = playerBoxOf(s);
      return s.x + box.halfW > x && s.x - box.halfW < x + 1 && s.z + box.halfW > z && s.z - box.halfW < z + 1
        && s.y >= y - 0.01 && s.y < y + 0.6;
    };
    for (const p of g.players.values()) if (on(p)) return true;
    for (const map of [g.cows, g.npcs, g.mobs]) for (const e of map?.nearbyValues?.(at, 2) ?? map?.values?.() ?? []) if (on(e)) return true;
    return false;
  }
  later(ticks, k, value, gen = undefined) {
    const at = this.game.tick + Math.max(1, ticks);
    if (!this.schedule.has(at)) this.schedule.set(at, []);
    this.schedule.get(at).push({ key: k, value, ...(gen !== undefined ? { gen } : {}) });
  }
  setOut(comp, value) {
    if (comp.out === value) return;
    comp.out = value;
    const id = this.world.getBlock(comp.x, comp.y, comp.z);
    if (signalInfo(id)) this.write(comp.x, comp.y, comp.z, withSignal(id, value));
    this.neighboursDirty(comp.x, comp.y, comp.z);
    if (isInput(comp.kind)) this.inputChanged(comp, value);
  }
  write(x, y, z, id) {
    this.writing = true;
    try { this.world.setBlock(x, y, z, id); } finally { this.writing = false; }
  }

  // Re-reads what the block at k receives and reacts.
  evaluate(k, tick) {
    const [x, y, z] = parse(k), id = this.world.getBlock(x, y, z), comp = this.comps.get(k);
    if (comp) {
      if (SIGNAL_GATES.includes(comp.kind)) this.evaluateGate(comp);
      else if (comp.kind === 'lamp' || comp.kind === 'monkeySignal') {
        const on = this.poweredAt(x, y, z);
        if (signalInfo(id)?.on !== on) this.write(x, y, z, withSignal(id, on));
      }
      return;
    }
    if (isDoor(id)) {
      const state = doorState(id), lower = state.upper ? y - 1 : y;
      const team = state.reinforced ? this.world.doorTeams.get(key(x, lower, z)) ?? null : null;
      this.react(key(x, lower, z), this.poweredAt(x, lower, z, team) || this.poweredAt(x, lower + 1, z, team),
        (on) => this.door(x, lower, z, on), tick);
    } else if (id === BLOCK.DRAWBRIDGE) {
      const bridge = this.world.tileEntities.get(k);
      if (bridge) this.react(k, this.poweredAt(x, y, z, bridge.team), (on) => this.drawbridge(x, y, z, bridge, on), tick);
    } else if (id === BLOCK.EXPLOSIVE_BARREL) {
      this.react(k, this.poweredAt(x, y, z), (on) => !on
        || !!this.game.explosives?.ignite(x, y, z, { source: null }), tick);
    } else { this.memory.delete(k); this.retry.delete(k); }
  }
  // Follows an edge of power with act(on) (true when done; false: try again
  // later). First seen powered, it acts; first seen unpowered, it doesn't.
  react(k, on, act, tick) {
    const prev = this.memory.get(k);
    if (prev === on) return;
    if (prev === undefined && !on) { this.memory.set(k, false); return; }
    if (act(on)) { this.memory.set(k, on); this.retry.delete(k); }
    else this.retry.set(k, tick + RETRY_TICKS);
  }
  door(x, y, z, open) {
    const id = this.world.getBlock(x, y, z);
    if (!isDoor(id)) return true;
    const state = doorState(id);
    if (state.open === open) return true;
    if (!open && (this.game.entityIn?.(x, y, z) || this.game.entityIn?.(x, y + 1, z))) return false;
    this.world.setBlock(x, y, z, doorBlock(state.facing, open, false, state.reinforced));
    this.world.setBlock(x, y + 1, z, doorBlock(state.facing, open, true, state.reinforced));
    return true;
  }
  drawbridge(x, y, z, bridge, on) {
    if (bridge.moving) return false;
    const node = this.game.fluids?.nodes.get(key(x, y, z)) ?? { x, y, z };
    const error = bridge.command(this.game, node, on ? 'extend' : 'retract');
    return !error || /^Already/.test(error);
  }
  evaluateGate(comp) {
    const count = this.sidesPowered(comp), any = count > 0;
    if (comp.kind === 'delay') {
      if (any !== comp.lastIn) { comp.lastIn = any; this.later(comp.delay, comp.key, any); }
      return;
    }
    if (comp.kind === 'latch') {
      if (any && !comp.lastIn) { comp.state = !comp.state; this.later(1, comp.key, comp.state); }
      comp.lastIn = any;
      return;
    }
    if (comp.kind === 'extender') {
      if (any) {
        // Powered: cancel any hold, and come on next tick.
        if (comp.holding || !comp.lastIn) { comp.gen++; comp.holding = false; }
        if (!(comp.pending ?? comp.out)) { comp.pending = true; this.later(1, comp.key, true); }
      } else if (comp.lastIn) {
        comp.gen++; comp.holding = true; comp.holdUntil = this.game.tick + comp.hold;
        this.later(comp.hold, comp.key, false, comp.gen);
      }
      comp.lastIn = any;
      return;
    }
    const value = comp.kind === 'and' ? count >= 2 : comp.kind === 'or' ? count >= 1 : comp.kind === 'xor' ? count % 2 === 1 : count === 0;
    if (value !== (comp.pending ?? comp.out)) { comp.pending = value; this.later(1, comp.key, value); }
  }

  // ---- Using signal blocks (players and Operator monkeys) ----

  // Right click on a lever, button, clock, delay gate or extender. Returns a short
  // text for the user (settings), true if something happened, else false.
  use(x, y, z) {
    const comp = this.comps.get(key(x, y, z));
    if (!comp) return false;
    if (comp.kind === 'lever') { this.setOut(comp, !comp.out); return true; }
    if (comp.kind === 'button') { comp.until = this.game.tick + SIGNALS.buttonTicks; this.setOut(comp, true); return true; }
    if (comp.kind === 'clock') {
      const list = SIGNALS.clockPeriods, i = list.indexOf(comp.period);
      comp.period = list[(i + 1) % list.length]; comp.start = this.game.tick;
      return `Clock: a pulse every ${comp.period} s`;
    }
    if (comp.kind === 'delay') {
      const list = SIGNALS.delayTicks, i = list.indexOf(comp.delay);
      comp.delay = list[(i + 1) % list.length];
      return `Delay gate: ${comp.delay / TICK_RATE} s (${comp.delay} tick${comp.delay === 1 ? '' : 's'})`;
    }
    if (comp.kind === 'extender') {
      const list = SIGNALS.extenderTicks, i = list.indexOf(comp.hold);
      comp.hold = list[(i + 1) % list.length];
      return `Signal extender: holds ${comp.hold / TICK_RATE} s (${comp.hold} ticks)`;
    }
    return false;
  }
  // Whether right clicking this block does something (use() would act).
  usable(id) { return SIGNAL_USABLE.includes(signalInfo(id)?.kind); }
  // Tells a player what a clock, delay gate or extender is set to (after use()).
  notify(player, text) { if (typeof text === 'string') this.game.send(player, { type: S2C.NOTICE, text, kind: 'info' }); }

  // ---- Saving ----

  save() {
    return {
      teams: [...this.teams],
      comps: [...this.comps.values()].filter((c) => ['clock', 'delay', 'latch', 'button', 'extender'].includes(c.kind))
        .map((c) => ({ key: c.key, period: c.period, start: c.start, delay: c.delay, state: c.state, lastIn: c.lastIn,
          until: c.until === undefined ? undefined : c.until - this.game.tick, hold: c.hold,
          holdLeft: c.holding ? Math.max(1, c.holdUntil - this.game.tick) : undefined })),
      memory: [...this.memory],
    };
  }
  // After the saved blocks are in (each passed to changed()).
  load(data) {
    if (!data) return;
    for (const [k, team] of data.teams ?? []) if (signalInfo(this.world.getBlock(...parse(k)))) this.teams.set(k, team);
    for (const c of data.comps ?? []) {
      const comp = this.comps.get(c.key);
      if (!comp) continue;
      if (comp.kind === 'clock' && SIGNALS.clockPeriods.includes(c.period)) { comp.period = c.period; comp.start = c.start ?? 0; }
      if (comp.kind === 'delay' && SIGNALS.delayTicks.includes(c.delay)) comp.delay = c.delay;
      if (comp.kind === 'latch') comp.state = !!c.state;
      if (comp.kind === 'extender') {
        if (SIGNALS.extenderTicks.includes(c.hold)) comp.hold = c.hold;
        if (c.holdLeft > 0) { comp.gen++; comp.holding = true; comp.holdUntil = this.game.tick + c.holdLeft; this.later(c.holdLeft, comp.key, false, comp.gen); }
      }
      if (c.lastIn !== undefined) comp.lastIn = c.lastIn;
      if (comp.kind === 'button' && c.until !== undefined) comp.until = this.game.tick + c.until;
    }
    for (const [k, on] of data.memory ?? []) this.memory.set(k, on);
  }
}
