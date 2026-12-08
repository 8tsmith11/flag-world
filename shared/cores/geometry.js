// The core's footprint on the central island: shared by world generation
// (terrain, rivers, caves, structures, goblins) and the checks.
import { CORE } from '../config.js';

// Radius of the core itself (about 44 on Small, 62 Medium, 63 Large).
export const coreRadius = (islandRadius) => Math.round(islandRadius * CORE.radiusFraction);
// The core plus its buffer ring: nothing else generates inside it.
export const coreReserveRadius = (islandRadius) => coreRadius(islandRadius) + CORE.buffer;

const clamp01 = (t) => Math.max(0, Math.min(1, t));
export const smoothstep = (t) => { t = clamp01(t); return t * t * (3 - 2 * t); };
