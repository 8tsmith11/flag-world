// One mesh per region, built from authoritative column summaries. Near
// regions have 4x4 cells and transition skirts. Distant regions use 8x8
// where four adjacent cells can be combined without losing their outline.
import * as THREE from 'three';
import { CHUNK_SIZE, FAR_TERRAIN } from '/shared/config.js';
import { lodRuns, recordLodEdit } from '/shared/worldStream.js';
import { litMaterial } from './voxelLighting.js';

const REGION_COLUMNS = 8, REGION = REGION_COLUMNS * CHUNK_SIZE;
const IN_FLIGHT = 2;
const regionOf = (cx, cz) => Math.floor(cx / REGION_COLUMNS) + ',' + Math.floor(cz / REGION_COLUMNS);

export class LodRenderer {
  constructor(scene, world, daylight, fade, palette) {
    this.scene = scene; this.world = world;
    this.near = 0; this.far = 0; this.enabled = false; this.suspended = false;
    this.coarseDistance = FAR_TERRAIN.coarseDistance;
    this.regions = new Map();
    this.queue = [];
    this.queueFrom = null;
    this.dirtyColumns = new Map();
    this.edits = new Map();
    this.inFlight = 0;
    this.ready = [];
    // Bias coincident LOD surfaces behind the matching detailed surface
    // during the dither overlap.
    const options = { vertexColors:true, polygonOffset:true, polygonOffsetFactor:1, polygonOffsetUnits:1 };
    this.material = litMaterial(new THREE.MeshBasicMaterial(options), daylight);
    fade.patch(this.material, {lod:true,soften:true});
    this.coarseMaterial = litMaterial(new THREE.MeshBasicMaterial(options), daylight);
    fade.patch(this.coarseMaterial, {dither:false,soften:true});
    this.worker = new Worker(new URL('../lodWorker.js', import.meta.url), { type: 'module' });
    this.worker.postMessage({ type: 'init', regionColumns: REGION_COLUMNS, palette }, [palette.buffer]);
    this.worker.onmessage = ({ data }) => {
      if (this.disposed) return;
      const region = this.regions.get(data.key);
      if (data.error) { this.error = new Error(data.error); return; }
      if (region) this.ready.push({ region, data });
    };
    this.worker.onerror = event => { this.error = new Error(event.message); };
    if (world.lodColumns) this.setColumns(world.lodColumns);
  }

