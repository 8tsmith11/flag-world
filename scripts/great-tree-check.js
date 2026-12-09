// Check the Great Tree silhouette at both ends of the world size range.
import assert from 'node:assert/strict';
import { BLOCK } from '../shared/blocks.js';
import { CHUNK_SIZE, CORE } from '../shared/config.js';
import greatTree from '../shared/cores/greatTree.js';
import { coreSite } from '../shared/cores/index.js';
import { isNaturalGround } from '../shared/cores/util.js';
import { World } from '../shared/world.js';
import { WORLD_SIZES } from '../shared/worldSizes.js';

for (const [size, seed] of [['small', 1], ['small', 17], ['large', 1]]) {
  const { centralRadius: radius } = WORLD_SIZES[size];
  const surfaceY = 80;
  const site = coreSite(greatTree, { x: radius, z: radius, radius, surfaceY }, seed);
  const ceiling = surfaceY + greatTree.heightAbove(site);
  const world = new World(seed, radius * 2 + 1, radius * 2 + 1, { sizeY: ceiling + CHUNK_SIZE });
  const start = performance.now();
  greatTree.decorate(world, site, {
    natural: (x, y, z) => isNaturalGround(world.getBlock(x, y, z)),
    terrain: { getBottom: () => surfaceY - 40 },
  });
  const ms = Math.round(performance.now() - start);
  const { canopy, trunk } = site.data;
  const { ground, top } = trunk;
  const width = canopy * 2 + 3, plane = width ** 2;
  const bottom = ground + 27;
  const volume = new Uint8Array(plane * (world.sizeY - bottom));
  const sun = new Uint8Array(plane);
  const sectors = new Set();
  let leaves = 0, highest = 0;
  let left = width, right = 0, front = width, back = 0;
  for (let y = bottom; y < world.sizeY; y++) {
    for (let z = 1; z < width - 1; z++) for (let x = 1; x < width - 1; x++) {
      const dx = x - canopy - 1, dz = z - canopy - 1;
      const id = world.getBlock(site.x + dx, y, site.z + dz);
      if (id !== BLOCK.GIANT_LEAVES && id !== BLOCK.ANCIENT_WOOD) continue;
      const column = x + z * width;
      volume[column + (y - bottom) * plane] = id;
      if (id === BLOCK.GIANT_LEAVES) {
        leaves++;
        sun[column] = 1;
        highest = y;
        left = Math.min(left, x); right = Math.max(right, x);
        front = Math.min(front, z); back = Math.max(back, z);
      } else if (y < ground + CORE.greatTree.height * 0.63 && Math.hypot(dx, dz) > canopy * 0.47) {
        const angle = Math.atan2(dz, dx) + Math.PI;
        sectors.add(Math.floor(angle * 4 / Math.PI) % 8);
        assert.equal(world.getBlock(site.x + dx, y + 1, site.z + dz) === BLOCK.GIANT_LEAVES, false,
          'lower limbs stay exposed');
      }
    }
  }
  assert.ok(right - left > canopy * 1.5 && back - front > canopy * 1.5, 'crown spans both axes');
  assert.ok(highest >= top + 18 && highest <= ceiling, 'raised crown fits within the world height budget');
  assert.ok(sectors.size >= 4, 'long exposed limbs fan out beneath the crown');
  let openings = 0;
  for (let dz = -canopy; dz <= canopy; dz++) for (let dx = -canopy; dx <= canopy; dx++) {
    if (Math.hypot(dx, dz) > canopy * 0.45) continue;
    if (!sun[dx + canopy + 1 + width * (dz + canopy + 1)]) openings++;
  }
  assert.ok(openings >= 40, 'skylight gaps penetrate the interior of the crown');
  assert.equal(world.getBlock(site.center.x, site.center.y, site.center.z), BLOCK.AIR, 'chamber stays open');
  assert.equal(world.getBlock(site.center.x, site.center.y - 1, site.center.z), BLOCK.MOSS, 'chamber floor remains moss');

  // Flood through wood and leaves above the hollow trunk. Nearly all of the
  // foliage should be part of the tree, allowing voxel-scale flecks at edges.
  const step = [-1, 1, -width, width, -plane, plane];
  const queue = new Uint32Array(volume.length);
  queue[0] = canopy + 1 + width * (canopy + 1);
  assert.equal(volume[queue[0]], BLOCK.ANCIENT_WOOD);
  volume[queue[0]] = 0;
  let tail = 1, connectedLeaves = 0;
  for (let head = 0; head < tail; head++) {
    for (const delta of step) {
      const index = queue[head] + delta, id = volume[index];
      if (!id) continue;
      if (id === BLOCK.GIANT_LEAVES) connectedLeaves++;
      volume[index] = 0;
      queue[tail++] = index;
    }
  }
  const connected = 100 * connectedLeaves / leaves;
  assert.ok(connected >= 99.5, `crown hangs together (${connected.toFixed(2)}% connected)`);
  console.log(`OK: ${size} seed ${seed}, ${ms} ms, ${leaves} leaves, ${connected.toFixed(2)}% connected, ${sectors.size} exposed limb sectors`);
}
