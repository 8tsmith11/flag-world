// Check the Great Tree crown, gaps, chamber, and leaf budget at all world sizes.
import assert from 'node:assert/strict';
import { createNoise3D } from 'simplex-noise';
import { mulberry32 } from '../shared/structures.js';
import { BLOCK } from '../shared/blocks.js';
import { CHUNK_SIZE, CORE } from '../shared/config.js';
import greatTree from '../shared/cores/greatTree.js';
import { coreSite } from '../shared/cores/index.js';
import { isNaturalGround } from '../shared/cores/util.js';
import { World } from '../shared/world.js';
import { WORLD_SIZES } from '../shared/worldSizes.js';

for (const [size, seed] of Object.keys(WORLD_SIZES).flatMap(size => [1, 17].map(seed => [size, seed]))) {
  const { centralRadius: radius } = WORLD_SIZES[size];
  const surfaceY = 80;
  const site = coreSite(greatTree, { x: radius, z: radius, radius, surfaceY }, seed);
  const ceiling = surfaceY + greatTree.heightAbove(site);
  const world = new World(seed, radius * 2 + 1, radius * 2 + 1, { sizeY: ceiling + CHUNK_SIZE });
  const start = performance.now();
  greatTree.decorate(world, site, {
    noise3: createNoise3D(mulberry32(seed ^ 0x1b873593)),
    natural: (x, y, z) => isNaturalGround(world.getBlock(x, y, z)),
    terrain: { getBottom: () => surfaceY - 40 },
  });
  const ms = Math.round(performance.now() - start);
  const { canopy, trunk } = site.data;
  const { ground, top } = trunk;
  const crownRadius = Math.round(canopy * CORE.greatTree.crownFraction);
  const crown = new Set(), shade = new Set();
  let leaves = 0, highest = 0, hangingRoots = 0;
  for (const { cx, cy, cz, blocks } of world.chunks.values()) {
    for (let i = 0; i < blocks.length; i++) {
      const id = blocks[i];
      if (id !== BLOCK.GIANT_LEAVES && id !== BLOCK.ANCIENT_WOOD) continue;
      const x = cx * CHUNK_SIZE + i % CHUNK_SIZE;
      const y = cy * CHUNK_SIZE + Math.floor(i / CHUNK_SIZE ** 2);
      const z = cz * CHUNK_SIZE + Math.floor(i / CHUNK_SIZE) % CHUNK_SIZE;
      if (id === BLOCK.ANCIENT_WOOD) {
        if (y < surfaceY - 40) hangingRoots++;
        continue;
      }
      leaves++;
      highest = Math.max(highest, y);
      const column = x + z * world.sizeX;
      shade.add(column);
      if (y > top + 4 && Math.hypot(x - site.x, z - site.z) < crownRadius) crown.add(column);
    }
  }
  assert.ok(crown.size > crownRadius ** 2, 'broad crown rises above the trunk');
  assert.ok(highest >= top + crownRadius * 0.3 && highest <= ceiling, 'crown fits its height budget');
  assert.ok(leaves <= { small: 248000, medium: 310000, large: 366000 }[size], 'leaf count stays within budget');
  let gaps = 0, shaded = 0;
  for (let dz = -canopy; dz <= canopy; dz++) for (let dx = -canopy; dx <= canopy; dx++) {
    const distance = Math.hypot(dx, dz);
    if (distance < canopy * 0.65 || distance > canopy) continue;
    if (shade.has(site.x + dx + (site.z + dz) * world.sizeX)) shaded++;
    else gaps++;
  }
  assert.ok(shaded > 300 && gaps > shaded * 0.2, 'outer tufts leave clear gaps');
  assert.ok(hangingRoots > 0, 'deep roots hang below the island');
  for (let h = 0; h < CORE.greatTree.chamberHeight; h++) {
    assert.equal(world.getBlock(site.x, ground + h, site.z), BLOCK.AIR, 'chamber stays open');
  }
  assert.equal(world.getBlock(site.x, ground - 1, site.z), BLOCK.MOSS, 'chamber floor remains moss');
  console.log(`OK: ${size} seed ${seed}, ${ms} ms, ${leaves} leaves, crown radius ${crownRadius}`);
}
