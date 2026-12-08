import { selectWoodedBiomes } from './woodedBiomes.js';
import { generateFallenTrees } from './fallenTrees.js';
import { generateGoblinVillage } from './goblins/generate.js';
import { recomputeOutskirts } from './goblins/outskirts.js';
import { unbuildGoblinVillage } from './goblins/construction.js';
// Seeded island planning and terrain. The complete island/keep layout is
// chosen before any blocks are written, so spacing does not depend on order.
import { BLOCK, isSolid } from './blocks.js';
import { World } from './world.js';
import { CHUNK_SIZE, KEEP_HEIGHT, CENTRAL_EXTRA_DEPTH, VOID_BELOW_LOWEST_ISLAND,
  EEL_BAND } from './config.js';
import { mulberry32, KEEP_REACH, buildKeep, plantTrees, sandShores, surfaceStats, growTree } from './structures.js';
import { generateStructures } from './worldStructures.js';
import { placeQuarries, placeSurfaceQuarriesForTeams } from './quarryPlacement.js';
import { generateRivers, finishRiverBanks } from './rivers.js';
import { RIVER_SETTINGS } from './config.js';
import { biomeWeights, biomeParameters, surfaceBiome, biomeCode } from './biomes.js';
import { generateVegetation } from './vegetation.js';
import { attachGeneratedTorches } from './torches.js';
import { generateNpcSites } from './npcSites.js';
import { centralRegions, regionalColumn } from './centralTerrain.js';
import { CENTRAL_TERRAIN, GOBLIN_GEN } from './config.js';
import { ELEMENTAL } from './config.js';
import { generateElementalIsland, placeAncientIceMonkey } from './elementalIslands.js';
import { generateFireTemple, generateDragonArena } from './fireTempleArena.js';
import { generateAncientArenas } from './ancients.js';
import { ISLAND_SHAPE as S, BIOME_SETTINGS, ORE_SETTINGS } from './config.js';
import { pickCore, coreSite, coreRecord } from './cores/index.js';
import { coreReserveRadius } from './cores/geometry.js';
import { isNaturalGround } from './cores/util.js';
import { structureAllowed } from './structures/place.js';

const EDGE_SHELL = 3;
const KEEP_CLEARANCE = KEEP_REACH + 6;
const HORIZONTAL = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Tiny islands hang a tapered, root-like stone underside about this many
// radii deep below their surface.
const TINY_ROOT_DEPTH = S.tinyDepth;
// The central island's underside barely tapers, forming steep cliff sides:
// at t of the radius it is
// edge + (1 - edge) * (1 - t^power)^curve of full depth, so nearly full
// through most of it and still `edge` of full depth at the rim.
const CENTER_TAPER = { power: S.taperPower, curve: S.taperCurve, edge: S.centerRimFraction };
const centerTaper = (t) => CENTER_TAPER.edge + (1 - CENTER_TAPER.edge) * (1 - t ** CENTER_TAPER.power) ** CENTER_TAPER.curve;
const tinyDepth = (radius) => 1.5 + radius * TINY_ROOT_DEPTH;

// heightRadius: the radius the vertical profile is tuned from (the central
// island's is smaller than its real radius; see worldSizes.js).
function islandBounds(kind, radius, surfaceY, heightRadius = radius) {
  if (kind === 'tiny') {
    return { topY: Math.ceil(surfaceY + 3),
      bottomY: Math.floor(surfaceY - 2 - tinyDepth(radius) * 1.35) };
  }
  return { topY: Math.ceil(surfaceY + (kind === 'center' ? heightRadius *
      (CENTRAL_TERRAIN.highlandHeight + CENTRAL_TERRAIN.rangeHeight * (1 + CENTRAL_TERRAIN.rangeVariation)
        + CENTRAL_TERRAIN.rollingHeight + CENTRAL_TERRAIN.detailHeight + CENTRAL_TERRAIN.ridgeRoughness)
      + CENTRAL_TERRAIN.boundsMargin : 24)),
    bottomY: Math.floor(surfaceY - 24 - (12 + heightRadius * 0.28 + (kind === 'center' ? CENTRAL_EXTRA_DEPTH : 0)) * 1.1) };
}

