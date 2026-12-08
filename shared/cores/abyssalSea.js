// Abyssal Sea: a huge round body of water filling the core, its bed about
// aboveUnderside blocks above the island's underside. The walls fall steeply
// in ledges; a sand shore rings it, and a rock islet in the middle is the
// centre spot. Light fades with water depth (shared/lighting.js), so the deep
// water is dark.
import { BLOCK } from '../blocks.js';
import { CORE } from '../config.js';
import { smoothstep } from './geometry.js';
import { hash3, put } from './util.js';

const A = CORE.abyssalSea;
const waterLevel = (site) => site.surfaceY - 2;

function column(site, x, z, natural) {
  const d = natural.d, R = site.radius, waterY = waterLevel(site);
  const dx = x + 0.5 - site.x, dz = z + 0.5 - site.z, angle = Math.atan2(dz, dx);
  // A slightly wavy shoreline.
  const wobble = A.wallNoise * (Math.sin(angle * 5 + site.seed % 7) * 0.6 + Math.sin(angle * 11 + 1.3) * 0.4);
  const edge = R + wobble;
  let yTop;
  let block;
  if (d < edge) {
    const floorY = natural.yBottom + A.aboveUnderside + Math.round(hash3(site.seed, x >> 2, 3, z >> 2) * 2);
    const shelf = edge * A.shelfFraction;
    if (d <= shelf) yTop = floorY;
    else {
      // Steep stepped walls: height above the bed rises quickly toward the
      // shore and is cut into ledges (jittered per angle so they don't ring).
      const t = (d - shelf) / (edge - shelf);
      const total = waterY - 2 - floorY;
      const raw = total * t ** 0.45;
      const step = A.ledgeHeight * (1 + A.ledgeJitter * Math.sin(angle * 3 + Math.floor(raw / A.ledgeHeight) * 1.7));
      yTop = floorY + Math.min(total, Math.floor(raw / step) * step + (t > 0.92 ? total * (t - 0.92) / 0.08 : 0));
    }
    // The islet: a rock column with a flat top just above the water.
    const islet = A.islandRadius;
    if (d < islet + 4) yTop = Math.max(yTop, d < islet ? waterY + 2 : Math.round(waterY + 2 - (d - islet) ** 2 * 1.4));
    yTop = Math.round(yTop);
    block = (y, top) => {
      if (d < islet && y === top) return d < islet - 1 ? BLOCK.STONE_BRICKS : BLOCK.MOSSY_STONE_BRICKS;
      if (y === top && top >= waterY - 5) return BLOCK.SAND;
      return BLOCK.STONE;
    };
  } else {
    // Shore and buffer: a sand beach at the waterline, then the bank rises
    // to the natural ground by the reserve's edge.
    const t = (d - edge) / Math.max(1, site.reserve - edge);
    yTop = Math.round(Math.max(waterY, waterY + (natural.yTop - waterY) * smoothstep(t * 1.15 - 0.1)));
    const beach = d < edge + A.shoreWidth;
    block = (y, top) => (beach && y > top - 3 ? BLOCK.SAND : y === top && top <= waterY + 1 ? BLOCK.SAND : undefined);
  }
  return { yTop, yBottom: natural.yBottom, block };
}

function build(world, site, ctx) {
  const waterY = waterLevel(site), R = site.radius + A.wallNoise + 1;
  for (let z = Math.floor(site.z - R); z <= Math.ceil(site.z + R); z++)
    for (let x = Math.floor(site.x - R); x <= Math.ceil(site.x + R); x++) {
      if (Math.hypot(x + 0.5 - site.x, z + 0.5 - site.z) > R) continue;
      const top = ctx.terrain.getTop(x, z);
      if (top === -32768 || top >= waterY) continue;
      for (let y = top + 1; y <= waterY; y++) put(world, x, y, z, BLOCK.WATER);
    }
  site.center = { x: site.x, y: waterY + 3, z: site.z };
  site.data.waterY = waterY;
}

export default {
  id: 'abyssalSea', label: 'Abyssal Sea',
  heightAbove: () => 8,
  column, build,
  decorate() {},
};
