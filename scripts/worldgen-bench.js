// Times world generation by phase: the best of REPEAT runs (default 2) per
// seed, which smooths out noise from other work on the machine.
//   REPEAT=3 node scripts/worldgen-bench.js [size] [teams] [seeds...]
import { generateWorld } from '../shared/worldgen.js';
const [size = 'medium', teams = '4', ...seeds] = process.argv.slice(2);
const REPEAT = Number(process.env.REPEAT ?? 2);
let sum = 0;
for (const seed of seeds.length ? seeds.map(Number) : [1, 2, 3]) {
  let best = null;
  for (let r = 0; r < REPEAT; r++) {
  const t0 = performance.now(); let last = t0, phase = 'start'; const phases = {};
  const world = generateWorld(seed, Number(teams), size, (p) => {
    const now = performance.now();
    if (p !== phase) { phases[phase] = (phases[phase] ?? 0) + now - last; last = now; phase = p; }
  });
  phases[phase] = (phases[phase] ?? 0) + performance.now() - last;
  const total = performance.now() - t0;
  if (!best || total < best.total) best = { total, phases, attempt: world.generationAttempt };
  }
  sum += best.total;
  console.log(`seed ${seed} ${size} x${teams}: ${best.total.toFixed(0)} ms  ` +
    Object.entries(best.phases).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(', ') + `  attempt ${best.attempt}`);
}
console.log(`total ${sum.toFixed(0)} ms`);
