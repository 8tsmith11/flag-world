// The four Ancient Monkeys as data: element, rival, colours, their duel
// arena's look and song. Shared by the server (duels, fights, claiming) and
// the client (arena sky and fog, effects, music). Each element plugs in the
// same way: add an entry here, its attacks in server/ancientBoss.js and its
// effects in public/js/render/ancientEffects.js.
//
// Duel arenas: one per Ancient, so duels never share a platform. Each is a
// big round platform floating in the void well past the world's +z edge,
// generated from the seed on server and client alike (like the Dragon Lord's
// arena). The layout is the same for all four; only the floor block, sky,
// fog and song change.
import { BLOCK } from './blocks.js';
import { ANCIENT as C } from './config.js';
import { NPC_KIND } from './npcs.js';

export const ANCIENTS = {
  [NPC_KIND.ANCIENT_FIRE_MONKEY]: {
    element: 'fire', index: 0, rival: NPC_KIND.ANCIENT_ICE_MONKEY, name: 'Ancient Fire Monkey', short: 'Fire',
    color: 0xff6a1f, glow: 0xffc069, floor: BLOCK.BASALT, rim: BLOCK.MAGMA,
    sky: 0x1d0906, fog: 0x5a1e10, haze: 0x9a3a1c, ambient: 0xffb07a, sun: 0xff7a3a, music: '/audio/ancient-fire.mp3',
  },
  [NPC_KIND.ANCIENT_ICE_MONKEY]: {
    element: 'ice', index: 1, rival: NPC_KIND.ANCIENT_FIRE_MONKEY, name: 'Ancient Ice Monkey', short: 'Ice',
    color: 0x9fd4ee, glow: 0xe4f8ff, floor: BLOCK.PACKED_ICE, rim: BLOCK.SNOW,
    sky: 0x9fc4dc, fog: 0xc9e2f0, haze: 0xe8f4fb, ambient: 0xd8eeff, sun: 0xf0f8ff, music: '/audio/ancient-ice.ogg',
  },
  [NPC_KIND.ANCIENT_LIGHTNING_MONKEY]: {
    element: 'lightning', index: 2, rival: NPC_KIND.ANCIENT_WATER_MONKEY, name: 'Ancient Lightning Monkey', short: 'Lightning',
    color: 0xd8cff5, glow: 0xfff7a8, floor: BLOCK.STONE_BRICKS, rim: BLOCK.CHISELED_BASALT,
    sky: 0x1a1830, fog: 0x3a3658, haze: 0x6d64a0, ambient: 0xc9c4ff, sun: 0xe8e2ff, music: '/audio/ancient-lightning.ogg',
  },
  [NPC_KIND.ANCIENT_WATER_MONKEY]: {
    element: 'water', index: 3, rival: NPC_KIND.ANCIENT_LIGHTNING_MONKEY, name: 'Ancient Water Monkey', short: 'Water',
    color: 0x3d8f8a, glow: 0x7fe8dc, floor: BLOCK.MOSSY_STONE_BRICKS, rim: BLOCK.STONE_BRICKS,
    sky: 0x0d2b38, fog: 0x1f5a66, haze: 0x3f8f96, ambient: 0x9fe6e0, sun: 0xc8fff6, music: '/audio/ancient-water.ogg',
  },
};

export const isAncient = (kind) => Object.hasOwn(ANCIENTS, kind);

// The duel arena of an Ancient kind: { x, y (floor top), z, radius, bounds,
// player, monkey } where player and monkey are the starting spots (feet),
// on opposite sides.
export function ancientArena(world, kind) {
  const a = ANCIENTS[kind];
  if (!a) return null;
  const x = C.arenaFirstX + a.index * C.arenaSpacing, z = world.sizeZ + C.arenaGap, y = C.arenaY;
  const reach = C.arenaRadius + C.arenaMargin, start = C.arenaRadius - 6;
  return { kind, x, y, z, radius: C.arenaRadius,
    bounds: { x0: x - reach, y0: world.minY, z0: z - reach, x1: x + reach, y1: world.sizeY - 1, z1: z + reach },
    player: { x: x + 0.5, y: y + 1, z: z + start + 0.5 }, monkey: { x: x + 0.5, y: y + 1, z: z - start + 0.5 } };
}

// Which Ancient's arena (x, z) is in, or null.
export function inAncientArena(world, x, z) {
  for (const kind of Object.keys(ANCIENTS)) {
    const b = world.ancientArenas?.[kind]?.bounds;
    if (b && x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1) return kind;
  }
  return null;
}

// Builds the four platforms: a disc of the element's floor block,
// arenaThickness deep, with a ring of its rim block at the edge and a few
// rim-block studs marking the two starting spots.
export function generateAncientArenas(world) {
  world.ancientArenas = {};
  world.extraRegions ??= [];
  for (const kind of Object.keys(ANCIENTS)) {
    const arena = ancientArena(world, kind), a = ANCIENTS[kind];
    world.ancientArenas[kind] = arena;
    world.extraRegions.push(arena.bounds);
    const r = arena.radius;
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      const d = Math.hypot(dx, dz);
      if (d > r + 0.5) continue;
      for (let depth = 0; depth < C.arenaThickness; depth++)
        world.setBlock(arena.x + dx, arena.y - depth, arena.z + dz, d > r - 1 ? a.rim : a.floor);
    }
    for (const spot of [arena.player, arena.monkey])
      world.setBlock(Math.floor(spot.x), arena.y, Math.floor(spot.z), a.rim);
  }
}
