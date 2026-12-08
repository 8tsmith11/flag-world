// Crystal Crater: a meteor-impact bowl filling the core with a raised rim.
// A solid meteorite sits half-buried in the middle (its top is the centre
// spot). Glowing crystals (BLOCK.CRYSTAL: they light the crater but are not a
// signal source) grow in clusters and spires, mostly toward the centre.
import { BLOCK } from '../blocks.js';
import { CORE } from '../config.js';
import { mulberry32 } from '../structures.js';
import { smoothstep } from './geometry.js';
import { ball, between, hash3, intBetween, put } from './util.js';

const C = CORE.crystalCrater;

function column(site, x, z, natural) {
  const d = natural.d, R = site.radius;
  // The bowl floor is level: near the centre the reference is the island's base.
  const base = natural.yTop + (site.surfaceY - natural.yTop) * smoothstep(1 - d / site.reserve);
  const bowl = d < R ? C.depth * (1 - (d / R) ** 2) : 0;
  const rim = C.rimHeight * Math.exp(-(((d - R) / C.rimWidth) ** 2)) * smoothstep((site.reserve - d) / 3);
  const rough = (hash3(site.seed, x >> 1, 5, z >> 1) - 0.5) * 1.6 * (d < R ? 1 : 0.5);
  const yTop = Math.round(base - bowl + rim + rough);
  const inside = d < R + C.rimWidth * 0.6;
  return { yTop, yBottom: natural.yBottom,
    block: (y, top) => {
      if (!inside) return undefined;
      if (y === top) return hash3(site.seed, x, 1, z) < 0.25 ? BLOCK.COBBLE : BLOCK.STONE;
      return y > top - 4 && d > R ? BLOCK.DIRT : BLOCK.STONE;
    } };
}

function build(world, site, ctx) {
  const rand = mulberry32(site.seed ^ 0x1d0c37e9);
  const floor = ctx.terrain.getTop(site.x, site.z);
  // The meteorite: a solid ball, sunk into the crater floor.
  const mr = C.meteorRadius;
  const my = floor + mr * (1 - 2 * C.meteorSink);
  ball(world, site.x + 0.5, my, site.z + 0.5, mr, BLOCK.METEORITE);
  site.center = { x: site.x, y: Math.ceil(my + mr) + 1, z: site.z };

  const spot = (minD) => {
    for (let attempt = 0; attempt < 20; attempt++) {
      const a = rand() * Math.PI * 2;
      const d = minD + (site.radius * 0.9 - minD) * rand() ** C.centerBias;
      const x = Math.floor(site.x + Math.cos(a) * d), z = Math.floor(site.z + Math.sin(a) * d);
      const top = ctx.terrain.getTop(x, z);
      if (top !== -32768) return { x, z, top, d };
    }
    return null;
  };
  // Spires: tall, tapering, leaning a little.
  const spires = intBetween(rand, C.spires);
  for (let i = 0; i < spires; i++) {
    const s = spot(mr + 4);
    if (!s) continue;
    const height = intBetween(rand, C.spireHeight), r0 = 1.4 + rand() * 1.3;
    const lean = [(rand() - 0.5) * 0.5, (rand() - 0.5) * 0.5];
    for (let h = -2; h <= height; h++) {
      const t = Math.max(0, h) / height, r = Math.max(0.5, r0 * (1 - t) ** 0.8);
      const px = s.x + 0.5 + lean[0] * h, pz = s.z + 0.5 + lean[1] * h;
      for (let z = Math.floor(pz - r); z <= Math.ceil(pz + r); z++)
        for (let x = Math.floor(px - r); x <= Math.ceil(px + r); x++)
          if (Math.abs(x + 0.5 - px) + Math.abs(z + 0.5 - pz) <= r * 1.3) put(world, x, s.top + 1 + h, z, BLOCK.CRYSTAL);
    }
  }
  // Clusters: a few short crystals together.
  const clusters = intBetween(rand, C.clusters);
  for (let i = 0; i < clusters; i++) {
    const s = spot(mr + 2);
    if (!s) continue;
    const count = intBetween(rand, [3, 6]);
    for (let k = 0; k < count; k++) {
      const x = s.x + intBetween(rand, [-2, 2]), z = s.z + intBetween(rand, [-2, 2]);
      const top = ctx.terrain.getTop(x, z);
      if (top === -32768) continue;
      const height = Math.round(between(rand, [1, 4.5]) * (1 - s.d / site.radius * 0.5));
      for (let h = 0; h <= height; h++) put(world, x, top + 1 + h, z, BLOCK.CRYSTAL);
    }
  }
  site.data.meteor = { x: site.x + 0.5, y: my, z: site.z + 0.5, r: mr };
}

export default {
  id: 'crystalCrater', label: 'Crystal Crater',
  heightAbove: () => C.rimHeight + 4,
  column, build,
  decorate() {},
};
