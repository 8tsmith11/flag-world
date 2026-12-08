// Generation time and memory for each world size (one fresh process per run
// so heap numbers aren't polluted): node scripts/worldgen-benchmark.js [seeds] [teams]
// Child mode: node --expose-gc scripts/worldgen-benchmark.js --one <size> <seed> <teams>
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
if (args[0] === '--one') {
  const [, size, seed, teams] = args;
  const { generateWorld } = await import('../shared/worldgen.js');
  global.gc?.();
  const heap0 = process.memoryUsage().heapUsed;
  const t0 = performance.now();
  const world = generateWorld(Number(seed), Number(teams), size);
  const ms = performance.now() - t0;
  global.gc?.();
  const mem = process.memoryUsage();
  const center = world.islands.find(i => i.kind === 'center');
  let chunkBytes = 0;
  for (const chunk of world.chunks.values()) chunkBytes += chunk.blocks.byteLength;
  console.log(JSON.stringify({ size, seed: Number(seed), ms: Math.round(ms),
    heapMB: +((mem.heapUsed - heap0) / 2 ** 20).toFixed(1), rssMB: +(mem.rss / 2 ** 20).toFixed(1),
    arrayMB: +(mem.arrayBuffers / 2 ** 20).toFixed(1), chunks: world.chunks.size,
    chunkMB: +(chunkBytes / 2 ** 20).toFixed(1), width: world.sizeX, height: world.sizeY - world.minY,
    centralRadius: center.radius, core: world.core?.kind ?? null }));
  process.exit(0);
}
const seeds = (args[0] ?? '1,2').split(',').map(Number);
const teams = Number(args[1] ?? 4);
const sizes = (args[2] ?? 'small,medium,large').split(',');
const self = fileURLToPath(import.meta.url);
for (const size of sizes) {
  const runs = seeds.map(seed => {
    const out = spawnSync(process.execPath, ['--expose-gc', '--max-old-space-size=8192', self, '--one', size, String(seed), String(teams)],
      { encoding: 'utf8' });
    if (out.status !== 0) { console.error(out.stderr); process.exit(1); }
    return JSON.parse(out.stdout.trim().split('\n').pop());
  });
  for (const r of runs) console.log(JSON.stringify(r));
  const avg = key => Math.round(runs.reduce((s, r) => s + r[key], 0) / runs.length);
  console.log(`${size}: avg ${avg('ms')} ms, heap ${avg('heapMB')} MB, rss ${avg('rssMB')} MB, chunks ${avg('chunks')}`);
}
