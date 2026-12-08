// Volcano: a mountain filling the core, its summit a caldera with a lava lake
// (a basalt islet in the middle is the centre spot). Lava runs from notches in
// the rim down a few channels; obsidian lines the lava, basalt and ash cover
// the flanks, and the lower slopes blend back into grass across the buffer.
import { BLOCK } from '../blocks.js';
import { CORE, ELEMENTAL } from '../config.js';
import { mulberry32 } from '../structures.js';
import { smoothstep } from './geometry.js';
import { hash3, put } from './util.js';

const V = CORE.volcano;
// Falling lava uses the strongest flow level (as the fire island's falls do).
const CORE_FLOW = ELEMENTAL.lavaFlowDistance;
const TAU = Math.PI * 2;

// Per-site layout, computed once and cached on the site.
function layout(site) {
  if (site.data.volcano) return site.data.volcano;
  const rand = mulberry32(site.seed ^ 0x7a1c3e55);
  const caldera = Math.max(7, Math.round(site.radius * V.calderaFraction));
  const rim = site.surfaceY + V.height;
  const channels = Array.from({ length: V.channels }, (_, i) => ({
    angle: (i + 0.15 + rand() * 0.7) * TAU / V.channels, phase: rand() * 100 }));
  site.data.volcano = { caldera, rimY: rim, lakeY: rim - V.lakeBelowRim, channels };
  return site.data.volcano;
}

// Distance (blocks, across the slope) from (dx, dz) to the nearest channel's
// centre line, and that channel; channels wander a little as they descend.
function nearestChannel(site, L, dx, dz, d) {
  let best = Infinity, which = null;
  const angle = Math.atan2(dz, dx);
  for (const c of L.channels) {
    const t = (d - L.caldera) / (site.reserve - L.caldera);
    const wander = 0.22 * Math.sin(t * 5.1 + c.phase) + 0.12 * Math.sin(t * 11.3 + c.phase * 1.7);
    let delta = angle - (c.angle + wander * t);
    delta = Math.atan2(Math.sin(delta), Math.cos(delta));
    const across = Math.abs(delta) * d;
    if (across < best) { best = across; which = c; }
  }
  return { across: best, channel: which };
}

// Cone height above the reference at distance d (rim at the caldera edge).
function coneHeight(site, L, d) {
  if (d <= L.caldera) return V.height;
  const t = Math.min(1, (d - L.caldera) / (site.reserve - L.caldera));
  return V.height * (1 - t) ** V.profile;
}

function column(site, x, z, natural) {
  const L = layout(site);
  const dx = x + 0.5 - site.x, dz = z + 0.5 - site.z, d = natural.d;
  // Near the summit the reference is the island's base level, so the rim and
  // lake are level; toward the edge it is the natural ground (the blend).
  const fixed = smoothstep(1 - d / site.reserve);
  const base = natural.yTop + (site.surfaceY - natural.yTop) * fixed;
  let top = base + coneHeight(site, L, d);
  const flank = d > L.caldera ? Math.sin(Math.PI * Math.min(1, (d - L.caldera) / (site.reserve - L.caldera))) : 0;
  // Gullies: ridged noise carved into the flanks.
  const g = 1 - Math.abs(Math.sin(dx * 0.31 + Math.sin(dz * 0.17) * 2.3) * Math.cos(dz * 0.27 + Math.sin(dx * 0.13) * 2.1));
  top -= V.gullyDepth * flank * g ** 6;
  const { across } = nearestChannel(site, L, dx, dz, d);
  const inChannel = d > L.caldera - 2 && d < site.reserve - 4 && across < V.channelWidth;
  if (inChannel) top -= V.channelDepth;
  let yTop = Math.round(top);
  if (d < L.caldera) {
    // Caldera: a bowl below the rim, deepest in the middle, with the islet.
    const bowl = L.rimY - V.calderaDepth * (1 - (d / L.caldera) ** 2) ** 0.6;
    yTop = Math.round(Math.min(yTop, bowl));
    if (d < V.islandRadius) yTop = L.lakeY + 1;
  }
  const channelBank = !inChannel && d > L.caldera - 2 && d < site.reserve - 4 && across < V.channelWidth + V.obsidianRing;
  const shore = d >= L.caldera - V.obsidianRing - 1 && d < L.caldera + 1;
  const lower = Math.max(0, (d - site.radius * 0.55) / (site.reserve - site.radius * 0.55));
  const seed = site.seed;
  return {
    yTop, yBottom: natural.yBottom,
    block(y, top, bottom) {
      if (y === top) {
        if (d < V.islandRadius) return d < V.islandRadius - 1 ? BLOCK.CHISELED_BASALT : BLOCK.BASALT_BRICKS;
        if (inChannel || channelBank || shore) return BLOCK.OBSIDIAN;
        // Grass returns toward the edge of the buffer, through ash and stone.
        const r = hash3(seed, x, 0, z);
        if (r < smoothstep((lower - 0.55) / 0.45)) return undefined;
        if (r < smoothstep((lower - 0.25) / 0.45)) return BLOCK.STONE;
        if (d < L.caldera + 6 && hash3(seed, x, 1, z) < 0.12) return BLOCK.MAGMA;
        return (top - site.surfaceY) / V.height > V.ashAbove || hash3(seed, x >> 2, 2, z >> 2) < 0.35
          ? BLOCK.ASH : BLOCK.BASALT;
      }
      if (lower > 0.6 && y > top - 3) return undefined;
      return d < site.radius + 4 || y > natural.yTop ? BLOCK.BASALT : undefined;
    },
  };
}

