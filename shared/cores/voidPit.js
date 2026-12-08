// Void Pit: a round hole straight through the island into the void. A large
// hollow orb of void stone floats in the middle at about mid-depth, with
// windows into it and a floor inside (its dais is the centre spot). Crumbling
// ruins are built into the pit walls: small rooms, ledges and broken arches.
// Lightning arcs and the black swarm round the orb are client effects
// (public/js/render/coreEffects.js), drawn from site.data.
import { BLOCK, isSolid } from '../blocks.js';
import { CORE } from '../config.js';
import { mulberry32 } from '../structures.js';
import { between, hash3, intBetween, put } from './util.js';

const P = CORE.voidPit;
const BRICKS = [BLOCK.STONE_BRICKS, BLOCK.STONE_BRICKS, BLOCK.CRACKED_STONE_BRICKS, BLOCK.MOSSY_STONE_BRICKS];

// The pit's radius at an angle: a little uneven.
function pitRadius(site, angle) {
  const s = site.seed % 97;
  return site.radius - P.wallMargin + P.edgeNoise * (0.6 * Math.sin(angle * 4 + s) + 0.4 * Math.sin(angle * 9 + s * 0.3));
}

function column(site, x, z, natural) {
  const dx = x + 0.5 - site.x, dz = z + 0.5 - site.z, angle = Math.atan2(dz, dx);
  const edge = pitRadius(site, angle);
  if (natural.d < edge) return null;
  // A slightly raised, broken lip round the hole.
  const lip = P.rimRise * Math.exp(-(((natural.d - edge) / 4) ** 2)) * (0.5 + hash3(site.seed, x >> 1, 9, z >> 1));
  const yTop = Math.round(natural.yTop + lip);
  const near = natural.d - edge < 3;
  return { yTop, yBottom: natural.yBottom,
    block: (y, top) => (near && y > top - 4 ? (hash3(site.seed, x, y, z) < 0.5 ? BLOCK.STONE : BLOCK.DIRT)
      : y < top - 3 ? BLOCK.STONE : undefined) };
}

// The wall surface's distance from the centre at an angle and height: the
// first solid block found going outward (null if none nearby).
function wallAt(world, site, angle, y) {
  const c = Math.cos(angle), s = Math.sin(angle);
  for (let d = Math.max(2, site.radius - P.wallMargin - P.edgeNoise - 2); d < site.radius + 14; d += 0.5) {
    const x = Math.floor(site.x + c * d), z = Math.floor(site.z + s * d);
    if (isSolid(world.getBlock(x, y, z))) return d;
  }
  return null;
}

