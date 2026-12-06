// Ancient Monkey fights, drawn from S2C.ANCIENT_FIGHT (server/ancientBoss.js):
// telegraph rings on the ground (filling up until the hit lands), the orb
// growing over its head, projectiles, shockwave rings, the tidal wave,
// whirlpools, burning ground, water bubbles, and short effects (flashes,
// lightning bolts, the fire nova, shatters, splashes). Also the fight's
// health bar at the top of the screen. Colours come from shared/ancients.js.
import * as THREE from 'three';
import { TICK_RATE, ANCIENT as C } from '/shared/config.js';
import { ANCIENTS } from '/shared/ancients.js';

const ELEMENT = Object.fromEntries(Object.values(ANCIENTS).map((a) => [a.element, a]));
const materials = new Map();
const mat = (color, opacity = 1, additive = false) => {
  const key = `${color}:${opacity}:${additive}`;
  if (!materials.has(key)) materials.set(key, new THREE.MeshBasicMaterial({ color, transparent: opacity < 1 || additive, opacity,
    depthWrite: opacity >= 1 && !additive, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, side: THREE.DoubleSide }));
  return materials.get(key);
};
const SPHERE = new THREE.SphereGeometry(1, 16, 12);
const RING = new THREE.RingGeometry(0.92, 1, 48);
const DISC = new THREE.CircleGeometry(1, 40);
const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYLINDER = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
const OCTA = new THREE.OctahedronGeometry(1);

function flatMesh(geometry, material, y = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.rotation.x = -Math.PI / 2; m.position.y = y;
  return m;
}

export class AncientEffects {
  constructor(scene) {
    this.scene = scene;
    // fight id -> { state, at (ms when received), group, parts: Map(key -> object) }
    this.fights = new Map();
    this.bursts = [];
    this.seenFx = new Set();
    this.bar = document.createElement('div');
    this.bar.id = 'ancient-health';
    this.bar.innerHTML = '<span></span><div><i></i></div>';
    this.bar.hidden = true;
    document.body.append(this.bar);
  }

  // A fight update (or `over`, or a lone warp burst).
  receive(fight) {
    if (fight.warp) { for (const f of fight.fx ?? []) this.burst(f, fight.element); return; }
    if (fight.over) { this.remove(fight.id); return; }
    let entry = this.fights.get(fight.id);
    if (!entry) {
      entry = { group: new THREE.Group(), parts: new Map() };
      this.scene.add(entry.group);
      this.fights.set(fight.id, entry);
    }
    entry.state = fight; entry.at = performance.now();
    for (const f of fight.fx ?? []) if (!this.seenFx.has(`${fight.id}:${f.id}`)) { this.seenFx.add(`${fight.id}:${f.id}`); this.burst(f, fight.element); }
    if (this.seenFx.size > 4000) this.seenFx.clear();
  }
  remove(id) {
    const entry = this.fights.get(id);
    if (!entry) return;
    this.scene.remove(entry.group);
    this.fights.delete(id);
  }
  clear() { for (const id of [...this.fights.keys()]) this.remove(id); for (const b of this.bursts) this.scene.remove(b.object); this.bursts = []; }

  // Seconds from now until server tick `tick` (from the latest update).
  until(entry, tick) { return (tick - entry.state.tick) / TICK_RATE - (performance.now() - entry.at) / 1000; }
  since(entry, tick) { return -this.until(entry, tick); }

  // One part per key, made once and reused while it lasts.
  part(entry, key, make) {
    let obj = entry.parts.get(key);
    if (!obj) { obj = make(); entry.group.add(obj); entry.parts.set(key, obj); }
    obj.userData.seen = true;
    return obj;
  }