function planIslands(seed, teamCount, config) {
  const rand = mulberry32(seed ^ 0x2c1b3c6d);
  const island = (kind, x, z, radius, surfaceY, extra = {}) =>
    ({ kind, x: Math.round(x), z: Math.round(z), radius, surfaceY,
      ...islandBounds(kind, radius, surfaceY, extra.heightRadius), ...extra });
  const center = island('center', 0, 0, config.centralRadius, config.centralSurfaceY,
    { heightRadius: config.heightRadius ?? config.centralRadius });
  center.regions = centralRegions(seed);
  // The central core, and how far round it tiny islands keep away (the Great
  // Tree's canopy reaches past its reserve).
  center.core = pickCore(seed, config.core);
  center.coreSite = coreSite(center.core, center, seed);
  const coreClear = center.core.clearRadius?.(center.coreSite) ?? center.coreSite.reserve + 8;
  const islands = [center];
  const keeps = [];
  const teamDistance = config.centralRadius + config.gap + config.teamRadius;
  const rotation = rand() * Math.PI * 2;
  for (let i = 0; i < teamCount; i++) {
    const angle = rotation + i * Math.PI * 2 / teamCount
      + (rand() * 2 - 1) * config.teamAngleJitterDegrees * Math.PI / 180;
    const team = island('team', Math.cos(angle) * teamDistance, Math.sin(angle) * teamDistance,
      config.teamRadius, config.centralSurfaceY + config.teamHeightOffset, { teamIndex: i });
    islands.push(team);
    const keepAngle = rand() * Math.PI * 2;
    const keepDistance = Math.sqrt(rand()) * team.radius * config.keepInnerRadius;
    keeps.push({ cx: Math.round(team.x + Math.cos(keepAngle) * keepDistance),
      cz: Math.round(team.z + Math.sin(keepAngle) * keepDistance), island: team });
  }

  const totalTiny = config.tinyCount[0]
    + Math.floor(rand() * (config.tinyCount[1] - config.tinyCount[0] + 1));
  const counts = config.tinyDistribution.map((part) => Math.round(totalTiny * part));
  counts[3] += totalTiny - counts.reduce((a, b) => a + b, 0);
  const tinyPlacementStats = { requested: totalTiny, placed: 0, failedByGroup: [0, 0, 0, 0],
    rejectedKeep: 0, rejectedOverlap: 0 };
  const mainIslands = islands.slice(0, teamCount + 1);
  const lowestMainBottom = Math.min(...mainIslands.map((entry) => entry.bottomY));
  const stackedDirections = Array.from({ length: counts[3] }, (_, index) =>
    index < Math.round(counts[3] * 0.7));
  for (let index = stackedDirections.length - 1; index > 0; index--) {
    const other = Math.floor(rand() * (index + 1));
    [stackedDirections[index], stackedDirections[other]] =
      [stackedDirections[other], stackedDirections[index]];
  }
  for (let category = 0; category < counts.length; category++) {
    for (let i = 0; i < counts[category]; i++) {
      let placed = false;
      for (let attempt = 0; attempt < config.placementAttempts; attempt++) {
        // Four out of five keep the old size range; the rest can be a little broader.
        const larger = rand() < 0.2;
        const minRadius = larger ? config.tinyRadius[1] + 1 : config.tinyRadius[0];
        const maxRadius = config.tinyRadius[larger ? 2 : 1];
        const radius = minRadius + Math.floor(rand() * (maxRadius - minRadius + 1));
        const spread = attempt < config.placementAttempts / 2 ? 0.65 : 2.5;
        const angle = (i + (rand() - 0.5) * spread) * Math.PI * 2 / counts[category];
        let x, z, surfaceY, stackedOn = null, stackAbove = null, stackOffset = 0;
        if (category === 0) {
          const distance = config.centralRadius + radius + config.islandSpacing
            + Math.sqrt(rand()) * config.centerRingWidth;
          x = Math.cos(angle) * distance;
          z = Math.sin(angle) * distance;
        } else if (category === 1 && teamCount > 0) {
          const teamIndex = i % teamCount;
          const team = islands[1 + teamIndex];
          const teamSlot = Math.floor(i / teamCount);
          const teamTotal = Math.ceil((counts[category] - teamIndex) / teamCount);
          const teamAngle = (teamSlot + (rand() - 0.5) * spread) * Math.PI * 2 / teamTotal;
          const distance = team.radius + radius + config.islandSpacing
            + Math.sqrt(rand()) * config.teamRingWidth;
          x = team.x + Math.cos(teamAngle) * distance;
          z = team.z + Math.sin(teamAngle) * distance;
        } else if (category === 3) {
          stackedOn = rand() < 0.6 ? 0 : 1 + Math.floor(rand() * teamCount);
          const big = islands[stackedOn];
          const distance = Math.sqrt(rand()) * big.radius * 0.75;
          x = big.x + Math.cos(angle) * distance;
          z = big.z + Math.sin(angle) * distance;
          stackAbove = stackedDirections[i];
          stackOffset = Math.floor(rand() * (config.tinyStackOffset + 1));
          surfaceY = stackAbove
            ? big.topY + 25 + stackOffset + Math.ceil(2 + tinyDepth(radius) * 1.35)
            : big.bottomY - 15 - stackOffset - 3;
        } else {
          const distance = teamDistance + config.teamRadius + config.islandSpacing
            + Math.sqrt(rand()) * config.outerReach;
          x = Math.cos(angle) * distance;
          z = Math.sin(angle) * distance;
        }
        if (surfaceY === undefined) {
          const nearest = mainIslands.reduce((best, entry) =>
            Math.hypot(x - entry.x, z - entry.z) < Math.hypot(x - best.x, z - best.z)
              ? entry : best, mainIslands[0]);
          surfaceY = rand() < 0.8
            ? nearest.surfaceY + (rand() + rand() - 1) * 15
            : config.centralSurfaceY - 25 + rand() * (config.teamHeightOffset + 65);
        }
        let tiny = island('tiny', x, z, radius, Math.round(surfaceY),
          { tinyGroup: category, stackedOn, stackAbove, stackOffset });
        if (tiny.bottomY < lowestMainBottom - 30) {
          tiny = island('tiny', x, z, radius,
            tiny.surfaceY + lowestMainBottom - 30 - tiny.bottomY,
            { tinyGroup: category, stackedOn, stackAbove, stackOffset });
        }
        if (Math.hypot(tiny.x, tiny.z) < coreClear + tiny.radius) {
          tinyPlacementStats.rejectedOverlap++;
          continue;
        }
        if (keeps.some((keep) => Math.hypot(tiny.x - keep.cx, tiny.z - keep.cz)
          < tiny.radius + KEEP_REACH + config.tinyKeepClearance)) {
          tinyPlacementStats.rejectedKeep++;
          continue;
        }
        if (islands.some((other) => {
          const close = Math.hypot(tiny.x - other.x, tiny.z - other.z)
            < tiny.radius + other.radius + config.islandSpacing;
          const separated = tiny.bottomY >= other.topY + config.verticalClearance
            || other.bottomY >= tiny.topY + config.verticalClearance;
          return close && !separated;
        })) {
          tinyPlacementStats.rejectedOverlap++;
          continue;
        }
        islands.push(tiny);
        tinyPlacementStats.placed++;
        placed = true;
        break;
      }
      if (!placed) tinyPlacementStats.failedByGroup[category]++;
    }
  }
  // A second layer of tiny islands well above the main ones, scattered over
  // the play area (its own random stream, so the layer below is unchanged).
  {
    const sky = SKY_LAYER, skyRand = mulberry32(seed ^ sky.salt);
    const count = Math.round(totalTiny * sky.fraction);
    const highestTop = Math.max(...mainIslands.map(entry => entry.topY));
    const reach = teamDistance + config.teamRadius;
    for (let i = 0; i < count; i++) {
      for (let attempt = 0; attempt < config.placementAttempts; attempt++) {
        const radius = config.tinyRadius[0] + Math.floor(skyRand() * (config.tinyRadius[1] - config.tinyRadius[0] + 1));
        const angle = skyRand() * Math.PI * 2, distance = Math.sqrt(skyRand()) * reach;
        const surfaceY = Math.round(highestTop + sky.height[0] + skyRand() * (sky.height[1] - sky.height[0]));
        const tiny = island('tiny', Math.cos(angle) * distance, Math.sin(angle) * distance, radius, surfaceY,
          { tinyGroup: 4, stackedOn: null, stackAbove: null, stackOffset: 0 });
        if (Math.hypot(tiny.x, tiny.z) < coreClear + tiny.radius) continue;
        if (islands.some(other => Math.hypot(tiny.x - other.x, tiny.z - other.z) < tiny.radius + other.radius + config.islandSpacing
          && !(tiny.bottomY >= other.topY + config.verticalClearance || other.bottomY >= tiny.topY + config.verticalClearance))) continue;
        islands.push(tiny);
        tinyPlacementStats.placed++;
        break;
      }
    }
  }
  if (ELEMENTAL.enabled && (!ELEMENTAL.rollPerSeed || rand() < ELEMENTAL.rollChance)) {
    const outer = Math.max(...islands.map(entry => Math.hypot(entry.x, entry.z) + entry.radius));
    const distance = outer + Math.max(...Object.values(ELEMENTAL.radius)) + ELEMENTAL.separation;
    const angle = mulberry32(seed ^ ELEMENTAL.angleSalt)() * Math.PI * 2;
    const radius = ELEMENTAL.radius[config.sizeKey];
    const surfaceY = config.centralSurfaceY - ELEMENTAL.surfaceBelowCenter;
    for (const [kind, sign] of [['fire', 1], ['ice', -1]])
      islands.push(island(kind, Math.cos(angle) * distance * sign,
        Math.sin(angle) * distance * sign, radius, surfaceY));
  }
  return { islands, keeps, rand, tinyPlacementStats };
}

