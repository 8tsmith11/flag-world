// Great Tree: one enormous tree in the middle of the core. The trunk flares
// into root buttresses at the ground, hollowed at its foot into a chamber
// (the centre spot) entered by an arched doorway. Thick boughs split under a
// layered crown, with separate exposed limbs below the foliage. Roots run
// out through the ground (showing in nearby caves) and some pierce the
// island's underside and hang into the void. The core's ground is moss with
// root ridges, clear enough to walk round the trunk.
import { BLOCK } from '../blocks.js';
import { CORE } from '../config.js';
import { mulberry32 } from '../structures.js';
import { smoothstep } from './geometry.js';
import { between, hash3, intBetween, put, tube } from './util.js';

const T = CORE.greatTree;
const TAU = Math.PI * 2;

const canopyRadius = (site) => Math.round(site.islandRadius * T.canopyFraction);

function layout(site) {
  if (site.data.tree) return site.data.tree;
  const rand = mulberry32(site.seed ^ 0x2be4f0a9);
  const trunk = between(rand, T.trunkRadius);
  const rootCount = intBetween(rand, T.roots);
  const roots = Array.from({ length: rootCount }, (_, i) => ({
    angle: (i + rand() * 0.6) * TAU / rootCount, deep: i % 3 === 0, slope: 0.18 + rand() * 0.2,
    reach: 0, phase: rand() * 100 }));
  const ground = site.surfaceY + 1;
  site.data.tree = { trunk, ground, top: ground + T.height, roots, doorAngle: rand() * TAU,
    canopy: canopyRadius(site), seed: rand() * 1e9 | 0 };
  return site.data.tree;
}

// Distance across from (dx, dz) to the nearest surface root ridge.
function ridgeAt(L, dx, dz, d) {
  const angle = Math.atan2(dz, dx);
  let best = Infinity;
  for (const r of L.roots) {
    let delta = angle - r.angle - 0.08 * Math.sin(d * 0.09 + r.phase);
    delta = Math.atan2(Math.sin(delta), Math.cos(delta));
    best = Math.min(best, Math.abs(delta) * d);
  }
  return best;
}

function column(site, x, z, natural) {
  const L = layout(site);
  const dx = x + 0.5 - site.x, dz = z + 0.5 - site.z, d = natural.d;
  // Gently levelled toward the trunk so the ground round it is walkable.
  const level = smoothstep(1 - (d - L.trunk) / (site.reserve - L.trunk));
  let top = natural.yTop + (L.ground - 1 - natural.yTop) * level * 0.85;
  // Root ridges: low humps radiating from the trunk, fading outward.
  const across = ridgeAt(L, dx, dz, d);
  const fade = smoothstep(1 - (d - L.trunk) / (site.radius * 0.95));
  top += T.ridgeHeight * Math.exp(-((across / 2.6) ** 2)) * fade;
  const yTop = Math.round(top);
  const mossy = smoothstep((site.reserve - d) / (site.reserve - site.radius));
  return { yTop, yBottom: natural.yBottom,
    block: (y, t) => (y === t && hash3(site.seed, x, 0, z) < mossy ? BLOCK.MOSS : undefined) };
}

// A curved, tapering bough. A stronger final lift turns the forks up into the
// crown. Exposed branches take a shallower path and turn up only at the tips.
function branchPath(start, angle, length, rise, sweep, radius, tipRadius) {
  const steps = Math.ceil(length / 3);
  const points = [{ ...start, r: radius }];
  let { x, z } = start;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, heading = angle + sweep * (t - 0.5);
    x += Math.cos(heading) * length / steps;
    z += Math.sin(heading) * length / steps;
    points.push({ x, z, y: start.y + rise * t * (0.55 + 0.45 * t),
      r: tipRadius + (radius - tipRadius) * (1 - t) ** 1.2 });
  }
  return points;
}

