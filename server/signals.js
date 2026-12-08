// Signals: wires, sources, gates and the blocks that react to power
// (block kinds in shared/signals.js, tuning in SIGNALS in shared/config.js).
//
// Wire networks: every set of wire blocks joined face to face is one
// network, found by one flood fill whenever wire (or a signal block beside
// wire) is added or removed, never per tick. A network is powered while any
// of its inputs is: a source that's on touching any of its wires, or a lit
// gate whose top or bottom face touches one. Range is unlimited and a change
// reaches the whole network the same tick. A network's receivers are every
// non-wire block touching it.
//
// What powers a block: a powered wire touching it, a source that's on
// touching it, a lit gate directly above or below it, or a powered block
// touching it. Gates only output from their top and bottom.
//
// Powered blocks (like Minecraft's strong power): an ordinary full block
// (`conducts`: solid, opaque, unshaped, not a container or signal block) is
// powered while a lever or button attached to it is on, a pressure plate on
// top of it is pressed, or a lit gate's top or bottom faces it (the cells a
// source or gate powers this way are its `hosts`). A powered block powers
// everything touching it, wire included, so a lever on one side of a wall
// drives wire on the other side. Only sources and gates power blocks: wire
// never does, and one block never powers another, so a network can't keep
// itself on through a block and power still flows one way within a tick.
//
// Gates read their four sides and answer a tick later (a delay gate after
// its delay; a latch flips on each rising edge). That one-tick step is what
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
import { BLOCK, isDoor, doorState, doorBlock, getBlockDef } from '../shared/blocks.js';
import { signalInfo, signalBlock, withSignal, SIGNAL_SOURCES, SIGNAL_GATES } from '../shared/signals.js';
import { playerBoxOf } from '../shared/physics.js';
import { S2C } from '../shared/protocol.js';

const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const FLAT = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
const key = (x, y, z) => `${x},${y},${z}`;
const parse = (k) => k.split(',').map(Number);
const RETRY_TICKS = Math.round(SIGNALS.retrySeconds * TICK_RATE);

// Whether a block can be powered by a source or gate on it (and then power
// what touches it): ordinary full opaque blocks only.
export function conducts(id) {
  const def = getBlockDef(id);
  return !!def && def.solid && !def.transparent && !def.shape && !def.tileEntity && !def.signal;
}

export class SignalSystem {
  constructor(game) {
    this.game = game;
    this.wires = new Set();
    this.netOf = new Map();
    this.nets = [];
    // Sources, gates and lit blocks by position.
    this.comps = new Map();
    // Cell -> how many sources and gates can power the block there (hosts).
    this.hosted = new Map();
    // Who placed each signal block (team index), for team-owned reactors.
    this.teams = new Map();
    // Reactor position -> the power it last followed.
    this.memory = new Map();
    this.retry = new Map();
    this.schedule = new Map();
    this.dirtyCells = new Set();
    this.dirtyNets = new Set();
    this.topologyDirty = false;
    this.writing = false;
  }

  get world() { return this.game.world; }

  // ---- Blocks coming and going ----