// Tiny islands: an irregular, lobed outline, a gently uneven grass surface,
// and an underside that tapers from about TINY_ROOT_DEPTH radii at the middle
// to a thin rim, with root-like spurs hanging lower here and there.
function tinyColumn(island, x, z, noise, detail) {
  const phase = island.index * 37;
  const dx = x + 0.5 - island.x, dz = z + 0.5 - island.z;
  const angle = Math.atan2(dz, dx);
  const c = Math.cos(angle), s = Math.sin(angle);
  const edge = island.radius * (0.84 + 0.2 * noise(c * 1.3 + phase, s * 1.3 + phase)
    + 0.1 * noise(c * 3.2 + phase + 40, s * 3.2 + phase + 40)) + 0.7 * detail(x / 4, z / 4);
  const distance = Math.hypot(dx, dz);
  if (distance >= edge) return null;
  const t = distance / edge;
  const yTop = Math.round(island.surfaceY + (1.2 * noise(x / 6 + phase, z / 6) + 0.6 * detail(x / 4, z / 4)) * (1 - 0.5 * t * t));
  const smoothLobe = Math.max(S.lobeFloor, (noise(dx/(island.radius*S.lobeScale)+phase, dz/(island.radius*S.lobeScale)) + 1)/2);
  const depth = S.tinyRim + island.radius*S.tinyDepth*(1-t)**1.6*(1+smoothLobe*S.lobeAmplitude);
  return { yTop, yBottom: Math.round(island.surfaceY-depth), edgeDistance: edge-distance };

}

function terrainColumn(island, x, z, noise, detail) {
  if (island.kind === 'tiny') return tinyColumn(island, x, z, noise, detail);
  const phase = island.index * 37;
  const dx = x + 0.5 - island.x, dz = z + 0.5 - island.z;
  const angle = Math.atan2(dz, dx);
  const edge = island.radius * (0.90 + 0.095
    * noise(Math.cos(angle) * 1.9 + 71 + phase, Math.sin(angle) * 1.9 + 71 + phase))
    + Math.min(5, island.radius * 0.08) * detail(x / 9, z / 9);
  const distance = Math.hypot(dx, dz);
  if (distance >= edge) return null;
  const t = distance / edge;
  const wx=x+S.warpAmplitude*noise(x/S.warpScale+S.warpOffset,z/S.warpScale);
  const wz=z+S.warpAmplitude*noise(x/S.warpScale,z/S.warpScale-S.warpOffset);
  let weights = biomeWeights(island.kind, wx, wz, (bx, bz) => noise(bx + 800, bz - 600));
  const biome = biomeParameters(weights);
  const hill = biome.hill * (noise(wx / 48, wz / 48) + 0.35 * detail(wx / 17, wz / 17)
    + 0.3 * noise(wx / 105 + 200, wz / 105 + 200));
  let height = island.surfaceY + biome.offset + hill * (1 - t * t);
  let lowland=0;
  if (island.regions) {
    const region = regionalColumn(island, x, z, wx, wz, height, weights, noise, detail);
    height = region.height; weights = region.weights; lowland=region.lowland;
  }
  let yTop = Math.round(height);
  const smoothLobe = Math.max(S.lobeFloor, (noise(dx/(island.radius*S.lobeScale)+phase, dz/(island.radius*S.lobeScale)) + 1)/2);
  const depth = S.rimDepth + ((island.heightRadius ?? island.radius)*S.depthScale + (island.kind==='center'?CENTRAL_EXTRA_DEPTH:0))
    * (island.kind==='center'?centerTaper(t):(1-t)**1.4) * (1+S.lobeAmplitude*smoothLobe*(1-t));
  let yBottom = Math.round(island.surfaceY-depth), block = null;
  const site = island.coreSite;
  if (site) {
    // Inside the core's reserve the core reshapes the column (shared/cores).
    const d = Math.hypot(x + 0.5 - site.x, z + 0.5 - site.z);
    if (d <= site.reserve) {
      const shaped = island.core.column(site, x, z, { yTop, yBottom, d });
      if (!shaped) return null;
      ({ yTop, yBottom } = shaped);
      block = shaped.block ?? null;
    }
  }
  return { yTop, yBottom, weights, lowland, edgeDistance: edge-distance, block };

}

function alignStackedTiny(islands, noise, detail) {
  const lowestMainBottom = Math.min(...islands.filter((entry) => entry.kind !== 'tiny')
    .map((entry) => entry.bottomY));
  islands.forEach((tiny, index) => {
    if (tiny.stackedOn === null || tiny.kind !== 'tiny') return;
    const big = { ...islands[tiny.stackedOn], index: tiny.stackedOn };
    const small = { ...tiny, index };
    let above = tiny.stackAbove;
    for (let pass = 0; pass < 2; pass++) {
      let shift = above ? -Infinity : Infinity;
      for (let z = tiny.z - tiny.radius; z <= tiny.z + tiny.radius; z++) {
        for (let x = tiny.x - tiny.radius; x <= tiny.x + tiny.radius; x++) {
          const tinyColumn = terrainColumn(small, x, z, noise, detail);
          const bigColumn = terrainColumn(big, x, z, noise, detail);
          if (!tinyColumn || !bigColumn) continue;
          if (above) shift = Math.max(shift,
            bigColumn.yTop + 25 + tiny.stackOffset - tinyColumn.yBottom);
          else shift = Math.min(shift,
            bigColumn.yBottom - 15 - tiny.stackOffset - tinyColumn.yTop);
        }
      }
      if (!Number.isFinite(shift)) break;
      const surfaceY = tiny.surfaceY + shift;
      const bounds = islandBounds('tiny', tiny.radius, surfaceY);
      if (!above && bounds.bottomY < lowestMainBottom - 30) {
        above = true;
        continue;
      }
      Object.assign(tiny, { surfaceY, ...bounds, stackAbove: above });
      break;
    }
  });
}

