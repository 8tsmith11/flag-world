// Shared constants used by both server and client.
// Changing anything here affects simulation on both sides, so keep them in sync
// by only ever reading from this module.

// Shows an FPS counter and player coordinates on screen.
export const DEBUG = true;

export const PORT = 3000;

// World height in blocks. The X/Z size follows the selected island radius.
export const WORLD_SIZE_Y = 128;

// Chunks are cubes of CHUNK_SIZE blocks.
export const CHUNK_SIZE = 16;

// Client detailed distance in horizontal blocks. The lower-resolution
// terrain beyond it reaches the same horizon across every graphics preset.
export const VIEW_DISTANCE = 200;
export const VIEW_DISTANCE_MIN = 64;
export const FAR_TERRAIN = {
  distance: 2432, coarseDistance: 112, fineMargin: 48, editMs: 500,
  fadeTickMs: 25, fadeTicks: 10, fadeDistance: 24,
  fogNear: 52,
  // Sky exposure of a far-terrain top under cover (canopy, overhangs): detail
  // lighting lets sky light in from the side there, so it is shade, not black.
  coveredSky: 0.45,
  shadeSoftNear: 120, shadeSoftFar: 480, shadeSoftStrength: 0.45,
  positionScale: 4,
};
// Graphics presets (public/js/graphicsSettings.js): detailed distance, the
// point where coarse cells take over and the maximum render pixel ratio.
// Auto starts at autoStart, waits settleSeconds after the nearby chunks are
// built, measures for measureSeconds, steps down below lowFps, tries one step
// up at highFps or more and keeps it only at keepFps or more.
export const GRAPHICS = {
  presets: {
    low: { viewDistance: 72, lodCoarseDistance: FAR_TERRAIN.coarseDistance, pixelRatio: 0.75, effects: 0 },
    medium: { viewDistance: 144, lodCoarseDistance: 256, pixelRatio: 1, effects: 1 },
    high: { viewDistance: 208, lodCoarseDistance: 384, pixelRatio: 1.5, effects: 2 },
    ultra: { viewDistance: 288, lodCoarseDistance: 576, pixelRatio: 2, effects: 3 },
  },
  autoStart: 'medium', settleSeconds: 3, measureSeconds: 6, lowFps: 40, highFps: 57, keepFps: 50,
};
export const VIEW_DISTANCE_MAX = 320;
// Atmosphere and visual effects (public/js/render/atmosphere.js, postFx.js,
// ambientParticles.js). Effects levels: 0 Low, 1 Medium, 2 High, 3 Ultra.
// Fog: haze starts hazeStart of the detailed distance out; height fog is
// densest at the lowest island bottoms and thins upward to heightSurface of
// its density at the central island's surface.
export const ATMOSPHERE = {
  hazeStart: 0.5, haze: 0.8, hazeFalloff: 260, desaturate: 0.4,
  heightDensity: 0.003, heightSurface: 0.04, heightMax: 0.85,
  bankScale: 220, bankDrift: 3, bankStrength: 0.8,
  sunFog: 0.75, sunFogPower: 6, zenith: 0.62,
  sunFace: 0.25, groundTint: [1, 0.94, 0.86], skyTint: [0.95, 0.98, 1],
  flicker: 0.1, cloudShadow: 0.28, cloudShadowScale: 1 / 110,
  milkyWay: 0.24, aurora: 0.35, starTwinkle: 0.3, shootingStars: [8, 25],
  underwaterFog: 0x1d5c7a, underwaterNear: 1, underwaterFar: 36, caustics: 0.4,
  waterFresnel: 0.65, waterGlint: 5, waterFlow: 0.4, lavaFlow: 0.18, foam: 0.4,
  bloomThreshold: 1, bloomStrength: 0.55, lavaBoost: 1.6, sunBoost: 1.5,
  godRays: 0.5, godRaySamples: 48, flare: 0.16, heatShimmer: 0.004,
  particles: { fireflies: 20, leaves: 24, snow: 700, embers: 260, wisps: 24, mist: 160 },
};
// Match saves (server/save.js): written every autosaveMinutes and when the
// server stops; the lobby lists the newest `listed`.
export const SAVES = { autosaveMinutes: 3, listed: 12 };
// Player nametags: text height and its base above the feet (blocks).
export const NAMETAG = { height: 0.28, above: 2.15 };
// Full-height simulation columns near players; all team islands stay active.
export const CHUNK_LOADING = { simulationDistance: 8, teamMargin: 16 };


// Simulation runs at a fixed rate. Every client input represents exactly one tick.
export const TICK_RATE = 20;
export const TICK_DT = 1 / TICK_RATE;
export const QUARRY_REGROW_TIME = 5;
// Saplings: the chance breaking leaves drops one, and how long a planted one
// takes to grow into a tree (seconds, a random time in this range).
export const SAPLING_DROP_CHANCE = 0.1;
export const SAPLING_GROW_TIME = [30, 30];
// Farming: a hoe tills grass or dirt (with air above) into farmland; seeds
// plant on farmland and grow through the crop's stages, each taking a random
// stageTime (seconds). A mature crop drops its produce plus matureSeeds seeds;
// an unripe one drops one seed. Grass tufts and ferns drop seeds at
// seedFromGrass. Feeding wheat to two cows within breedRange (blocks) of each
// other while both are in love (loveTime) breeds a calf; parents then wait
// breedCooldown. Grass spreads onto exposed dirt next to grass: each tick,
// grassSamples random columns within grassRange of each player are checked.
export const FARMING = {
  stageTime: [35, 70], matureSeeds: [1, 3], seedFromGrass: 0.15,
  loveTime: 30, breedRange: 8, breedCooldown: 300,
  grassSamples: 3, grassRange: 40,
};

// Player physics (blocks, seconds).
export const PLAYER_WIDTH = 0.6;
export const PLAYER_HEIGHT = 1.8;
export const PLAYER_EYE_HEIGHT = 1.62;
export const WALK_SPEED = 4.3;
export const FLIGHT_SPEED = WALK_SPEED * 2;
export const CREATIVE_SPEED = { min: 0.25, max: 4, step: 0.25 };
export const SPRINT_SPEED_SCALE = 1.5;
export const JUMP_VELOCITY = 8.4;
export const GRAVITY = 28;
export const TERMINAL_VELOCITY = 50;
export const SWIM_GRAVITY_SCALE = 0.25;
export const SWIM_UP_SPEED = 2.4;
export const SWIM_SPEED_SCALE = 0.4;
export const WATER_CURRENT_SPEED = 2.2;
export const GLIDE_SPEED = 8;
export const GLIDE_FALL_SPEED = 2;
// Upward speed when jumping at the water surface: the smallest value (tuned at
// 20 Hz) that reliably lifts the feet above the surface, so you can climb onto
// shore blocks level with the water.
export const SWIM_EXIT_VELOCITY = 4;
// Crouching (Shift): walking speed scale (multiplies with carrying a flag),
// collision height (fits under 1.5 blocks), how far the eyes drop, and the
// biggest drop edge protection lets a crouched player walk off.
export const CROUCH_SPEED_SCALE = 0.3;
export const CROUCH_HEIGHT = 1.45;
export const CROUCH_EYE_DROP = 0.3;
export const CROUCH_MAX_DROP = 1;
// Towering: a player in the air may place a block in the cell their feet are
// in once they're at least this far up it; they're lifted on top of it.
export const TOWER_MIN_HEIGHT = 0.5;
// Ladders: climbing speed up or down (blocks/s).
export const CLIMB_SPEED = 3;

// Server drops queued inputs beyond this so a stalled client can't burst-move.
export const MAX_QUEUED_INPUTS = 20;

// Block interaction. Reach is measured from the eyes.
export const REACH_DISTANCE = 5;
// Tool strength of an empty hand; a block breaks only if strength >= its hardness.
export const HAND_STRENGTH = 1;

// Inventory: the hotbar is slots 0-8, the main grid the 27 after it.
export const HOTBAR_SIZE = 9;
export const INVENTORY_SIZE = 36;
export const MAX_STACK = 64;

// Dropped items. Sizes in blocks, times in seconds, speeds in blocks/s.
export const ITEM_SIZE = 0.25;
export const ITEM_PICKUP_RADIUS = 1.5;
export const ITEM_DESPAWN_TIME = 300;
// Before an item can be picked up: a short beat for block drops so the pop is
// visible, longer for thrown items so they leave the thrower's pickup radius.
export const ITEM_PICKUP_DELAY = 0.5;
export const ITEM_THROW_PICKUP_DELAY = 2;
export const ITEM_THROW_SPEED = 6;
export const ITEM_POP_SPEED = 4;
// Per-tick velocity multipliers on X/Z.
export const ITEM_AIR_DRAG = 0.98;
export const ITEM_GROUND_FRICTION = 0.6;

