// Cloud layers: large flat sheets of soft white blobs at a few heights, one
// below the islands, one among them (partly hiding some) and one above. Each
// drifts slowly. Purely visual; the server knows nothing about them.
// Medium+: lit by the sun (a bright edge toward it, darker undersides).
// High+: a darker second sheet under each layer for thickness, and the
// overhead layer becomes blocky clouds that match the world.

import * as THREE from 'three';

import { CLOUD_SEA as C } from '/shared/config.js';
import { ATMOS, patchFog } from './atmosphere.js';
const TEXTURE_SIZE=C.textureSize,LAYERS=C.layers,OVERHANG=C.overhang;

// A tile of soft blobs. Captures supply a seed to reproduce the scene.
function cloudTexture(blobs, random) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = TEXTURE_SIZE;
  const ctx = canvas.getContext('2d');
  for (let i = 0; i < blobs; i++) {
    const x = random() * TEXTURE_SIZE, y = random() * TEXTURE_SIZE;
    const r = C.radius[0] + random() * (C.radius[1]-C.radius[0]);
    // Draw wrapped copies so the tile repeats seamlessly.
    for (const ox of [-TEXTURE_SIZE, 0, TEXTURE_SIZE]) {
      for (const oy of [-TEXTURE_SIZE, 0, TEXTURE_SIZE]) {
        const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        g.addColorStop(0, `rgba(255,255,255,${C.blobOpacity})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Sun-lit clouds through the shared atmosphere's fog.
function cloudMaterial(options) {
  const material = new THREE.MeshBasicMaterial(options);
  material.onBeforeCompile = shader => {
    patchFog(shader);
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      if (atmosLevel >= 1.0) {
        vec3 cloudDir = normalize(vFogWorld - cameraPosition);
        float toward = pow(max(dot(cloudDir, atmosSunDir), 0.0), 6.0);
        outgoingLight *= cameraPosition.y < vFogWorld.y ? 0.8 : 1.0;
        outgoingLight += atmosSunGlow * toward * 0.4 * (0.3 + 0.7 * atmosDay);
      }
      #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => 'cloud-atmos-v1';
  return material;
}

// One periodic tile of blocky clouds (cells of BLOCKY.cell blocks), only
// exposed faces, shaded top to bottom.
const BLOCKY = { cells: 64, cell: 12, thickness: 4, fill: 0.6, copies: 2 };
function blockyTile(random) {
  const n = BLOCKY.cells, lattice = 8, grid = Array.from({ length: lattice * lattice }, () => random());
  const at = (i, j) => grid[((i % lattice) + lattice) % lattice + lattice * (((j % lattice) + lattice) % lattice)];
  const smooth = t => t * t * (3 - 2 * t);
  const filled = new Uint8Array(n * n);
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
    const gx = x / n * lattice, gz = z / n * lattice, i = Math.floor(gx), j = Math.floor(gz);
    const u = smooth(gx - i), v = smooth(gz - j);
    const value = (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
    filled[x + n * z] = value + random() * 0.08 > BLOCKY.fill ? 1 : 0;
  }
  const full = (x, z) => filled[((x % n) + n) % n + n * (((z % n) + n) % n)];
  const positions = [], colors = [], s = BLOCKY.cell, h = BLOCKY.thickness;
  const quad = (corners, shade) => {
    const [a, b, c, d] = corners;
    for (const p of [a, b, c, a, c, d]) { positions.push(...p); colors.push(shade, shade, shade * 1.02); }
  };
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
    if (!full(x, z)) continue;
    const x0 = x * s, x1 = x0 + s, z0 = z * s, z1 = z0 + s;
    quad([[x0, h, z0], [x0, h, z1], [x1, h, z1], [x1, h, z0]], 1);
    quad([[x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1]], 0.7);
    if (!full(x - 1, z)) quad([[x0, 0, z0], [x0, 0, z1], [x0, h, z1], [x0, h, z0]], 0.84);
    if (!full(x + 1, z)) quad([[x1, 0, z1], [x1, 0, z0], [x1, h, z0], [x1, h, z1]], 0.84);
    if (!full(x, z - 1)) quad([[x1, 0, z0], [x0, 0, z0], [x0, h, z0], [x1, h, z0]], 0.9);
    if (!full(x, z + 1)) quad([[x0, 0, z1], [x1, 0, z1], [x1, h, z1], [x0, h, z1]], 0.9);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

export class Clouds {
  constructor(scene, world, random = Math.random) {
    this.group = new THREE.Group();
    this.layers = [];
    this.thick = [];
    const span = Math.max(world.sizeX, world.sizeZ) + OVERHANG * 2;
    const overhead = C.overhead;
    for (const [index, [height, opacity, drift, blobs]] of [...LAYERS,
      [overhead.height, overhead.opacity, overhead.drift, overhead.blobs]].entries()) {
      const texture = cloudTexture(blobs, random);
      // One texture tile per ~300 blocks.
      texture.repeat.set(span / C.tileSpan, span / C.tileSpan);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(span, span),
        cloudMaterial({ map: texture, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide }));
      mesh.rotation.x = -Math.PI / 2;
      const top = index === LAYERS.length;
      mesh.position.set(world.sizeX / 2, (top ? world.sizeY : Math.min(...world.islands.map(i=>i.bottomY)) - C.belowLowest) + height, world.sizeZ / 2);
      this.group.add(mesh);
      this.layers.push({ texture, drift: drift / C.tileSpan, material: mesh.material });
      if (top) { this.overhead = mesh; this.overheadY = mesh.position.y; continue; }
      // A darker sheet just under the layer, its blobs shifted a little.
      const under = texture.clone();
      under.offset.set(0.013, 0.021);
      const lower = new THREE.Mesh(mesh.geometry, cloudMaterial({ map: under, transparent: true, opacity: opacity * 0.6,
        depthWrite: false, side: THREE.DoubleSide }));
      lower.rotation.x = -Math.PI / 2;
      lower.position.copy(mesh.position).y -= 2.5;
      lower.visible = false;
      this.group.add(lower);
      this.layers.push({ texture: under, drift: drift / C.tileSpan, material: lower.material, shade: 0.78 });
      this.thick.push(lower);
    }
    // Blocky overhead clouds: copies of one tile around the camera.
    const tile = blockyTile(random), copies = (BLOCKY.copies * 2 + 1) ** 2;
    this.blocky = new THREE.InstancedMesh(tile, cloudMaterial({ vertexColors: true, transparent: true, opacity: 0.86 }), copies);
    this.blocky.frustumCulled = false;
    this.blocky.visible = false;
    this.blockyDrift = 0;
    this.blockyDriftSpeed = overhead.drift * 6;
    this.layers.push({ material: this.blocky.material });
    this.group.add(this.blocky);
    this.level = 0;
    scene.add(this.group);
  }

  setLevel(level) {
    this.level = level;
    for (const sheet of this.thick) sheet.visible = level >= 2;
    this.blocky.visible = level >= 2;
    this.overhead.visible = level < 2;
  }

  update(dt, camera = null) {
    for (const { texture, drift } of this.layers) if (texture) {texture.offset.x += drift * dt;texture.offset.y += drift * C.diagonalDrift * dt;}
    // Cloud shadows on the ground drift the same way.
    ATMOS.atmosCloudOffset.value.x += dt * 0.012;
    ATMOS.atmosCloudOffset.value.y += dt * 0.012 * C.diagonalDrift;
    if (!this.blocky.visible || !camera) return;
    this.blockyDrift += dt * this.blockyDriftSpeed;
    const size = BLOCKY.cells * BLOCKY.cell, k = BLOCKY.copies;
    const ox = Math.floor((camera.position.x - this.blockyDrift) / size) * size + this.blockyDrift;
    const oz = Math.floor((camera.position.z - this.blockyDrift * C.diagonalDrift) / size) * size + this.blockyDrift * C.diagonalDrift;
    const matrix = new THREE.Matrix4();
    let i = 0;
    for (let dz = -k; dz <= k; dz++) for (let dx = -k; dx <= k; dx++)
      this.blocky.setMatrixAt(i++, matrix.makeTranslation(ox + dx * size, this.overheadY, oz + dz * size));
    this.blocky.instanceMatrix.needsUpdate = true;
  }

  // Clouds take the sky's light: `color` is a THREE.Color (white at noon).
  setTint(color) {
    for (const { material, shade = 1 } of this.layers) material.color.copy(color).multiplyScalar(shade);
  }

  set visible(visible) {
    this.group.visible = visible;
  }
}