  // The block hook (Game's onBlockChanged) for every change, and loading.
  changed(x, y, z, id, oldId) {
    if (this.writing) return;
    const k = key(x, y, z), now = signalInfo(id), old = signalInfo(oldId);
    const same = now && old && now.kind === old.kind && now.attach === old.attach;
    if (old && !same) this.remove(k, old);
    if (now && !same) this.add(k, now);
    this.dirtyCells.add(k);
    // A block that a source or gate powers came or went.
    if (!now && !old && this.hosted.has(k)) this.neighboursDirty(x, y, z);
  }
  add(k, info) {
    const [x, y, z] = parse(k);
    if (info.kind === 'wire') { this.wires.add(k); this.topologyDirty = true; return; }
    const comp = { key: k, x, y, z, kind: info.kind, out: info.on && (SIGNAL_SOURCES.includes(info.kind) || SIGNAL_GATES.includes(info.kind)) };
    if (info.kind === 'clock') { comp.period = SIGNALS.defaultClock; comp.start = this.game.tick; }
    if (info.kind === 'delay') comp.delay = SIGNALS.defaultDelay;
    if (info.kind === 'latch') comp.state = comp.out;
    if (info.kind === 'button' && comp.out) comp.until = this.game.tick + SIGNALS.buttonTicks;
    comp.hosts = this.hostsOf(comp, info);
    this.comps.set(k, comp);
    for (const h of comp.hosts) this.hosted.set(h, (this.hosted.get(h) ?? 0) + 1);
    if (this.touchesWire(x, y, z)) this.topologyDirty = true;
    this.neighboursDirty(x, y, z);
    this.hostsDirty(comp);
  }
  // The cells whose block this source or gate powers (see the header).
  hostsOf(comp, info) {
    if (SIGNAL_GATES.includes(comp.kind)) return [key(comp.x, comp.y + 1, comp.z), key(comp.x, comp.y - 1, comp.z)];
    if (comp.kind !== 'lever' && comp.kind !== 'button' && comp.kind !== 'plate') return [];
    const support = getBlockDef(signalBlock(info.kind, false, info.attach)).support;
    return support ? [key(comp.x + support[0], comp.y + support[1], comp.z + support[2])] : [];
  }
  hostsDirty(comp) { for (const h of comp.hosts ?? []) this.neighboursDirty(...parse(h)); }
  remove(k, info) {
    const [x, y, z] = parse(k);
    this.teams.delete(k);
    if (info.kind === 'wire') { this.wires.delete(k); this.topologyDirty = true; }
    else {
      const comp = this.comps.get(k);
      this.comps.delete(k);
      for (const h of comp?.hosts ?? []) {
        const n = (this.hosted.get(h) ?? 1) - 1;
        if (n > 0) this.hosted.set(h, n); else this.hosted.delete(h);
      }
      if (comp) this.hostsDirty(comp);
      if (this.touchesWire(x, y, z)) this.topologyDirty = true;
    }
    this.neighboursDirty(x, y, z);
  }
  // Signal blocks placed by someone remember their team.
  placed(x, y, z, team) {
    if (team !== null && team !== undefined && signalInfo(this.world.getBlock(x, y, z))) this.teams.set(key(x, y, z), team);
  }
  touchesWire(x, y, z) { return SIDES.some(([dx, dy, dz]) => this.wires.has(key(x + dx, y + dy, z + dz))); }
  neighboursDirty(x, y, z) {
    for (const [dx, dy, dz] of SIDES) {
      const n = key(x + dx, y + dy, z + dz);
      if (this.wires.has(n)) { const net = this.netOf.get(n); if (net) this.dirtyNets.add(net); }
      else this.dirtyCells.add(n);
    }
  }

  // ---- Networks ----

  // Whether comp (a source or gate at `from`) powers the cell `to` beside it.
  emits(comp, to) {
    if (!comp?.out) return false;
    if (SIGNAL_SOURCES.includes(comp.kind)) return true;
    return SIGNAL_GATES.includes(comp.kind) && to[0] === comp.x && to[2] === comp.z && Math.abs(to[1] - comp.y) === 1;
  }
  rebuild() {
    this.topologyDirty = false;
    this.netOf.clear(); this.nets = [];
    for (const start of this.wires) {
      if (this.netOf.has(start)) continue;
      const net = { wires: [], inputs: [], receivers: new Set(), powered: false };
      const queue = [start]; this.netOf.set(start, net);
      while (queue.length) {
        const k = queue.pop(), [x, y, z] = parse(k);
        net.wires.push(k);
        for (const [dx, dy, dz] of SIDES) {
          const n = key(x + dx, y + dy, z + dz);
          if (this.wires.has(n)) { if (!this.netOf.has(n)) { this.netOf.set(n, net); queue.push(n); } continue; }
          net.receivers.add(n);
          const comp = this.comps.get(n);
          if (comp && (SIGNAL_SOURCES.includes(comp.kind) || SIGNAL_GATES.includes(comp.kind))) net.inputs.push({ comp: n, to: [x, y, z] });
        }
      }
      // Its current look tells what it was (so a split or a load keeps its state).
      net.powered = signalInfo(this.world.getBlock(...parse(start)))?.on ?? false;
      this.nets.push(net);
      this.dirtyNets.add(net);
    }
  }
  netPowered(net) {
    if (net.inputs.some(({ comp, to }) => this.emits(this.comps.get(comp), to))) return true;
    for (const r of net.receivers) if (this.hosted.has(r) && this.blockPowered(...parse(r))) return true;
    return false;
  }
  updateNet(net) {
    const powered = this.netPowered(net);
    let changed = powered !== net.powered;
    net.powered = powered;
    for (const k of net.wires) {
      const [x, y, z] = parse(k), id = this.world.getBlock(x, y, z);
      if (signalInfo(id)?.on !== powered) { this.write(x, y, z, withSignal(id, powered)); changed = true; }
    }
    if (changed) for (const r of net.receivers) this.dirtyCells.add(r);
  }

  // ---- What a block receives ----

