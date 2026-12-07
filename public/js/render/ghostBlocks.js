// Ghost blocks: translucent cubes showing a Blueprint Workbench's build job
// where it is placed, only while that workbench's screen or one of its
// Builders' screens is open (main.js passes null otherwise). Cells touching
// air in the world show how they stand: blue still to be placed, red blocked
// (something else is there that won't be cleared), green built; cells
// buried in the world (touching no air) are plain blue. Colors come with the
// cells (JobGhosts).
import * as THREE from 'three';
import { BLUEPRINT } from '/shared/config.js';
import { BLOCK } from '/shared/blocks.js';
import { placementCells, blueprintMatches, buildReplaceable, decodeCells } from '/shared/blueprints.js';

const AIR_SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

// The ghost cells of a job, recomputed at most every 300 ms and kept as the
// same array while nothing changed (so GhostBlocks.update rebuilds only then).
export class JobGhosts {
  constructor() { this.blocks = new Map(); this.cache = null; }
  // bp: { id, blocks, size, clear }, job: placement, canClear: clearing happens.
  cells(world, bp, job, canClear) {
    if (!bp || !job) return null;
    const now = performance.now(), sig = JSON.stringify([bp.id, canClear, job]);
    if (this.cache && this.cache.sig === sig && now - this.cache.at < 300) return this.cache.cells;
    if (!this.blocks.has(bp.id)) this.blocks.set(bp.id, decodeCells(bp.blocks));
    const out = [];
    const touchesAir = (c) => AIR_SIDES.some(([dx, dy, dz]) => world.getBlock(c.x + dx, c.y + dy, c.z + dz) === BLOCK.AIR);
    for (const c of placementCells(bp, job, this.blocks.get(bp.id))) {
      const cur = world.getBlock(c.x, c.y, c.z);
      let color;
      if (c.id === BLOCK.AIR) {
        if (buildReplaceable(cur)) continue;
        color = canClear ? BLUEPRINT.placeColor : BLUEPRINT.blockedColor;
      } else color = blueprintMatches(cur, c.id) ? BLUEPRINT.builtColor : buildReplaceable(cur) || canClear ? BLUEPRINT.placeColor : BLUEPRINT.blockedColor;
      if (color !== BLUEPRINT.placeColor && !touchesAir(c)) color = BLUEPRINT.placeColor;
      out.push({ x: c.x, y: c.y, z: c.z, color });
    }
    const key = out.map((c) => c.color).join();
    if (this.cache?.sig === sig && this.cache.key === key) { this.cache.at = now; return this.cache.cells; }
    this.cache = { sig, key, at: now, cells: out };
    return out;
  }
}

const MAX = 32 * 32 * 32;

export class GhostBlocks {
  constructor(scene) {
    this.geometry = new THREE.BoxGeometry(0.9, 0.9, 0.9);
    this.material = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.32, depthWrite: false });
    this.mesh = null;
    this.scene = scene;
    this.list = null;
  }
  // cells: [{ x, y, z, color }] (a new array whenever anything changed), or null.
  update(cells) {
    if (cells === this.list) return;
    this.list = cells;
    if (this.mesh) { this.scene.remove(this.mesh); this.mesh.dispose(); this.mesh = null; }
    if (!cells?.length) return;
    const n = Math.min(MAX, cells.length);
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, n);
    const m = new THREE.Matrix4(), color = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const c = cells[i];
      m.makeTranslation(c.x + 0.5, c.y + 0.5, c.z + 0.5);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, color.setHex(c.color));
    }
    mesh.renderOrder = 9;
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.mesh = mesh;
  }
}
