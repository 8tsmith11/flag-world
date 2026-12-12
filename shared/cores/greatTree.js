// Great Tree: one enormous tree in the middle of the core. The trunk flares
// into root buttresses at the ground, hollowed at its foot into a chamber
// (the centre spot) entered by an arched doorway. Giant walkable branches
// carry clumps of leaves out past the core to canopyFraction of the island's
// radius; the clumps leave gaps so light still dapples the ground. Roots run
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

const canopyRadius = site => Math.round(site.islandRadius * T.canopyFraction);
const crownRadius = site => Math.round(canopyRadius(site) * T.crownFraction);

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

function decorate(world, site, ctx) {
  const L = layout(site);
  const rand = mulberry32(L.seed);
  const cx = site.x + 0.5, cz = site.z + 0.5;
  const wood = (x, y, z) => ctx.natural(x, y, z) || world.getBlock(x, y, z) === BLOCK.GIANT_LEAVES;
  const air = (x, y, z) => world.getBlock(x, y, z) === BLOCK.AIR;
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

  // Branches carry individual tufts at their tips.
  const pads = [];
  const foliage = mulberry32(L.seed ^ 0x9f302b61);
  const noise = ctx.noise3;
  const tuft = (tip, r) => {
    pads.push({ ...tip, r });
    const angle = foliage() * TAU;
    const count = foliage() < 0.5 ? 1 : 2;
    for (let j = 0; j < count; j++) {
      const a = angle + j * 2.4, offset = r * (0.4 + foliage() * 0.24);
      pads.push({ x: tip.x + Math.cos(a) * offset, y: tip.y + (foliage() - 0.5) * r * 0.4,
        z: tip.z + Math.sin(a) * offset, r: r * (0.48 + foliage() * 0.22) });
    }
  };
  const branchCount = intBetween(rand, T.branches);
  const branchPath = (start, angle, pitch, length, r0, r1) => {
    const points = [];
    let { x, y, z } = start;
    for (let s = 0; s <= length; s += 3) {
      const t = s / length;
      points.push({ x, y, z, r: r0 + (r1 - r0) * t });
      const lift = pitch * (1 - t) + 0.035 * t;
      angle += 0.06 * Math.sin(s * 0.11 + start.y);
      x += Math.cos(angle) * 3; z += Math.sin(angle) * 3; y += lift * 3;
    }
    return points;
  };
  for (let i = 0; i < branchCount; i++) {
    const angle = (i + rand() * 0.7) * TAU / branchCount * 2.618 % TAU;
    const at = T.branchStart + (0.93 - T.branchStart) * (i / Math.max(1, branchCount - 1)) + (rand() - 0.5) * 0.06;
    const y = L.ground + T.height * at;
    const trunkR = L.trunk * (1 - T.taper * at);
    const length = (L.canopy - trunkR) * (0.7 + rand() * 0.3) * (1 - 0.35 * (at - T.branchStart) / (1 - T.branchStart));
    const start = { x: cx + Math.cos(angle) * (trunkR - 2), y, z: cz + Math.sin(angle) * (trunkR - 2) };
    const points = branchPath(start, angle, 0.22 + rand() * 0.16, length, T.branchRadius[0], T.branchRadius[1]);
    tube(world, points, BLOCK.ANCIENT_WOOD, wood);
    // Keep the original geometry stream aligned, including root hang lengths.
    for (let k = 3; k < points.length; k += 3) {
      if (k / points.length > 0.45) rand();
    }
    tuft(points.at(-1), T.blobRadius[1] + 1);
    // One or two side branches from the outer part.
    for (let b = 0; b < 1 + (rand() < 0.5); b++) {
      const from = points[Math.floor(points.length * (0.4 + rand() * 0.3))];
      const side = angle + (rand() < 0.5 ? -1 : 1) * (0.5 + rand() * 0.5);
      const sub = branchPath(from, side, 0.25, length * (0.3 + rand() * 0.2), T.branchRadius[1], 1.3);
      tube(world, sub, BLOCK.ANCIENT_WOOD, wood);
      tuft(sub.at(-1), between(rand, T.blobRadius));
    }
  }
  const crown = crownRadius(site);
  pads.push({ x: cx, y: L.top, z: cz, r: crown });
  for (let i = 0; i < 7; i++) {
    // Retain the two draws used by each original crown pad.
    const a = (i + rand() * 0.55) * TAU / 7;
    const y = L.top - crown * (0.11 + rand() * 0.12);
    const offset = crown * (0.62 + foliage() * 0.12);
    pads.push({ x: cx + Math.cos(a) * offset, y, z: cz + Math.sin(a) * offset,
      r: crown * (0.33 + foliage() * 0.13) });
  }
  const placed = [];
  for (const pad of pads) {
    const { x: px, y: py, z: pz, r } = pad;
    const above = r * 0.38, below = r * 0.24, reach = r * 1.42;
    for (let y = Math.floor(py - below * 1.42); y <= Math.ceil(py + above * 1.42); y++)
      for (let z = Math.floor(pz - reach); z <= Math.ceil(pz + reach); z++)
        for (let x = Math.floor(px - reach); x <= Math.ceil(px + reach); x++) {
          const dy = y + 0.5 - py;
          const distance2 = ((x + 0.5 - px) / r) ** 2 + ((z + 0.5 - pz) / r) ** 2
            + (dy / (dy < 0 ? below : above)) ** 2;
          if (distance2 > 1.42 ** 2) continue;
          // Broad lumps with a gentle ripple: no single-block grain.
          const edge = 1 + 0.29 * noise(x * 0.15, y * 0.15, z * 0.15)
            + 0.05 * noise(x * 0.3, y * 0.3, z * 0.3);
          if (distance2 > edge ** 2 || !air(x, y, z)) continue;
          // Hollows only deep inside, where no surface shows them (leaf budget).
          if (distance2 < 0.55 ** 2 && hash3(site.seed, x, y, z) < 0.12) continue;
          put(world, x, y, z, BLOCK.GIANT_LEAVES);
          placed.push(x, y, z);
        }
  }
  // Leaves touching at most one other leaf or wood block are stray specks.
  const held = id => id === BLOCK.GIANT_LEAVES || id === BLOCK.ANCIENT_WOOD;
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < placed.length; i += 3) {
    const x = placed[i], y = placed[i + 1], z = placed[i + 2];
    if (world.getBlock(x, y, z) !== BLOCK.GIANT_LEAVES) continue;
    let neighbours = 0;
    for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]])
      if (held(world.getBlock(x + dx, y + dy, z + dz))) neighbours++;
    if (neighbours <= 1) world.setBlock(x, y, z, BLOCK.AIR);
  }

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
  heightAbove: site => T.height + Math.ceil(crownRadius(site) * 0.38 * 1.42) + 2,
  // The canopy reaches past the core: nothing tall may sit under it (tiny
  // islands are kept out of this radius).
  clearRadius: (site) => canopyRadius(site) + 6,
  column, build() {}, decorate,
};
