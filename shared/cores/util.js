// Small helpers shared by the core generators.
import { BLOCK } from '../blocks.js';

// Deterministic 0..1 from integer coordinates.
export function hash3(seed, x, y, z) {
  let h = seed ^ Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export const between = (rand, [lo, hi]) => lo + rand() * (hi - lo);
export const intBetween = (rand, [lo, hi]) => lo + Math.floor(rand() * (hi - lo + 1));

export function put(world, x, y, z, id) {
  if (world.inBounds(x, y, z)) world.setBlock(x, y, z, id);
}

// Fills a ball; `only(x, y, z)` (optional) says which cells may change.
export function ball(world, px, py, pz, r, id, only = null) {
  for (let y = Math.floor(py - r); y <= Math.ceil(py + r); y++)
    for (let z = Math.floor(pz - r); z <= Math.ceil(pz + r); z++)
      for (let x = Math.floor(px - r); x <= Math.ceil(px + r); x++) {
        if ((x + 0.5 - px) ** 2 + (y + 0.5 - py) ** 2 + (z + 0.5 - pz) ** 2 > r * r) continue;
        if (only && !only(x, y, z)) continue;
        put(world, x, y, z, id);
      }
}

// A tube along points [{ x, y, z, r }] (radius per point), stepping about
// half a block, so it stays continuous.
export function tube(world, points, id, only = null) {
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1];
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) * 2));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      ball(world, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t,
        a.r + (b.r - a.r) * t, id, only);
    }
  }
}

// Natural ground a core may replace (never structures, water or plants).
const NATURAL = new Set([BLOCK.AIR, BLOCK.GRASS, BLOCK.DIRT, BLOCK.STONE, BLOCK.SAND,
  BLOCK.IRON_ORE, BLOCK.COPPER_ORE, BLOCK.TIN_ORE, BLOCK.MOSS]);
export const isNaturalGround = (id) => NATURAL.has(id);