  setColumns(columns) {
    if (!columns.length) return;
    this.worker.postMessage({ type: 'columns', columns });
    const touched = new Set();
    for (const { cx, cz } of columns) {
      const key = regionOf(cx, cz);
      let region = this.regions.get(key);
      if (!region) {
        const [rx, rz] = key.split(',').map(Number);
        this.regions.set(key, region = { key, rx, rz, stale: true, mesh: null });
      }
      for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) touched.add(regionOf(cx + dx, cz + dz));
    }
    for (const key of touched) {
      const region = this.regions.get(key);
      if (region) region.stale = true;
    }
    this.queueFrom = null;
  }

  // Look and capture pages can generate their own terrain. Only when LOD is
  // enabled do they need to compute its summaries.
  ensureLocalColumns() {
    if (this.world.lodColumns || this.localDone) return;
    this.localDone = true;
    const seen = new Set(), columns = [];
    for (const { cx, cz } of this.world.chunks.values()) {
      const key = cx + ',' + cz;
      if (seen.has(key)) continue;
      seen.add(key);
      columns.push({ cx, cz, cells: lodRuns(this.world, cx, cz, this.edits.get(key)) });
    }
    this.setColumns(columns);
  }

  setDistances(near, far) {
    if (near === this.near && far === this.far) return;
    this.near = near; this.far = far; this.enabled = far > near;
    if (this.enabled) this.ensureLocalColumns();
    this.queueFrom = null;
  }

  setQuality(distance) {
    if (distance === this.coarseDistance) return;
    this.coarseDistance = distance;
    this.queueFrom = null;
  }

  meshReady(cx, cz) { return this.regions.get(regionOf(cx, cz))?.mesh != null; }

  blockChanged(x, y, z, id) {
    if (this.world.lodColumns) return;
    const key = recordLodEdit(this.edits, x, y, z, id);
    if (!this.localDone) return;
    // Set the first edit time so continuous edits still make progress.
    if (!this.dirtyColumns.has(key)) this.dirtyColumns.set(key, performance.now());
  }

  requestRegion(region, coarse) {
    region.pending = true; region.stale = false; this.inFlight++;
    this.worker.postMessage({ type: 'region', key: region.key, rx: region.rx, rz: region.rz, coarse });
  }

  install(region, data) {
    this.inFlight--;
    region.pending = false;
    if (region.stale && region.mesh) return;
    region.coarse = data.coarse;
    if (region.mesh) { this.scene.remove(region.mesh); region.mesh.geometry.dispose(); region.mesh = null; }
    if (!data.index.length) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(data.colors, 4, true));
    geometry.setAttribute('voxelLight', new THREE.BufferAttribute(data.lights, 3, true));
    geometry.setAttribute('lodOwner', new THREE.BufferAttribute(data.owners, 4));
    geometry.setIndex(new THREE.BufferAttribute(data.index, 1));
    const [minY,maxY] = data.height;
    const center = new THREE.Vector3(REGION/2, (minY + maxY) / 2, REGION/2);
    geometry.boundingSphere = new THREE.Sphere(center, Math.hypot(REGION / 2 + 1, REGION / 2 + 1, (maxY - minY) / 2));
    const mesh = new THREE.Mesh(geometry, data.coarse && region.wantCoarse ? this.coarseMaterial : this.material);
    mesh.position.set(region.rx * REGION, 0, region.rz * REGION);
    mesh.updateMatrixWorld(true);
    mesh.matrixAutoUpdate = false; mesh.matrixWorldAutoUpdate = false;
    region.mesh = mesh;
    this.scene.add(mesh);
  }

  update(camera) {
    if (this.disposed || this.error) return;
    const p = camera.position;
    if (!this.enabled || this.suspended) {
      for (const region of this.regions.values()) if (region.mesh) region.mesh.visible = false;
      return;
    }
    const now = performance.now(), redo = [];
    for (const [key, at] of this.dirtyColumns) {
      if (now - at < FAR_TERRAIN.editMs) continue;
      this.dirtyColumns.delete(key);
      const [cx, cz] = key.split(',').map(Number);
      redo.push({ cx, cz, cells: lodRuns(this.world, cx, cz, this.edits.get(key)) });
      if (performance.now() - now >= 2) break;
    }
    if (redo.length) this.setColumns(redo);
    if (this.ready.length) {
      const { region, data } = this.ready.shift();
      this.install(region, data);
    }
    const fromKey = Math.floor(p.x / 32) + ',' + Math.floor(p.z / 32);
    if (fromKey !== this.queueFrom) {
      this.queueFrom = fromKey;
      const coarseAt = Math.max(this.near + FAR_TERRAIN.fineMargin, this.coarseDistance);
      const queue = [];
      for (const region of this.regions.values()) {
        const x = region.rx * REGION, z = region.rz * REGION;
        const d = Math.hypot(Math.max(x - p.x, p.x - x - REGION, 0), Math.max(z - p.z, p.z - z - REGION, 0));
        region.inRange = d <= this.far;
        const coarse = d > coarseAt + (region.coarse === false ? 32 : 0);
        region.wantCoarse = coarse;
        if (region.mesh) region.mesh.material = coarse && region.coarse ? this.coarseMaterial : this.material;
        if (region.inRange) queue.push({ rk: region.key, region, d, coarse });
      }
      queue.sort((a, b) => a.d - b.d);
      this.queue = queue;
    }
    for (const { region, coarse } of this.queue) {
      if (this.inFlight >= IN_FLIGHT) break;
      if (region.pending || !region.stale && region.coarse === coarse) continue;
      this.requestRegion(region, coarse);
    }
    for (const region of this.regions.values()) if (region.mesh) region.mesh.visible = region.inRange;
  }

  get builtCount() { let count = 0; for (const r of this.regions.values()) if (r.mesh) count++; return count; }

  dispose() {
    this.disposed = true;
    this.worker.terminate();
    for (const region of this.regions.values()) if (region.mesh) { this.scene.remove(region.mesh); region.mesh.geometry.dispose(); }
    this.regions.clear(); this.ready.length = 0;
    this.material.dispose();
    this.coarseMaterial.dispose();
  }
}