function terrainFor(world, island, noise, detail, noise3) {
  if (island.kind === 'fire' || island.kind === 'ice')
    return generateElementalIsland(world, island, noise, detail);
  const reach = Math.ceil(island.radius + 8);
  const width = reach * 2 + 1;
  const x0 = island.x - reach, z0 = island.z - reach;
  const top = new Int16Array(width * width).fill(-32768);
  const bottom = new Int16Array(width * width).fill(-32768);
  const lowland=island.regions?new Float32Array(width*width):null;
  const index = (x, z) => x - x0 + width * (z - z0);
  const getTop = (x, z) => x < x0 || z < z0 || x >= x0 + width || z >= z0 + width
    ? -32768 : top[index(x, z)];
  const getBottom = (x, z) => x < x0 || z < z0 || x >= x0 + width || z >= z0 + width
    ? -32768 : bottom[index(x, z)];
  for (let z = z0; z < z0 + width; z++) for (let x = x0; x < x0 + width; x++) {
    const column = terrainColumn(island, x, z, noise, detail);
    if (!column) continue;
    const { yTop } = column;
    let { yBottom } = column;
    // Only the narrow outer shell samples 3D noise. Each column remains one
    // connected run of rock: no arches, holes or undercut surface shelves.
    if(column.edgeDistance<S.shellWidth) {
      for(let y=yTop-S.sheerDepth;y>=yBottom;y--) {
        const depth=yTop-y;
        const bulge=S.sideNoiseAmplitude*noise3(x/S.sideNoiseScale,y/S.sideNoiseScale,z/S.sideNoiseScale);
        const ledge=Math.max(0,noise3(x/S.ledgeScale,y/S.ledgeScale,z/S.ledgeScale)-S.ledgeThreshold)*S.ledgeAmplitude;
        if(column.edgeDistance<depth*S.sideTaper+bulge-ledge){yBottom=y+1;break;}
      }
    }
    const weights = island.kind === 'tiny'
      ? { plains: 0, forest: 0, mountains: 0, [island.biomeOverride ?? 'forest']: 1 }
      : column.weights;
    const biome = surfaceBiome(weights, x, z, detail);
    world.biomeCodes[x + world.sizeX * z] = biomeCode(biome);
    const dirt = island.kind === 'tiny' ? 2
      : 3 + Math.floor(2 * (detail(x / 11 + 40, z / 11) + 1));
    top[index(x, z)] = yTop;
    if(lowland)lowland[index(x,z)]=column.lowland;
    bottom[index(x, z)] = yBottom;
    world.recordNaturalTerrain(x, z, yBottom, yTop);
    const natural = (y) => (y === yTop ? BLOCK.GRASS : y > yTop - dirt ? BLOCK.DIRT : BLOCK.STONE);
    world.writeColumn(x, z, yBottom, yTop, column.block
      ? (y) => column.block(y, yTop, yBottom) ?? natural(y) : natural);
  }
  if (island.kind !== 'tiny') {
    for (let z = z0; z < z0 + width; z++) for (let x = x0; x < x0 + width; x++) {
      const y = getTop(x, z);
      if (y === -32768 || world.biomeAt(x, z) !== 'mountains') continue;
      const slope = Math.max(...HORIZONTAL.map(([dx, dz]) => Math.abs(y - getTop(x + dx, z + dz))));
      if (slope < BIOME_SETTINGS.cliffSlope) continue;
      for (let yy = y; yy >= y - 3; yy--) {
        if (world.getBlock(x, yy, z) === BLOCK.GRASS || world.getBlock(x, yy, z) === BLOCK.DIRT
          ) world.setBlock(x, yy, z, BLOCK.STONE);
      }
    }
  }
  const setTop = (x, z, y) => { if (getTop(x, z) !== -32768) top[index(x, z)] = y; };
  return { ...island, x0, z0, width, top, bottom, lowland, getTop, getBottom, setTop,
    bounds: { x0, z0, x1: x0 + width - 1, z1: z0 + width - 1 } };
}

// Winding root tunnels with tapering branches and occasional round chambers.
function carveCaves(world, terrain, rand, noise3, nearKeep, caveArea) {
  const { radius, x: cx, z: cz, getTop, getBottom, bounds } = terrain;
  // Tunnels stop short of the central core's reserve.
  const site = terrain.coreSite;
  const nearCore = (x, z, margin = 0) => !!site && Math.hypot(x - site.x, z - site.z) < site.reserve + margin;
  const inside = (x, y, z, shell = EDGE_SHELL) => {
    if (x < bounds.x0 + shell || z < bounds.z0 + shell
      || x > bounds.x1 - shell || z > bounds.z1 - shell) return false;
    for (const [dx, dz] of [[0, 0], [shell, 0], [-shell, 0], [0, shell], [0, -shell]]) {
      const surface = getTop(x + dx, z + dz), floor = getBottom(x + dx, z + dz);
      if (surface === -32768 || y < floor + shell || y > surface - shell) return false;
    }
    return true;
  };
  const ball = (px, py, pz, r, entrance = false) => {
    for (let z = Math.floor(pz - r); z <= Math.ceil(pz + r); z++)
      for (let x = Math.floor(px - r); x <= Math.ceil(px + r); x++) {
        if (x < bounds.x0 || z < bounds.z0 || x > bounds.x1 || z > bounds.z1 || nearKeep(x, z) || nearCore(x, z)) continue;
        for (let y = Math.floor(py - r); y <= Math.ceil(py + r); y++) {
          if ((x - px) ** 2 + (y - py) ** 2 + (z - pz) ** 2 > r * r) continue;
          if (!entrance && !inside(x, y, z)) continue;
          if (world.getBlock(x, y, z) !== BLOCK.AIR) world.setBlock(x, y, z, BLOCK.AIR);
        }
      }
  };
  const branch = (start, yaw, pitch, length, r, generation) => {
    let { x, y, z } = start;
    const track = rand() * 1000;
    let connected = generation > 0;
    const splitSteps = generation === 0
      ? [Math.floor(length * 0.31), Math.floor(length * 0.68)]
      : generation === 1 ? [Math.floor(length * 0.53)] : [];
    for (let step = 0; step < length; step++) {
      const t = step / length;
      const rr = Math.max(1.1, r * (1 - 0.58 * t)) * (0.9 + 0.12 * noise3(step * 0.08, track, 80));
      const opening = generation === 0 && !connected && step < 48;
      ball(x, y, z, rr, opening);
      if (opening && step >= 8 && inside(Math.floor(x), Math.floor(y), Math.floor(z), Math.ceil(rr + EDGE_SHELL + 1))) connected = true;
      if (splitSteps.includes(step)) {
        ball(x, y, z, rr * (1.7 + rand() * 0.65));
        branch({ x, y, z }, yaw + (rand() < 0.5 ? -1 : 1) * (0.65 + rand() * 0.75),
          -0.2 - rand() * 0.15, Math.floor(length * (generation === 0 ? 0.66 : 0.6)), rr * 0.72, generation + 1);
      }
      if (step === Math.floor(length * 0.83) && rand() < 0.3) ball(x, y, z, rr * 1.8);
      yaw += noise3(step * 0.045, track, 0) * 0.13 + Math.sin(step * 0.075 + track) * 0.025;
      pitch = clamp(pitch * 0.94 + noise3(step * 0.05, track, 30) * 0.03 - 0.01, -0.58, 0.17);
      x += Math.cos(yaw) * 0.9;
      z += Math.sin(yaw) * 0.9;
      y += Math.sin(pitch) * 0.9;
      if (!inside(Math.floor(x), Math.floor(y), Math.floor(z), 1) && step > (generation === 0 ? 15 : 3)) break;
      if (nearCore(x, z, rr + 2)) break;
    }
  };
  const count = Math.max(3, Math.round(Math.PI * radius * radius / caveArea));
  for (let i = 0; i < count; i++) {
    for (let attempt = 0; attempt < 20; attempt++) {
      const angle = rand() * Math.PI * 2;
      const cliff = rand() < 0.3;
      let distance = radius * (0.12 + rand() * 0.63);
      if (cliff) {
        for (let d = 1; d < radius + 10; d++) {
          if (getTop(Math.floor(cx + Math.cos(angle) * d), Math.floor(cz + Math.sin(angle) * d)) === -32768) break;
          distance = d;
        }
      }
      const x = Math.floor(cx + Math.cos(angle) * distance);
      const z = Math.floor(cz + Math.sin(angle) * distance);
      const surface = getTop(x, z);
      if (surface === -32768 || nearKeep(x, z) || nearCore(x, z, 12)) continue;
      const y = cliff ? Math.round((surface + getBottom(x, z)) / 2) : surface - 1;
      const yaw = angle + Math.PI + (cliff ? 0 : (rand() - 0.5) * 1.6);
      branch({ x, y, z }, yaw, cliff ? -0.12 : -0.55,
        105 + Math.floor(rand() * 85), 2.8 + rand() * 1.2, 0);
      break;
    }
  }
}