function decorate(world, site, ctx) {
  const rand = mulberry32(site.seed ^ 0x3f9a71c5);
  // Island top and underside round the rim, for the orb's height and ruins.
  let topSum = 0, bottomSum = 0, samples = 0;
  for (let i = 0; i < 48; i++) {
    const a = i * Math.PI * 2 / 48, d = site.radius + 2;
    const x = Math.floor(site.x + Math.cos(a) * d), z = Math.floor(site.z + Math.sin(a) * d);
    const top = ctx.terrain.getTop(x, z), bottom = ctx.terrain.getBottom(x, z);
    if (top === -32768) continue;
    topSum += top; bottomSum += bottom; samples++;
  }
  const top = Math.round(topSum / samples), bottom = Math.round(bottomSum / samples);
  const orbR = Math.round(site.radius * P.orbFraction);
  const oy = Math.round((top + bottom) / 2);
  const ox = site.x, oz = site.z;

  // Windows: directions spread over the sphere (a Fibonacci spiral, jittered).
  const windows = [];
  for (let i = 0; i < P.windows; i++) {
    const yy = 1 - 2 * (i + 0.5) / P.windows, ring = Math.sqrt(1 - yy * yy);
    const a = i * 2.39996 + rand() * 0.5;
    windows.push({ x: Math.cos(a) * ring, y: yy * 0.85, z: Math.sin(a) * ring, r: between(rand, P.windowRadius) });
  }
  const floorY = oy - Math.floor(orbR * 0.45);
  for (let y = oy - orbR - 1; y <= oy + orbR + 1; y++)
    for (let z = oz - orbR - 1; z <= oz + orbR + 1; z++)
      for (let x = ox - orbR - 1; x <= ox + orbR + 1; x++) {
        const px = x + 0.5 - ox, py = y + 0.5 - oy, pz = z + 0.5 - oz, d = Math.hypot(px, py, pz);
        if (d > orbR) continue;
        const shell = d > orbR - P.orbShell;
        if (!shell) {
          if (y === floorY) put(world, x, y, z, BLOCK.VOID_STONE);
          continue;
        }
        // A window cuts the shell where the direction is close to one.
        const open = windows.some((w) => {
          const along = (px * w.x + py * w.y + pz * w.z);
          if (along <= 0) return false;
          return (px - w.x * along) ** 2 + (py - w.y * along) ** 2 + (pz - w.z * along) ** 2 < w.r * w.r;
        });
        if (!open) put(world, x, y, z, hash3(site.seed, x, y, z) < 0.12 ? BLOCK.OBSIDIAN : BLOCK.VOID_STONE);
      }
  // The dais on the inner floor: the centre spot.
  for (let z = -P.daisRadius; z <= P.daisRadius; z++)
    for (let x = -P.daisRadius; x <= P.daisRadius; x++) {
      const d = Math.hypot(x, z);
      if (d > P.daisRadius + 0.3) continue;
      put(world, ox + x, floorY + 1, oz + z, d < P.daisRadius - 1 ? BLOCK.CHISELED_BASALT : BLOCK.BASALT_BRICKS);
    }
  site.center = { x: ox, y: floorY + 2, z: oz };

  // Ruins in the walls. Each picks an angle and height, finds the wall there,
  // and builds in a local frame: u points into the wall, v along it.
  const crumble = (x, y, z, id, chance = 0.18) => {
    if (hash3(site.seed ^ 0x51, x, y, z) < chance) return;
    put(world, x, y, z, id);
  };
  const brick = (x, y, z) => BRICKS[Math.floor(hash3(site.seed ^ 0x77, x, y, z) * BRICKS.length)];
  const placeAt = (angle, y) => {
    const d = wallAt(world, site, angle, y);
    if (d === null) return null;
    const u = [Math.cos(angle), Math.sin(angle)], v = [-Math.sin(angle), Math.cos(angle)];
    return { d, at: (r, s) => [Math.floor(site.x + u[0] * (d + r) + v[0] * s), Math.floor(site.z + u[1] * (d + r) + v[1] * s)] };
  };
  const band = () => intBetween(rand, [bottom + 8, top - 7]);
  const anchors = [];
  for (let i = 0; i < P.ruins.ledges; i++) {
    const y = band(), w = placeAt(rand() * Math.PI * 2, y);
    if (!w) continue;
    const out = intBetween(rand, [2, 4]), half = intBetween(rand, [2, 4]);
    for (let s = -half; s <= half; s++)
      for (let r = -out; r <= 0; r++) {
        const [x, z] = w.at(r, s);
        crumble(x, y, z, brick(x, y, z), r === -out ? 0.4 : 0.12);
        if (r === -out && Math.abs(s) % 2 === 0) crumble(x, y + 1, z, BLOCK.STONE_BRICKS, 0.5);
      }
    anchors.push({ ...xyz(w.at(-out, 0), y), ledge: true });
  }
  for (let i = 0; i < P.ruins.rooms; i++) {
    const y = band(), w = placeAt(rand() * Math.PI * 2, y);
    if (!w) continue;
    const depth = intBetween(rand, [5, 7]), half = intBetween(rand, [2, 3]), height = intBetween(rand, [4, 5]);
    for (let r = 0; r <= depth + 1; r++)
      for (let s = -half - 1; s <= half + 1; s++)
        for (let h = -1; h <= height; h++) {
          const [x, z] = w.at(r, s), yy = y + h;
          const wall = r === depth + 1 || Math.abs(s) === half + 1 || h === -1 || h === height;
          if (!wall) put(world, x, yy, z, BLOCK.AIR);
          else crumble(x, yy, z, brick(x, yy, z), r === 0 ? 0.35 : 0.08);
        }
    // A doorway lintel on the open face, partly fallen.
    for (let s = -half - 1; s <= half + 1; s++) { const [x, z] = w.at(-1, s); crumble(x, y + height, z, BLOCK.STONE_BRICKS, 0.3); }
    for (let s = -1; s <= 1; s++) { const [x, z] = w.at(-1, s); crumble(x, y - 1, z, BLOCK.STONE_BRICKS, 0.2); }
    anchors.push(xyz(w.at(0, 0), y + 1));
  }
  for (let i = 0; i < P.ruins.arches; i++) {
    const y = band(), w = placeAt(rand() * Math.PI * 2, y);
    if (!w) continue;
    const half = intBetween(rand, [3, 4]), rise = intBetween(rand, [4, 6]), broken = rand();
    for (let s = -half; s <= half; s++) {
      // A ledge to stand on, then two pillars and a round arch between them.
      for (let r = -3; r <= 0; r++) { const [x, z] = w.at(r, s); crumble(x, y - 1, z, brick(x, y - 1, z), 0.15); }
      const [x, z] = w.at(-2, s);
      const archY = y + rise + Math.round(Math.sqrt(Math.max(0, half * half - s * s)) * 0.8);
      if (Math.abs(s) === half) for (let h = 0; h < rise + 1; h++) crumble(x, y + h, z, BLOCK.STONE_BRICKS, 0.1);
      // One side of the arch has fallen away.
      if ((s < 0) === broken < 0.5 && Math.abs(s) < half - 1 && hash3(site.seed, x, archY, z) < 0.7) continue;
      crumble(x, archY, z, brick(x, archY, z), 0.1);
    }
    anchors.push(xyz(w.at(-2, 0), y + rise));
  }
  // Wall points for the lightning to strike (plain rock between the ruins).
  for (let i = 0; i < 28; i++) {
    const y = intBetween(rand, [bottom + 4, top - 2]), w = placeAt(rand() * Math.PI * 2, y);
    if (w) anchors.push(xyz(w.at(0, 0), y));
  }
  site.data.orb = { x: ox + 0.5, y: oy + 0.5, z: oz + 0.5, r: orbR };
  site.data.pit = { top, bottom, radius: site.radius - P.wallMargin };
  site.data.anchors = anchors.map(({ x, y, z }) => [x + 0.5, y + 0.5, z + 0.5]);
}

const xyz = ([x, z], y) => ({ x, y, z });

export default {
  id: 'voidPit', label: 'Void Pit',
  heightAbove: () => 8,
  column, build() {}, decorate,
};
