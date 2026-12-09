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
  constructor(scene, world, daylight, fade) {
    this.scene = scene; this.world = world;
    this.near = 0; this.far = 0; this.enabled = false;
    this.regions = new Map();   // "rx,rz" -> { mesh, version, pending, stale, center }
    this.known = new Set();     // regions with any column
    this.regionColumns = new Map(); // "rx,rz" -> Set of "cx,cz"
    this.dirtyColumns = new Map();
    this.inFlight = 0;
    this.queueFrom = null;
    this.queue = [];
    const material = litMaterial(new THREE.MeshBasicMaterial({ vertexColors: true }), daylight);
    fade.patch(material, true);
    this.material = material;
    this.worker = new Worker(new URL('../lodWorker.js', import.meta.url), { type: 'module' });
    this.worker.postMessage({ type: 'init', regionColumns: REGION_COLUMNS });
    this.worker.onmessage = ({ data }) => this.received(data);
    if (world.lodColumns) this.setColumns(world.lodColumns);
  }

  // Column summaries ([{ cx, cz, cells }]): new, or replacing old ones.
  setColumns(columns) {
    if (!columns.length) return;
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
    geometry.setAttribute('lodOwner', new THREE.BufferAttribute(data.owners, 4));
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
      region.mesh.visible = this.enabled && region.center.distanceTo(here) - halfDiagonal < this.far;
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
  }
}