// Combat. Times in seconds, speeds in blocks/s.
export const MAX_HP = 20;
export const REGEN_DELAY = 12;
export const REGEN_INTERVAL = 3;
export const ATTACK_DAMAGE = 2;
export const ATTACK_COOLDOWN = 0.4;
// The server grows hitboxes by this much when confirming a punch, since the
// attacker saw the target slightly in the past.
export const HIT_TOLERANCE = 0.3;
// Knockback launches the target, then fades: slowly in the air, quickly once
// they land. While it lasts it overrides their walking (see stepPlayer).
export const KNOCKBACK_SPEED = 8;
export const KNOCKBACK_UP = 6.5;
// Per-tick multipliers on knockback velocity.
export const KNOCKBACK_AIR_DECAY = 0.91;
export const KNOCKBACK_GROUND_DECAY = 0.6;
export const RESPAWN_DELAY = 3;
// Falling below this y kills the player.
export const VOID_Y = -20;
export const VOID_BELOW_LOWEST_ISLAND = 95;
export const EEL_BAND = { belowIsland: 18, outerBelowIsland: 12, aboveVoid: 10, minHeight: 40 };
export const CENTRAL_EXTRA_DEPTH = 45;
export const BIOME_SETTINGS = {
  noiseScale: 95, blend: 0.17, surfacePatchScale: 7,
  plains: { hill: 2.2, offset: 0, trees: 0.35, cows: 1.8 },
  forest: { hill: 4, offset: 1, trees: 1.8, cows: 0.8 },
  mountains: { hill: 27, offset: 8, trees: 0.22, cows: 0.25 },
  ancientForest: { hill: 4, offset: 1, trees: 1.8, cows: 0.8 },
  cliffSlope: 5, mountainOreThreshold: 0.54,
  undersideJagAmplitude: 0.07, undersideRootChance: 0.82,
  undersideRootDepth: 8, undersideRootScale: 12,
  treeCell: 7, forestTreeCell: 4, treeChance: 0.45,
  riverSkyClearance: 10,
  forestLargeTreeChance: 0.28, forestLargeTreeExtra: 2,
  forestDensityMultiplier: 1.4, treeChanceCap: 0.99,
  forestClusterFraction: 0.14, forestClusterVariation: 0.2,
  forestClearingThreshold: -0.55, forestClearingBlend: 0.18,
  towerOtherBiomeChance: 0.22,
};
// Tree species share log/leaf materials; only their seeded silhouettes differ.
export const TREE_SETTINGS = {
  seedSalt: 0x19b57c31, minTrunk: 4, maxTrunk: 6, leafRadius: 2,
  branchBreakTime: 0.5, branchWidth: 1 / 3, collisionSteps: 12,
  decaySaplingChance: 0.04, decayReach: 32, decayTickBudget: 64, decayNodeBudget: 512, decayEnqueueBudget: 512,
  species: {
    oak: { lean: 0.45, fork: 0.5, branches: [3, 5], length: [2, 3], rise: 0.35, crown: 2 },
    birch: { lean: 0.2, fork: 0.25, branches: [2, 4], length: [1, 3], rise: 0.65, crown: 1 },
    pine: { lean: 0.1, fork: 0.15, branches: [4, 6], length: [1, 2], rise: 0.25, crown: 1 },
    ancient: { lean: 0.3, fork: 0.9, branches: [5, 8], length: [6, 10], rise: 0.35, crown: 3 },
  },
  crownThinning: 0.2, branchStart: 0.65, upperLeaves: 0.65, forkLength: [1, 3],
  ancient: { patchScale: 0.23, threshold: 0.28, blend: 0.3, minRadius: 5,
    spacing: 12, height: [17, 26], trunkWidth: [2, 4], hollowChance: 0.28,
    hollowWidth: 4, hollowHeight: 4, groundRelief: 3,
    fallenChance: 0.2, fallenLength: [5, 10], fallenOffset: 7 },
};
export const RIVER_SETTINGS = {
  seedSalt: 0x6d8a437b, countAttempts: 48, sourceRadius: [0.38, 0.6], sourceSpacing: 0.25,
  minLakeCells: 100, lakeRadius: [7, 11], lakeShapeScale: 12, lakeShapeVariation: 0.22, lakeAspect: [0.75, 1.2],
  lakeRim: 2, lakeDepth: 3, lakeMaxCut: 24, lakeDepthCurve: 0.7,
  width: [3.5, 5], downstreamGrowth: 1.6, widthNoiseScale: 35, widthNoise: 0.13,
  pathStep: 1.5, maxSteps: 450, noiseScale: 48, gradientSample: 4,
  downhillWeight: 0.7, outwardWeight: 1.4, meanderWeight: 0.9, turnEase: 0.16,
  maxTurn: 0.16, minOutward: 0.28, bankWidth: 4, shoreWidth: 0.8,
  channelDepth: 3, depthCurve: 0.65, segmentLength: 14, levelStep: 2,
  skyClearance: 2, waterfallOverhang: 2, throughLakeChance: 0.5, throughLakeFraction: [0.35, 0.65],
  clearance: 2, pondRadiusPadding: 1.2,
};
// Fractions use the central island's actual radius; angles are radians.
export const CENTRAL_TERRAIN = {
  seedSalt: 0x3759ca41, transitionOffset: [-0.08, 0.1], transitionWidth: 0.28,
  reserveBlend: 0.14, regionWarp: 0.06, regionNoiseScale: 0.4,
  rangeRadius: [0.59, 0.72], rangeHalfArc: [1.1, 1.65], rangeWidth: 0.14,
  rangeArcFade: 0.3, rangeHeight: 0.17, rangeVariation: 0.3,
  highlandHeight: 0.055, highlandRimFalloff: 0.45,
  lowlandOffset: 0, rollingHeight: 0.012, rollingScale: 0.29,
  detailHeight: 0.004, detailScale: 0.1, ridgeRoughness: 0.018,
  forestScale: 0.4, highlandForestScale: 0.22, forestThreshold: 0, forestBlend: 0.18,
  highlandForestThreshold: 0.2, highlandForestReduction: 0.65,
  mountainThreshold: 0.5, mountainBlend: 0.3, mountainRegionWeight: 0.55,
  terraceHeight: 0.027, terraceVariation: 0.27, terraceNoiseScale: 0.22,
  terraceErosion: 0.55, terraceCliffFraction: 0.16, terraceStrength: 0.88,
  terracePatchThreshold: -0.3, terracePatchBlend: 0.5, boundsMargin: 8,
};
// Central cores (shared/cores/): each world has one, built at the centre of
// the central island (a world setting picks it, or the seed does). It fills
// radiusFraction of the island's radius, and `buffer` more blocks around it
// (the reserve) stay free of everything else: structures, the goblin village
// and fortress, rivers and caves. The core blends into the terrain across the
// buffer. Each core's own shape is below; heights are blocks.
export const CORE = {
  radiusFraction: 0.2, buffer: 10, seedSalt: 0x5c0e1d27,
  // Never renumber (block ids are bytes).
  blockIds: { crystal: 221, meteorite: 222, voidStone: 223, moss: 224, giantLeaves: 225, ancientWood: 226, ancientPlanks: 227 },
  voidPit: { wallMargin: 3, edgeNoise: 2.5, rimRise: 3, orbFraction: 0.33, orbShell: 2, windows: 9,
    windowRadius: [2.6, 4.2], ruins: { rooms: 11, ledges: 24, arches: 10 }, daisRadius: 3,
    arcs: { interval: [0.15, 0.9], life: 0.22, segments: 14, jitter: 1.6, reach: 1.1, volume: 0.32 },
    swarm: { count: 900, band: [1.25, 2.3], speed: [0.25, 0.7], size: 0.22 } },
  volcano: { height: 82, calderaFraction: 0.2, calderaDepth: 13, lakeBelowRim: 9, profile: 1.35,
    gullyScale: 9, gullyDepth: 3.5, channels: 4, channelWidth: 1.6, channelDepth: 2, islandRadius: 4,
    obsidianRing: 2, ashAbove: 0.55 },
  abyssalSea: { aboveUnderside: 6, shelfFraction: 0.62, ledgeHeight: 9, ledgeJitter: 0.35,
    wallNoise: 3, islandRadius: 4, shoreWidth: 3 },
  greatTree: { trunkRadius: [14, 16], height: 130, flare: 7, flareHeight: 16, taper: 0.4,
    canopyFraction: 0.35, branches: [14, 18], branchStart: 0.42, branchRadius: [4.2, 2.2],
    blobRadius: [7, 11], crownFraction: 0.40, roots: [10, 13], rootRadius: [4.5, 1.5], hangDepth: [14, 30],
    chamberRadius: 6, chamberHeight: 7, ridgeHeight: 2.5 },
  crystalCrater: { depth: 25, rimHeight: 6, rimWidth: 5, meteorRadius: 8, meteorSink: 0.45,
    spires: [13, 18], spireHeight: [10, 20], clusters: [32, 44], centerBias: 1.7, crystalEmission: 11 },
};
export const GORGE_SETTINGS = {
  sourceRadius: 0.49, sourceArcFraction: 0.9, sourceAttempts: 12, sourceAngleStep: 0.09,
  depth: 0.16, downstreamDrop: 0.035, width: 0.115, widthVariation: 0.22,
  bend: 0.16, bendScale: 0.3, widthScale: 0.19,
  rimWidth: 0.012, wallCurve: 0.12, valleyFloorWidth: 1.7, valleyFloorFraction: 0.45,
  constructionMargin: 0.035, lakeCutAllowance: 0.3,
  caveTurn: 2.2, caveInward: 0.12, caveOutward: 1.35, caveBend: 0.025,
  caveDrop: 0.018, caveWidth: 0.1, caveHeight: 0.075,
  caveMinHeight: 6, caveWalkWidth: 3, caveRoofMargin: 4, caveRockMargin: 5,
  caveFloorRise: 1, caveWallCurve: 0.5,
};
export const MOB_SEPARATION = { strength: 0.2,
  approachRadius: 2.5, gridSize: 6 };
// A void or fall death is credited to whoever hit the player within this long before.
export const KILL_CREDIT_TIME = 5;
// Falls up to this many blocks are free; each block further costs 1 HP.
export const FALL_SAFE_DISTANCE = 3;

// Capture the flag. Sizes in blocks, times in seconds.
// Keeps: a KEEP_SIZE x KEEP_SIZE floor and a frame KEEP_HEIGHT blocks tall.
export const KEEP_SIZE = 7;
export const KEEP_HEIGHT = 5;
// Terrain around a keep is flattened this far out so it can be walked into from any side.
export const KEEP_MARGIN = 2;
export const FLAG_GRAB_TIME = 4;
// Seconds a carrier stands on their own pedestal to capture.
export const FLAG_CAPTURE_TIME = 4;
export const FLAG_RETURN_TIME = 120;
// A player is on a flag when their feet are within this horizontal distance of its base.
export const FLAG_TOUCH_RADIUS = 0.8;
export const CARRY_SPEED_SCALE = 0.6;