// Ponds on the main islands (tiny islands have none).
function addPonds(world, terrain, rand, noise, nearKeep, pondArea) {
  const { radius, x: ix, z: iz, getTop } = terrain;
  const tiny = terrain.kind === 'tiny';
  const count = tiny ? 0 : Math.max(4, Math.round(radius * radius / pondArea * 0.7));
  // The central island's ponds come after its rivers: they keep off the
  // core's reserve, rivers and their margins, and structures.
  const blocked = terrain.kind !== 'center' ? () => false : (x, z) =>
    !structureAllowed(world, { x0: x, x1: x, z0: z, z1: z }, 6)
    || [[0, 0], [6, 0], [-6, 0], [0, 6], [0, -6]].some(([ox, oz]) => world.riverColumns?.has(`${x + ox},${z + oz}`)
      || world.terrainExclusions?.has(`${x + ox},${z + oz}`));
  for (let i = 0; i < count; i++) for (let attempt = 0; attempt < 40; attempt++) {
    const angle = rand() * Math.PI * 2, distance = Math.sqrt(rand()) * radius * (tiny ? 0.3 : 0.72);
    const cx = Math.floor(ix + Math.cos(angle) * distance);
    const cz = Math.floor(iz + Math.sin(angle) * distance);
    const r = Math.max(RIVER_SETTINGS.lakeRadius[0], Math.sqrt(RIVER_SETTINGS.minLakeCells / Math.PI) * RIVER_SETTINGS.pondRadiusPadding)
      + rand() * (RIVER_SETTINGS.lakeRadius[1] - RIVER_SETTINGS.lakeRadius[0]);
    const reach = Math.ceil(r + (tiny ? 1 : 3));
    if (nearKeep(cx, cz)) continue;
    const cells = [];
    let level = Infinity, highest = -Infinity, valid = true;
    for (let dz = -reach; dz <= reach && valid; dz++) for (let dx = -reach; dx <= reach && valid; dx++) {
      const x = cx + dx, z = cz + dz, top = getTop(x, z);
      if (top === -32768 || world.getBlock(x, top, z) !== BLOCK.GRASS || nearKeep(x, z) || blocked(x, z)) { valid = false; break; }
      level = Math.min(level, top);
      if (Math.hypot(dx, dz) < r * (1 + 0.15 * noise(x / 4, z / 4))) {
        cells.push({ x, z, top });
        highest = Math.max(highest, top);
      }
    }
    if (!valid || cells.length < RIVER_SETTINGS.minLakeCells || highest - level > (tiny ? 2 : 6)
      || cells.some(({ x, z }) => !isSolid(world.getBlock(x, level - (tiny ? 1 : 3), z)))) continue;
    const waterDepth = 1;
    (world.lakes ??= []).push({ x: cx, z: cz, waterY: level, cells: cells.map(({x,z})=>({x,z})), kind: 'pond' });
    const pondCells = new Set(cells.map(({ x, z }) => `${x},${z}`));
    for (const { x, z, top } of cells) {
      for (let y = level; y <= top + 2; y++) world.setBlock(x, y, z, BLOCK.AIR);
      for (let y = level - 3; y < level - waterDepth; y++) {
        if (world.getBlock(x, y, z) === BLOCK.AIR) world.setBlock(x, y, z, BLOCK.STONE);
      }
      if (waterDepth > 1) world.setBlock(x, level - 1, z, BLOCK.WATER);
      world.setBlock(x, level, z, BLOCK.WATER);
      for (const [dx, dz] of HORIZONTAL) {
        const bx = x + dx, bz = z + dz;
        if (pondCells.has(`${bx},${bz}`)) continue;
        for (let y = level - waterDepth; y <= level; y++) {
          if (world.getBlock(bx, y, bz) === BLOCK.AIR) world.setBlock(bx, y, bz, BLOCK.DIRT);
        }
      }
    }
    sandShores(world, noise, cx - reach - 3, cz - reach - 3,
      cx + reach + 3, cz + reach + 3, getTop);
    break;
  }
}

// Small enclosed holes straight through an island into the void (thin
// edges, caves breaking through) are filled: any group of up to
// VOID_HOLE_MAX fully empty columns surrounded by solid columns gets the
// terrain profile of a solid neighbour column.
const VOID_HOLE_MAX = 12;
// The upper tiny-island layer: this fraction of the tiny island count, with
// surfaces this many blocks above the highest main island top.
const SKY_LAYER = { fraction: 0.4, height: [30, 55], salt: 0x5a7c1e3b };
const HOLE_FILL = new Set([BLOCK.GRASS, BLOCK.DIRT, BLOCK.STONE, BLOCK.SAND, BLOCK.IRON_ORE, BLOCK.COPPER_ORE,
  BLOCK.TIN_ORE, BLOCK.SNOW, BLOCK.ASH, BLOCK.BASALT, BLOCK.PACKED_ICE, BLOCK.ICE, BLOCK.COBBLE, BLOCK.MAGMA]);
