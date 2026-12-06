// Seeded fire and ice terrain. The fire island records a flat temple site;
// the ice island records its hollow glacier cavity (where the Ancient Ice
// Monkey sits). Both surfaces come from smooth noise (the world's 2D noise,
// passed in): the ice island is rolling snowfields, the fire island jagged
// but continuous ridges and craters, with surface blocks in patches.
import { BLOCK } from './blocks.js';
import { ELEMENTAL as C } from './config.js';
import { mulberry32 } from './structures.js';
import { NPC_KIND } from './npcs.js';

const AIR_TOP = -32768;
const hash = (seed, x, z, salt = 0) => {
  let h = seed ^ salt ^ Math.imul(x, 73856093) ^ Math.imul(z, 19349663);
  h = Math.imul(h ^ h >>> 16, 2246822519);
  return ((h ^ h >>> 13) >>> 0) / 4294967296;
};

// Surface height offset (blocks) and the ridge strength (0..1, fire only)
// at x, z, from smooth noise. `noise` and `detail` are the world's 2D noise.
function surfaceShape(kind, noise, detail, x, z) {
  if (kind === 'ice') {
    const T = C.iceTerrain;
    const h = noise(x / T.scale + 911, z / T.scale - 377) * T.height
      + detail(x / T.driftScale - 145, z / T.driftScale + 603) * T.driftHeight;
    return { h, ridge: 0 };
  }
  const T = C.fireTerrain;
  const ridge = 1 - Math.abs(noise(x / T.ridgeScale - 431, z / T.ridgeScale + 287));
  const h = (ridge * ridge - T.ridgeBase) * T.ridgeHeight
    + detail(x / T.roughScale + 59, z / T.roughScale - 811) * T.roughHeight;
  return { h, ridge };
}