// Bows. Times in seconds, speeds in blocks/s. Charge runs from the shortest
// draw that shoots (BOW_MIN_DRAW) to a full draw (BOW_FULL_DRAW); arrow speed
// and damage scale linearly across it.
export const BOW_FULL_DRAW = 1;
export const BOW_MIN_DRAW = 0.2;
export const BOW_COOLDOWN = 0.5;
export const BOW_DRAW_SPEED_SCALE = 0.5;
export const EAT_SPEED_SCALE = 0.45;
export const EAT_TIME = 1.5;
export const FOOD_HEAL_TIME = 3;
export const ARROW_SPEED = [15, 50];
export const ARROW_DAMAGE = [1, 5];
// Arrows fall slower than players (GRAVITY) so they arc gently, and lose a
// little speed each tick.
export const ARROW_GRAVITY = 12;
export const ARROW_DRAG = 0.99;
export const ARROW_STICK_TIME = 10;
// An arrow can't hit whoever shot it this soon after leaving the bow.
export const ARROW_SAFE_TIME = 0.2;
export const ARROW_KNOCKBACK = 3;
export const TURRET = { range: 20, damage: 3, cooldown: 1.5, arrowSpeed: 28,
  updateTicks: 5, sightCacheSeconds: 0.25, spatialCell: 8, arcStep: 2,
  headTurnRadiansPerTick: 0.15 };

// Crossbows: hold right click CROSSBOW_LOAD_TIME to load, then click to fire.
// Bolts fly 1.6x a full bow draw with a flatter arc (less gravity).
export const CROSSBOW_LOAD_TIME = 1.2;
export const CROSSBOW_ARROW_SPEED = ARROW_SPEED[1] * 1.6;
export const CROSSBOW_ARROW_GRAVITY = 5;
export const CROSSBOW_ARROW_DAMAGE = ARROW_DAMAGE[1] + 2;

// Rope Bundles hang a column of rope at most this many blocks long.
export const ROPE_LENGTH = 40;

// Grappling hooks: range of the hook (blocks), pull speed (blocks/s) and
// cooldown between shots (seconds).
export const GRAPPLE_RANGE = 30;
export const GRAPPLE_SPEED = 20;
export const GRAPPLE_COOLDOWN = 3;

// Cows: collision box, health, walking speeds (fractions of WALK_SPEED),
// herds (how many per square block of world, and their size), how long a
// herd panics after one of them is hurt, and what they drop.
export const COW_WIDTH = 0.9;
export const COW_HEIGHT = 1.3;
export const COW_HP = 10;
export const COW_WANDER_SPEED = 0.3;
export const COW_FLEE_SPEED = 0.85;
export const COW_HERD_AREA = 20000;
export const COW_HERD_SIZE = [3, 6];
export const COW_PANIC_TIME = 5;
// A player holding a cow's breeding food (wheat) within COW_TEMPT_RANGE
// blocks (and COW_TEMPT_HEIGHT up or down) leads cows: they walk after them
// at COW_TEMPT_SPEED and stop COW_TEMPT_STOP blocks away, facing them.
export const COW_TEMPT_RANGE = 10;
export const COW_TEMPT_HEIGHT = 4;
export const COW_TEMPT_SPEED = 0.5;
export const COW_TEMPT_STOP = 2;
export const COW_DROPS = { leather: [0, 2], beef: [1, 3] };

// Dragons patrol above the island and dive to breathe fire at nearby players.
export const DRAGON_HP = 120;
export const DRAGON_SPEED = 5.5;
export const DRAGON_SIGHT = 45;
export const DRAGON_FIRE_RANGE = 14;
export const DRAGON_FIRE_DAMAGE = 2.5;
export const DRAGON_FIRE_DURATION = 1.2;
export const DRAGON_FIRE_COOLDOWN = 4;
export const DRAGON_FIRE_INTERVAL = 0.3;
export const DRAGON_DROPS = { iron: [2, 5], leather: [2, 4], scales: [2, 4] };
// Physical dragon attacks (armor reduces them; dragonscale's fire immunity
// doesn't stop them).
//   swoop: it rises `rise` blocks with a screech for `windup` seconds, then
//     dives in a straight line at where its target was, at `speed`, hitting
//     anyone within `reach` of its body once (damage, knockback scale).
//     Used instead of breathing on a fire-immune target, or with `chance`
//     otherwise, at most every `cooldown` seconds.
//   melee: on the ground (after a low dive, or when a player walks up to a
//     landed dragon) it stays down for groundSeconds, biting players in
//     front within biteReach and whipping its tail at players behind within
//     tailReach, each after a `windup`, every `cooldown` seconds.
export const DRAGON_SWOOP = { cooldown: 7, windup: 1.2, rise: 7, speed: 16, damage: 6, knockback: 2.2, reach: 2.6,
  chance: 0.35, overshoot: 5, landBelow: 4 };
// While pursuing a player, a dragon smashes the soft blocks its body touches
// (hardness <= maxHardness: wood, leaves, planks, doors, glass...), at most
// perTick a tick, and flies down through them toward its target. Natural
// ground (grass, dirt, sand...), containers, barrels and drawbridge decks are
// never smashed (server/dragon.js dragonSmashable). Patrolling or flying
// home it smashes nothing.
export const DRAGON_SMASH = { maxHardness: 1, perTick: 16 };
export const DRAGON_MELEE = { biteReach: 3.6, tailReach: 4.4, windup: 0.55, biteDamage: 4, tailDamage: 3,
  biteKnockback: 0.8, tailKnockback: 1.6, cooldown: 1.6, groundSeconds: 4, engage: 7 };
// How far past its island a leashed dragon roams unless chasing: team
// islands, the central island and roosts (measured from the island's edge).
export const DRAGON_LEASH = { team: 15, center: 20, roost: 20 };

// Provocation: any damage from a player makes a Crawler, Void Eel or dragon
// chase that player, ignoring its aggro range and leash, until the player
// dies or it has lost sight of them this long (seconds).
export const PROVOKE_FORGET_TIME = 10;

// Crawlers: spider-like mobs in dungeons, underside ruins and dark caverns.
// Speeds in blocks/s, ranges in blocks, times in seconds.
export const CRAWLER_WIDTH = 0.9;
export const CRAWLER_HEIGHT = 0.6;
export const CRAWLER_HP = 12;
export const CRAWLER_DAMAGE = 3;
export const CRAWLER_ATTACK_COOLDOWN = 1;
export const CRAWLER_SPEED = 4.8;
export const CRAWLER_CLIMB_SPEED = 3;
// Bite reach, from the edge of its box to the edge of the target's.
export const CRAWLER_REACH = 0.6;
export const CRAWLER_AGGRO_RANGE = 12;
export const CRAWLER_GIVE_UP_RANGE = 24;
// Idle crawlers wander this far from where they spawned.
export const CRAWLER_WANDER_RADIUS = 5;
export const CRAWLER_DROPS = { silk: [0, 2] };

// Void Eels roam the open deep band, rising after players above exposed void.
export const EEL_HP = 30;
export const EEL_DAMAGE = 4;
export const EEL_ATTACK_COOLDOWN = 1.2;
export const EEL_SPEED = 5;
export const EEL_CHASE_SPEED = 10;
export const EEL_LUNGE_SPEED = 20;
export const EEL_LUNGE_WINDUP = 1;
export const EEL_LUNGE_DURATION = 0.45;
export const EEL_TURN_RATE = 0.2;
export const EEL_GLIDE_BREAK = 1.5;
export const EEL_DETECT_RADIUS = 32;
export const EEL_DETECT_HEIGHT = 180;
export const EEL_NIGHT_DETECT_SCALE = 1.3;
export const EEL_NIGHT_RISE_SCALE = 1.3;
export const EEL_FORGET_TIME = 10;
export const EEL_WANDER_RADIUS = 65;
export const EEL_DROPS = [1, 2];
// Bite reach from the head's center to the target's box.
export const EEL_REACH = 1.2;
export const EEL_LOSE_RANGE = 40;
// A player within this many blocks of an island's edge is exposed to eels.
export const EEL_EDGE_REACH = 2;
// Wandering: every EEL_LURK_TIME seconds an eel picks a spot EEL_LURK_DEPTH
// blocks under the lowest block of a column within EEL_PLAY_MARGIN of the
// central/team islands, away from the elemental islands. The column is picked
// by island (EEL_LURK_WEIGHTS): near the edge of a team island (between
// `edge` of its radius and just past it), anywhere under a small island, or
// now and then under the central island's edge, so they don't all crowd
// under the huge central island.
export const EEL_LURK_TIME = [12, 30];
export const EEL_LURK_WEIGHTS = { team: 5, tiny: 4, center: 1, edge: 0.7 };
export const EEL_LURK_DEPTH = [3, 9];
export const EEL_PLAY_MARGIN = 20;
export const RIFT_ORB = { durationSeconds: 10, maxStack: 4, throwSpeed: 13,
  gravity: 20, radius: 0.18, launchLift: 0.35, launchForward: 0.7 };

// Day/night: one full cycle in seconds (half day, half night). Time of day is
// a fraction of the cycle: 0 sunrise, 0.25 noon, 0.5 sunset, 0.75 midnight.
// Matches start at DAY_START, in the morning.
export const DAY_LENGTH = 12 * 60;
export const DAY_START = 0.04;

// Furnace: seconds to smelt one item.
export const SMELT_TIME = 5;
// Ore and bronze progression. Keep assigned ids stable across worlds.
export const METALS = {
  blockIds: { copperOre: 122, tinOre: 123, alloyFurnace: [124, 125, 126, 127] },
  itemIds: { copperIngot: 311, tinIngot: 312, bronzeIngot: 313, bronzeHammer: 314, bronzeArmor: 315,
    bronzeSword: 319 },
  ore: { team: { copper: 0.35, tin: 0.04, iron: 0 }, tiny: { copper: 0.1, tin: 0.35, iron: 0.15 },
    center: { copper: 0.15, tin: 0.15, iron: 0.55 } },
  hardness: { copperOre: 3, tinOre: 3, ironOre: 4, ironTierBlocks: 5 },
  hammer: { bronzeStrength: 4, bronzeSpeed: 1.75, ironStrength: 5 },
  bronzeSwordDamage: 5,
  bronzeArmorPoints: 5,
  alloy: { copper: 3, tin: 1, output: 4, seconds: 5 },
  crafting: { alloyFurnaceCopper: 4, bronzeHammerIngots: 3, bronzeHammerWood: 2,
    bronzeArmorIngots: 10, bronzeSwordIngots: 2, bronzeSwordWood: 1, bucketCopper: 1 },
};
export const ORE_SETTINGS = METALS.ore;
export const QUARRY_SURFACE = { countsByUnderground: { 2: 1, 3: 2, 4: 3 },
  seedSalt: 0x20df6a71,
  minKeepDistance: 10, minSpacing: 6, placementFraction: 0.82, attempts: 2400,
  maxSlope: 2, headroom: 4 };
