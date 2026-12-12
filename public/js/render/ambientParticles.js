// Ambient particles around the camera (High+, dust motes Ultra): fireflies
// over grass and leaves at night, leaves falling from nearby canopies, dust
// motes in covered places by day, snow near the frozen island, embers and
// ash near the burning one, wisps rising from the void, and mist where water
// and lava falls land. Purely visual; each kind is one Points draw call whose
// particles live in plain arrays updated on the CPU.
import * as THREE from 'three';
import { ATMOSPHERE as E } from '/shared/config.js';
import { getBlockDef, isSolid, isWater, isLava, isLiquid } from '/shared/blocks.js';

const P = E.particles;
const LEAF = new Uint8Array(256), GROUND_PLANT = new Uint8Array(256);
for (let id = 1; id < 256; id++) {
  const name = getBlockDef(id)?.name ?? '';
  LEAF[id] = /leaves/.test(name) ? 1 : 0;
  GROUND_PLANT[id] = /grass|leaves|moss|flower|fern|bush|tuft/.test(name) ? 1 : 0;
}
const rand = (lo, hi) => lo + Math.random() * (hi - lo);

// One kind of particle: per-particle position, colour, size and alpha.
class Swarm {
  constructor(scene, count, { additive = false, square = false, fadeFar = 48 } = {}) {
    this.count = count;
    this.position = new Float32Array(count * 3);
    this.color = new Float32Array(count * 3).fill(1);
    this.size = new Float32Array(count).fill(0.2);
    this.alpha = new Float32Array(count);
    this.items = Array.from({ length: count }, () => null);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.position, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('tint', new THREE.BufferAttribute(this.color, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.scale = { value: 500 };
    const material = new THREE.ShaderMaterial({
      uniforms: { pointScale: this.scale }, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: `attribute vec3 tint; attribute float size, alpha; uniform float pointScale;
        varying vec3 vTint; varying float vAlpha;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = max(1.0, size * pointScale / max(0.1, -mv.z));
          vTint = tint; vAlpha = alpha * (1.0 - smoothstep(${(fadeFar * 0.6).toFixed(1)}, ${fadeFar.toFixed(1)}, -mv.z));
        }`,
      fragmentShader: `varying vec3 vTint; varying float vAlpha;
        void main() {
          vec2 p = gl_PointCoord - 0.5;
          float a = ${square ? 'step(max(abs(p.x), abs(p.y)), 0.42)' : 'smoothstep(0.5, 0.05, length(p))'};
          if (a * vAlpha < 0.004) discard;
          gl_FragColor = vec4(vTint, a * vAlpha);
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
    this.points.visible = false;
    scene.add(this.points);
  }
  flush(pointScale) {
    this.scale.value = pointScale;
    const a = this.points.geometry.attributes;
    a.position.needsUpdate = a.tint.needsUpdate = a.size.needsUpdate = a.alpha.needsUpdate = true;
  }
  set(i, x, y, z, alpha) {
    this.position[i * 3] = x; this.position[i * 3 + 1] = y; this.position[i * 3 + 2] = z;
    this.alpha[i] = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 0;
  }
  hideAll() { this.alpha.fill(0); this.items.fill(null); }
  dispose(scene) { scene.remove(this.points); this.points.geometry.dispose(); this.points.material.dispose(); }
}

export class AmbientParticles {
  constructor(scene, world) {
    this.scene = scene; this.world = world; this.level = 0; this.time = 0;
    this.fireflies = new Swarm(scene, P.fireflies, { additive: true, fadeFar: 40 });
    this.leaves = new Swarm(scene, P.leaves, { square: true, fadeFar: 36 });
    this.motes = new Swarm(scene, P.motes, { additive: true, fadeFar: 12 });
    this.snow = new Swarm(scene, P.snow, { fadeFar: 30 });
    this.embers = new Swarm(scene, P.embers, { additive: true, fadeFar: 34 });
    this.wisps = new Swarm(scene, P.wisps, { additive: true, fadeFar: 90 });
    this.mist = new Swarm(scene, P.mist, { fadeFar: 60 });
    this.swarms = [this.fireflies, this.leaves, this.motes, this.snow, this.embers, this.wisps, this.mist];
    const islands = world.islands ?? [];
    this.ice = islands.find(i => i.kind === 'ice'); this.fire = islands.find(i => i.kind === 'fire');
    this.emitters = new Map(); this.scanIndex = 0; this.covered = false; this.coverCheck = 0;
  }

  setLevel(level) {
    this.level = level;
    if (level < 2) for (const swarm of this.swarms) { swarm.hideAll(); swarm.points.visible = false; }
  }

  block(x, y, z) { return this.world.getBlock(Math.floor(x), Math.floor(y), Math.floor(z)); }

  // The first non-air block going down a column, or null.
  surface(x, z, top, bottom) {
    for (let y = Math.floor(top); y >= bottom; y--) {
      const id = this.world.getBlock(Math.floor(x), y, Math.floor(z));
      if (id) return { y, id };
    }
    return null;
  }

  update(dt, camera, renderer, { day = 1, hidden = false } = {}) {
    if (this.level < 2) return;
    dt = Math.min(dt, 0.1);
    this.time += dt;
    const c = camera.position;
    const pointScale = renderer.getDrawingBufferSize(new THREE.Vector2()).y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    const night = Math.max(0, Math.min(1, (0.4 - day) / 0.3));
    this.updateFireflies(dt, c, hidden ? 0 : night);
    this.updateLeaves(dt, c, hidden ? 0 : 1, day);
    this.updateMotes(dt, c, hidden || this.level < 3 ? 0 : day);
    this.updateWeather(dt, c, hidden, day);
    this.updateWisps(dt, c, hidden ? 0 : 1);
    this.updateMist(dt, c, hidden ? 0 : 1, day);
    for (const swarm of this.swarms) {
      swarm.points.visible = swarm.alpha.some(a => a > 0);
      if (swarm.points.visible) swarm.flush(pointScale);
    }
  }

  updateFireflies(dt, c, strength) {
    const s = this.fireflies;
    for (let i = 0; i < s.count; i++) {
      let f = s.items[i];
      if (f && (f.life <= 0 || Math.hypot(f.x - c.x, f.z - c.z) > 32)) f = s.items[i] = null;
      if (!f) {
        if (strength <= 0 || Math.random() > dt * 0.5) { s.alpha[i] = 0; continue; }
        const x = c.x + rand(-24, 24), z = c.z + rand(-24, 24), ground = this.surface(x, z, c.y + 12, c.y - 16);
        if (!ground || !GROUND_PLANT[ground.id]) { s.alpha[i] = 0; continue; }
        f = s.items[i] = { x, y: ground.y + rand(1, 3), z, phase: rand(0, 100), speed: rand(1.5, 3.5), life: rand(8, 20) };
        s.color.set([0.85, 1, 0.35], i * 3); s.size[i] = 0.16;
      }
      f.life -= dt;
      f.x += Math.sin(this.time * 0.7 + f.phase) * dt * 0.4;
      f.z += Math.cos(this.time * 0.6 + f.phase * 1.3) * dt * 0.4;
      f.y += Math.sin(this.time * 0.9 + f.phase * 0.7) * dt * 0.2;
      const blink = Math.max(0, Math.sin(this.time * f.speed + f.phase)) ** 3;
      s.set(i, f.x, f.y, f.z, blink * strength * Math.min(1, f.life));
    }
  }

  updateLeaves(dt, c, strength, day) {
    const s = this.leaves;
    let spawns = strength > 0 ? 3 : 0;
    for (let i = 0; i < s.count; i++) {
      let f = s.items[i];
      if (f && (f.life <= 0 || isSolid(this.block(f.x, f.y, f.z)))) f = s.items[i] = null;
      if (!f) {
        s.alpha[i] = 0;
        if (spawns-- <= 0 || Math.random() > dt * 6) continue;
        const x = c.x + rand(-20, 20), z = c.z + rand(-20, 20);
        let leaf = null;
        for (let y = Math.floor(c.y + 20); y >= c.y - 10; y--) {
          const id = this.world.getBlock(Math.floor(x), y, Math.floor(z));
          if (LEAF[id] && !this.world.getBlock(Math.floor(x), y - 1, Math.floor(z))) { leaf = { y, id }; break; }
        }
        if (!leaf) continue;
        f = s.items[i] = { x, y: leaf.y - 0.05, z, phase: rand(0, 10), life: rand(8, 14) };
        const color = new THREE.Color(getBlockDef(leaf.id).color ?? 0x4a7a32).multiplyScalar(0.3 + 0.7 * day);
        s.color.set([color.r, color.g, color.b], i * 3); s.size[i] = 0.2;
      }
      f.life -= dt;
      f.y -= dt * (0.8 + 0.3 * Math.sin(this.time * 2 + f.phase));
      f.x += Math.sin(this.time * 1.6 + f.phase) * dt * 0.7;
      f.z += Math.cos(this.time * 1.3 + f.phase) * dt * 0.5;
      s.set(i, f.x, f.y, f.z, Math.min(1, f.life) * strength);
    }
  }

  updateMotes(dt, c, strength) {
    const s = this.motes;
    if ((this.coverCheck -= dt) <= 0) {
      this.coverCheck = 0.5;
      this.covered = false;
      for (let y = 2; y < 24 && !this.covered; y++) if (isSolid(this.block(c.x, c.y + y, c.z))) this.covered = true;
    }
    const on = this.covered ? strength : 0;
    for (let i = 0; i < s.count; i++) {
      let f = s.items[i];
      if (f && (f.life <= 0 || Math.hypot(f.x - c.x, f.y - c.y, f.z - c.z) > 10)) f = s.items[i] = null;
      if (!f) {
        if (on <= 0) { s.alpha[i] = 0; continue; }
        f = s.items[i] = { x: c.x + rand(-8, 8), y: c.y + rand(-3, 4), z: c.z + rand(-8, 8), phase: rand(0, 50), life: rand(4, 10) };
        s.color.set([1, 0.92, 0.75], i * 3); s.size[i] = 0.035;
      }
      f.life -= dt;
      f.x += Math.sin(this.time * 0.3 + f.phase) * dt * 0.08;
      f.y += Math.sin(this.time * 0.23 + f.phase * 2) * dt * 0.06;
      f.z += Math.cos(this.time * 0.27 + f.phase) * dt * 0.08;
      s.set(i, f.x, f.y, f.z, 0.35 * on * Math.min(1, f.life, (10 - f.life) * 0.5));
    }
  }

  // How strongly an elemental island's weather reaches the camera (0..1).
  near(island, c) {
    if (!island) return 0;
    const d = Math.hypot(c.x - island.x, c.z - island.z) - island.radius;
    return Math.max(0, Math.min(1, 1 - d / 60));
  }

  updateWeather(dt, c, hidden, day) {
    const cold = hidden ? 0 : this.near(this.ice, c), hot = hidden ? 0 : this.near(this.fire, c);
    const box = (s, f, i) => {
      // Particles wrap around a box centred on the camera.
      for (const [axis, half] of [['x', 20], ['z', 20]]) {
        if (f[axis] < c[axis] - half) f[axis] += half * 2; else if (f[axis] > c[axis] + half) f[axis] -= half * 2;
      }
      if (f.y < c.y - 14) f.y += 28; else if (f.y > c.y + 14) f.y -= 28;
      return isSolid(this.block(f.x, f.y, f.z)) ? 0 : 1;
    };
    const snow = this.snow;
    for (let i = 0; i < snow.count; i++) {
      if (cold <= 0) { snow.alpha[i] = 0; snow.items[i] = null; continue; }
      const f = snow.items[i] ??= { x: c.x + rand(-20, 20), y: c.y + rand(-14, 14), z: c.z + rand(-20, 20), phase: rand(0, 9) };
      snow.color.set([0.95 * (0.35 + 0.65 * day), 0.97 * (0.35 + 0.65 * day), 0.35 + 0.65 * day], i * 3); snow.size[i] = 0.09;
      f.y -= dt * 2; f.x += (Math.sin(this.time + f.phase) * 0.4 + 0.5) * dt; f.z += Math.cos(this.time * 0.8 + f.phase) * 0.3 * dt;
      snow.set(i, f.x, f.y, f.z, 0.85 * cold * box(snow, f, i));
    }
    const embers = this.embers;
    for (let i = 0; i < embers.count; i++) {
      if (hot <= 0) { embers.alpha[i] = 0; embers.items[i] = null; continue; }
      const ash = i % 3 === 0;
      const f = embers.items[i] ??= { x: c.x + rand(-20, 20), y: c.y + rand(-14, 14), z: c.z + rand(-20, 20), phase: rand(0, 9) };
      if (ash) { embers.color.set([0.3, 0.28, 0.27], i * 3); embers.size[i] = 0.07; f.y -= dt * 0.8; }
      else { embers.color.set([1, 0.45 + 0.2 * Math.sin(f.phase), 0.12], i * 3); embers.size[i] = 0.06; f.y += dt * 1.6; }
      f.x += Math.sin(this.time * 1.3 + f.phase) * dt * 0.6; f.z += Math.cos(this.time * 1.1 + f.phase) * dt * 0.6;
      const flicker = ash ? 0.6 : 0.5 + 0.5 * Math.sin(this.time * 9 + f.phase * 7);
      embers.set(i, f.x, f.y, f.z, flicker * hot * box(embers, f, i));
    }
  }

  updateWisps(dt, c, strength) {
    const s = this.wisps;
    for (let i = 0; i < s.count; i++) {
      let f = s.items[i];
      if (f && f.life <= 0) f = s.items[i] = null;
      if (!f) {
        s.alpha[i] = 0;
        if (strength <= 0 || Math.random() > dt * 0.3) continue;
        const x = c.x + rand(-50, 50), y = c.y - rand(15, 85), z = c.z + rand(-50, 50);
        let open = true;
        for (let d = -6; d <= 6 && open; d += 3) if (this.block(x, y + d, z)) open = false;
        if (!open) continue;
        f = s.items[i] = { x, y, z, life: rand(6, 10), span: 0, phase: rand(0, 9) };
        f.span = f.life;
        s.color.set([0.6, 0.75, 1], i * 3); s.size[i] = 0.3;
      }
      f.life -= dt;
      f.y += dt * 0.7; f.x += Math.sin(this.time * 0.5 + f.phase) * dt * 0.3;
      s.set(i, f.x, f.y, f.z, 0.22 * strength * Math.sin(Math.PI * (1 - f.life / f.span)));
    }
  }

  // A falling column's cell: liquid with the same liquid above and open air beside.
  fallCell(x, y, z, liquid) {
    if (!liquid(this.world.getBlock(x, y, z)) || !liquid(this.world.getBlock(x, y + 1, z))) return false;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!this.world.getBlock(x + dx, y, z + dz)) return true;
    return false;
  }

  // Scans a slice of nearby columns a frame for where falls land.
  scanFalls(c) {
    const R = 32, side = R * 2 + 1, cx = Math.floor(c.x), cz = Math.floor(c.z), cy = Math.floor(c.y);
    for (let n = 0; n < 110; n++) {
      const k = this.scanIndex++ % (side * side), x = cx - R + k % side, z = cz - R + Math.floor(k / side);
      for (const [key, e] of this.emitters) if (e.x === x && e.z === z) this.emitters.delete(key);
      let below = false;
      for (let y = cy - 24; y <= cy + 24; y++) {
        const id = this.world.getBlock(x, y, z);
        if (!isLiquid(id)) { below = false; continue; }
        const liquid = isWater(id) ? isWater : isLava;
        const falls = this.fallCell(x, y + 1, z, liquid) && this.fallCell(x, y + 2, z, liquid);
        if (falls && !this.fallCell(x, y, z, liquid) || falls && !below && !liquid(this.world.getBlock(x, y - 1, z)))
          this.emitters.set(`${x},${y},${z}`, { x, y: y + 1, z, lava: isLava(id) });
        below = true;
      }
    }
    for (const [key, e] of this.emitters) if (Math.hypot(e.x - c.x, e.z - c.z) > 40) this.emitters.delete(key);
  }

  updateMist(dt, c, strength, day) {
    const s = this.mist;
    if (strength > 0) this.scanFalls(c);
    const emitters = [...this.emitters.values()];
    let spawns = strength > 0 && emitters.length ? Math.ceil(dt * 10 * Math.min(emitters.length, 12)) : 0;
    for (let i = 0; i < s.count; i++) {
      let f = s.items[i];
      if (f && f.life <= 0) f = s.items[i] = null;
      if (!f) {
        s.alpha[i] = 0;
        if (spawns-- <= 0) continue;
        const e = emitters[Math.floor(Math.random() * emitters.length)];
        f = s.items[i] = { x: e.x + rand(0.1, 0.9), y: e.y + rand(0, 0.4), z: e.z + rand(0.1, 0.9),
          vx: rand(-0.8, 0.8), vy: rand(0.3, 0.9), vz: rand(-0.8, 0.8), life: 1.6, lava: e.lava };
        const light = 0.35 + 0.65 * day;
        s.color.set(e.lava ? [0.42, 0.3, 0.22] : [0.9 * light, 0.95 * light, light], i * 3);
      }
      f.life -= dt;
      f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt;
      const k = 1 - f.life / 1.6;
      s.size[i] = 0.5 + k * 1.4;
      s.set(i, f.x, f.y, f.z, (f.lava ? 0.4 : 0.3) * strength * (1 - k));
    }
  }

  dispose() { for (const swarm of this.swarms) swarm.dispose(this.scene); }
}