  // Whether the neighbour at n powers cell c. `team`: only signal blocks of
  // that team count (reinforced doors, drawbridges).
  powers(n, c, team = null) {
    const k = key(...n), teamed = team !== null && team !== undefined;
    if (this.wires.has(k)) return (!teamed || this.teams.get(k) === team) && !!this.netOf.get(k)?.powered;
    const comp = this.comps.get(k);
    if (comp) return (!teamed || this.teams.get(k) === team) && this.emits(comp, c);
    return this.hosted.has(k) && this.blockPowered(...n, team);
  }
  // Whether the block at x, y, z is powered by a source or gate on it (with
  // `team`: one of that team's).
  blockPowered(x, y, z, team = null) {
    const k = key(x, y, z);
    if (!this.hosted.has(k) || !conducts(this.world.getBlock(x, y, z))) return false;
    for (const [dx, dy, dz] of SIDES) {
      const nk = key(x + dx, y + dy, z + dz), comp = this.comps.get(nk);
      if (!comp?.out || !comp.hosts.includes(k) || !this.emits(comp, [x, y, z])) continue;
      if (team !== null && team !== undefined && this.teams.get(nk) !== team) continue;
      return true;
    }
    return false;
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
      for (const [i, { key: k, value }] of due.entries()) {
        const comp = this.comps.get(k);
        if (!comp || !SIGNAL_GATES.includes(comp.kind)) continue;
        // A runaway circuit: the rest of this tick's changes wait a tick.
        if (this.gateChanges >= SIGNALS.maxGateChangesPerTick) { for (const e of due.slice(i)) this.later(1, e.key, e.value); break; }
        if (comp.pending === value) delete comp.pending;
        if (comp.out !== value) { this.gateChanges++; this.setOut(comp, value); }
      }
    }
    for (const [k, at] of this.retry) if (tick >= at) { this.retry.delete(k); this.dirtyCells.add(k); }
    for (const net of this.dirtyNets) this.updateNet(net);
    this.dirtyNets.clear();
    let budget = SIGNALS.maxCellsPerTick;
    while (this.dirtyCells.size && budget > 0) {
      const cells = [...this.dirtyCells]; this.dirtyCells.clear();
      for (const k of cells) { if (budget-- <= 0) { this.dirtyCells.add(k); continue; } this.evaluate(k, tick); }
      for (const net of this.dirtyNets) this.updateNet(net);
      this.dirtyNets.clear();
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
  later(ticks, k, value) {
    const at = this.game.tick + Math.max(1, ticks);
    if (!this.schedule.has(at)) this.schedule.set(at, []);
    this.schedule.get(at).push({ key: k, value });
  }
  setOut(comp, value) {
    if (comp.out === value) return;
    comp.out = value;
    const id = this.world.getBlock(comp.x, comp.y, comp.z);
    if (signalInfo(id)) this.write(comp.x, comp.y, comp.z, withSignal(id, value));
    this.neighboursDirty(comp.x, comp.y, comp.z);
    this.hostsDirty(comp);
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
        || !!this.game.explosives?.ignite(x, y, z, { source: null, seconds: SIGNALS.barrelFuseSeconds }), tick);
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
    const value = comp.kind === 'and' ? count >= 2 : comp.kind === 'or' ? count >= 1 : comp.kind === 'xor' ? count % 2 === 1 : count === 0;
    if (value !== (comp.pending ?? comp.out)) { comp.pending = value; this.later(1, comp.key, value); }
  }

  // ---- Using signal blocks (players and Operator monkeys) ----

  // Right click on a lever, button, clock or delay gate. Returns a short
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
    return false;
  }
  // Whether right clicking this block does something (use() would act).
  usable(id) { return ['lever', 'button', 'clock', 'delay'].includes(signalInfo(id)?.kind); }
  // Tells a player what a clock or delay gate is set to (after use()).
  notify(player, text) { if (typeof text === 'string') this.game.send(player, { type: S2C.NOTICE, text, kind: 'info' }); }

  // ---- Saving ----

  save() {
    return {
      teams: [...this.teams],
      comps: [...this.comps.values()].filter((c) => c.kind === 'clock' || c.kind === 'delay' || c.kind === 'latch' || c.kind === 'button')
        .map((c) => ({ key: c.key, period: c.period, start: c.start, delay: c.delay, state: c.state, lastIn: c.lastIn,
          until: c.until === undefined ? undefined : c.until - this.game.tick })),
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
      if (c.lastIn !== undefined) comp.lastIn = c.lastIn;
      if (comp.kind === 'button' && c.until !== undefined) comp.until = this.game.tick + c.until;
    }
    for (const [k, on] of data.memory ?? []) this.memory.set(k, on);
  }
}