export const FLUID = {
  blockIds: { pipe: 128, tank: 129, pump: [130, 131, 132, 133], boiler: 134, crusher: 135 },
  blocks: { hardness: 3, pipeBreakTime: 0.8, tankBreakTime: 1.2,
    pumpBreakTime: 1.2, boilerBreakTime: 1.5, crusherBreakTime: 1.5 },
  itemIds: { ironDust: 316, copperDust: 317, tinDust: 318 },
  craft: { pipeBronze: 1, pipeCount: 4, machineCount: 1, tankBronze: 4, tankGlass: 4,
    pumpBronze: 3, pumpPipes: 1, boilerFurnaces: 1, boilerBronze: 4,
    crusherBronze: 4, crusherStone: 2, crusherPipes: 1 },
  pipeCapacity: 50, tankCapacity: 4000, transferPerSecond: 50,
  pumpPerSecond: 50, boilerPerSecond: 10, crusherPerSecond: 5,
  boilerWaterBuffer: 50, boilerSteamBuffer: 50,
  // The crusher keeps its own small steam store, filled from its pipes at up
  // to crusherFillPerSecond and spent as it crushes.
  crusherSteamBuffer: 20, crusherFillPerSecond: 10,
  boilerFuelSeconds: { charcoal: 40, wood: 10 },
  crusherSeconds: 2, crusherOreDust: 2, crusherStoneOutput: 1, networkSendTicks: 4,
  epsilon: 1e-7,
  faceNone: 0, faceInput: 1, faceOutput: 2,
};
// Volcanic/frozen island generation and environmental rules. IDs follow the
// fluid machinery range; historical and reserved IDs remain untouched.
export const ELEMENTAL = {
  enabled: true, rollPerSeed: false, rollChance: 0.5,
  blockIds: { lava: 136, lavaFlow1: 137, lavaFlow3: 139, basalt: 140,
    ash: 141, magma: 142, snow: 143, packedIce: 144, ice: 145, cobble: 146,
    basaltBricks: 147, chiseledBasalt: 148, firePortal: 149, obsidian: 150 },
  itemIds: { lavaBucket: 320, ancientFireMonkeyEgg: 321, dragonCrown: 322, dragonHeart: 323, ancientIceMonkeyEgg: 343 },
  blocks: { basaltHardness:3, ashBreakTime:0.5, magmaHardness:3,
    snowBreakTime:0.5, packedIceHardness:2, iceHardness:1,
    cobbleHardness:2, rockBreakTime:1.5, iceBreakTime:0.7 },
  colors: { lava:0xff6322, basalt:0x36383c, ash:0x77716e,
    magma:0xb44920, snow:0xe5f3f7, packedIce:0x90c6e6,
    ice:0xa6d9f1, cobble:0x747478 },
  radius: { small: 50, medium: 60, large: 70 },
  angleSalt: 0x6f273ab1, terrainSalt: 0x4b5e1a27,
  separation: 16, surfaceBelowCenter: 64,
  // Outline: radius * (1 +- edgeJitter), waving over edgeScale blocks. The
  // surface drops by up to rimDrop toward the edge, from rimStart of the
  // radius out; the fire island eases into its flat temple site over
  // templeBlend blocks.
  depth: 22, rimDepth: 3, edgeJitter: 0.07, edgeScale: 24, rimStart: 0.6, rimDrop: 3,
  templeSize: 21, templeFlatY: 0, templeBlend: 5,
  // Ice: rolling snowfields (height over scale blocks, plus drifts) with
  // packed-ice patches where the patch noise is above patchAbove.
  iceTerrain: { scale: 26, height: 2.2, driftScale: 9, driftHeight: 0.8, patchScale: 11, patchAbove: 0.45 },
  // Fire: ridged noise (ridge 0..1, peaking along ridges) for jagged but
  // continuous rock: height (ridge^2 - ridgeBase) * ridgeHeight plus rough
  // detail; basalt where ridge > basaltAbove, ash below it, magma along thin
  // cracks (crackWidth) in the low ground (ridge < crackBelow).
  fireTerrain: { ridgeScale: 15, ridgeHeight: 7, ridgeBase: 0.4, roughScale: 5, roughHeight: 1.2,
    basaltAbove: 0.72, crackScale: 8, crackWidth: 0.07, crackBelow: 0.6 },
  ashDepth: 3,
  spireCount: 44, spireHeight: [3, 11],
  spireDistance: [0.52, 0.82], poolDistance: [0.7, 0.86],
  lavaPools: 18, lavaPoolRadius: [2, 5], lavaFalls: 8,
  oreChance: 0.08, copperFraction: 0.55,
  lakeRadius: 14, lakeDepth: 3, lakeOffset: 0.5, glacierRadius: 20, glacierHeight: 22,
  glacierOffset: -0.25,
  cavityRadius: 5, cavityHeight: 5,
  waterFreezeSeconds: 5,
  lavaFlowDistance: 3, lavaTickPeriod: 9, lavaTickBudget: 240,
  lavaDamagePerSecond: 4, magmaDamagePerSecond: 1, dragonscaleLavaFactor: 0.5,
  lavaEmission: 15, magmaEmission: 8,
  furnaceLavaItems: 100, boilerLavaSeconds: 500,
  iceMomentum: 0.96, normalMomentum: 0,
};
export const FIRE_TEMPLE = {
  portalGated: false, brickHardness: 5, brickBreakTime: 3,
  portalEmission: 13, brazierEmission: 12, obsidianHardness: 5,
  hallHalfWidth: 7, hallFront: -10, hallBack: 10, wallHeight: 6,
  sanctumFront: 2, sanctumBack: 9, stairCount: 3,
  portalWidth: 5, portalHeight: 7, portalZ: 13,
  throneZ: 6, pillarOffset: 5, pillarZ: [-6, -2, 2, 6],
  lavaChannelOffset: 5, entranceZ: -12,
  // The front doorway (entranceWidth x entranceHeight, framed by chiseled
  // columns and a lintel), the doorway through the back wall behind the
  // throne (backDoorWidth x backDoorHeight) to the portal room, and a
  // stepped roof roofSteps layers high over the hall and the portal room,
  // with a magma lamp in the ceiling every lampSpacing blocks.
  entranceWidth: 5, entranceHeight: 5, backDoorWidth: 3, backDoorHeight: 4, roofSteps: 4, lampSpacing: 4,
  teleportCooldownSeconds: 1.5,
};
export const DRAGON_ARENA = {
  gap: 256, regionHalfWidth: 96, regionHalfDepth: 96,
  floorY: 36, lakeRadius: 72, lavaDepth: 4, mainRadius: 20,
  edgePlatformCount: 6, edgePlatformRadius: 4, edgePlatformDistance: 37,
  pillarCount: 6, pillarDistance: 14, pillarHeight: 8,
  perchDistance: 55, perchRadius: 9, perchHeight: 10,
  spawnOffset: -15, exitOffset: -18, exitHeight: 7,
  lavaKillDepth: 1.5, skyColor: 0x190809, fogColor: 0x502015,
  hazeColor: 0x8f3920, ambientColor: 0xffaa76, ambientIntensity: 0.45,
  sunColor: 0xff6b38, sunIntensity: 0.55, fogScale: 0.52,
  ashCount: 180, ashRadius: 65, ashHeight: 28,
  horizonFormations: 16, horizonRadius: 83, horizonHeight: [16, 35],
  rumbleGain: 0.3, portalRange: 24, portalGain: 0.18,
};
export const DRAGON_LORD = {
  baseHp: 400, hpPerExtraPlayer: 150, wakeDistance: 20,
  groundPhaseEnd: 0.7, airPhaseEnd: 0.4, collapseThreshold: 0.1,
  bodyHalfWidth: 3.2, bodyHeight: 7.5, groundSpeed: 2.4, bodyPush: 7,
  swipeWindup: 0.8, swipeRange: 8, swipeHalfAngle: 0.75, swipeDamage: 5,
  tailWindup: 1, tailRange: 10, tailDamage: 4, jumpHeight: 1.4,
  stompWindup: 1.2, shockwaveSpeed: 10, shockwaveMaxRadius: 17,
  shockwaveWidth: 1.1, stompDamage: 5, stunSeconds: 2,
  enragedWindupScale: 0.7, attackPause: 1.1,
  fireballSpeed: 12, fireballRadius: 0.55, fireballBlastRadius: 2.5,
  fireballDamage: 3, reflectedDamage: 35, aimedCount: 3,
  // Reflecting: extra reach around a ball, and how many past ticks of its
  // flight count (the swinger saw it slightly in the past).
  reflectGrace: 0.8, reflectHistoryTicks: 6,
  aimedInterval: 0.5, fanCount: 6, fanSpread: 0.55,
  rainCount: 5, rainWarning: 1.5, rainHeight: 15,
  volleysBeforeDive: 3, diveWarning: 1.5, diveSeconds: 1.1,
  diveDamage: 6, diveWidth: 3, landingSeconds: 6,
  pillarHits: 3, pillarRadius: 1.8,
  breathWindup: 1, breathSeconds: 3, breathRange: 19,
  breathHalfAngle: 0.42, breathArc: 1.5, breathDamage: 2,
  breathHitInterval: 0.6, lavaCycle: 20, lavaWarning: 2,
  lavaDuration: 8, lavaRingInner: 16, lavaRingOuter: 20,
  collapseSeconds: 5, deathSeconds: 4,
  scalesDrop: [8, 12], snapshotTicks: 2,
  musicFade: 1.5, musicGain: 0.75, victoryGain: 0.9,
  roarRange: 45, roarGain: 1,
};
export const WORLDGEN_RETRY = { attempts: 8, salt: 0x4f9a2c71 };
export const GLASS_SETTINGS = { opacity: 0.14, edgeWidth: 0.035 };
export const MONKEY_WORK = {
  wildColor: 0x756044,
  maxRadius: 24, defaultRadius: 16, maxVertical: 3, maxSites: 16, maxFilter: 128,
  maxTargets: 8, maxBlocks: 64, maxQuarryDepth: 64, maxQuarryRadius: 12, maxQuarryCells: 16384,
  maxFarmWidth: 48,
  // Tamed monkeys can be hurt (not by their own team); armor in their armor
  // slot reduces damage like a player's.
  hp: 20,
  // Reach (blocks, body center to block center) for breaking and harvesting;
  // climbs up or down walls of at most climbHeight, at climbSpeed blocks/s.
  reach: 4.5, climbHeight: 16, climbSpeed: 3, idleRecheckTicks: 40,
  // It works from as close as it can stand: within workReach (blocks,
  // body center to block center, sideways) of what it uses, unless the
  // closest spot it can get to is farther (still within reach).
  workReach: 2.2,
  // A target it failed to get to (no path, stuck, out of reach) waits
  // failBackoff[0] seconds before it tries again, doubling each time up to
  // failBackoff[1]; a block changing nearby lets it try again at once.
  failBackoff: [30, 300],
  // Arm swing (ticks) for using things: chests, planting, picking up.
  gestureTicks: 6,
  // A standing spot it couldn't path to is skipped this long; a quarry with
  // nothing to dig looks again after quarryWrapTicks (one of at most
  // quickQuarryCells cells every think); farmers rescan every farmScanTicks.
  badSpotTicks: 200, quarryWrapTicks: 200, quickQuarryCells: 64, farmScanTicks: 100,
  // Quarry monkeys share their areas in lots: world-aligned size x size
  // squares across the dig face, one block deep (Single blocks: a lot per
  // block). A monkey claims a lot (only the cells its tool can break) for
  // leaseTicks, renewed while it digs there. It picks the lot with the
  // lowest score: walking distance (height counted climbWeight times), plus
  // layerWeight per layer, plus up to claimPenalty for each other monkey's
  // claim within claimRange, less onlyMineBonus if the lot holds blocks only
  // its tool can break, less lastLotBonus for its own last lot. It never
  // digs a block with another monkey on it or below it within safeBelow.
  quarryLot: { size: 4, leaseTicks: 200, climbWeight: 2, layerWeight: 8, claimPenalty: 8, claimRange: 6,
    onlyMineBonus: 10, lastLotBonus: 3, safeBelow: 8 },
  // Farmers keep this many seeds per crop for replanting, lumberjacks this
  // many saplings; with Seeds/Saplings: Discard the rest is deleted.
  // Lumberjacks chop connected wood up to treeRadius from the trunk
  // (maxTreeBlocks at most) and gather saplings within saplingReach of a site.
  seedReserve: 16, saplingReserve: 2, saplingReach: 5, treeRadius: 8, maxTreeBlocks: 600,
  // Courier and collector destinations can each list up to this many items
  // they take (an empty list takes anything).
  destFilterSize: 3,
  // Fisherman: bait it fetches at a time, and catches it carries before delivering.
  fishermanBait: 16, fishermanReturnAt: 1,
  box: { halfW: 0.4, height: 1.4 }, speed: 0.75, capacity: 16, inventorySize: 9,
  thinkTicks: 10, pathNodes: 2500, pathsPerTick: 4, stuckTicks: 40,
  chopTicks: 60, chopBlocksPerThink: 12, maxTreeHeight: 64, configureReach: 32,
  spawnArea: 2200, minSpawns: 1, maxSpawns: 6, spawnAttempts: 160,
  tinyIslandChance: 0.1, tinyIslandCount: [1, 2],
  sessionTicks: 1200, simonStepTicks: 16, simonLength: 5,
  cardPairs: 6, cardRevealTicks: 16, cupSwaps: 6, cupSwapTicks: 14,
};

