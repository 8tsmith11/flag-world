// The blueprint editor's 3D view: the blueprint's cells put into a small
// World of their own and meshed by the game's chunk mesher (so blocks look as
// they do in the world), lit by full daylight, on a canvas of its own with an
// orbit camera (drag to turn, wheel to zoom). The edited layer is outlined;
// with `cut` on, layers above it are left out.
import * as THREE from 'three';
import { createChunkMesher } from './chunkMesher.js';
import { litMaterial } from './voxelLighting.js';
import { plantMaterial } from './plantMaterial.js';
import { World, Chunk } from '/shared/world.js';
import { CHUNK_SIZE, LIGHTING } from '/shared/config.js';
import { BLOCK } from '/shared/blocks.js';
import { cellIndex } from '/shared/blueprints.js';

const VOLUME = CHUNK_SIZE ** 3;
// Every cell of the preview is in full daylight.
const FULL_LIGHT = { light: new Uint8Array(VOLUME), sky: new Uint8Array(VOLUME).fill(255), void: new Uint8Array(VOLUME) };
let mesher = null;

export class BlueprintPreview {
  constructor(canvas, atlas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 1000);
    this.group = new THREE.Group();
    this.scene.add(this.group);
    const daylight = { value: LIGHTING.daySky, tint: { value: new THREE.Color(0xffedc9) } };
    this.materials = {
      opaque: litMaterial(new THREE.MeshBasicMaterial({ vertexColors: true }), daylight, { atmosphere: false }),
      textured: litMaterial(new THREE.MeshBasicMaterial({ map: atlas, vertexColors: true }), daylight, { atmosphere: false }),
      glow: new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.75, depthWrite: false }),
      transparent: litMaterial(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.7, depthWrite: false,
        side: THREE.DoubleSide }), daylight, { atmosphere: false }),
      glass: litMaterial(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.45, depthWrite: false }), daylight, { atmosphere: false }),
      lava: new THREE.MeshBasicMaterial({ vertexColors: true }),
      get water() { return this.transparent; },
      plants: plantMaterial(daylight, { value: 0 }).material,
    };
    this.layerBox = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      new THREE.LineBasicMaterial({ color: 0x3d8bff }));
    this.outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25 }));
    this.scene.add(this.layerBox, this.outline);
    this.yaw = Math.PI / 4; this.pitch = 0.6; this.zoom = 1;
    this.size = [1, 1, 1];
    let drag = null;
    canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      this.yaw -= (e.clientX - drag.x) * 0.01;
      this.pitch = Math.max(-1.4, Math.min(1.4, this.pitch + (e.clientY - drag.y) * 0.01));
      drag = { x: e.clientX, y: e.clientY };
      this.render();
    });
    canvas.addEventListener('pointerup', () => { drag = null; });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom = Math.max(0.3, Math.min(3, this.zoom * Math.exp(e.deltaY * 0.001)));
      this.render();
    }, { passive: false });
  }

  // Shows `cells` (a box `size`), with layer `layer` outlined; cut: hide the
  // layers above it.
  set(size, cells, layer, cut) {
    for (const mesh of this.group.children.splice(0)) mesh.geometry.dispose();
    const [sx, sy, sz] = size;
    this.size = [...size];
    const world = new World(0, sx, sz, { sizeY: sy, minY: 0 });
    world.lightChunks = { get: () => FULL_LIGHT };
    const top = cut ? Math.min(sy - 1, layer) : sy - 1;
    for (let y = 0; y <= top; y++) for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) {
      const id = cells[cellIndex(size, x, y, z)];
      if (id !== BLOCK.AIR) world.setBlock(x, y, z, id);
    }
    mesher ??= createChunkMesher(THREE);
    for (const chunk of world.chunks.values()) {
      if (!(chunk instanceof Chunk)) continue;
      const geos = mesher(world, chunk);
      for (const [kind, geo] of Object.entries(geos)) {
        if (!geo || !this.materials[kind]) continue;
        const mesh = new THREE.Mesh(geo, this.materials[kind]);
        if (kind === 'glass' || kind === 'transparent' || kind === 'glow') mesh.renderOrder = 1;
        this.group.add(mesh);
      }
    }
    this.group.position.set(-sx / 2, -sy / 2, -sz / 2);
    this.layerBox.scale.set(sx + 0.04, 1.04, sz + 0.04);
    this.layerBox.position.set(0, layer + 0.5 - sy / 2, 0);
    this.outline.scale.set(sx, sy, sz);
    this.render();
  }

  render() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    if (this.canvas.width !== Math.round(w * this.renderer.getPixelRatio())) this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const r = Math.hypot(...this.size) * this.zoom + 2;
    this.camera.position.set(Math.sin(this.yaw) * Math.cos(this.pitch) * r, Math.sin(this.pitch) * r, Math.cos(this.yaw) * Math.cos(this.pitch) * r);
    this.camera.lookAt(0, 0, 0);
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    for (const mesh of this.group.children.splice(0)) mesh.geometry.dispose();
    for (const m of new Set(Object.values(this.materials))) m.dispose();
    this.renderer.dispose();
  }
}
