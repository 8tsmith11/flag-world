// Central cores: one per world, generated at the centre of the central island.
// A world setting picks one (or 'random', where the seed picks). To add a core,
// write a module with the interface below and list it in CORES.
//
// Core module interface (every function is deterministic from its inputs):
//   id, label
//   heightAbove(site)  blocks above site.surfaceY the core may build up to
//                      (the world's height is sized to hold it).
//   column(site, x, z, natural)
//                      reshapes one terrain column inside the reserve while
//                      the island is generated. natural = { yTop, yBottom, d }
//                      (d: distance from the core centre). Return null for no
//                      ground at all, or { yTop, yBottom, block? } where
//                      block(y, yTop, yBottom) gives a block id for a cell (or
//                      undefined for the island's usual grass/dirt/stone).
//                      Only called where d <= site.reserve; at d = reserve the
//                      result must match the natural column (that's the blend).
//   build(world, site, ctx)
//                      early pass, straight after the island terrain (before
//                      caves, rivers and structures): water, lava, carving.
//   decorate(world, site, ctx)
//                      late pass, after structures, trees and vegetation:
//                      trees, crystals, ruins, orbs. Write only into air or
//                      the core's own ground outside the reserve (ctx.natural).
//   One of build/decorate sets site.center = { x, y, z }: an obvious spot for a
//   future boss or control point. Anything else the client needs to draw the
//   core's effects goes in site.data (plain data; it's sent with the world).
//
// site: { id, x, z, radius, reserve, islandRadius, heightRadius, surfaceY,
//   seed, center, data }. ctx: { terrain (getTop/getBottom), noise, detail,
//   noise3, rand, natural(x, y, z) (may this cell be overwritten?) }.
import { CORE } from '../config.js';
import { mulberry32 } from '../structures.js';
import { coreRadius, coreReserveRadius } from './geometry.js';
import voidPit from './voidPit.js';
import volcano from './volcano.js';
import abyssalSea from './abyssalSea.js';
import greatTree from './greatTree.js';
import crystalCrater from './crystalCrater.js';

export const CORES = [voidPit, volcano, abyssalSea, greatTree, crystalCrater];
export const CORE_CHOICES = [{ id: 'random', label: 'Random' },
  ...CORES.map(({ id, label }) => ({ id, label }))];
export const DEFAULT_CORE = 'random';
export const isCoreChoice = (choice) => CORE_CHOICES.some((c) => c.id === choice);
export const coreById = (id) => CORES.find((core) => core.id === id) ?? null;

// The core a world gets: the chosen one, or (for 'random') one from the seed.
export function pickCore(seed, choice = DEFAULT_CORE) {
  const chosen = coreById(choice);
  if (chosen) return chosen;
  return CORES[Math.floor(mulberry32((seed ^ CORE.seedSalt) >>> 0)() * CORES.length)];
}

// The core's site on a (planned) central island; x and z are filled in once
// the world's origin is known.
export function coreSite(core, island, seed) {
  return { id: core.id, x: island.x, z: island.z, radius: coreRadius(island.radius),
    reserve: coreReserveRadius(island.radius), islandRadius: island.radius,
    heightRadius: island.heightRadius ?? island.radius, surfaceY: island.surfaceY,
    seed: (seed ^ CORE.seedSalt) >>> 0, center: null, data: {} };
}

// What the world keeps (and the client gets): plain data only.
export const coreRecord = (site) => ({ kind: site.id, x: site.x, z: site.z, radius: site.radius,
  reserve: site.reserve, surfaceY: site.surfaceY, center: site.center, data: site.data });