// Reusable worldgen structure engine. Distances are in blocks; budgets are
// total cut + fill volume, not a world-size multiplier.
export const STRUCTURE_GEN = {
  keepOutMargin: 3, reservationMargin: 4, puddleCells: 24, grassClearance: 4, treeClearance: 10,
  siteStride: 4, siteRadius: 24, siteLimit: 320,
  score: { slope: 4, relief: 0.35, lowland: 28, water: 30, keepOut: 100, edge: -0.5 },
  maxDepth: 32, maxPieces: 160, retries: 16, connectorStep: 1,
  outlineGrid: 4, outlineGap: 8, compoundCorners: 24, outerCorners: 48,
  density: { width: 24, height: 16, stride: 4, maxFill: 0.34 },
};
export const GOBLIN_GEN = {
  seedSalt: 0x41c6ce57, surfaceSiteSalt: 0x2f6e35b9, siteClearanceFraction: 0.36,
  scale: { surfaceBase: 54, surfacePerRadius: 0.35, surfaceDepthBase: 5,
    surfaceDepthPerRadius: 0.025, buildingsBase: 5, buildingsPerRadius: 0.018,
    depthBase: 52, depthPerRadius: 0.08, roomsBase: 12, roomsPerRadius: 0.04,
    wallMarginBase: 3, wallMarginPerRadius: 0.008 },
  minDepth: 42, midFraction: 0.45, kingDrop: 8, rockMargin: 3,
  routeMultiple: 2.5, routeRooms: 8, layoutAttempts: 40, walkChoices: 24,
  roomWidth: 9, roomHeight: 4, totemWidth: 11, totemHeight: 5,
  corridorWidth: 3, corridorLength: [7, 17], passageHeight: 2,
  torchSpacing: 6,
  descentInterval: 2, branchCountFraction: 0.3, minBranches: 2,
  cliffBias: 2, protrusionLength: 7, buttressDepth: 6, windowHeight: 2,
  uniqueRooms: ['barracks', 'storeroom', 'mushroomFarm', 'forge', 'shrine',
    'prison', 'trophyHall', 'treasureVault'],
  commonRooms: ['guardroom', 'messHall', 'quarters', 'junction'],
  buildingWidth: 9, buildingHeight: 4, buildingVariants: 3, variantLengthStep: 2,
  roofRise: 3, pathLength: 7, pathWidth: 3,
  weights: { bridge: 1, path: 3, building: 3, tower: 2 },
  floorPatternPeriod: 3, goblinJumpHeight: 1.5,
  surfaceStep: 3, earthwork: 600, pathEarthwork: 300, castleEarthwork: 2400,
  castleWidth: 21, castleWallHeight: 6, castleTowerHeight: 10,
  castleTowerWidth: 5, castleGalleryHeight: 4,
  compoundGroup: [2, 4], compoundDistance: 30, compoundFraction: 0.8,
  innerMargin: 3, ladderSafetyMargin: 1, wallHeight: 4, gateClearance: 3,
  gatehouseDepth: 3, gatehouseHeight: 5, gatehousePostWidth: 1,
  roadLength: 12, postSpacing: 16, postWidth: 3, towerHeight: 8,
  brickBreakTime: 4, // bricks themselves are unbreakable (shared/blocks.js)
  loot: { shallow: 'houseCentral', middle: 'caveCentral', deep: 'dungeonCentral', best: 'roost' },
  map: { overviewStep: 4, margin: 4 },
};
export const FORTRESS_TRAP = { cooldown: 2, speed: 24, damage: 2,
  poisonSeconds: 6, poisonInterval: 1, poisonDamage: 1, triggerHeight: 2 };
export const MOB_NAVIGATION = { repathTicks: 20, maxNodes: 600, maxDrop: 3,
  waypointReach: 0.3, targetVerticalRange: 64 };
export const BLOCK_TEXTURE = { tileSize: 64, tileStride: 128, atlasColumns: 4 };

// Baked voxel illumination. Runtime edits are bounded by maxLevel.
export const LIGHTING = {
  maxLevel: ELEMENTAL.lavaEmission, torchEmission: 12, openAirLoss: 2, voidLevel: 5, voidAirLoss: 3,
  voidTint: [0.65, 0.77, 1], voidDay: 0.3, voidNight: 0.045, ambientFloor: 0.008, nightSky: 0.035, daySky: 1,
  // Extra night light under fully open sky only: scaled by skylight^4, so
  // forest shade and caves stay as dark as before.
  nightOpenSky: 0.03,
  faceShades: [0.8, 0.8, 0.55, 1, 0.7, 0.7],
  // Sky light lost per block of these it passes down through (a block def's
  // skyFilter): deep water goes dark; the Great Tree's leaves shade, not black out.
  skyFilter: { water: 0.18, giantLeaves: 0.5 },
  blockStrength: 1.25, blockTint: [1, 0.72, 0.4],
  // Corner brightness by how many of a vertex's three neighbours are solid.
  ao: [1, 0.78, 0.64, 0.52],
  // Finished chunk meshes installed per frame (and no more than buildBudgetMs
  // of work) and combined lighting/mesh jobs in flight per worker.
  buildsPerFrame: 12, buildBudgetMs: 4, unloadMargin: 32, meshWorkerBatch: 5,
  // Workers leave two logical cores for the browser and renderer.
  workers: 4,
  entitySmoothSeconds: 0.16, entityUpShade: 1, entityDownShade: 0.75,
  entityPlayerSample: 0.9, entityCrouchSampleScale: 0.85, entityTallThreshold: 2, entityHeadFraction: 0.8,
  entityItemSample: 0.125,
  torchCraftCount: 4, torchCraftPlanks: 1,
  torch: { width: 0.12, height: 0.65, headHeight: 0.18, wallOffset: 0.06, wallHeight: 0.22, wallLean: 0.48 },
};

// Maximum nonzero spread and its streamed chunk halo. Meshing samples the
// neighbouring light buffers as well as the light buffer of its own chunk.
export const OPEN_AIR_REACH = Math.max(
  Math.ceil(LIGHTING.maxLevel / LIGHTING.openAirLoss) - 1,
  Math.ceil(LIGHTING.voidLevel / LIGHTING.voidAirLoss) - 1,
);
export const LIGHT_CHUNK_REACH = Math.ceil(Math.max(LIGHTING.maxLevel - 1, OPEN_AIR_REACH) / CHUNK_SIZE);
export const MESH_COLUMN_REACH = LIGHT_CHUNK_REACH + 1;