// Lowest solid block's y in a column (at most `top`), skipping empty chunks.
function lowestSolid(world, x, z, top) {
  const cx = Math.floor(x / CHUNK_SIZE), cz = Math.floor(z / CHUNK_SIZE);
  const offset = x % CHUNK_SIZE + CHUNK_SIZE * (z % CHUNK_SIZE);
  for (let cy = Math.floor(world.minY / CHUNK_SIZE); cy * CHUNK_SIZE <= top; cy++) {
    const chunk = world.getChunk(cx, cy, cz);
    if (!chunk) continue;
    for (let y = Math.max(world.minY, cy * CHUNK_SIZE); y < Math.min(top, (cy + 1) * CHUNK_SIZE); y++)
      if (isSolid(chunk.blocks[offset + CHUNK_SIZE * CHUNK_SIZE * (y - cy * CHUNK_SIZE)])) return y;
  }
  return top;
}
function fillVoidHoles(world, islands) {
  const cache = new Map();
  // Each chunk column's chunks, highest first: column tops never look up
  // empty sky chunk by chunk.
  const stacks = new Map();
  for (const chunk of world.chunks.values()) {
    const key = chunk.cx + 4096 * chunk.cz;
    if (!stacks.has(key)) stacks.set(key, []);
    stacks.get(key).push(chunk);
  }
  for (const list of stacks.values()) list.sort((a, b) => b.cy - a.cy);
  const surfaceY = (x, z) => {
    const list = stacks.get(Math.floor(x / CHUNK_SIZE) + 4096 * Math.floor(z / CHUNK_SIZE));
    if (!list) return -Infinity;
    const offset = x % CHUNK_SIZE + CHUNK_SIZE * (z % CHUNK_SIZE);
    for (const chunk of list) {
      const base = chunk.cy * CHUNK_SIZE;
      for (let ly = Math.min(CHUNK_SIZE - 1, world.sizeY - 1 - base); ly >= 0 && base + ly >= world.minY; ly--)
        if (isSolid(chunk.blocks[offset + CHUNK_SIZE * CHUNK_SIZE * ly])) return base + ly;
    }
    return -Infinity;
  };
  const solidRange = (x, z) => {
    const k = x + world.sizeX * z;
    if (cache.has(k)) return cache.get(k);
    let range = null;
    const top = surfaceY(x, z);
    // The bottom is only needed for walls that fill a hole: found on demand.
    if (top >= world.minY && isSolid(world.getBlock(x, top, z))) range = { top, get bottom() { return lowestSolid(world, x, z, top); } };
    cache.set(k, range);
    return range;
  };
  const seen = new Set();
  for (const island of islands) {
    const r = Math.ceil(island.radius * 1.3);
    for (let x = Math.max(1, Math.floor(island.x - r)); x <= Math.min(world.sizeX - 2, island.x + r); x++)
      for (let z = Math.max(1, Math.floor(island.z - r)); z <= Math.min(world.sizeZ - 2, island.z + r); z++) {
        const k = x + world.sizeX * z;
        if (seen.has(k) || solidRange(x, z)) continue;
        const group = [[x, z]], walls = [], members = new Set([k]);
        seen.add(k);
        let open = false;
        for (let i = 0; i < group.length && !open; i++) {
          const [cx, cz] = group[i];
          for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = cx + dx, nz = cz + dz;
            if (nx < 1 || nz < 1 || nx >= world.sizeX - 1 || nz >= world.sizeZ - 1) { open = true; break; }
            const range = solidRange(nx, nz);
            if (range) { walls.push({ x: nx, z: nz, range, hole: [cx, cz] }); continue; }
            const nk = nx + world.sizeX * nz;
            if (members.has(nk)) continue;
            // Joins empty columns already found open: open too.
            if (seen.has(nk)) { open = true; break; }
            seen.add(nk); members.add(nk); group.push([nx, nz]);
            if (group.length > VOID_HOLE_MAX) { open = true; break; }
          }
        }
        if (open || !walls.length) continue;
        for (const [hx, hz] of group) {
          // The solid neighbour nearest this column (any wall of the group).
          const wall = walls.reduce((a, b) => Math.hypot(b.x - hx, b.z - hz) < Math.hypot(a.x - hx, a.z - hz) ? b : a);
          const bottom = wall.range.bottom;
          for (let y = bottom; y <= wall.range.top; y++) {
            const id = world.getBlock(wall.x, y, wall.z);
            if (id === BLOCK.AIR) continue;
            world.setBlock(hx, y, hz, HOLE_FILL.has(id) ? id : BLOCK.STONE);
            // A fill can create a chunk: keep the column stacks current.
            const chunk = world.getChunk(Math.floor(hx / CHUNK_SIZE), Math.floor(y / CHUNK_SIZE), Math.floor(hz / CHUNK_SIZE));
            const stackKey = chunk && chunk.cx + 4096 * chunk.cz;
            if (chunk && !stacks.get(stackKey)?.includes(chunk)) {
              if (!stacks.has(stackKey)) stacks.set(stackKey, []);
              stacks.get(stackKey).push(chunk);
              stacks.get(stackKey).sort((a, b) => b.cy - a.cy);
            }
          }
          cache.delete(hx + world.sizeX * hz);
        }
      }
  }
}

// What each tiny island holds, at most one: a dragon roost (big enough ones,
// by chance, up to the size's cap), else by chance a loose chest, else nothing.
function chooseTinyContents(islands, seed, config) {
  const rand = mulberry32(seed ^ 0x3e0f5a21);
  let roosts = 0;
  for (const island of islands) {
    if (island.kind !== 'tiny') continue;
    const roll = rand(), chestRoll = rand();
    if (island.radius >= config.roosts.minRadius && roosts < config.roosts.max && roll < config.roosts.chance) {
      island.content = 'roost';
      roosts++;
    } else island.content = chestRoll < config.structures.tinyChance ? 'chest' : 'plain';
  }
}

// 1-2 trees near the middle of a tiny island big enough to hold them.
function plantTinyTrees(world, terrain, rand, { minRadius, count }) {
  if (terrain.radius < minRadius || terrain.content === 'roost') return;
  const trees = count[0] + Math.floor(rand() * (count[1] - count[0] + 1));
  for (let planted = 0, attempt = 0; planted < trees && attempt < 30; attempt++) {
    const angle = rand() * Math.PI * 2, distance = rand() * terrain.radius * 0.45;
    const trunk = 4 + Math.floor(rand() * 2);
    const x = Math.round(terrain.x + Math.cos(angle) * distance);
    const z = Math.round(terrain.z + Math.sin(angle) * distance);
    const ground = terrain.getTop(x, z);
    if (ground === -32768 || world.getBlock(x, ground, z) !== BLOCK.GRASS) continue;
    if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => !isSolid(world.getBlock(x + dx, ground, z + dz)))) continue;
    if ([[2, 0], [-2, 0], [0, 2], [0, -2], [0, 0]].some(([dx, dz]) =>
      world.getBlock(x + dx, ground + trunk - 1, z + dz) !== BLOCK.AIR)) continue;
    growTree(world, x, ground, z, ground + trunk);
    planted++;
  }
}