  update(dt, camera, player) {
    let shown = null, best = Infinity;
    for (const [id, entry] of this.fights) {
      const s = entry.state, look = ELEMENT[s.element] ?? ELEMENT.fire, age = (performance.now() - entry.at) / 1000;
      // A fight that stopped updating (out of range) fades away.
      if (age > 3) { this.remove(id); continue; }
      for (const obj of entry.parts.values()) obj.userData.seen = false;
      // Telegraphs: a ring and a disc filling toward the moment it lands.
      for (const m of s.marks) {
        const ring = this.part(entry, `m${m.id}`, () => {
          const g = new THREE.Group();
          g.add(flatMesh(RING, mat(m.kind === 'strike' ? 0xfff2a0 : 0xff3b2f, 0.9, true)));
          const fill = flatMesh(DISC, mat(m.kind === 'strike' ? 0xfff6c0 : m.kind === 'hail' ? 0xcfefff : look.color, 0.35, true));
          fill.name = 'fill'; g.add(fill);
          return g;
        });
        const total = Math.max(0.05, (m.at - m.start) / TICK_RATE), left = Math.max(0, this.until(entry, m.at));
        ring.position.set(m.x, m.y + 0.06, m.z);
        ring.scale.setScalar(m.r);
        const fill = ring.getObjectByName('fill');
        fill.scale.setScalar(Math.max(0.02, 1 - left / total));
      }
      // The orb overhead.
      if (s.orb) {
        const orb = this.part(entry, 'orb', () => this.orbMesh(look));
        orb.position.set(s.orb.x, s.orb.y, s.orb.z);
        orb.scale.setScalar(s.orb.size * 0.5);
        orb.rotation.y += dt * 2;
      }
      // Projectiles, moved on by their velocity since the update.
      for (const p of s.projectiles) {
        const obj = this.part(entry, `p${p.id}`, () => this.projectileMesh(p, look));
        obj.position.set(p.x + p.vx * age, p.y + p.vy * age, p.z + p.vz * age);
        if (p.kind === 'orb') obj.scale.setScalar((p.size ?? 2) * 0.5);
        const v = new THREE.Vector3(p.vx, p.vy, p.vz);
        if (v.lengthSq() > 0.01 && (p.kind === 'bolt' || p.kind === 'jet' || p.kind === 'shard')) obj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.normalize());
        obj.rotation.y += p.kind === 'fireball' ? dt * 6 : 0;
      }
      // Shockwave rings and the tidal wave.
      for (const w of s.waves) {
        const t = this.since(entry, w.start);
        if (w.kind === 'ring') {
          const ring = this.part(entry, `w${w.id}`, () => flatMesh(new THREE.RingGeometry(0.85, 1, 64), mat(look.glow, 0.85, true)));
          const r = Math.max(0.1, t * C.shockwave.speed);
          ring.position.set(w.x, w.y + 0.25, w.z); ring.scale.setScalar(r); ring.visible = t >= 0 && r <= C.shockwave.reach;
        } else {
          const wall = this.part(entry, `w${w.id}`, () => new THREE.Mesh(BOX, mat(0x4fc3d6, 0.55)));
          const along = Math.max(0, t) * C.water.waveSpeed;
          wall.position.set(w.x + w.dx * along, w.y + w.height / 2, w.z + w.dz * along);
          wall.scale.set(w.width, w.height * (t < 0 ? Math.max(0.1, 1 + t) : 1), 1.4);
          wall.rotation.y = Math.atan2(w.dx, w.dz);
          wall.visible = along <= w.travel;
        }
      }
      // Whirlpools spin and tighten until they burst.
      for (const pool of s.pools) {
        const disc = this.part(entry, `o${pool.id}`, () => {
          const g = new THREE.Group();
          for (let i = 0; i < 3; i++) { const r = flatMesh(new THREE.RingGeometry(0.3 + i * 0.25, 0.42 + i * 0.25, 40, 1, 0, Math.PI * 1.4), mat(0x7fe8dc, 0.6, true)); r.name = `r${i}`; g.add(r); }
          return g;
        });
        disc.position.set(pool.x, pool.y + 0.1, pool.z); disc.scale.setScalar(pool.r);
        disc.rotation.y += dt * 4;
      }
      // Burning ground.
      for (const b of s.burns) {
        const patch = this.part(entry, `b${b.id}`, () => flatMesh(DISC, mat(0xff6a1f, 0.55, true)));
        patch.position.set(b.x, b.y + 0.04, b.z);
        patch.scale.setScalar(b.r * (0.9 + Math.sin(performance.now() / 120 + b.id) * 0.1));
      }
      // Water bubbles around trapped players.
      for (const b of s.bubbles) {
        const bubble = this.part(entry, `u${b.id}`, () => new THREE.Mesh(SPHERE, mat(0x9fe9ff, 0.35)));
        bubble.position.set(b.x, b.y, b.z); bubble.scale.setScalar(1.3 + Math.sin(performance.now() / 200) * 0.05);
      }
      for (const [key, obj] of [...entry.parts]) if (!obj.userData.seen) { entry.group.remove(obj); entry.parts.delete(key); }
      // The bar: your duel, else the nearest fight within reach.
      const d = player ? Math.hypot(player.x - (s.orb?.x ?? s.marks[0]?.x ?? player.x), player.z - (s.orb?.z ?? s.marks[0]?.z ?? player.z)) : 0;
      const rank = s.duel ? -1 : d;
      if (rank < best) { best = rank; shown = s; }
    }
    this.updateBursts(dt);
    this.bar.hidden = !shown;
    if (shown) {
      const name = ANCIENTS[shown.kind]?.name ?? 'Ancient Monkey';
      this.bar.querySelector('span').textContent = shown.raid ? `${name} — raid` : name;
      this.bar.querySelector('i').style.width = `${Math.max(0, shown.hp / shown.maxHp) * 100}%`;
      this.bar.querySelector('i').style.background = `linear-gradient(90deg, #${(ELEMENT[shown.element]?.color ?? 0xffffff).toString(16).padStart(6, '0')}, #${(ELEMENT[shown.element]?.glow ?? 0xffffff).toString(16).padStart(6, '0')})`;
    }
  }

  orbMesh(look) {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(SPHERE, mat(look.color, 0.9)));
    const halo = new THREE.Mesh(SPHERE, mat(look.glow, 0.35, true)); halo.scale.setScalar(1.35); g.add(halo);
    return g;
  }
  projectileMesh(p, look) {
    if (p.kind === 'orb') return this.orbMesh(look);
    if (p.kind === 'fireball') { const g = new THREE.Group(); g.add(new THREE.Mesh(SPHERE, mat(0xff7a1f))); const h = new THREE.Mesh(SPHERE, mat(0xffd36a, 0.5, true)); h.scale.setScalar(1.5); g.add(h); g.scale.setScalar(0.45); return g; }
    if (p.kind === 'bolt') { const m = new THREE.Mesh(BOX, mat(0xfff7a8, 1, true)); m.scale.set(0.15, 1.4, 0.15); return m; }
    if (p.kind === 'shard') { const m = new THREE.Mesh(OCTA, mat(0xcff3ff, 0.9)); m.scale.set(0.18, 0.6, 0.18); return m; }
    if (p.kind === 'jet') { const m = new THREE.Mesh(SPHERE, mat(0x4fd0e0, 0.8)); m.scale.set(0.25, 0.9, 0.25); return m; }
    if (p.kind === 'bubble') { const m = new THREE.Mesh(SPHERE, mat(0x9fe9ff, 0.4)); m.scale.setScalar(0.9); return m; }
    return new THREE.Mesh(SPHERE, mat(look.color));
  }

  // Short effects: made once when they first arrive, animated, then removed.
  burst(f, element) {
    const look = ELEMENT[f.element ?? element] ?? ELEMENT.fire, seconds = Math.max(0.2, (f.until - f.start) / TICK_RATE);
    let object, grow = 0, start = 0.3;
    switch (f.kind) {
      case 'bolt': {
        object = new THREE.Group();
        const beam = new THREE.Mesh(CYLINDER, mat(0xfff7c8, 0.95, true)); beam.scale.set(0.35, 60, 0.35); beam.position.y = 30; object.add(beam);
        const glow = new THREE.Mesh(CYLINDER, mat(0xd8cff5, 0.4, true)); glow.scale.set(1.2, 60, 1.2); glow.position.y = 30; object.add(glow);
        break;
      }
      case 'flash': case 'warp': object = new THREE.Mesh(SPHERE, mat(f.kind === 'flash' ? 0xfff7c8 : look.glow, 0.8, true)); start = 0.5; grow = 3; break;
      case 'nova': object = new THREE.Mesh(SPHERE, mat(0xff7a2a, 0.6, true)); start = 1; grow = (f.r ?? 6) - 1; break;
      case 'orbImpact': object = new THREE.Mesh(SPHERE, mat(look.color, 0.6, true)); start = 0.8; grow = (f.r ?? 5) - 0.8; break;
      case 'splash': object = new THREE.Mesh(SPHERE, mat(0x7fe8dc, 0.5, true)); start = 0.6; grow = (f.r ?? 2.5); break;
      case 'shatter': case 'frostPuff': object = new THREE.Mesh(OCTA, mat(0xe4f8ff, 0.7, true)); start = 0.8; grow = 2.5; break;
      case 'arc': {
        const a = new THREE.Vector3(f.x, f.y, f.z), b = new THREE.Vector3(f.to?.x ?? f.x, f.to?.y ?? f.y, f.to?.z ?? f.z);
        object = new THREE.Mesh(BOX, mat(0xfff7a8, 1, true));
        object.position.copy(a).lerp(b, 0.5); object.scale.set(0.08, a.distanceTo(b), 0.08);
        object.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
        this.own(object); this.bursts.push({ object, t: 0, seconds, grow: 0, start: 1, fixed: true }); this.scene.add(object); return;
      }
      case 'swipe': object = new THREE.Mesh(new THREE.RingGeometry(1.4, 2.2, 24, 1, -0.9, 1.8), mat(0xffffff, 0.5, true)); object.rotation.set(-Math.PI / 2, 0, 0); start = 1; break;
      default: object = new THREE.Mesh(SPHERE, mat(look.glow, 0.7, true)); start = 0.35; grow = 0.8; // hits
    }
    object.position.set(f.x, f.y, f.z);
    if (!(object instanceof THREE.Group)) object.scale.setScalar(start);
    this.own(object);
    this.scene.add(object);
    this.bursts.push({ object, t: 0, seconds, grow, start });
  }
  // A burst fades on its own copies of the shared materials.
  own(object) { object.traverse((o) => { if (o.material) { o.material = o.material.clone(); o.userData.base = o.material.opacity; } }); }
  updateBursts(dt) {
    this.bursts = this.bursts.filter((b) => {
      b.t += dt;
      const k = Math.min(1, b.t / b.seconds);
      if (!b.fixed && !(b.object instanceof THREE.Group)) b.object.scale.setScalar(b.start + b.grow * k);
      b.object.traverse((o) => { if (o.material) { o.material.transparent = true; o.material.opacity = o.userData.base * (1 - k); } });
      if (k >= 1) { this.scene.remove(b.object); b.object.traverse((o) => o.material?.dispose?.()); return false; }
      return true;
    });
  }
}
