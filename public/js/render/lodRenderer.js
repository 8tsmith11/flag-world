// Low-detail far terrain. Past the detailed view distance (ChunkRenderer),
// islands and big features (the Great Tree, the volcano) are drawn as coarse
// cells of 4x4x4 blocks out to the LOD distance, so the horizon stays full
// while only nearby chunks get full meshes (and, in a streamed world, are
// held at all). Built in lodWorker.js from per-column summaries
// (shared/worldStream.js lodRuns): the server sends them for the whole world
// and again for edited columns; a world generated locally (the look and
// capture pages) computes its own. One mesh (one draw call) per region of
// REGION_COLUMNS x REGION_COLUMNS chunk columns, nearest first. Heights are
// exact (in blocks), so where the two meet there are no steps. The hand-off
// is per chunk column: ChunkRenderer reports which columns are fully built
// in detail (setDetailed) and the shader drops LOD faces of those columns
// (a mask texture), while ChunkRenderer hides detailed columns that aren't
// complete. Each column shows exactly one of the two: no holes while chunks
// stream and mesh, no overlap.
import * as THREE from 'three';
import { CHUNK_SIZE } from '/shared/config.js';
import { lodRuns } from '/shared/worldStream.js';
import { litMaterial } from './voxelLighting.js';

const REGION_COLUMNS = 8, REGION = REGION_COLUMNS * CHUNK_SIZE;
// Region requests in flight in the worker at once.
const IN_FLIGHT = 2;
// Locally generated worlds: edited columns wait this long (ms) before their
// summary is rebuilt.
const EDIT_DELAY = 3000;
const SINK = 0;

const regionOf = (cx, cz) => Math.floor(cx / REGION_COLUMNS) + ',' + Math.floor(cz / REGION_COLUMNS);