function growBranches(world, L, cx, cz, rand, wood) {
  const phase = rand() * TAU;
  const count = intBetween(rand, T.boughs), bareCount = intBetween(rand, T.bareBoughs);
  for (let i = 0; i < count + bareCount; i++) {
    const bare = i < bareCount;
    const slot = bare ? i / bareCount : (i - bareCount + 0.5) / count;
    const angle = phase + TAU * slot + (rand() - 0.5) * 0.3;
    const at = bare ? 0.31 + rand() * 0.12 : 0.55 + rand() * 0.22;
    const trunkR = L.trunk * (1 - T.taper * at) - 3;
    const start = { x: cx + Math.cos(angle) * trunkR, y: L.ground + T.height * at,
      z: cz + Math.sin(angle) * trunkR };
    const length = L.canopy * (bare ? 0.54 + rand() * 0.25 : 0.39 + rand() * 0.17) - trunkR;
    const [base, tip] = T.boughRadius;
    const points = branchPath(start, angle, length, bare ? 6 + rand() * 6 : 17 + rand() * 10,
      (rand() - 0.5) * 0.85, base * (0.8 + rand() * 0.32), bare ? 1.1 : tip);
    tube(world, points, BLOCK.ANCIENT_WOOD, wood);
    for (const side of [-1, 1]) {
      const from = points[Math.floor(points.length * (0.42 + rand() * 0.3))];
      const fork = branchPath(from, angle + side * (0.48 + rand() * 0.46),
        length * (bare ? 0.29 + rand() * 0.18 : 0.39 + rand() * 0.24),
        bare ? 4 + rand() * 5 : 12 + rand() * 10, side * 0.25, from.r * 0.76, bare ? 0.7 : 1);
      tube(world, fork, BLOCK.ANCIENT_WOOD, wood);
    }
  }
  return phase;
}

function growCrown(world, L, cx, cz, phase, rand) {
  const spread = L.canopy;
  // The broad lower masses support several higher, offset crowns.
  const lobes = [
    { x: cx, z: cz, y: L.top - 12, r: spread * 0.5, h: 15 },
    { x: cx + Math.cos(phase) * spread * 0.19, z: cz + Math.sin(phase) * spread * 0.19,
      y: L.top + 7, r: spread * 0.3, h: 22 },
    { x: cx + Math.cos(phase + 2.4) * spread * 0.29, z: cz + Math.sin(phase + 2.4) * spread * 0.29,
      y: L.top - 1, r: spread * 0.32, h: 19 },
  ];
  for (let i = 0; i < 10; i++) {
    const angle = phase + (i + rand() * 0.5) * TAU / 10;
    const reach = spread * (0.46 + rand() * 0.23);
    const x = cx + Math.cos(angle) * reach, z = cz + Math.sin(angle) * reach;
    const y = L.top - 29 + rand() * 27, r = spread * (0.21 + rand() * 0.14);
    lobes.push({ x, z, y, r, h: 10 + rand() * 8 });
    const side = angle + (rand() < 0.5 ? -1 : 1) * (0.8 + rand());
    lobes.push({ x: x + Math.cos(side) * r * 0.61, z: z + Math.sin(side) * r * 0.61,
      y: y + rand() * 12 - 7, r: r * 0.58, h: 8 + rand() * 6 });
  }
  // Small irregular gaps through the crown let daylight reach the branches
  // and ground. Their relative positions remain legible on larger trees.
  const gaps = [];
  for (const [count, distance, jitter] of [[8, spread * 0.23, spread * 0.42], [3, L.trunk + 2, 4]]) {
    for (let i = 0; i < count; i++) {
      const angle = phase + (i + rand() * 0.6) * TAU / count;
      const d = distance + rand() * jitter;
      gaps.push({ x: cx + Math.cos(angle) * d, z: cz + Math.sin(angle) * d, r: 4 + rand() * 5 });
    }
  }
  const width = 2 * spread + 1;
  const x0 = Math.floor(cx) - spread, z0 = Math.floor(cz) - spread;
  const sunlight = new Uint8Array(width ** 2);
  for (const { x: px, z: pz, r } of gaps)
    for (let z = Math.floor(pz - r); z <= Math.ceil(pz + r); z++)
      for (let x = Math.floor(px - r); x <= Math.ceil(px + r); x++) {
        const shape = 0.8 + 0.2 * Math.sin(x * 0.41) * Math.cos(z * 0.34);
        if ((x + 0.5 - px) ** 2 + (z + 0.5 - pz) ** 2 < r * r * shape)
          sunlight[x - x0 + width * (z - z0)] = 1;
      }
  for (const lobe of lobes) {
    const { x: px, y: py, z: pz, r, h } = lobe;
    const reach = r * 1.16, height = h * 1.16, offset = rand() * TAU;
    for (let y = Math.floor(py - height); y <= Math.ceil(py + height); y++)
      for (let z = Math.floor(pz - reach); z <= Math.ceil(pz + reach); z++) {
        const dz = z + 0.5 - pz, dy = y + 0.5 - py;
        const yz = (dz / r) ** 2 + (dy / h) ** 2;
        if (yz > 1.32) continue;
        const wide = Math.cos(z * 0.21 + y * 0.22 + offset);
        const fine = Math.cos(z * 0.69 + y * 0.43);
        for (let x = Math.floor(px - reach); x <= Math.ceil(px + reach); x++) {
          const d = yz + ((x + 0.5 - px) / r) ** 2;
          if (d > 1.32 || (x + 0.5 - cx) ** 2 + (z + 0.5 - cz) ** 2 > spread ** 2) continue;
          if (sunlight[x - x0 + width * (z - z0)]) continue;
          if (d > 1 + 0.24 * Math.sin(x * 0.23 + offset) * wide + 0.08 * Math.sin(x * 0.74) * fine) continue;
          if (world.getBlock(x, y, z) === BLOCK.AIR) put(world, x, y, z, BLOCK.GIANT_LEAVES);
        }
      }
  }
}

