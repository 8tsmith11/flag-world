// Cloud layers: large flat sheets of soft white blobs at a few heights, one
// below the islands, one among them (partly hiding some) and one above. Each
// drifts slowly. Purely visual; the server knows nothing about them.
// Each blob is a puff (a dense core with smaller puffs around it); dense
// cores shade grey from below and thin edges glow toward the sun. High+: a
// darker second sheet under each layer for thickness.

import * as THREE from 'three';

import { CLOUD_SEA as C } from '/shared/config.js';
import { ATMOS, patchFog } from './atmosphere.js';
const TEXTURE_SIZE=C.textureSize,LAYERS=C.layers,OVERHANG=C.overhang;

// A tile of puffs. Captures supply a seed to reproduce the scene.
function cloudTexture(blobs, random) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = TEXTURE_SIZE;
  const ctx = canvas.getContext('2d');
  const puff = (x, y, r, opacity) => {
    // Draw wrapped copies so the tile repeats seamlessly.
    for (const ox of [-TEXTURE_SIZE, 0, TEXTURE_SIZE]) for (const oy of [-TEXTURE_SIZE, 0, TEXTURE_SIZE]) {
      const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      g.addColorStop(0, `rgba(255,255,255,${opacity})`);
      g.addColorStop(0.45, `rgba(255,255,255,${opacity * 0.7})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  };
  for (let i = 0; i < blobs; i++) {
    const x = random() * TEXTURE_SIZE, y = random() * TEXTURE_SIZE;
    const r = C.radius[0] + random() * (C.radius[1] - C.radius[0]);
    puff(x, y, r, C.blobOpacity);
    for (let k = 3 + Math.floor(random() * 4); k > 0; k--) {
      const a = random() * Math.PI * 2, d = r * (0.5 + random() * 0.5);
      puff(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.7, r * (0.3 + random() * 0.3), C.blobOpacity * 0.75);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Shaded by density and the sun, through the shared atmosphere's fog.
function cloudMaterial(options) {
  const material = new THREE.MeshBasicMaterial(options);
  material.onBeforeCompile = shader => {
    patchFog(shader);
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      {
        float density = clamp(diffuseColor.a / max(opacity, 0.001), 0.0, 1.0);
        vec3 cloudRay = vFogWorld - cameraPosition;
        vec3 cloudDir = dot(cloudRay, cloudRay) > 0.0001 ? normalize(cloudRay) : vec3(0.0, 1.0, 0.0);
        float toward = pow(max(dot(cloudDir, atmosSunDir), 0.0), 5.0);
        float below = cameraPosition.y < vFogWorld.y ? 1.0 : 0.0;
        outgoingLight *= mix(1.0, mix(0.9, 0.72, below), smoothstep(0.35, 1.0, density));
        outgoingLight += atmosSunGlow * toward * (1.0 - density) * 0.6 * (0.3 + 0.7 * atmosDay);
      }
      #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => 'cloud-atmos-v2';
  return material;
}

export class Clouds {
  constructor(scene, world, random = Math.random) {
    this.group = new THREE.Group();
    this.layers = [];
    this.thick = [];
    const span = Math.max(world.sizeX, world.sizeZ) + OVERHANG * 2;
    this.overhead = [];
    for (const [index, [height, opacity, drift, blobs, tileScale = 1]] of [...LAYERS,
      ...C.overhead.map(o => [o.height, o.opacity, o.drift, o.blobs, o.tileScale])].entries()) {
      const texture = cloudTexture(blobs, random);
      // One texture tile per ~300 blocks (more for stretched upper layers).
      texture.repeat.set(span / (C.tileSpan * tileScale), span / (C.tileSpan * tileScale));
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(span, span),
        cloudMaterial({ map: texture, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide }));
      mesh.rotation.x = -Math.PI / 2;
      const top = index >= LAYERS.length;
      mesh.position.set(world.sizeX / 2, (top ? world.sizeY : Math.min(...world.islands.map(i=>i.bottomY)) - C.belowLowest) + height, world.sizeZ / 2);
      this.group.add(mesh);
      this.layers.push({ texture, drift: drift / C.tileSpan, material: mesh.material });
      // A darker sheet just under the layer, its puffs shifted a little.
      const under = texture.clone();
      under.offset.set(0.013, 0.021);
      const lower = new THREE.Mesh(mesh.geometry, cloudMaterial({ map: under, transparent: true, opacity: opacity * 0.55,
        depthWrite: false, side: THREE.DoubleSide }));
      lower.rotation.x = -Math.PI / 2;
      lower.position.copy(mesh.position).y -= top ? 4 : 2.5;
      lower.visible = false;
      this.group.add(lower);
      this.layers.push({ texture: under, drift: drift / C.tileSpan, material: lower.material, shade: 0.8 });
      this.thick.push(lower);
      if (top) this.overhead.push({ mesh, lower });
    }
    scene.add(this.group);
  }

  setLevel(level) {
    for (const sheet of this.thick) sheet.visible = level >= 2;
    const shown = C.overheadByLevel[level] ?? 1;
    this.overhead.forEach(({ mesh, lower }, i) => { mesh.visible = i < shown; lower.visible = i < shown && level >= 2; });
  }

  update(dt) {
    for (const { texture, drift } of this.layers) {texture.offset.x += drift * dt;texture.offset.y += drift * C.diagonalDrift * dt;}
    // Cloud shadows on the ground drift the same way.
    ATMOS.atmosCloudOffset.value.x += dt * 0.012;
    ATMOS.atmosCloudOffset.value.y += dt * 0.012 * C.diagonalDrift;
  }

  // Clouds take the sky's light: `color` is a THREE.Color (white at noon).
  setTint(color) {
    for (const { material, shade = 1 } of this.layers) material.color.copy(color).multiplyScalar(shade);
  }

  set visible(visible) {
    this.group.visible = visible;
  }
}