export const SKY_SETTINGS = {
  dayColor: 0x9fd4ff, nightColor: 0x02040a, dawnColor: 0xcdd5ed, duskColor: 0xe9aa68,
  sunColor: 0xffedc9, moonColor: 0xa6a5e7, nightAmbient: 0x666b9c, dayZenith: 0x5d9fe8, nightZenith: 0x010207,
  ambientDay: 1.1, ambientNight: 0.04, sunDay: 1.5, sunNight: 0.012,
  nightFog: 0.6, fogStart: 0.55, distance: 300, stars: 4600, starSize: 0.8,
  tilt: 0.35, daylightRange: [-0.18, 0.2], glowRange: 0.32, glowStrength: 0.75,
  starFade: 1.2, starOpacity: 0.7, starRotation: 0.12,
  sunRadius: 18, moonRadius: 11, sunGlow: 4, moonGlow: 3, discDistance: 0.9,
  farScale: 0.85, sunHorizon: -0.15, moonHorizon: 0.15,
  cloudNightTint: 0.06, cloudGlowTint: 0.32, seed: 0x4172ce,
};
export const CLOUD_SEA = {
  textureSize: 512, overhang: 600, tileSpan: 320, belowLowest: 22,
  layers: [[0, 0.8, 0.35, 110], [-6, 0.65, 0.55, 90], [-13, 0.5, 0.7, 70]],
  radius: [18, 56], blobOpacity: 0.85, diagonalDrift: 0.23,
  // Overhead cover, stacked: Low shows the first, Medium two, High+ all.
  // tileScale stretches a layer's puffs (bigger, slower-looking higher up).
  overhead: [
    { height: 32, opacity: 0.6, drift: 0.24, blobs: 24, tileScale: 1 },
    { height: 58, opacity: 0.5, drift: 0.17, blobs: 20, tileScale: 1.6 },
    { height: 95, opacity: 0.42, drift: 0.11, blobs: 16, tileScale: 2.4 },
  ],
  overheadByLevel: [1, 2, 3, 3],
};

export const RENDER_SETTINGS = { maxPixelRatio: 1.5 };

export const GENERATION_PROGRESS = { terrain: [0, 35], caves: [35, 50], ores: [50, 62],
  structures: [62, 74], village: [74, 88], fortress: [88, 99], complete: [100, 100] };
export const LOBBY_MEDIA = {
  image: '/img/lobby.png', music: '/audio/lobby.ogg', musicVolume: 0.35, fadeSeconds: 2,
  volumeStep: 0.01, fadeTickHz: 30, audioSampleRate: 44100, audioQuality: 4, audioLoudness: -20, audioTruePeak: -2, audioRange: 7,
  serverProgressWeight: 0.45, localProgressWeight: 0.45, meshProgressWeight: 0.1,
};
export const LOBBY_CAPTURE = { seed: 1, teamCount: 2, worldSize: 'large', core: 'greatTree', dayTime: 0.478,
  width: 1920, height: 1080, cameraOutward: 1.65, cameraOrbit: 0.08, cameraHeight: 145,
  targetHeight: 17, targetSide: 0, fov: 43, timeoutMs: 180000 };

// Audio distances are world blocks; all intervals are seconds.
export const AUDIO = {
  volumes: { master: 0.8, music: 0.35, ambience: 0.5, effects: 0.7, voice: 0.9 },
  maxVoices: 24, effectsRange: 30, playerRange: 24, cowRange: 32, dragonRange: 110,
  nightStart: 0.52, nightEnd: 0.98,
  ambienceInterval: 0.5, ambienceFade: 2, windHeight: 80, windBase: 0.045,
  windGain: 0.16, birdsGain: 0.13, cricketsGain: 0.11, fortressGain: 0.5,
  ambienceBursts: { birds: { play: [5, 11], silence: [20, 45], fade: 2.5 } },
  waterRange: 20, waterfallRange: 38, waterGain: 0.22, waterfallGain: 0.45,
  waterScanRadius: 18, waterScanStride: 3, waterScanHeight: 5, waterfallDrop: 3,
  footsteps: { walkInterval: 0.39, sprintInterval: 0.27, gain: 0.23, sprintGain: 0.3, minSpeed: 0.7 },
  blockGain: { hit: 0.12, break: 0.34, place: 0.22 },
  splashGain: 0.4, landingGain: 0.32, landingSpeed: 8,
  mobCallDelay: [8, 20], cowGain: 0.38, dragonGain: 0.65, wingGain: 0.16,
  wingInterval: 0.8, mobHurtGain: 0.5, mobDeathGain: 0.65,
  pitchVariation: 0.07, decodeConcurrency: 3,
  sampleRate: 44100, quality: 4, loudness: { ambience: -26, effects: -20 },
  truePeak: -2, codecPeakHeadroom: 1.5, loudnessRange: 7, loopCrossfade: 0.5,
  // Ancient Monkeys: falloff range, gains, idle call spacing while sitting and
  // the chance a stand-up chest beat ends in a roar. Thunder from the storm cloud.
  monkeyRange: 45, monkeyGain: 0.6, monkeyBeatGain: 0.7, monkeyRoarGain: 0.8,
  monkeyCallDelay: [9, 22], monkeyRoarChance: 0.35, monkeyRate: 1,
  thunderRange: 120, thunderGain: 0.55,
};

// Reproducible browser review and software-GPU timings.
export const LOOK_CAPTURE = { seed: 1, teamCount: 2, worldSize: 'small', viewDistance: 112, overviewDistance: 360,
  width: 960, height: 600, dayTime: 0.3, nightTime: 0.8, timeoutMs: 240000,
  ancientCanopyHeight: 40, forestStride: 4, forestRadius: 12, canopyHeight: 12, forestOffset: 8, eyeHeight: 2,
  aboveHeight: 1.4, aboveOffset: 0.35, sideDistance: 1.4, sideHeight: 12, belowDepth: 75,
  targetDepth: 20, sampleFrames: 60, warmFrames: 12 };

// Continuous terrain/profile controls; no named world-size branches.
export const ISLAND_SHAPE = {
  warpScale: 120, warpAmplitude: 23, warpOffset: 317,
  lobeScale: 0.3, lobeAmplitude: 0.17, lobeFloor: 0.1,
  tinyDepth: 0.6, tinyRim: 3, rimDepth: 12, depthScale: 0.28,
  taperPower: 6, taperCurve: 0.6, centerRimFraction: 0.55,
  shellWidth: 5, sheerDepth: 7, sideTaper: 0.025,
  sideNoiseScale: 24, sideNoiseAmplitude: 0.16, ledgeScale: 9,
  ledgeThreshold: 0.65, ledgeAmplitude: 0.25,
};
export const WORLD_LOOK = { grass: 0x405f35, leaves: 0x344e32 };
export const VEGETATION = {
  seedSalt: 0x471dc963, clusterScale: 19, clusterThreshold: -0.25,
  density: { forest: 0.2, plains: 0.13, mountains: 0.035 },
  shadeHeight: 10, glowChance: 0.035, flowerChance: 0.25, bushChance: 0.1,
  forestMushroomChance: 0.25, mushroomGlowChance: 0.05,
  surfaceClearance: 2, structureMargin: 1, keepMargin: 6,
  hangClusterScale: 13, hangClusterThreshold: 0.25, hangChance: 0.18,
  undersideBand: 0.7, cliffBand: 0.35, hangLength: [2, 9],
  woodyChance: 0.4, darkRootChance: 0.35, budChance: 0.06,
  emission: { flower: 2, moss: 1, mushroom: 2, buds: 1 },
  maxDistance: 80, fadeDistance: 64, alphaTest: 0.45,
  hangingWidth: 0.45, sway: 0.06, hangingSway: 0.025, windSpeed: 1.3, windScale: 0.22,
  heights: { tuft: 0.65, fern: 0.8, flower: 0.7, bush: 0.8, mushroom: 0.55, moss: 0.25, hanging: 1 },
  atlasTile: 64, atlasStride: 128, atlasColumns: 4,
};

// NPCs (Wise Monkeys, Ancient Monkeys). Distances in blocks, times in seconds.
// Boxes are feet-anchored like players (half width, height) and used for
// punching and talking. Ancient Monkeys alternate sitting with a short stand,
// chest beat and stroll inside walkRadius of their seat.
export const NPC = {
  talkReach: 6, talkCooldown: 1.2, lookRange: 14, lookLimit: 1.1, lookStep: 0.05,
  wiseMonkey: { box: { halfW: 0.95, height: 2.4 } },
  ancientMonkey: { box: { halfW: 1.5, height: 3.6 }, sitTime: [25, 60], standTime: 2.8,
    lookTime: [1.8, 3.5], walkSteps: [1, 3], walkRadius: 3.5, walkSpeed: 1.2, arriveDistance: 0.25,
    groundSearch: 3 },
};

// Spoken dialogue: subtitle timing, and per-voice speech synthesis settings (pitch and rate as
// the Web Speech API takes them; 1 is normal).
export const DIALOGUE = {
  subtitleBase: 2, subtitlePerChar: 0.065, subtitleMin: 2.5,
  subtitleMax: 9, subtitleFade: 0.7, soundSubtitle: 2.8,
  voices: { wiseMonkey: { pitch: 0.4, rate: 0.72 } },
};

// Wise Monkey shrines on team islands (npcSites.js): the square footprint's
// half width, roof height, clearance from the keep, how far out on the island
// (fraction of its radius) and how uneven the ground may be.
export const SHRINE_GEN = {
  seedSalt: 0x5a7e1b3d, half: 3, roofHeight: 6, keepDistance: 20, maxRadius: 0.7,
  maxVariance: 2, attempts: 400, margin: 3,
};

// The storm cloud off the highland edge of the central island (npcSites.js).
// Radii in blocks; edgeOffset is how far past the island edge its center sits,
// as a fraction of its horizontal radius. clearance is its floor's height
// above the highest terrain nearby. Flashes and thunder are client effects.
export const STORM_CLOUD = {
  seedSalt: 0x3c6ef372, radius: [11, 14], height: [7, 8], shell: 2, floorDrop: 2,
  puffs: [9, 13], puffRadius: [3, 5.5], gaps: [3, 4], gapRadius: 2.3,
  edgeOffset: 0.85, angleJitter: 0.35, attempts: 16, clearance: 24, sampleRadius: 40, topMargin: 3,
  flashInterval: [3, 11], flashPulses: [1, 3], flashOpacity: 0.55, flashSize: 14,
  thunderInterval: [10, 26], thunderDelay: [0.4, 2.5],
};