export class LodRenderer {
  constructor(scene, world, daylight) {
    this.scene = scene; this.world = world;
    this.near = 0; this.far = 0; this.enabled = false;
    this.regions = new Map();   // "rx,rz" -> { mesh, version, pending, stale, center }
    this.known = new Set();     // regions with any column
    this.regionColumns = new Map(); // "rx,rz" -> Set of "cx,cz"
    this.covered = new Set();   // regions whose every column is drawn in detail
    this.dirtyColumns = new Map();
    this.inFlight = 0;
    this.queueFrom = null;
    this.queue = [];
    // Columns drawn in detail: a mask over the columns known here (255 = hidden).
    this.mask = null; this.bounds = null;
    this.uniforms = { lodMask: { value: null }, lodOrigin: { value: new THREE.Vector2() }, lodSize: { value: new THREE.Vector2(1, 1) } };
    this.resizeMask(world.lodColumns ?? []);
    const material = litMaterial(new THREE.MeshBasicMaterial({ vertexColors: true }), daylight);
    const lit = material.onBeforeCompile, uniforms = this.uniforms;
    material.onBeforeCompile = (shader) => {
      lit(shader);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 lodColumn; varying vec4 vLodColumn;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLodColumn = lodColumn;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>',
        '#include <common>\nuniform sampler2D lodMask; uniform vec2 lodOrigin; uniform vec2 lodSize; varying vec4 vLodColumn;\n'
          + 'float lodDetailed(vec2 column) { vec2 uv = (column - lodOrigin + 0.5) / lodSize;\n'
          + '  return uv.x > 0.0 && uv.y > 0.0 && uv.x < 1.0 && uv.y < 1.0 ? texture2D(lodMask, uv).r : 0.0; }')
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
          // Hidden where its column is drawn in detail; a skirt (zw: the column
          // it borders) only where that column is.
          if (lodDetailed(vLodColumn.xy) > 0.5) discard;
          if (vLodColumn.zw != vLodColumn.xy && lodDetailed(vLodColumn.zw) < 0.5) discard;`);
    };
    material.customProgramCacheKey = () => 'voxel-light-v7-lod-mask';
    this.material = material;
    this.worker = new Worker(new URL('../lodWorker.js', import.meta.url), { type: 'module' });
    this.worker.postMessage({ type: 'init', regionColumns: REGION_COLUMNS });
    this.worker.onmessage = ({ data }) => this.received(data);
    if (world.lodColumns) this.setColumns(world.lodColumns);
  }

  // The mask covers every column known so far (plus a margin); it grows when
  // a column outside it turns up.
  resizeMask(columns) {
    let b = this.bounds;
    const fits = (c) => b && c.cx >= b.x0 && c.cz >= b.z0 && c.cx < b.x0 + b.w && c.cz < b.z0 + b.h;
    if (columns.every(fits) && this.mask) return;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const c of columns) { x0 = Math.min(x0, c.cx); z0 = Math.min(z0, c.cz); x1 = Math.max(x1, c.cx); z1 = Math.max(z1, c.cz); }
    for (const chunk of this.world.chunks.values()) { x0 = Math.min(x0, chunk.cx); z0 = Math.min(z0, chunk.cz); x1 = Math.max(x1, chunk.cx); z1 = Math.max(z1, chunk.cz); }
    if (b) { x0 = Math.min(x0, b.x0); z0 = Math.min(z0, b.z0); x1 = Math.max(x1, b.x0 + b.w - 1); z1 = Math.max(z1, b.z0 + b.h - 1); }
    if (!Number.isFinite(x0)) { x0 = z0 = 0; x1 = z1 = 0; }
    b = this.bounds = { x0: x0 - 4, z0: z0 - 4, w: x1 - x0 + 9, h: z1 - z0 + 9 };
    this.mask?.dispose();
    this.mask = new THREE.DataTexture(new Uint8Array(b.w * b.h), b.w, b.h, THREE.RedFormat, THREE.UnsignedByteType);
    this.mask.magFilter = this.mask.minFilter = THREE.NearestFilter; this.mask.needsUpdate = true;
    this.uniforms.lodMask.value = this.mask;
    this.uniforms.lodOrigin.value.set(b.x0, b.z0); this.uniforms.lodSize.value.set(b.w, b.h);
    if (this.detailed) this.setDetailed(this.detailed);
  }

  // Chunk columns ("cx,cz") fully drawn in detail: their LOD faces are hidden.
  setDetailed(columns) {
    this.detailed = columns;
    const b = this.bounds, data = this.mask.image.data;
    data.fill(0);
    for (const key of columns) {
      const [cx, cz] = key.split(',').map(Number), x = cx - b.x0, z = cz - b.z0;
      if (x >= 0 && z >= 0 && x < b.w && z < b.h) data[x + b.w * z] = 255;
    }
    this.mask.needsUpdate = true;
    // Regions entirely in detail aren't drawn at all.
    this.covered.clear();
    for (const [rk, keys] of this.regionColumns) {
      let all = true;
      for (const key of keys) if (!columns.has(key)) { all = false; break; }
      if (all) this.covered.add(rk);
    }
  }

  // Column summaries ([{ cx, cz, cells }]): new, or replacing old ones.
  setColumns(columns) {
    if (!columns.length) return;
    this.resizeMask(columns);
    this.worker.postMessage({ type: 'columns', columns });
    // Region edges read the next region's columns (exposed sides and skirts).
    const touched = new Set();
    for (const { cx, cz } of columns) for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) touched.add(regionOf(cx + dx, cz + dz));
    for (const rk of touched) {
      const region = this.regions.get(rk);
      if (region) region.stale = true;
    }
    for (const { cx, cz } of columns) {
      const rk = regionOf(cx, cz);
      this.known.add(rk);
      if (!this.regionColumns.has(rk)) this.regionColumns.set(rk, new Set());
      this.regionColumns.get(rk).add(cx + ',' + cz);
    }
    this.queueFrom = null;
  }

  // A world generated here has no server summaries: make them all once.
  ensureLocalColumns() {
    if (this.world.lodColumns || this.localDone) return;
    this.localDone = true;
    const seen = new Set(), columns = [];
    for (const chunk of this.world.chunks.values()) {
      const key = chunk.cx + ',' + chunk.cz;
      if (seen.has(key)) continue;
      seen.add(key); columns.push({ cx: chunk.cx, cz: chunk.cz, cells: lodRuns(this.world, chunk.cx, chunk.cz) });
    }
    this.setColumns(columns);
  }

  // near: the detailed view distance; far: how far the LOD reaches (0 = off).
  setDistances(near, far) {
    if (near === this.near && far === this.far) return;
    this.near = near; this.far = far; this.enabled = far > near;
    if (this.enabled) this.ensureLocalColumns();
    this.queueFrom = null;
  }

  // Streamed worlds get edited summaries from the server; a local world
  // rebuilds its own a little after edits stop.
  blockChanged(x, y, z) {
    if (this.world.lodColumns || !this.localDone) return;
    this.dirtyColumns.set(Math.floor(x / CHUNK_SIZE) + ',' + Math.floor(z / CHUNK_SIZE), performance.now());
  }

  requestRegion(rk) {
    const [rx, rz] = rk.split(',').map(Number);
    let region = this.regions.get(rk);
    if (!region) this.regions.set(rk, region = { mesh: null, version: 0, pending: false, stale: false,
      center: new THREE.Vector2((rx + 0.5) * REGION, (rz + 0.5) * REGION) });
    region.version++; region.pending = true; region.stale = false; this.inFlight++;
    this.worker.postMessage({ type: 'region', key: rk, version: region.version, rx, rz, sink: SINK });
  }

  received(data) {
    if (data.type === 'log') { console.error('LOD worker:', data.error); return; }
    this.inFlight = Math.max(0, this.inFlight - 1);
    if (data.type === 'error') console.error('LOD worker:', data.error);
    const region = this.regions.get(data.key);
    if (!region || this.disposed) return;
    if (data.version === region.version) region.pending = false;
    if (data.type === 'error') return;
    if (region.mesh) { this.scene.remove(region.mesh); region.mesh.geometry.dispose(); region.mesh = null; }
    if (!data.index.length) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
    geometry.setAttribute('voxelLight', new THREE.BufferAttribute(data.lights, 3));
    geometry.setAttribute('lodColumn', new THREE.BufferAttribute(data.owners, 4));
    geometry.setIndex(new THREE.BufferAttribute(data.index, 1));
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.matrixAutoUpdate = false; mesh.matrixWorldAutoUpdate = false;
    region.mesh = mesh;
    this.scene.add(mesh);
  }

  update(camera) {
    if (this.disposed) return;
    const p = camera.position, here = new THREE.Vector2(p.x, p.z);
    const halfDiagonal = REGION * Math.SQRT1_2;
    for (const [rk, region] of this.regions) {
      if (!region.mesh) continue;
      region.mesh.visible = this.enabled && !this.covered.has(rk) && region.center.distanceTo(here) - halfDiagonal < this.far;
    }
    if (!this.enabled) return;
    const now = performance.now(), redo = [];
    for (const [ck, at] of this.dirtyColumns) {
      if (now - at < EDIT_DELAY) continue;
      this.dirtyColumns.delete(ck);
      const [cx, cz] = ck.split(',').map(Number);
      redo.push({ cx, cz, cells: lodRuns(this.world, cx, cz) });
    }
    if (redo.length) this.setColumns(redo);
    const fromKey = Math.floor(p.x / REGION) + ',' + Math.floor(p.z / REGION);
    if (fromKey !== this.queueFrom) {
      this.queueFrom = fromKey;
      this.queue = [...this.known].map((rk) => {
        const [rx, rz] = rk.split(',').map(Number);
        return { rk, d: Math.hypot((rx + 0.5) * REGION - p.x, (rz + 0.5) * REGION - p.z) };
      }).filter((e) => e.d - halfDiagonal < this.far).sort((a, b) => a.d - b.d);
    }
    for (const { rk } of this.queue) {
      if (this.inFlight >= IN_FLIGHT) break;
      const region = this.regions.get(rk);
      if (region && (region.pending || !region.stale)) continue;
      this.requestRegion(rk);
    }
  }

  get builtCount() { let n = 0; for (const r of this.regions.values()) if (r.mesh) n++; return n; }

  dispose() {
    this.disposed = true;
    this.worker.terminate();
    for (const region of this.regions.values()) if (region.mesh) { this.scene.remove(region.mesh); region.mesh.geometry.dispose(); }
    this.regions.clear();
    this.material.dispose();
    this.mask?.dispose();
  }
}
