// Client effects of the central core (shared/cores), visual and sound only.
// Void Pit: lightning arcs flicker between the orb and the pit walls with a
// crackle (no damage), and a swarm of black particles circles the orb. Drawn
// from world.core.data; nothing here touches the game state. Only runs while
// the camera is within `range` of the core.
import * as THREE from 'three';
import { CORE } from '/shared/config.js';

const P = CORE.voidPit;
const between = ([lo, hi]) => lo + Math.random() * (hi - lo);

// A short buffer of sharp random clicks: an electric crackle.
function crackleBuffer(context) {
  const length = Math.floor(context.sampleRate * 0.35), buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    const t = i / length, spike = Math.random() < 0.06 * (1 - t) ? (Math.random() * 2 - 1) : 0;
    data[i] = (spike + (Math.random() * 2 - 1) * 0.25 * (1 - t) ** 2) * (1 - t);
  }
  return buffer;
}

class VoidPitEffects {
  constructor(scene, core, mixer) {
    this.scene = scene; this.mixer = mixer;
    const { orb, anchors } = core.data;
    this.orb = new THREE.Vector3(orb.x, orb.y, orb.z);
    this.radius = orb.r;
    this.anchors = anchors.map(([x, y, z]) => new THREE.Vector3(x, y, z));
    this.group = new THREE.Group();
    scene.add(this.group);
    // The swarm: particles on tilted orbits round the orb.
    const count = P.swarm.count;
    this.orbits = Array.from({ length: count }, () => {
      const axis = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.6 + 0.4, Math.random() - 0.5).normalize();
      const start = new THREE.Vector3(1, 0, 0).cross(axis).normalize();
      return { axis, start, r: orb.r * between(P.swarm.band), speed: between(P.swarm.speed) * (Math.random() < 0.5 ? -1 : 1),
        phase: Math.random() * Math.PI * 2, wobble: Math.random() * Math.PI * 2 };
    });
    this.positions = new Float32Array(count * 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.swarm = new THREE.Points(geometry, new THREE.PointsMaterial({ color: 0x07040b, size: P.swarm.size,
      sizeAttenuation: true, transparent: true, opacity: 0.9, depthWrite: false, fog: true }));
    this.swarm.frustumCulled = false;
    this.group.add(this.swarm);
    this.arcMaterial = new THREE.MeshBasicMaterial({ color: 0xd8c8ff, transparent: true, opacity: 1,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    this.arcs = [];
    this.time = 0;
    this.nextArc = between(P.arcs.interval);
    this.temp = new THREE.Vector3();
  }

  // A jagged path from a to b by midpoint displacement.
  bolt(a, b) {
    let points = [a.clone(), b.clone()];
    let jitter = a.distanceTo(b) * 0.12 * P.arcs.jitter;
    while (points.length < P.arcs.segments) {
      const next = [points[0]];
      for (let i = 1; i < points.length; i++) {
        const mid = points[i - 1].clone().lerp(points[i], 0.5);
        mid.x += (Math.random() * 2 - 1) * jitter; mid.y += (Math.random() * 2 - 1) * jitter; mid.z += (Math.random() * 2 - 1) * jitter;
        next.push(mid, points[i]);
      }
      points = next;
      jitter *= 0.55;
    }
    return points;
  }

  // A camera-facing ribbon along the points.
  ribbon(points, camera, width) {
    const positions = [], indices = [], side = new THREE.Vector3(), dir = new THREE.Vector3(), view = new THREE.Vector3();
    points.forEach((p, i) => {
      const q = points[Math.min(points.length - 1, i + 1)], o = points[Math.max(0, i - 1)];
      dir.subVectors(q, o).normalize();
      view.subVectors(camera.position, p).normalize();
      side.crossVectors(dir, view).normalize().multiplyScalar(width * (1 - 0.6 * i / points.length));
      positions.push(p.x - side.x, p.y - side.y, p.z - side.z, p.x + side.x, p.y + side.y, p.z + side.z);
      if (i) { const k = i * 2; indices.push(k - 2, k - 1, k, k - 1, k + 1, k); }
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    return geometry;
  }

  strike(camera, listener) {
    const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
    const from = this.orb.clone().addScaledVector(dir, this.radius);
    // The wall anchor most in that direction, with some randomness.
    let best = null, score = -Infinity;
    for (const anchor of this.anchors) {
      const s = this.temp.subVectors(anchor, this.orb).normalize().dot(dir) + Math.random() * 0.8;
      if (s > score) { score = s; best = anchor; }
    }
    if (!best) return;
    const points = this.bolt(from, best);
    const mesh = new THREE.Mesh(this.ribbon(points, camera, 0.32), this.arcMaterial.clone());
    mesh.frustumCulled = false;
    this.group.add(mesh);
    // A thinner branch off the main bolt now and then.
    let branch = null;
    if (Math.random() < 0.6) {
      const start = points[Math.floor(points.length * (0.3 + Math.random() * 0.4))];
      const end = start.clone().add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(this.radius * 1.2));
      branch = new THREE.Mesh(this.ribbon(this.bolt(start, end).slice(0, 8), camera, 0.16), mesh.material);
      branch.frustumCulled = false;
      this.group.add(branch);
    }
    this.arcs.push({ mesh, branch, age: 0 });
    this.crackle(points[Math.floor(points.length / 2)], listener);
  }

  crackle(position, listener) {
    const mixer = this.mixer, ctx = mixer?.context;
    if (!ctx || ctx.state !== 'running' || !listener) return;
    this.buffer ??= crackleBuffer(ctx);
    const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter();
    source.buffer = this.buffer;
    source.playbackRate.value = 0.8 + Math.random() * 0.5;
    filter.type = 'bandpass'; filter.frequency.value = 2200 + Math.random() * 1800; filter.Q.value = 0.7;
    source.connect(filter);
    if (mixer.output(source, position, P.arcs.volume, 90, filter)) source.start();
  }

  update(dt, camera, listener) {
    this.time += dt;
    // Swarm.
    const q = new THREE.Quaternion(), p = this.temp;
    this.orbits.forEach((o, i) => {
      q.setFromAxisAngle(o.axis, o.phase + this.time * o.speed);
      p.copy(o.start).applyQuaternion(q).multiplyScalar(o.r * (1 + 0.06 * Math.sin(this.time * 1.7 + o.wobble)));
      this.positions[i * 3] = this.orb.x + p.x;
      this.positions[i * 3 + 1] = this.orb.y + p.y + Math.sin(this.time * 0.9 + o.wobble) * 0.8;
      this.positions[i * 3 + 2] = this.orb.z + p.z;
    });
    this.swarm.geometry.attributes.position.needsUpdate = true;
    // Arcs: flicker, then fade.
    if (this.time >= this.nextArc) {
      this.strike(camera, listener);
      this.nextArc = this.time + between(P.arcs.interval);
    }
    this.arcs = this.arcs.filter((arc) => {
      arc.age += dt;
      const t = arc.age / P.arcs.life;
      arc.mesh.material.opacity = t >= 1 ? 0 : (1 - t) * (0.55 + 0.45 * Math.sin(arc.age * 90) ** 2);
      if (t < 1) return true;
      this.group.remove(arc.mesh); arc.mesh.geometry.dispose(); arc.mesh.material.dispose();
      if (arc.branch) { this.group.remove(arc.branch); arc.branch.geometry.dispose(); }
      return false;
    });
  }

  set visible(on) { this.group.visible = on; }

  dispose() {
    for (const arc of this.arcs) { arc.mesh.geometry.dispose(); arc.mesh.material.dispose(); arc.branch?.geometry.dispose(); }
    this.scene.remove(this.group);
    this.swarm.geometry.dispose(); this.swarm.material.dispose(); this.arcMaterial.dispose();
  }
}

const EFFECTS = { voidPit: VoidPitEffects };

export class CoreEffects {
  // range: only animated while the camera is this close (blocks).
  constructor(scene, world, mixer, range = 260) {
    const core = world.core, Effects = core && EFFECTS[core.kind];
    this.effects = Effects ? new Effects(scene, core, mixer) : null;
    this.center = core ? new THREE.Vector3(core.x, core.surfaceY, core.z) : null;
    this.range = range;
  }

  update(dt, camera, active = true) {
    if (!this.effects) return;
    const near = camera.position.distanceTo(this.center) < this.range;
    this.effects.visible = near;
    if (near) this.effects.update(dt, camera, active ? camera.position : null);
  }

  dispose() { this.effects?.dispose(); }
}