function build(world, site, ctx) {
  const L = layout(site);
  // The lava lake fills the caldera bowl up to its level.
  for (let z = site.z - L.caldera; z <= site.z + L.caldera; z++)
    for (let x = site.x - L.caldera; x <= site.x + L.caldera; x++) {
      if (Math.hypot(x + 0.5 - site.x, z + 0.5 - site.z) >= L.caldera) continue;
      const top = ctx.terrain.getTop(x, z);
      if (top === -32768) continue;
      for (let y = top + 1; y <= L.lakeY; y++) put(world, x, y, z, BLOCK.LAVA);
    }
  // Channels: a notch through the rim lets the lake spill, then lava sources
  // run down the groove (the lava simulation fills in between steps).
  for (const c of L.channels) {
    let last = null, lastTop = null;
    for (let d = L.caldera - 2; d < site.reserve - 4; d += 0.5) {
      const t = (d - L.caldera) / (site.reserve - L.caldera);
      const wander = 0.22 * Math.sin(t * 5.1 + c.phase) + 0.12 * Math.sin(t * 11.3 + c.phase * 1.7);
      const a = c.angle + wander * t;
      const x = Math.floor(site.x + Math.cos(a) * d), z = Math.floor(site.z + Math.sin(a) * d);
      const key = x + ',' + z;
      if (key === last) continue;
      last = key;
      const top = ctx.terrain.getTop(x, z);
      if (top === -32768) continue;
      if (top >= L.lakeY) {
        // The notch: cut down to the lake level until the groove drops below it.
        for (let y = L.lakeY + 1; y <= top + 1; y++) put(world, x, y, z, BLOCK.AIR);
        put(world, x, L.lakeY, z, BLOCK.LAVA);
        for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const id = world.getBlock(x + ox, L.lakeY, z + oz);
          if (id !== BLOCK.LAVA && id !== BLOCK.AIR) put(world, x + ox, L.lakeY, z + oz, BLOCK.OBSIDIAN);
        }
        ctx.setTop?.(x, z, L.lakeY - 1);
        lastTop = L.lakeY - 1;
        continue;
      }
      put(world, x, top + 1, z, BLOCK.LAVA);
      // Where the groove steps down, falling lava joins it to the cell above.
      if (lastTop !== null) for (let y = top + 2; y <= Math.min(lastTop, top + 12); y++)
        if (world.getBlock(x, y, z) === BLOCK.AIR) put(world, x, y, z, BLOCK.LAVA_FLOW_1 + CORE_FLOW - 1);
      lastTop = top;
    }
  }
  site.center = { x: site.x, y: L.lakeY + 2, z: site.z };
  site.data.lakeY = L.lakeY;
  site.data.caldera = L.caldera;
}

export default {
  id: 'volcano', label: 'Volcano',
  heightAbove: () => V.height + 12,
  column, build,
  decorate() {},
};