// Noise functions are injected so browser workers need no page import map.
export function generateIslandWorld(seed, teamCount, config, { createNoise2D, createNoise3D }, progress = () => {}) {
  progress('terrain');
  const plan = planIslands(seed, teamCount, config);
  const { islands, keeps } = plan;
  const extent = Math.max(...islands.map((island) => Math.max(Math.abs(island.x), Math.abs(island.z)) + island.radius));
  const width = Math.ceil((2 * (extent + config.worldMargin)) / CHUNK_SIZE) * CHUNK_SIZE;
  const origin = width / 2;
  for (const island of islands) { island.x += origin; island.z += origin; }
  for (const keep of keeps) { keep.cx += origin; keep.cz += origin; }
  const centre = islands[0], site = centre.coreSite, core = centre.core;
  site.x = centre.x; site.z = centre.z;
  const noise = createNoise2D(mulberry32(seed ^ 0x68e31da4));
  const detail = createNoise2D(mulberry32(seed ^ 0xb742c35e));
  for (const tiny of islands.filter((entry) => entry.kind === 'tiny')) {
    const nearest = islands.filter((entry) => entry.kind !== 'tiny').reduce((best, entry) =>
      Math.hypot(tiny.x - entry.x, tiny.z - entry.z) < Math.hypot(tiny.x - best.x, tiny.z - best.z)
        ? entry : best);
    const far = Math.hypot(tiny.x - nearest.x, tiny.z - nearest.z) > nearest.radius + config.gap;
    const weights = biomeWeights(far ? 'tinyFar' : nearest.kind, tiny.x, tiny.z,
      (bx, bz) => noise(bx + 800, bz - 600));
    tiny.biomeOverride = Object.keys(weights).sort((a, b) => weights[b] - weights[a])[0];
  }
  alignStackedTiny(islands, noise, detail);
  chooseTinyContents(islands, seed, config);
  const lowest = Math.min(...islands.map((island) => island.bottomY));
  const highest = Math.max(...islands.map((island) => island.topY));
  const highestTeamSurface = Math.max(config.centralSurfaceY,
    ...islands.filter((island) => island.kind === 'team').map((island) => island.surfaceY));
  const world = new World(seed, width, width, {
    sizeY: Math.ceil(Math.max(highest + 20, highestTeamSurface + 121, site.surfaceY + core.heightAbove(site) + 12)),
    minY: Math.floor(lowest - Math.max(VOID_BELOW_LOWEST_ISLAND,
      EEL_BAND.belowIsland + EEL_BAND.aboveVoid + EEL_BAND.minHeight)),
  });
  world.tinyPlacementStats = plan.tinyPlacementStats;
  const centerIsland=islands.find(i=>i.kind==='center');
  world.reservedZones=[{x:centerIsland.x,z:centerIsland.z,radius:coreReserveRadius(centerIsland.radius)}];
  world.islands = islands.map(({ x, z, radius, surfaceY, topY, bottomY,
    kind, teamIndex, tinyGroup, stackedOn, stackAbove, content, biomeOverride }) =>
    ({ x, z, radius, surfaceY, topY, bottomY, kind, teamIndex, tinyGroup, stackedOn, stackAbove,
      biomeOverride, content: content ?? null }));
  const noise3 = createNoise3D(mulberry32(seed ^ 0x1b873593));
  const nearKeep = (x, z) => keeps.some((site) =>
    Math.abs(x - site.cx) <= KEEP_CLEARANCE && Math.abs(z - site.cz) <= KEEP_CLEARANCE);
  const terrains = islands.map((island, index) => {
    const terrain=terrainFor(world,{...island,index},noise,detail,noise3);
    progress('terrain',{completed:index+1,total:islands.length});return terrain;
  });
  world.mainTerrains=terrains.filter(terrain=>terrain.kind!=='tiny').map(({index,x0,z0,width,top})=>({index,x0,z0,width,top}));
  const central=terrains.find(terrain=>terrain.kind==='center');
  world.centralRegions=central.regions;
  if(central)world.centralTerrain={x0:central.x0,z0:central.z0,width:central.width,top:central.top,lowland:central.lowland};
  // Structure boxes near the core (filled in later): a core's late pass never
  // writes into them.
  const coreCtx = { terrain: central, noise, detail, noise3, setTop: central.setTop,
    natural: (x, y, z) => isNaturalGround(world.getBlock(x, y, z)) && !coreCtx.boxes?.some((b) =>
      x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && y >= (b.y0 ?? -Infinity) && y <= (b.y1 ?? Infinity)) };
  core.build(world, site, coreCtx);
  for (const terrain of terrains) {
    let actualTop = -Infinity, actualBottom = Infinity;
    for (let i = 0; i < terrain.top.length; i++) {
      if (terrain.top[i] === -32768) continue;
      actualTop = Math.max(actualTop, terrain.top[i]);
      actualBottom = Math.min(actualBottom, terrain.bottom[i]);
    }
    if (Number.isFinite(actualTop)) {
      terrain.topY = actualTop; terrain.bottomY = actualBottom;
      world.islands[terrain.index].topY = actualTop;
      world.islands[terrain.index].bottomY = actualBottom;
    }
  }
  const actualLowest = Math.min(...world.islands.map((entry) => entry.bottomY));
  world.voidY = actualLowest - Math.max(VOID_BELOW_LOWEST_ISLAND,
    EEL_BAND.belowIsland + EEL_BAND.aboveVoid + EEL_BAND.minHeight);
  for (const site of keeps) {
    const terrain = terrains[islands.indexOf(site.island)];
    let best = null;
    for (let attempt = 0; attempt < 100; attempt++) {
      const angle = plan.rand() * Math.PI * 2;
      const distance = Math.sqrt(plan.rand()) * Math.min(14, terrain.radius * 0.3);
      const cx = attempt === 0 ? site.cx : Math.round(site.cx + Math.cos(angle) * distance);
      const cz = attempt === 0 ? site.cz : Math.round(site.cz + Math.sin(angle) * distance);
      const stats = surfaceStats(terrain.getTop, cx - 3, cz - 3, cx + 3, cz + 3);
      if (!stats) continue;
      if (!best || stats.variance < best.stats.variance) best = { cx, cz, stats };
      if (stats.variance <= 3) break;
    }
    if (best) { site.cx = best.cx; site.cz = best.cz; }
  }
  progress('caves');
  for (const terrain of terrains) {
    if (terrain.kind === 'tiny' || terrain.kind === 'fire' || terrain.kind === 'ice') continue;
    const rand = mulberry32(seed ^ Math.imul(terrain.index + 1, 0x79b9d7f3));
    carveCaves(world, terrain, rand, noise3, nearKeep, config.caveArea);
  }

  fillVoidHoles(world, islands);

  selectWoodedBiomes(world,terrains,noise);
  progress('ores');
  // One pass over the terrain's chunks keeps ore cost linear in world blocks.
  // Terrains whose bounds overlap a chunk column, tiny islands first (exact
  // generated columns separate stacked tiny islands from their parent).
  const ownersByColumn = new Map();
  const ownersFor = (cx, cz) => {
    const key = cx + 4096 * cz;
    let list = ownersByColumn.get(key);
    if (!list) {
      const x0 = cx * CHUNK_SIZE, z0 = cz * CHUNK_SIZE, x1 = x0 + CHUNK_SIZE - 1, z1 = z0 + CHUNK_SIZE - 1;
      const overlaps = (t) => t.bounds.x0 <= x1 && t.bounds.x1 >= x0 && t.bounds.z0 <= z1 && t.bounds.z1 >= z0;
      list = [...terrains.filter((t) => t.kind === 'tiny' && overlaps(t)), ...terrains.filter((t) => t.kind !== 'tiny' && overlaps(t))];
      ownersByColumn.set(key, list);
    }
    return list;
  };
  const S2 = CHUNK_SIZE * CHUNK_SIZE;
  for (const chunk of world.chunks.values()) {
    const blocks = chunk.blocks;
    if (!blocks.includes(BLOCK.STONE)) continue;
    const owners = ownersFor(chunk.cx, chunk.cz);
    for (let ly = 0; ly < CHUNK_SIZE; ly++) for (let lz = 0; lz < CHUNK_SIZE; lz++) for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      const i = lx + CHUNK_SIZE * lz + S2 * ly;
      if (blocks[i] !== BLOCK.STONE) continue;
      const x = chunk.cx * CHUNK_SIZE + lx, y = chunk.cy * CHUNK_SIZE + ly, z = chunk.cz * CHUNK_SIZE + lz;
      // Most neighbours share this chunk. Only boundary cells need a world lookup.
      const exposed = (lx + 1 < CHUNK_SIZE ? blocks[i + 1] : world.getBlock(x + 1, y, z)) === BLOCK.AIR
        || (lx > 0 ? blocks[i - 1] : world.getBlock(x - 1, y, z)) === BLOCK.AIR
        || (lz + 1 < CHUNK_SIZE ? blocks[i + CHUNK_SIZE] : world.getBlock(x, y, z + 1)) === BLOCK.AIR
        || (lz > 0 ? blocks[i - CHUNK_SIZE] : world.getBlock(x, y, z - 1)) === BLOCK.AIR
        || (ly > 0 ? blocks[i - S2] : world.getBlock(x, y - 1, z)) === BLOCK.AIR
        || (ly + 1 < CHUNK_SIZE ? blocks[i + S2] : world.getBlock(x, y + 1, z)) === BLOCK.AIR;
      const threshold = exposed && world.biomeAt(x, z) === 'mountains'
        ? BIOME_SETTINGS.mountainOreThreshold : exposed ? 0.69 : 0.83;
      if (noise3(x / 5 + 2000, y / 5, z / 5 + 2000) > threshold) {
        const owner = owners.find(t => y >= t.getBottom(x, z) && y <= t.getTop(x, z));
        if (!owner) continue;
        const weights = ORE_SETTINGS[owner.kind === 'center' ? 'center' : owner.kind === 'tiny' ? 'tiny' : 'team'];
        let h=Math.imul(x,73856093)^Math.imul(y,19349663)^Math.imul(z,83492791)^world.seed;
        h=Math.imul(h^(h>>>16),2246822519);h=Math.imul(h^(h>>>13),3266489917);
        const roll = ((h^(h>>>16))>>>0)/4294967296;
        const total = weights.copper + weights.tin + weights.iron;
        if (roll >= Math.min(1, total)) continue;
        const choice = roll / Math.min(1, total) * total;
        world.setBlock(x, y, z, choice < weights.copper ? BLOCK.COPPER_ORE
          : choice < weights.copper + weights.tin ? BLOCK.TIN_ORE : BLOCK.IRON_ORE);
      }
    }
  }

  progress('structures');
  world.keeps = keeps.map((site) => {
    const terrain = terrains[islands.indexOf(site.island)];
    const stats = surfaceStats(terrain.getTop, site.cx - 3, site.cz - 3, site.cx + 3, site.cz + 3);
    const floorY = clamp(stats?.median ?? terrain.getTop(site.cx, site.cz), world.minY + 5, world.sizeY - KEEP_HEIGHT - 3);
    const keep = { cx: site.cx, cz: site.cz, floorY };
    buildKeep(world, keep, { clearTo: world.sizeY, surfaceAt: terrain.getTop });
    return keep;
  });
  for (const terrain of terrains) {
    if (terrain.kind === 'center' || terrain.kind === 'fire' || terrain.kind === 'ice') continue;
    const rand = mulberry32(seed ^ Math.imul(terrain.index + 1, 0x68bc21eb));
    addPonds(world, terrain, rand, noise, nearKeep, config.pondArea);
  }
  generateRivers(world, central, seed, config.rivers, noise);
  addPonds(world, central, mulberry32(seed ^ 0x4d2a91f3), noise, nearKeep, config.centralPondArea ?? config.pondArea);
  // Required civilization gets its site before optional scattered structures.
  progress('village');
  generateGoblinVillage(world, central, progress);
  // Monkey shrines, the storm cloud and NPC seats claim their space first.
  const ordinaryTerrains=terrains.filter(t=>t.kind!=='fire'&&t.kind!=='ice');
  generateNpcSites(world, ordinaryTerrains, seed);
  generateFireTemple(world);
  placeAncientIceMonkey(world);
  generateStructures(world, ordinaryTerrains, config, seed);
  placeQuarries(world, ordinaryTerrains, seed, config.quarry);
  world.treeObstacles=world.structures.slice();
  const treeStart=performance.now();
  for (const terrain of terrains) {
    if(terrain.kind==='fire'||terrain.kind==='ice')continue;
    const rand = mulberry32(seed ^ Math.imul(terrain.index + 1, 0x68bc21eb));
    if (terrain.kind === 'tiny') plantTinyTrees(world, terrain, rand, config.tinyTrees);
    else plantTrees(world, seed ^ Math.imul(terrain.index + 1, 0x5bd1e995),
      { requireFooting: true, bounds: terrain.bounds, surfaceAt: terrain.getTop,
        noise, clusterScale:terrain.radius*BIOME_SETTINGS.forestClusterFraction });
  }
  generateFallenTrees(world,ordinaryTerrains);
  placeSurfaceQuarriesForTeams(world,ordinaryTerrains,seed,config.quarry);
  world.treeGenerationMs=performance.now()-treeStart;
  finishRiverBanks(world);
  // Rivers, earthworks and structures can open new ones.
  fillVoidHoles(world, islands);
  delete world.plantClearance;
  delete world.treeObstacles;
  attachGeneratedTorches(world);
  generateVegetation(world,ordinaryTerrains,noise);
  // Perimeter navigation must see the final trees and other ground obstacles.
  // Its outer gates and gatehouses are village blocks too.
  world.naturalLog = world.goblinPlan.natural;
  recomputeOutskirts(world);
  delete world.naturalLog;
  progress('core');
  {
    const reach = (core.clearRadius?.(site) ?? site.reserve) + 30;
    coreCtx.boxes = [...world.structures.filter((s) => s.box && s.kind !== 'tree').map((s) => s.box),
      ...world.keeps.map((k) => ({ x0: k.cx - KEEP_REACH, x1: k.cx + KEEP_REACH, z0: k.cz - KEEP_REACH, z1: k.cz + KEEP_REACH }))]
      .filter((b) => Math.max(b.x0 - site.x, 0, site.x - b.x1) ** 2 + Math.max(b.z0 - site.z, 0, site.z - b.z1) ** 2 < reach * reach);
    core.decorate(world, site, coreCtx);
  }
  world.core = coreRecord(site);
  generateDragonArena(world);
  generateAncientArenas(world);
  // The goblins build their village during the match: keep the full plan as
  // targets, and leave only the Totem Hall standing.
  unbuildGoblinVillage(world);
  progress('complete');
  return world;
}