function decorate(world, site, ctx) {
  const L = layout(site);
  const rand = mulberry32(L.seed);
  const cx = site.x + 0.5, cz = site.z + 0.5;
  const wood = (x, y, z) => ctx.natural(x, y, z) || world.getBlock(x, y, z) === BLOCK.GIANT_LEAVES;
  // Trunk: tapering, flared at the foot, a little uneven (bark ridges).
  const flareTop = L.ground + T.flareHeight;
  for (let y = L.ground - 8; y <= L.top; y++) {
    const t = Math.max(0, (y - L.ground) / T.height);
    const flare = y < flareTop ? T.flare * (1 - Math.max(0, y - L.ground) / T.flareHeight) ** 2 : 0;
    const base = L.trunk * (1 - T.taper * t) * (t > 0.92 ? 1 - (t - 0.92) / 0.08 * 0.5 : 1);
    const reach = Math.ceil(base + T.flare + 2);
    for (let z = -reach; z <= reach; z++)
      for (let x = -reach; x <= reach; x++) {
        const d = Math.hypot(x, z);
        if (d > base + 1 + flare) continue;
        if (d > base - 1) {
          // Bark ridges, and buttresses: the flare is strongest along the roots.
          const a = Math.atan2(z, x);
          let toRoot = Infinity;
          for (const root of L.roots) toRoot = Math.min(toRoot, Math.abs(Math.atan2(Math.sin(a - root.angle), Math.cos(a - root.angle))));
          if (d > base + 0.7 * Math.sin(a * 13 + y * 0.05) + flare * Math.max(0, 1 - toRoot * 2.2)) continue;
        }
        const wx = site.x + x, wz = site.z + z;
        if (wood(wx, y, wz) || world.getBlock(wx, y, wz) === BLOCK.MOSS) put(world, wx, y, wz, BLOCK.ANCIENT_WOOD);
      }
  }
  // The chamber at its foot, and an arched doorway out (the centre spot).
  for (let y = L.ground; y < L.ground + T.chamberHeight; y++) {
    const h = y - L.ground, r = T.chamberRadius * Math.sqrt(1 - (h / T.chamberHeight) ** 2 * 0.6);
    for (let z = -T.chamberRadius; z <= T.chamberRadius; z++)
      for (let x = -T.chamberRadius; x <= T.chamberRadius; x++)
        if (Math.hypot(x, z) <= r) put(world, site.x + x, y, site.z + z, BLOCK.AIR);
  }
  for (let d = T.chamberRadius - 1; d <= L.trunk + T.flare + 3; d += 0.5) {
    const px = cx + Math.cos(L.doorAngle) * d, pz = cz + Math.sin(L.doorAngle) * d;
    for (let s = -2; s <= 2; s++) for (let h = 0; h <= 4; h++) {
      if (h === 4 && Math.abs(s) === 2) continue;
      const x = Math.floor(px - Math.sin(L.doorAngle) * s), z = Math.floor(pz + Math.cos(L.doorAngle) * s);
      if (world.getBlock(x, L.ground + h, z) === BLOCK.ANCIENT_WOOD) put(world, x, L.ground + h, z, BLOCK.AIR);
    }
  }
  for (let z = -T.chamberRadius; z <= T.chamberRadius; z++)
    for (let x = -T.chamberRadius; x <= T.chamberRadius; x++)
      if (Math.hypot(x, z) <= T.chamberRadius) put(world, site.x + x, L.ground - 1, site.z + z, BLOCK.MOSS);
  site.center = { x: site.x, y: L.ground, z: site.z };

  const crownRand = mulberry32(L.seed ^ 0x4af0b39d);
  const phase = growBranches(world, L, cx, cz, crownRand, wood);
  growCrown(world, L, cx, cz, phase, crownRand);

  // Roots: from the trunk's foot out and down through the ground. Deep ones
  // dive and, past the underside, hang into the void.
  for (const root of L.roots) {
    const points = [];
    let d = L.trunk - 2, y = L.ground + 1, a = root.angle;
    const length = root.deep ? site.reserve * 3 : site.reserve + 24 + (root.phase % 18);
    const slope = root.deep ? 1.7 + (root.phase % 1) * 0.8 : root.slope;
    let hanging = 0, hangTarget = intBetween(rand, T.hangDepth);
    for (let s = 0; s < length * 2 && hanging < hangTarget; s++) {
      const t = Math.min(1, s / length);
      const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      const r = T.rootRadius[0] + (T.rootRadius[1] - T.rootRadius[0]) * t;
      points.push({ x, y, z, r: hanging ? Math.max(0.8, r * (1 - hanging / hangTarget)) : r });
      const bottom = ctx.terrain.getBottom(Math.floor(x), Math.floor(z));
      if (hanging || (root.deep && bottom !== -32768 && y < bottom)) { hanging++; y -= 1; d += 0.15; continue; }
      if (s >= length) break;
      a += 0.025 * Math.sin(s * 0.13 + root.phase);
      d += 1; y -= slope * (s < 6 ? 0.2 : 1);
    }
    tube(world, points, BLOCK.ANCIENT_WOOD, (x, yy, z) => wood(x, yy, z) || world.getBlock(x, yy, z) === BLOCK.MOSS);
  }
  site.data.trunk = { x: cx, z: cz, radius: L.trunk, ground: L.ground, top: L.top };
  site.data.canopy = L.canopy;
}

export default {
  id: 'greatTree', label: 'Great Tree',
  heightAbove: () => T.height + T.crownRise,
  // The canopy reaches past the core: nothing tall may sit under it (tiny
  // islands are kept out of this radius).
  clearRadius: (site) => canopyRadius(site) + 6,
  column, build() {}, decorate,
};
