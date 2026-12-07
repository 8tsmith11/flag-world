// Ghost blocks: translucent cubes showing a Builder monkey's blueprint where
// it is placed, only while that monkey's screen is open (main.js passes null
// otherwise). Blue: still to be placed; red: blocked (something else is
// there that it won't clear); green: already built. Colors come with the
// cells (monkeyScreen.ghosts).
import * as THREE from 'three';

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
