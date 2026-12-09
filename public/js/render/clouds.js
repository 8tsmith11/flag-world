// Cloud layers: large flat sheets of soft white blobs at a few heights, one
// below the islands, one among them (partly hiding some) and one above. Each
// drifts slowly. Purely visual; the server knows nothing about them.

import * as THREE from 'three';

import { CLOUD_SEA as C } from '/shared/config.js';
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

export class Clouds {
  constructor(scene, world, random = Math.random) {
    this.group = new THREE.Group();
    this.layers = [];
    const span = Math.max(world.sizeX, world.sizeZ) + OVERHANG * 2;
    const overhead = C.overhead;
    for (const [index, [height, opacity, drift, blobs]] of [...LAYERS,
      [overhead.height, overhead.opacity, overhead.drift, overhead.blobs]].entries()) {
      const texture = cloudTexture(blobs, random);
      // One texture tile per ~300 blocks.
      texture.repeat.set(span / C.tileSpan, span / C.tileSpan);
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(span, span),
        new THREE.MeshBasicMaterial({
          map: texture, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide,
        }),
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(world.sizeX / 2, (index === LAYERS.length ? world.sizeY : Math.min(...world.islands.map(i=>i.bottomY)) - C.belowLowest) + height, world.sizeZ / 2);
      this.group.add(mesh);
      this.layers.push({ texture, drift: drift / C.tileSpan, material: mesh.material });
    }
    scene.add(this.group);
  }

  update(dt) {
    for (const { texture, drift } of this.layers) {texture.offset.x += drift * dt;texture.offset.y += drift * C.diagonalDrift * dt;}
  }

  // Clouds take the sky's light: `color` is a THREE.Color (white at noon).
  setTint(color) {
    for (const { material } of this.layers) material.color.copy(color);
  }

  set visible(visible) {
    this.group.visible = visible;
  }
}