// ---- Commerce, automation and defense update ----

// New block and item ids. Never renumber or reuse.
export const COMMERCE_IDS = {
  blocks: { reinforcedWall: 160, merchantDepot: 161, shrineBricks: 162 },
  items: { goldCoin: 330, spyglass: 331 },
};

// Reinforced walls: 1 iron ingot + 10 stone bricks make 10. Stone bricks need
// an iron hammer (hardness 5) and take 1.5 s by hand speed; reinforced walls
// need the same hammer and take four times as long. blastArmor multiplies how
// hard an explosion has to hit them (stone bricks too); see EXPLOSIVES.
export const REINFORCED_WALL = { hardness: 5, breakTime: 6, blastArmor: 6, craftCount: 10,
  craftBricks: 10, craftIron: 1, stoneBrickBlastArmor: 3 };

// Spyglass: hold right click to look through it. fov is the zoomed field of
// view (degrees), viewScale how much farther fog and the far plane reach,
// nametagRange how far an observed player's name can be read, and
// nametagCone (radians) how close to the crosshair they must be.
export const SPYGLASS = { fov: 18, viewScale: 1.6, nametagRange: 260, nametagCone: 0.06, craftBronze: 2, craftGlass: 1 };

// Guard and lookout monkeys, babies and bows. Ranges in blocks.
//   guard: detection range around itself, how far from its patrol route it
//     may chase (pursuit), melee reach, and bow range and draw time.
//   lookout: detection range without and with a spyglass, and how long
//     before the same target is reported again.
//   baby: seconds to grow up; babies are smaller and can't work or fight.
export const MONKEY_DUTY = {
  maxWaypoints: 8, waypointColor: 0x30d158, postColor: 0x64d2ff,
  guard: { range: 14, pursuit: 18, meleeReach: 2.4, bowRange: 22, bowDrawSeconds: 1.2,
    arrowSpeed: 24, arrowDamage: 4, patrolPause: 2, arriveDistance: 1.5, retargetTicks: 10 },
  lookout: { range: 40, spyglassRange: 80, cooldownSeconds: 30, scanTicks: 10 },
  baby: { growSeconds: 300, scale: 0.6 },
  // Wild monkeys in the central island's big trees: 0 to max per world (on
  // trunks at least minHeight tall), so team and tiny islands stay the main source.
  centralTrees: { max: 3, minHeight: 9 },
};

// The Sky Merchant: daily visits by airship to each team's Merchant Depot.
// Times are fractions of the day (0 sunrise, 0.5 sunset). The airship flies
// in from approachDistance blocks out along the dock direction (the side of
// the island facing away from the center island), docks for the day and
// leaves at departTime. Dock geometry is in shared/merchant.js.
export const MERCHANT = {
  arriveTime: 0.02, departTime: 0.46, flightSeconds: 30, approachDistance: 140, approachRise: 24,
  hp: 40, box: { halfW: 0.45, height: 2.1 }, talkReach: 6, walkSeconds: 2,
  // Depot automation: one item sold every sellTicks while the merchant is docked.
  sellTicks: 5, depotInput: 9, depotOutput: 9,
  // Baby monkeys: the first costs babyBase coins, each one after costs
  // babyGrowth times the last (rounded), per team for the whole match.
  babyBase: 48, babyGrowth: 1.5,
  // Requested crafted goods, chosen from the seed: how many, and how much
  // more than their materials' value they pay (capped below the cost of
  // buying those materials back).
  requests: 3, requestPremium: 1.6,
};

// ---- Explosives and defensive infrastructure update ----

// New block and item ids. Never renumber or reuse. sulfurPlant is the four
// growth stages of the sulfur crop (163..166).
export const EXPLOSIVES_IDS = {
  blocks: { sulfurPlant: 163, explosiveBarrel: 167, litBarrel: 168, spikeBarricade: 169, drawbridge: 170, bridgeDeck: 171 },
  items: { sulfurSeeds: 332, sulfur: 333, gunpowder: 334, grenade: 335, lighter: 336 },
};

// Explosions (server/explosives.js). Each kind has:
//   power, blastRadius: structural strength at the center, falling linearly
//     to 0 at blastRadius. A block takes power*(1-d/blastRadius) divided by
//     its resistance as damage (1 = destroyed); damage adds up across
//     explosions, so strong walls fall to repeated blasts.
//   damage, damageRadius: entity damage at the center, falling linearly to 0;
//     through solid blocks it is scaled by `cover`.
//   knockback: push away from the center (1 = a sword hit).
// A block's resistance comes from its hardness: max(0.5, hardness / 2)
// (dirt, wood and plants 0.5, stone 1), times blastArmor for the three
// blocks built to take blasts (stone bricks 7.5, reinforced walls 15, spike
// barricades 3); unbreakable blocks (infinite hardness) never break.
// Grenades: thrown (throwSpeed along the look, plus lift), bounce off blocks
// (bounce keeps that share of speed, friction on landing), go off after
// fuseSeconds. Grenades never damage spike barricades.
// Barrels: lit with a lighter (fuseSeconds); an explosion lights barrels in
// its blast with a short chain fuse (chainFuseSeconds range) instead.
// Lighter: 1 gunpowder + 1 iron ingot; reusable, no durability or fuel.
export const EXPLOSIVES = {
  cover: 0.4, maxBlocks: 600,
  grenade: { throwSpeed: 15, lift: 0.18, gravity: 22, radius: 0.14, bounce: 0.35, friction: 0.65,
    fuseSeconds: 2.5, cooldownSeconds: 0.6, power: 1.2, blastRadius: 2.5, damage: 9, damageRadius: 4,
    knockback: 1.3, maxStack: 16, craftGunpowder: 2, craftCopper: 1, craftCount: 2,
    // Blocks it breaks drop 40% of the time; it never destroys dropped items
    // (so it stays useful for killing things), only pushes them.
    dropChance: 0.4, itemStrength: 0 },
  barrel: { fuseSeconds: 3, chainFuseSeconds: [0.5, 0.9], power: 9, blastRadius: 4.5, damage: 17.5,
    damageRadius: 6.9, knockback: 2.25, craftGunpowder: 6, craftPlanks: 4, craftCopper: 1,
    // Lit, it becomes a moving entity (like primed TNT) that hops up by
    // `hop` blocks/s; a barrel lit by a blast is flung away from it at up to
    // `chainPush` blocks/s (and up by `chainLift`).
    hop: 3, chainPush: 7, chainLift: 4,
    // A block broken by its blast drops 1 time in 4 (Minecraft's explosion
    // decay: 1 / power); dropped items within damageRadius are destroyed when
    // the blast there (itemStrength, falling off with distance) beats their
    // toughness (shared/items.js itemToughness).
    dropChance: 0.25, itemStrength: 3 },
  gunpowder: { craftSulfur: 1, craftCharcoal: 1, craftCount: 2 },
  lighter: { craftGunpowder: 1, craftIron: 1 },
};

// Iron spike barricades (server/spikes.js): solid blocks that hurt and push
// back anything hostile to the team that placed them on touch (within
// touchMargin of the block), at most once per contactCooldown seconds per
// target, and hurt enemy players breaking them by hand (breakDamage every
// breakInterval seconds of breaking). Arrows chip them (arrowDamage of a
// whole block per hit, crossbow bolts boltDamage); explosions treat them as
// resistance 3 (grenades never touch them).
export const SPIKES = { hardness: 3, breakTime: 3, blastArmor: 2, contactDamage: 3, contactCooldown: 0.75,
  knockback: 1.1, touchMargin: 0.12, breakDamage: 2, breakInterval: 0.75, arrowDamage: 0.2, boltDamage: 0.4,
  craftIron: 3, craftCount: 2 };

// Steam-powered drawbridges (server/drawbridge.js). A mechanism block lays
// bridge deck sections out from its front, up to maxLength rows of up to maxWidth lanes.
// Each section is built once from sectionPlanks planks put in the
// mechanism, then kept: retracted sections are stored inside it and laid
// again for free; broken sections drop their planks and must be paid for
// again. Steam is paid once per state change: starting to extend or retract
// takes steamPerSection per section (length * width) all at once, first from the mechanism's own
// steam store (steamStorage, filled from its pipes at up to fillPerSecond
// whenever it isn't full) and then from the connected pipes, boilers and
// tanks; without that much the move doesn't start. After that the bridge
// moves one step every sectionSeconds whatever happens to the steam: the
// first row opens lane by lane, then all lanes slide out a row at a time. An obstructed first section makes it
// jog (jogSeconds); an obstruction further out stops it there.
export const DRAWBRIDGE = { maxLength: 32, defaultLength: 6, maxWidth: 5, defaultWidth: 1, sectionPlanks: 3, steamPerSection: 4, sectionSeconds: 0.4,
  steamStorage: 96, fillPerSecond: 20, jogSeconds: 0.7,
  hardness: 3, breakTime: 2, deckHardness: 1, deckBreakTime: 1.2, craftBronze: 4, craftIron: 2, craftPipe: 1 };

// ---- Fishing update ----

// New item ids. Never renumber or reuse.
export const FISHING_IDS = {
  items: { woodRod: 337, bronzeRod: 338, fish: 339, voidFish: 340, lootCrate: 341, ironboundCrate: 342 },
};

// Fishing (shared/fishing.js has the rods, bait and loot tables).
//   castSpeed, gravity, maxFall: the bobber's flight (blocks, seconds).
//   maxLine: how far the bobber may get from where it was cast; long enough
//     to reach the real void from an island.
//   voidAboveDeath: void fishing counts only within this many blocks of the
//     void's kill depth (world.voidY): below where Void Eels swim, never in
//     the air just under an island.
//   eel: a hooked Void Eel is reeled up the line at pullSpeed to land beside
//     whoever hooked it. It hunts a player who hooked it; one hooked by a
//     monkey hovers within patrolRadius of where it landed for
//     patrolSeconds (time to be farmed by guards, turrets or spikes), then
//     follows the line back down.
//   bite: base wait in seconds, the mean of `samples` uniform draws between
//     min and max (bounded, bunched around the middle); divided by the rod's
//     Fishing Speed. window: seconds to reel in after a bite. Monkeys wait
//     monkeySlowdown times longer and never miss.
//   maxConservation: Bait Conservation never goes above this.
export const FISHING = {
  castSpeed: 13, castLift: 0.25, gravity: 20, maxFall: 30, maxLine: 400, voidAboveDeath: 4,
  eel: { pullSpeed: 45, patrolSeconds: 120, patrolRadius: 4 },
  bite: { min: 6, max: 24, samples: 3 }, window: 1.1, monkeySlowdown: 10, maxConservation: 0.5,
  monkeyCastSpeed: 3, reelCooldown: 0.3,
  craft: { woodRodWood: 2, woodRodSilk: 2, bronzeRodBronze: 3 },
};

