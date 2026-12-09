// Hashes generated worlds (every block, plus the generated metadata) so a
// worldgen optimisation can be checked to change nothing.
//   node scripts/worldgen-hash.js [size] [teams] [seeds...]
import { createHash } from 'node:crypto';
import { generateWorld } from '../shared/worldgen.js';
const [size = 'medium', teams = '4', ...seeds] = process.argv.slice(2);
for (const seed of seeds.length ? seeds.map(Number) : [1, 2, 3]) {
  const world = generateWorld(seed, Number(teams), size);
  const h = createHash('sha256');
  for (const key of [...world.chunks.keys()].sort((a, b) => a - b)) {
    const c = world.chunks.get(key);
    if (c.blocks.some((b) => b)) { h.update(`${key};`); h.update(c.blocks); }
  }
  const meta = {};
  for (const [k, v] of Object.entries(world)) {
    if (k === 'chunks' || k === 'onBlockChanged' || k.endsWith('Ms') || typeof v === 'function') continue; // *Ms: timings
    meta[k] = v;
  }
  h.update(JSON.stringify(meta, (k, v) => v instanceof Map ? [...v] : v instanceof Set ? [...v]
    : ArrayBuffer.isView(v) ? Array.from(v) : typeof v === 'function' ? undefined : v));
  console.log(`seed ${seed} ${size} x${teams}: ${h.digest('hex').slice(0, 16)}`);
}
