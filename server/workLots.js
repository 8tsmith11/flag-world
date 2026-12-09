// Work lots: an area of work split into small world-aligned lots that
// several monkeys share (quarry pits, Builder jobs). A monkey claims one lot
// at a time; the claim reserves only the cells it can do itself, so another
// monkey (a stronger tool, a hammer, the right materials) can still take the
// rest of the same lot. Claims are leased (MONKEY_WORK.quarryLot.leaseTicks,
// renewed as the monkey works), never saved, and end with releaseClaim, the
// monkey's death, or whatever the table's `live` test says ends them (a
// role, team, tool or target change).
//
// Tables are per scope: a team for quarries (lots of every quarry of that
// team), a workbench job for builders. Each lot entry is { claims: monkey id
// -> { until, cells (Set of "x,y,z"), at (the first cell), ... }, hardFor,
// hardUntil } (hardFor: the strongest tool known not to finish the lot).
import { MONKEY_WORK as C } from '../shared/config.js';

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export class WorkLots {
  constructor(game) {
    this.game = game;
    this.tables = new Map();
  }
  table(scope) {
    let t = this.tables.get(scope);
    if (!t) this.tables.set(scope, t = new Map());
    return t;
  }
  entry(scope, k) {
    const t = this.table(scope);
    let e = t.get(k);
    if (!e) t.set(k, e = { claims: new Map(), hardFor: -1, hardUntil: 0 });
    return e;
  }
  get(scope, k) { return this.tables.get(scope)?.get(k) ?? null; }
  // The other monkeys' live claims in a scope (dead ones are dropped):
  // { reserved: Set of cell keys, claimed: [first cell] }. live(id, claim).
  others(scope, m, live) {
    const reserved = new Set(), claimed = [], tick = this.game.tick;
    for (const e of this.tables.get(scope)?.values() ?? []) for (const [id, c] of e.claims) {
      if (id === m.id) continue;
      if (tick >= c.until || !live(id, c)) { e.claims.delete(id); continue; }
      for (const k of c.cells) reserved.add(k);
      claimed.push(c.at);
    }
    return { reserved, claimed };
  }
  // m claims lot k of scope (giving up any claim it had).
  claim(m, scope, k, data) {
    this.release(m);
    this.entry(scope, k).claims.set(m.id, { until: this.game.tick + C.quarryLot.leaseTicks, ...data });
    m.claim = { scope, lot: k };
  }
  release(m) {
    if (!m.claim) return;
    const t = this.tables.get(m.claim.scope), e = t?.get(m.claim.lot);
    if (e) {
      e.claims.delete(m.id);
      if (!e.claims.size && this.game.tick >= e.hardUntil) t.delete(m.claim.lot);
      if (!t.size) this.tables.delete(m.claim.scope);
    }
    m.claim = null;
  }
  // Working on its lot keeps the lease.
  renew(m, k) {
    if (!m.claim || m.claim.lot !== k) return;
    const c = this.tables.get(m.claim.scope)?.get(k)?.claims.get(m.id);
    if (c) c.until = this.game.tick + C.quarryLot.leaseTicks;
  }
  // A block in these lots changed: forget what was learned about them.
  forget(keys) {
    for (const t of this.tables.values()) {
      if (!t.size) continue;
      for (const k of keys) { const e = t.get(k); if (e) e.hardFor = -1; }
    }
  }
}

// How good lot work starting at cell c0 is for a monkey at state s (lower
// is better): near, little climbing, early layers, away from the others'
// claims (claimed: their first cells); a lot only it can do and the lot it
// was on are preferred.
export function lotScore(s, c0, layer, claimed, { onlyMine = false, last = false } = {}) {
  const L = C.quarryLot;
  let score = Math.hypot(c0.x + 0.5 - s.x, c0.z + 0.5 - s.z) + Math.abs(c0.y - s.y) * L.climbWeight + layer * L.layerWeight;
  for (const p of claimed) { const d = distance(p, c0); if (d < L.claimRange) score += L.claimPenalty * (1 - d / L.claimRange); }
  if (onlyMine) score -= L.onlyMineBonus;
  if (last) score -= L.lastLotBonus;
  return score;
}