export function generateElementalIsland(world, island, noise, detail) {
  const c = C, rand = mulberry32(world.seed ^ c.terrainSalt ^ (island.kind === 'fire' ? 1 : 2));
  const reach = Math.ceil(island.radius + c.glacierRadius + 2);
  const width = reach * 2 + 1, x0 = island.x - reach, z0 = island.z - reach;
  const top = new Int16Array(width * width).fill(AIR_TOP);
  const bottom = new Int16Array(width * width).fill(AIR_TOP);
  const index = (x, z) => x - x0 + width * (z - z0);
  const getTop = (x, z) => x < x0 || z < z0 || x >= x0 + width || z >= z0 + width
    ? AIR_TOP : top[index(x, z)];
  const getBottom = (x, z) => x < x0 || z < z0 || x >= x0 + width || z >= z0 + width
    ? AIR_TOP : bottom[index(x, z)];
  const templeHalf = Math.floor(c.templeSize / 2);
  const fire = island.kind === 'fire';
  for (let z = z0; z < z0 + width; z++) for (let x = x0; x < x0 + width; x++) {
    const distance = Math.hypot(x - island.x, z - island.z);
    // A smooth, slightly wavy outline.
    const edge = island.radius * (1 + noise(x / c.edgeScale + 173, z / c.edgeScale - 519) * c.edgeJitter);
    if (distance > edge) continue;
    // The temple site is flat; the terrain eases into it over templeBlend.
    const away = Math.max(Math.abs(x - island.x), Math.abs(z - island.z)) - templeHalf;
    const temple = fire && away <= 0;
    const blend = fire ? Math.min(1, Math.max(0, away / c.templeBlend)) : 1;
    const { h, ridge } = surfaceShape(island.kind, noise, detail, x, z);
    // Lower toward the rim, so the surface rolls down to the edge.
    const rim = Math.max(0, distance / edge - c.rimStart) / (1 - c.rimStart);
    const yTop = island.surfaceY + (temple ? c.templeFlatY : Math.round(h * blend - rim * rim * c.rimDrop));
    const depth = Math.max(c.rimDepth, Math.round(c.depth * (1 - (distance / edge) ** 1.5)));
    const yBottom = Math.min(yTop, island.surfaceY) - depth;
    top[index(x, z)] = yTop; bottom[index(x, z)] = yBottom;
    world.recordNaturalTerrain(x, z, yBottom, yTop);
    // Surface patches (not per-block dice): basalt on the ridges, ash in the
    // low ground, magma along thin cracks; ice in blobs among the snow.
    let surface;
    if (fire) {
      const crack = Math.abs(detail(x / c.fireTerrain.crackScale - 233, z / c.fireTerrain.crackScale + 71));
      surface = temple ? BLOCK.BASALT : crack < c.fireTerrain.crackWidth && ridge < c.fireTerrain.crackBelow ? BLOCK.MAGMA
        : ridge > c.fireTerrain.basaltAbove ? BLOCK.BASALT : BLOCK.ASH;
    } else surface = noise(x / c.iceTerrain.patchScale - 707, z / c.iceTerrain.patchScale + 431) > c.iceTerrain.patchAbove
      ? BLOCK.PACKED_ICE : BLOCK.SNOW;
    for (let y = yBottom; y <= yTop; y++) {
      let block;
      if (fire) {
        block = y === yTop ? surface : y > yTop - c.ashDepth && surface !== BLOCK.BASALT ? BLOCK.ASH : BLOCK.BASALT;
        if (block === BLOCK.BASALT && y < yTop && !temple && hash(world.seed ^ y, x, z, 92) < c.oreChance)
          block = hash(world.seed ^ y, x, z, 93) < c.copperFraction ? BLOCK.COPPER_ORE : BLOCK.IRON_ORE;
      } else block = y === yTop ? surface : BLOCK.PACKED_ICE;
      world.setBlock(x, y, z, block);
    }
  }
  const terrain = { ...island, x0, z0, width, top, bottom, getTop, getBottom,
    bounds: { x0, z0, x1: x0 + width - 1, z1: z0 + width - 1 } };
  world.specialIslands ??= {};
  if (island.kind === 'fire') {
    world.specialIslands.fire = { x: island.x, z: island.z, radius: island.radius,
      templeArea: { x0: island.x - templeHalf, x1: island.x + templeHalf,
        z0: island.z - templeHalf, z1: island.z + templeHalf, y: island.surfaceY + c.templeFlatY } };
    for (let i = 0; i < c.spireCount; i++) {
      const angle = rand() * Math.PI * 2, d = island.radius * (c.spireDistance[0] + rand() * (c.spireDistance[1]-c.spireDistance[0]));
      const x = Math.round(island.x + Math.cos(angle) * d), z = Math.round(island.z + Math.sin(angle) * d);
      if(Math.abs(x-island.x)<=templeHalf && Math.abs(z-island.z)<=templeHalf)continue;
      const y = getTop(x, z); if (y === AIR_TOP) continue;
      const height = c.spireHeight[0] + Math.floor(rand() * (c.spireHeight[1] - c.spireHeight[0] + 1));
      for (let n = 1; n <= height; n++) world.setBlock(x, y + n, z, BLOCK.BASALT);
    }
    for (let i = 0; i < c.lavaPools; i++) {
      const angle = rand() * Math.PI * 2, d = island.radius * (c.poolDistance[0] + rand() * (c.poolDistance[1]-c.poolDistance[0]));
      const cx = Math.round(island.x + Math.cos(angle) * d), cz = Math.round(island.z + Math.sin(angle) * d);
      const r = c.lavaPoolRadius[0] + rand() * (c.lavaPoolRadius[1] - c.lavaPoolRadius[0]);
      const cells = [];
      for (let z = Math.floor(cz - r); z <= Math.ceil(cz + r); z++)
        for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
          if (Math.hypot(x - cx, z - cz) > r) continue;
          if(Math.abs(x-island.x)<=templeHalf+c.lavaFlowDistance
            && Math.abs(z-island.z)<=templeHalf+c.lavaFlowDistance)continue;
          const y = getTop(x, z); if (y === AIR_TOP) continue;
          cells.push({ x, z, y });
        }
      // A level pool at the lowest ground it covers (higher ground cut away).
      if (!cells.length) continue;
      const level = Math.min(...cells.map((p) => p.y));
      for (const p of cells) {
        for (let y = level + 1; y <= p.y; y++) world.setBlock(p.x, y, p.z, BLOCK.AIR);
        world.setBlock(p.x, level, p.z, BLOCK.LAVA);
        top[index(p.x, p.z)] = level;
      }
    }
    for (let i = 0; i < c.lavaFalls; i++) {
      const angle = (i + rand() * 0.3) * Math.PI * 2 / c.lavaFalls;
      let x = island.x, z = island.z, fallX = null, fallZ = null;
      for (let d = 0; d < island.radius + 3; d++) {
        const nx = Math.round(island.x + Math.cos(angle) * d), nz = Math.round(island.z + Math.sin(angle) * d);
        if (getTop(nx, nz) === AIR_TOP) { fallX=nx;fallZ=nz;break; }
        x = nx; z = nz;
      }
      const y = getTop(x, z); if (y === AIR_TOP) continue;
      world.setBlock(x, y, z, BLOCK.LAVA);
      if(fallX===null)continue;
      // The fall is flowing lava (fed by the source on the edge, as the lava
      // simulation would make it), not a pillar of sources hanging in the air.
      const fall = BLOCK.LAVA_FLOW_1 + c.lavaFlowDistance - 1;
      for (let yy = y; yy > world.voidY; yy--)
        if (world.getBlock(fallX, yy, fallZ) === BLOCK.AIR) world.setBlock(fallX, yy, fallZ, fall);
    }
  } else {
    // A frozen lake, level at the lowest ground it covers.
    const lakeX = island.x + Math.round(island.radius * c.lakeOffset), lakeZ = island.z, lake = [];
    for (let z = lakeZ - c.lakeRadius; z <= lakeZ + c.lakeRadius; z++)
      for (let x = lakeX - c.lakeRadius; x <= lakeX + c.lakeRadius; x++) {
        if (Math.hypot(x - lakeX, z - lakeZ) > c.lakeRadius) continue;
        const y = getTop(x, z); if (y !== AIR_TOP) lake.push({ x, z, y });
      }
    const lakeLevel = lake.length ? Math.min(...lake.map((p) => p.y)) : 0;
    for (const p of lake) {
      for (let y = lakeLevel + 1; y <= p.y; y++) world.setBlock(p.x, y, p.z, BLOCK.AIR);
      for (let n = 1; n <= c.lakeDepth; n++) world.setBlock(p.x, lakeLevel - n, p.z, BLOCK.WATER);
      world.setBlock(p.x, lakeLevel, p.z, BLOCK.ICE);
      top[index(p.x, p.z)] = lakeLevel;
    }
    const gx = island.x + Math.round(island.radius * c.glacierOffset), gz = island.z;
    const gy = island.surfaceY + Math.floor(c.glacierHeight / 2);
    for (let z = gz - c.glacierRadius; z <= gz + c.glacierRadius; z++)
      for (let x = gx - c.glacierRadius; x <= gx + c.glacierRadius; x++) {
        const d = Math.hypot(x - gx, z - gz); if (d > c.glacierRadius || getTop(x, z) === AIR_TOP) continue;
        const height = Math.round(c.glacierHeight * (1 - d * d / (c.glacierRadius * c.glacierRadius)));
        for (let y = getTop(x, z) + 1; y <= getTop(x, z) + height; y++)
          world.setBlock(x, y, z, BLOCK.PACKED_ICE);
      }
    for (let z = gz - c.cavityRadius; z <= gz + c.cavityRadius; z++)
      for (let x = gx - c.cavityRadius; x <= gx + c.cavityRadius; x++)
        for (let y = gy - Math.floor(c.cavityHeight / 2); y <= gy + Math.floor(c.cavityHeight / 2); y++)
          if ((x - gx) ** 2 + (z - gz) ** 2 <= c.cavityRadius ** 2)
            world.setBlock(x, y, z, BLOCK.AIR);
    world.specialIslands.ice = { x: island.x, z: island.z, radius: island.radius,
      glacierCavity: { x: gx, y: gy, z: gz, radius: c.cavityRadius, height: c.cavityHeight } };
  }
  return terrain;
}

// The Ancient Ice Monkey sits on the floor of the glacier's hidden cavity.
// Called once the NPC sites list exists (islands.js, after generateNpcSites).
export function placeAncientIceMonkey(world) {
  const cavity = world.specialIslands?.ice?.glacierCavity;
  if (!cavity) return;
  world.npcSites.push({ npc: NPC_KIND.ANCIENT_ICE_MONKEY, x: cavity.x + 0.5,
    y: cavity.y - Math.floor(cavity.height / 2), z: cavity.z + 0.5, yaw: 0 });
}