// ---- Ancient Monkeys: duels, claiming, defense and raids ----
// (shared/ancients.js has the per-element data, server/ancients.js the
// system, server/ancientBoss.js the fighting.)
//   Duels: talking to an unclaimed Ancient offers a duel; accepting puts the
//   player alone in that Ancient's arena (a round platform far out in the
//   void, arenaRadius blocks, at arenaY), countdownSeconds after arriving.
//   Arenas sit arenaSpacing apart along x, arenaGap past the world's +z edge.
//   kneelSeconds: how long a beaten Ancient kneels, waiting to be claimed.
//   Fights: hp; phases at phaseAt fractions of it; breakStrength is the
//   hardest block its impacts break in the open world (hardness); out of a
//   fight it heals healPerSecond. Claimed: guardRadius around its patrol or
//   turret spot, sightRange to spot enemies. Raids: warningSeconds to the
//   target team, raidSeconds over their island, retreat at retreatAt of its
//   hp, cooldownSeconds per Ancient.
export const ANCIENT = {
  // The creative-only Taming Rod's item id (never renumber).
  itemIds: { tamingRod: 344 },
  countdownSeconds: 3, kneelSeconds: 180,
  arenaRadius: 30, arenaThickness: 3, arenaY: 48, arenaSpacing: 640, arenaGap: 480, arenaFirstX: 96, arenaMargin: 12,
  hp: 320, phaseAt: [0.66, 0.33], breakStrength: 4, healPerSecond: 80, healDelay: 2,
  // patrolWait: seconds a patrolling Ancient stays at each post;
  // homecomingSeconds: after being claimed it waits this long, then reappears at its post.
  forgetSeconds: 12, leashRadius: 64, guardRadius: 28, sightRange: 36, patrolWait: 15, homecomingSeconds: 5,
  speed: 9, dashSpeed: 22, flySpeed: 11, hoverHeight: 8, maxFlyHeight: 22,
  raid: { warningSeconds: 10, raidSeconds: 60, retreatAt: 0.25, cooldownSeconds: 600, hoverHeight: 16, cruiseHeight: 30 },
  // Common attacks (seconds, blocks, damage).
  melee: { windup: 0.35, reach: 3.2, damage: 6, knockback: 1.2, cooldown: 0.9 },
  throw: { windup: 0.5, reach: 3.4, hold: 0.6, distance: 16, lift: 13, volley: 3, volleyDamage: 3, volleySpeed: 26 },
  // lock: seconds the orb takes to come down once thrown; fireScale: the Fire Monkey's is that much bigger (blast too).
  orb: { rise: 1, grow: 2.5, lock: 0.5, radius: 5, damage: 10, knockback: 2, power: 6, fireScale: 1.5 },
  shockwave: { windup: 0.8, speed: 12, reach: 14, width: 0.9, damage: 6, knockback: 2.2 },
  dash: { seconds: 0.6, damage: 5, knockback: 1.6 },
  telegraph: 1,
  // Element abilities.
  fire: { novaCharge: 2.5, novaRadius: 6, novaDamage: 14, novaKnockback: 2.5, novaPower: 9, burnSeconds: 6, burnDamage: 2 },
  lightning: { strikeRadius: 1.8, strikeDamage: 7, chainRange: 6, teleportDistance: 4, teleportDelay: 0.3, lineStrikes: 7 },
  ice: { illusions: [2, 3, 4], illusionSeconds: 12, breathRange: 9, breathAngle: 0.55, breathSeconds: 2, breathDamage: 1.5,
    frostTicks: 40, wallSeconds: 8, wallLength: 7, wallHeight: 3, hail: 8, hailRadius: 1.6, hailDamage: 4 },
  water: { waveWidth: 14, waveHeight: 3, waveSpeed: 8, waveDamage: 3, wavePush: 1.8, poolRadius: 9, poolPull: 5, poolSeconds: 2,
    poolDamage: 9, bubbleSpeed: 11, bubbleHp: 6, bubbleRise: 1.5, bubbleSeconds: 6 },
};

// ---- Automation update ----

// New block and item ids (never renumber or reuse). Encoded variants:
//   wire, plate, daySensor, clock, lamp, monkeySignal and each gate: [off, on]
//   lever and button: off floor, off walls (facing 0-3), on floor, on walls
export const AUTOMATION_IDS = {
  blocks: { wire: 173, lever: 175, button: 185, plate: 195, daySensor: 197, clock: 199, lamp: 201,
    gateAnd: 203, gateOr: 205, gateXor: 207, gateNot: 209, gateDelay: 211, gateLatch: 213,
    monkeySignal: 215, assembler: 217, blueprintBench: 218, gateExtender: 219 },
  items: { blueprint: 345 },
};

// Signals (server/signals.js, shared/signals.js). Each power input (a
// source, or a gate's top and bottom) lights wire up to wireRange blocks
// away along the wire, the same tick (reaches are flood filled when wire or
// signal blocks come or go, never per tick); gates answer one tick later
// (delay gates after their delay), which is what keeps loops from locking
// up, and every gate starts a fresh range.
//   buttonTicks: how long a button stays on; clockPulseTicks: how long a
//   clock's pulse lasts; clockPeriods / delayTicks: the settings right
//   clicking cycles through (seconds / ticks); extenderTicks: a Signal
//   Extender's hold times (ticks) right clicking cycles through, with
//   defaultExtender; a powered explosive barrel
//   burns the lighter's fuse (EXPLOSIVES.barrel.fuseSeconds); retrySeconds:
//   how often a door, drawbridge or other reactor that couldn't follow its
//   power (blocked, moving, out of steam) tries again; maxGateChangesPerTick:
//   a runaway circuit stalls (its gates wait a tick) past this many gate
//   changes in one tick; maxCellsPerTick: at most this many blocks re-read
//   their power in one tick (the rest wait).
export const SIGNALS = {
  wireRange: 32, buttonTicks: 20, clockPulseTicks: 5, clockPeriods: [1, 2, 3, 5, 10, 15, 30, 60], defaultClock: 2,
  delayTicks: [1, 2, 4, 10, 20, 40, 100], defaultDelay: 10, retrySeconds: 1,
  extenderTicks: [2, 4, 10, 20, 40, 100, 200], defaultExtender: 20,
  maxGateChangesPerTick: 4096, maxCellsPerTick: 20000,
  wireColor: 0x6b2a1e, wirePowered: 0xff5a2e, wireEmission: 4, gateEmission: 5, lampEmission: 13,
  craft: { wirePerCopper: 5, gateCopper: 1, gateStone: 2 },
};

// Steam Assembler (server/assembler.js): crafts its chosen recipe from the
// inventories touching it into a one-stack buffer that feeds the inventory
// on its output side. Each craft takes
// craftSeconds and steamPerCraft steam (paid when it starts); it keeps up
// to steamStorage steam of its own, filling at fillPerSecond.
export const ASSEMBLER = {
  craftSeconds: 2, steamPerCraft: 30, steamStorage: 120, fillPerSecond: 40,
  hardness: 3, breakTime: 1.5, craftBronze: 4, craftPipes: 2,
};

// Baby cows and Rancher monkeys. A calf is about half size, follows its
// mother, grows up after growSeconds (wheat takes feedSpeedup of the time
// left off), drops nothing and can't breed. A Rancher keeps herdSize adults
// (1..maxHerd) in its pen: it breeds pairs with wheat from its supply and
// culls the oldest adults past the target with its tool (bare hands do
// handDamage), putting the drops in its deposit.
export const COW_BABY = { growSeconds: 300, feedSpeedup: 0.1, scale: 0.5, followDistance: 3 };
// reach: how close (blocks) it gets to a cow to feed or hit it;
// settleThinks: thinks in a row the herd must be short (or over) before it
// breeds (or culls).
export const RANCHER = { maxHerd: 16, defaultHerd: 4, handDamage: 2, penHeight: 3, wheatFetch: 8, maxPen: 48, reach: 3.5, settleThinks: 3 };

// Operator monkeys: up to maxTargets blocks, each right clicked in turn with
// a pause of pauseSeconds. tools: the tool slot items it can work with
// (null: bare hands).
export const OPERATOR = { maxTargets: 16, pauseSeconds: 1, color: 0xff9f0a };

// Monkey Signal (shared/monkeys.js): a monkey whose home has one beside it
// only works while it's powered. Switched off, guards still fight anything
// hostile within alertRange (or whatever hurts them).
export const MONKEY_SIGNAL = { alertRange: 4 };

// Blueprints (shared/blueprints.js, server/blueprints.js). A blueprint is
// at most maxSize blocks on each side; saving one at a Blueprint Workbench
// costs saveCost. Builders place one block per think (MONKEY_WORK.thinkTicks)
// and look the finished build over again every recheckSeconds.
// jobRange: how far (horizontally, to the nearest column of the job) a
// workbench's build job may be from the workbench.
// Builders share a job in lots of lot x lot columns, one block tall.
// Repeats: up to maxRepeat copies per axis, gaps up to maxGap, the whole
// job at most maxFootprint across and maxJobHeight tall. Ghost blocks are
// drawn only within ghostRadius of the viewer.
export const BLUEPRINT = {
  jobRange: 48, lot: 4, maxRepeat: 16, maxGap: 16, maxFootprint: 128, maxJobHeight: 64, ghostRadius: 24,
  maxSize: 32, maxName: 32, maxTip: 160, defaultSize: [5, 4, 5], defaultOffset: [1, 0, 1],
  recheckSeconds: 5, placeColor: 0x3d8bff, blockedColor: 0xff3b30, builtColor: 0x30d158,
};
