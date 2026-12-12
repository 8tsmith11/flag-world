// Block type registry. Block ids are stored as bytes in chunk data, so ids must
// stay below 256 and must never be renumbered once worlds are saved.
//
// Properties:
//   solid        - collides with entities
//   transparent  - neighbours still draw their faces against this block
//   color        - flat render color (0xRRGGBB) until textures exist
//   breakable    - can be mined at all
//   hardness     - minimum tool strength needed to break it (bare hands are HAND_STRENGTH)
//   breakTime    - seconds of holding the break button to mine it
//   drops        - item id dropped when broken (default: the block's own id), or null
//   shape        - null for a plain cube, or a name the mesher draws from boxes
//                  ('ladder', 'door', 'workbench', 'furnace', 'chest', 'rope', 'anvil',
//                   'sapling', 'branch', 'pipe', 'fluidTank', 'fluidPump',
//                   'boiler', 'crusher', 'barrel', 'litBarrel', 'spikes',
//                   'drawbridge', 'bridgeDeck')
//   dropCount    - how many of `drops` it drops (default 1)
//   ignite       - what a lighter does to it ('barrel'; see Explosives.light)
//   blastArmor   - explosions only: a multiplier on how hard they must hit
//                  it (default 1). Hardness is the one strength stat;
//                  only stone bricks, reinforced walls and spike barricades
//                  have this (see EXPLOSIVES in config.js)
//
// Ladders and doors keep their state in the block id:
//   ladder: LADDER + facing, where facing is the side of the cell it hangs on
//           (toward the block holding it up)
//   door:   DOOR + facing + 4 * open + 8 * upper half, where facing is the
//           way the placing player looked
//   furnace, alloy furnace, chest, anvil, pump: one id per facing (FACED), where facing is the way the
//           front faces (toward the player who placed it). The first id is
//           the item, the drop, and the id used in recipes.
// Facing: 0 north (-Z), 1 east (+X), 2 south (+Z), 3 west (-X).
//   tileEntity   - name of the tile entity type attached when placed
//                  ('furnace', 'alloyFurnace', 'chest', 'anvil', 'tank', 'boiler', 'crusher')

import { SAPLING_DROP_CHANCE, FARMING, TICK_RATE, GOBLIN_GEN, LIGHTING, WORLD_LOOK, VEGETATION, TREE_SETTINGS, METALS, FLUID, ELEMENTAL, FIRE_TEMPLE,
  COMMERCE_IDS, REINFORCED_WALL, EXPLOSIVES_IDS, SPIKES, DRAWBRIDGE, AUTOMATION_IDS, SIGNALS, ASSEMBLER, CORE } from './config.js';
import { ITEM } from './itemIds.js';
import { signalBlockIds, signalInfo, SIGNAL_NAMES, SIGNAL_GATES } from './signals.js';

export const BLOCK = {
  AIR: 0,
  GRASS: 1,
  DIRT: 2,
  STONE: 3,
  WATER: 4,
  KEEP: 5,
  PEDESTAL: 6,
  WOOD: 7,
  LEAVES: 8,
  PLANKS: 9,
  // Ranges: LADDER..LADDER+3 and DOOR..DOOR+15.
  LADDER: 10,
  DOOR: 14,
  IRON_ORE: 30,
  SAND: 31,
  WORKBENCH: 32,
  FURNACE: 33,
  CHEST: 34,
  // Flowing water: 1 is weakest, 7 is strongest. WATER is a source.
  WATER_FLOW_1: 41,
  WATER_FLOW_7: 47,
  SAPLING: 48,
  STONE_BRICKS: 49,
  MOSSY_STONE_BRICKS: 50,
  CRACKED_STONE_BRICKS: 51,
  // Hung in columns by a Rope Bundle; climbed like a ladder.
  ROPE: 52,
  // Reroll item modifiers. Ids 53-56, one per facing (FACED).
  ANVIL: 53,
  // The darkened ground inside a dragon roost's nest.
  SCORCHED_EARTH: 57,
  QUARRY_STONE: 58,
  // IDs 59 (snow) and 61 (fence) remain reserved.
  GOBLIN_BRICKS: 60,
  REINFORCED_DOOR: 62,
  ARROW_TURRET: 78,
  POISON_TRAP: 79, // 79–82: preserve the historical facing range.
  MUSHROOM: 83,
  TORCH: 84, // 84 floor, 85–88 wall attachments.
  GRASS_TUFT: 89, FERN: 90, RED_FLOWER: 91, BLUE_FLOWER: 92, GOLD_FLOWER: 93,
  BUSH: 94, GLOW_FLOWER: 95, GLOW_MOSS: 96, GLOW_MUSHROOM: 97,
  ROOT: 98, DARK_ROOT: 99, VINE: 100, BUD_VINE: 101,
  BRANCH: 102,
  // Farming: tilled soil and wheat's four growth stages (WHEAT..WHEAT+3).
  FARMLAND: 151,
  WHEAT: 152,
  // The Ancient Lightning Monkey's cloud. Kept clear of the plant range above.
  STORM_CLOUD: 120,
  GLASS: 121,
  COPPER_ORE: METALS.blockIds.copperOre,
  TIN_ORE: METALS.blockIds.tinOre,
  ALLOY_FURNACE: METALS.blockIds.alloyFurnace[0],
  BRONZE_PIPE: FLUID.blockIds.pipe,
  FLUID_TANK: FLUID.blockIds.tank,
  FLUID_PUMP: FLUID.blockIds.pump[0],
  WATER_PUMP: FLUID.blockIds.pump[0], // Historical source-code alias; same block id.
  BOILER: FLUID.blockIds.boiler,
  CRUSHER: FLUID.blockIds.crusher,
  LAVA: ELEMENTAL.blockIds.lava, LAVA_FLOW_1: ELEMENTAL.blockIds.lavaFlow1,
  LAVA_FLOW_3: ELEMENTAL.blockIds.lavaFlow3,
  BASALT: ELEMENTAL.blockIds.basalt, ASH: ELEMENTAL.blockIds.ash,
  MAGMA: ELEMENTAL.blockIds.magma, SNOW: ELEMENTAL.blockIds.snow,
  PACKED_ICE: ELEMENTAL.blockIds.packedIce, ICE: ELEMENTAL.blockIds.ice,
  COBBLE: ELEMENTAL.blockIds.cobble,
  BASALT_BRICKS: ELEMENTAL.blockIds.basaltBricks,
  CHISELED_BASALT: ELEMENTAL.blockIds.chiseledBasalt,
  FIRE_PORTAL: ELEMENTAL.blockIds.firePortal,
  OBSIDIAN: ELEMENTAL.blockIds.obsidian,
  // Commerce update (COMMERCE_IDS in config.js).
  REINFORCED_WALL: COMMERCE_IDS.blocks.reinforcedWall,
  MERCHANT_DEPOT: COMMERCE_IDS.blocks.merchantDepot,
  // The Wise Monkey's throne: nothing breaks it.
  SHRINE_BRICKS: COMMERCE_IDS.blocks.shrineBricks,
  // Explosives update (EXPLOSIVES_IDS in config.js). SULFUR_PLANT..+3 are the
  // sulfur crop's growth stages; LIT_BARREL is an explosive barrel whose fuse
  // is burning (it can't be broken, only waited out).
  SULFUR_PLANT: EXPLOSIVES_IDS.blocks.sulfurPlant,
  EXPLOSIVE_BARREL: EXPLOSIVES_IDS.blocks.explosiveBarrel,
  LIT_BARREL: EXPLOSIVES_IDS.blocks.litBarrel,
  SPIKE_BARRICADE: EXPLOSIVES_IDS.blocks.spikeBarricade,
  DRAWBRIDGE: EXPLOSIVES_IDS.blocks.drawbridge,
  BRIDGE_DECK: EXPLOSIVES_IDS.blocks.bridgeDeck,
  // Creative only (no recipe): endless steam for testing machines.
  STEAM_SOURCE: 172,
  // Automation update (AUTOMATION_IDS in config.js; shared/signals.js has
  // the on/off and attachment variants of each signal block).
  SIGNAL_WIRE: AUTOMATION_IDS.blocks.wire,
  LEVER: AUTOMATION_IDS.blocks.lever,
  BUTTON: AUTOMATION_IDS.blocks.button,
  PRESSURE_PLATE: AUTOMATION_IDS.blocks.plate,
  DAY_SENSOR: AUTOMATION_IDS.blocks.daySensor,
  CLOCK: AUTOMATION_IDS.blocks.clock,
  LAMP: AUTOMATION_IDS.blocks.lamp,
  GATE_AND: AUTOMATION_IDS.blocks.gateAnd,
  GATE_OR: AUTOMATION_IDS.blocks.gateOr,
  GATE_XOR: AUTOMATION_IDS.blocks.gateXor,
  GATE_NOT: AUTOMATION_IDS.blocks.gateNot,
  GATE_DELAY: AUTOMATION_IDS.blocks.gateDelay,
  GATE_LATCH: AUTOMATION_IDS.blocks.gateLatch,
  GATE_EXTENDER: AUTOMATION_IDS.blocks.gateExtender,
  MONKEY_SIGNAL: AUTOMATION_IDS.blocks.monkeySignal,
  STEAM_ASSEMBLER: AUTOMATION_IDS.blocks.assembler,
  BLUEPRINT_BENCH: AUTOMATION_IDS.blocks.blueprintBench,
  // Central cores (CORE in config.js).
  CRYSTAL: CORE.blockIds.crystal,
  METEORITE: CORE.blockIds.meteorite,
  VOID_STONE: CORE.blockIds.voidStone,
  MOSS: CORE.blockIds.moss,
  GIANT_LEAVES: CORE.blockIds.giantLeaves,
  ANCIENT_WOOD: CORE.blockIds.ancientWood,
  ANCIENT_PLANKS: CORE.blockIds.ancientPlanks,
  // Logs lying along x or z (WOOD stands upright). Same item as WOOD.
  WOOD_X: 228,
  WOOD_Z: 229,
};

export function isWater(id) {
  return id === BLOCK.WATER || (id >= BLOCK.WATER_FLOW_1 && id <= BLOCK.WATER_FLOW_7);
}

export function isFlowingWater(id) {
  return id >= BLOCK.WATER_FLOW_1 && id <= BLOCK.WATER_FLOW_7;
}

export function waterLevel(id) {
  return id === BLOCK.WATER ? 8 : isFlowingWater(id) ? id - BLOCK.WATER_FLOW_1 + 1 : 0;
}
export function isLava(id) { return id === BLOCK.LAVA || id >= BLOCK.LAVA_FLOW_1 && id <= BLOCK.LAVA_FLOW_3; }
export function lavaLevel(id) { return id === BLOCK.LAVA ? ELEMENTAL.lavaFlowDistance + 1
  : isLava(id) ? id - BLOCK.LAVA_FLOW_1 + 1 : 0; }
export function isLiquid(id) { return isWater(id) || isLava(id); }

// Blocks with a front: their id for each facing. Furnace was a single id
// before it had a front, so its other facings come later in the id space.
export const FACED = {
  [BLOCK.POISON_TRAP]: [79, 80, 81, 82],
  [BLOCK.FURNACE]: [BLOCK.FURNACE, 38, 39, 40],
  [BLOCK.CHEST]: [BLOCK.CHEST, 35, 36, 37],
  [BLOCK.ANVIL]: [BLOCK.ANVIL, 54, 55, 56],
  [BLOCK.ALLOY_FURNACE]: METALS.blockIds.alloyFurnace,
  [BLOCK.FLUID_PUMP]: FLUID.blockIds.pump,
};

FACED[BLOCK.TORCH] = [85, 86, 87, 88];
const facedIds = new Map();
for (const [base, ids] of Object.entries(FACED)) ids.forEach((id, facing) => facedIds.set(id, { base: Number(base), facing }));

// The id to place for a faced block (its base id) facing `facing`; other blocks as is.
export function facedBlock(base, facing) {
  return FACED[base]?.[facing] ?? base;
}

// { base, facing } for any id (facing 0 for blocks without a front).
export function blockBase(id) {
  return facedIds.get(id) ?? { base: id, facing: 0 };
}

// Logs have an axis instead of a facing, like Minecraft's: 0 upright (y),
// 1 along x, 2 along z. They place along the clicked face's normal.
const LOG_IDS = [BLOCK.WOOD, BLOCK.WOOD_X, BLOCK.WOOD_Z];
facedIds.set(BLOCK.WOOD_X, { base: BLOCK.WOOD, facing: 0 });
facedIds.set(BLOCK.WOOD_Z, { base: BLOCK.WOOD, facing: 0 });
export function isLog(id) { return LOG_IDS.includes(id); }
export function logAxis(id) { return LOG_IDS.indexOf(id); }
export function logBlock(axis) { return LOG_IDS[axis]; }
// The log along the normal (nx, ny, nz) of the face it was placed against.
export function logAlong(nx, ny, nz) { return logBlock(ny ? 0 : nx ? 1 : 2); }
// A log turned by `turns` quarter turns about y: x and z swap on odd turns.
export function turnLog(id, turns) {
  const axis = logAxis(id);
  return axis > 0 && turns % 2 ? logBlock(3 - axis) : id;
}

export function isFurnace(id) {
  return [BLOCK.FURNACE, BLOCK.ALLOY_FURNACE].includes(blockBase(id).base);
}
export function fluidKind(id) {
  const base = blockBase(id).base;
  if (base === BLOCK.BRONZE_PIPE) return 'pipe';
  if (base === BLOCK.FLUID_TANK) return 'tank';
  if (base === BLOCK.FLUID_PUMP) return 'pump';
  if (base === BLOCK.BOILER) return 'boiler';
  if (base === BLOCK.CRUSHER) return 'crusher';
  if (base === BLOCK.DRAWBRIDGE) return 'drawbridge';
  if (base === BLOCK.STEAM_SOURCE) return 'steamSource';
  if (base === BLOCK.STEAM_ASSEMBLER) return 'assembler';
  return null;
}

export function isChest(id) {
  return blockBase(id).base === BLOCK.CHEST;
}

export function isAnvil(id) {
  return blockBase(id).base === BLOCK.ANVIL;
}

// Unit X/Z steps for each facing.
export const FACING_DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];

// Facing of the axis direction (dx, dz), which must be one of FACING_DIRS.
export function facingOf(dx, dz) {
  return FACING_DIRS.findIndex(([x, z]) => x === dx && z === dz);
}

export function ladderBlock(facing) {
  return BLOCK.LADDER + facing;
}

export function isLadder(id) {
  return id >= BLOCK.LADDER && id < BLOCK.LADDER + 4;
}

// Ladders and rope: no gravity while overlapping one, and climbable up and down.
export function isClimbable(id) {
  return isLadder(id) || id === BLOCK.ROPE;
}

export function ladderFacing(id) {
  return id - BLOCK.LADDER;
}

export const LADDER_DEPTH = 0.07;
// Bounds of the thin attached panel in block-local coordinates. The facing
// points from the ladder cell toward its support, just as player placement does.
export function ladderBounds(id) {
  switch (ladderFacing(id)) {
    case 0: return [0.1, 0, 0, 0.9, 1, LADDER_DEPTH];
    case 1: return [1-LADDER_DEPTH, 0, 0.1, 1, 1, 0.9];
    case 2: return [0.1, 0, 1-LADDER_DEPTH, 0.9, 1, 1];
    case 3: return [0, 0, 0.1, LADDER_DEPTH, 1, 0.9];
  }
}

// Unsupported ladders cannot provide footing or vertical navigation edges.
export function climbableBlockAt(world, x, y, z) {
  const id = world.getBlock(x, y, z);
  if (isLadder(id)) {
    const [dx, dz] = FACING_DIRS[ladderFacing(id)];
    return isSolid(world.getBlock(x+dx, y, z+dz)) ? id : BLOCK.AIR;
  }
  return id === BLOCK.ROPE ? id : BLOCK.AIR;
}

export function doorBlock(facing, open, upper, reinforced = false) {
  return (reinforced ? BLOCK.REINFORCED_DOOR : BLOCK.DOOR) + facing + (open ? 4 : 0) + (upper ? 8 : 0);
}

export function isDoor(id) {
  return id >= BLOCK.DOOR && id < BLOCK.DOOR + 16
    || id >= BLOCK.REINFORCED_DOOR && id < BLOCK.REINFORCED_DOOR + 16;
}

export function doorState(id) {
  const reinforced = id >= BLOCK.REINFORCED_DOOR && id < BLOCK.REINFORCED_DOOR + 16;
  const n = id - (reinforced ? BLOCK.REINFORCED_DOOR : BLOCK.DOOR);
  return { facing: n & 3, open: (n & 4) !== 0, upper: (n & 8) !== 0, reinforced };
}

const defs = [];

function define(id, name, props) {
  defs[id] = {
    id,
    name,
    solid: true,
    transparent: false,
    color: 0xff00ff,
    breakable: true,
    hardness: 1,
    breakTime: 0.75,
    tileEntity: null,
    drops: id,
    shape: null,
    support: null,
    emission: 0,
    blocksAttack: true,
    lightOpaque: props.solid !== false && !props.transparent,
    ...props,
  };
}

for (const id of [BLOCK.TORCH, ...FACED[BLOCK.TORCH]]) define(id, 'torch', {
  solid: false, transparent: true, lightOpaque: false, emission: LIGHTING.torchEmission,
  support: id === BLOCK.TORCH ? [0,-1,0] : [FACING_DIRS[FACED[BLOCK.TORCH].indexOf(id)][0],0,FACING_DIRS[FACED[BLOCK.TORCH].indexOf(id)][1]],
  shape: 'torch', color: 0xffc05a, icon: '/textures/torch.svg', drops: BLOCK.TORCH, breakTime: 0.2,
});

export const VEGETATION_IDS = [BLOCK.MUSHROOM, BLOCK.GRASS_TUFT, BLOCK.FERN, BLOCK.RED_FLOWER,
  BLOCK.BLUE_FLOWER, BLOCK.GOLD_FLOWER, BLOCK.BUSH, BLOCK.GLOW_FLOWER, BLOCK.GLOW_MOSS,
  BLOCK.GLOW_MUSHROOM, BLOCK.ROOT, BLOCK.DARK_ROOT, BLOCK.VINE, BLOCK.BUD_VINE];
const plantKinds = ['mushroom', 'tuft', 'fern', 'red-flower', 'blue-flower', 'gold-flower', 'bush',
  'glow-flower', 'glow-moss', 'glow-mushroom', 'root', 'dark-root', 'vine', 'bud-vine'];
VEGETATION_IDS.forEach((id, i) => {
  const art = plantKinds[i], hanging = i >= 10;
  const heightKey = hanging ? 'hanging' : art.includes('flower') ? 'flower'
    : art.includes('mushroom') ? 'mushroom' : art === 'glow-moss' ? 'moss' : art;
  const emission = art === 'glow-flower' ? VEGETATION.emission.flower : art === 'glow-moss' ? VEGETATION.emission.moss
    : art === 'glow-mushroom' ? VEGETATION.emission.mushroom : art === 'bud-vine' ? VEGETATION.emission.buds : 0;
  define(id, art.replaceAll('-', ' '), { solid: false, transparent: true, lightOpaque: false,
    blocksAttack: false, hardness: 0, breakTime: 0, shape: 'plant', plantArt: art, hanging,
    support: hanging ? [0,1,0] : null,
    plantHeight: VEGETATION.heights[heightKey], emission, color: 0xffffff, icon: `/textures/${art}.svg` });
});
// Crops: each kind's stage block ids, seed item and produce. A crop's id
// encodes its stage; the last stage is mature.
export const CROPS = {
  wheat: { name: 'wheat', stages: [BLOCK.WHEAT, BLOCK.WHEAT + 1, BLOCK.WHEAT + 2, BLOCK.WHEAT + 3],
    seed: ITEM.WHEAT_SEEDS, produce: ITEM.WHEAT },
  // Never grows wild: seeds come from the Sky Merchant and loot chests, and
  // every mature plant gives sulfur and seeds back.
  sulfur: { name: 'sulfur', stages: [BLOCK.SULFUR_PLANT, BLOCK.SULFUR_PLANT + 1, BLOCK.SULFUR_PLANT + 2, BLOCK.SULFUR_PLANT + 3],
    seed: ITEM.SULFUR_SEEDS, produce: ITEM.SULFUR },
};
const cropOfId = new Map();
for (const crop of Object.values(CROPS)) crop.stages.forEach((id, stage) => cropOfId.set(id, { crop, stage }));
// { crop, stage } for a crop block, else null.
export function cropAt(id) { return cropOfId.get(id) ?? null; }
export function isCrop(id) { return cropOfId.has(id); }
export function isMatureCrop(id) { const c = cropOfId.get(id); return !!c && c.stage === c.crop.stages.length - 1; }
export const CROP_IDS = [...cropOfId.keys()];
CROPS.wheat.stages.forEach((id, stage) => define(id, 'wheat', {
  solid: false, transparent: true, lightOpaque: false, blocksAttack: false, hardness: 0, breakTime: 0,
  shape: 'plant', plantArt: `wheat-${stage}`, support: [0, -1, 0], drops: ITEM.WHEAT_SEEDS,
  plantHeight: [0.3, 0.55, 0.8, 1][stage], color: 0xffffff, icon: `/textures/wheat-${stage}.svg`,
}));
CROPS.sulfur.stages.forEach((id, stage) => define(id, 'sulfur plant', {
  solid: false, transparent: true, lightOpaque: false, blocksAttack: false, hardness: 0, breakTime: 0,
  shape: 'plant', plantArt: `sulfur-${stage}`, support: [0, -1, 0], drops: ITEM.SULFUR_SEEDS,
  plantHeight: [0.3, 0.5, 0.75, 0.95][stage], color: 0xffffff, icon: `/textures/sulfur-${stage}.svg`,
}));
define(BLOCK.FARMLAND, 'farmland', { color: 0x5b3a22, breakTime: 0.5, drops: BLOCK.DIRT });
// Every plant drawn from the plant atlas, in atlas order.
export const PLANT_ATLAS_IDS = [...VEGETATION_IDS, ...CROP_IDS];
define(BLOCK.AIR, 'air', { solid: false, transparent: true, color: 0x000000, breakable: false, hardness: 0 });
define(BLOCK.GRASS, 'grass', { color: WORLD_LOOK.grass, breakTime: 0.6, drops: BLOCK.DIRT });
define(BLOCK.DIRT, 'dirt', { color: 0x8a5a36, breakTime: 0.5 });
define(BLOCK.STONE, 'stone', { color: 0x8a8a8a, hardness: 2, breakTime: 1.5 });
// Goblin bricks can't be destroyed for now: no tool mines them and no blast
// breaks them (goblins build and repair with world.setBlock). The hidden
// poison shooter is disguised as one, so it's just as tough. Creative "break
// anything" still removes them.
define(BLOCK.GOBLIN_BRICKS, 'goblin bricks', { color: 0x657258, breakable: false, hardness: Infinity,
  breakTime: GOBLIN_GEN.brickBreakTime });
for (const id of FACED[BLOCK.POISON_TRAP]) define(id, 'hidden poison shooter', { color: 0x657258, breakable: false, hardness: Infinity,
  breakTime: GOBLIN_GEN.brickBreakTime, drops: BLOCK.GOBLIN_BRICKS });
define(BLOCK.QUARRY_STONE, 'quarry stone', { color: 0x343b42, hardness: 8, breakTime: 4 });
define(BLOCK.STONE_BRICKS, 'stone bricks', { color: 0x92918d, hardness: METALS.hardness.ironTierBlocks, breakTime: 1.5,
  blastArmor: REINFORCED_WALL.stoneBrickBlastArmor });
// Stone bricks bound with iron straps: same hammer, four times the work.
define(BLOCK.REINFORCED_WALL, 'reinforced wall', { color: 0x6f7378, hardness: REINFORCED_WALL.hardness,
  breakTime: REINFORCED_WALL.breakTime, blastArmor: REINFORCED_WALL.blastArmor });
// Wise Monkey thrones, so he can't be dug out from under.
// Explosive barrel: lit with a lighter (BLOCK.LIT_BARREL while the fuse
// burns, server/explosives.js). Unlit barrels break and drop normally.
// `ignite` names what a lighter does to a block (Explosives.light).
define(BLOCK.EXPLOSIVE_BARREL, 'explosive barrel', { color: 0xa83a2a, transparent: true, hardness: 1, breakTime: 0.8, shape: 'barrel', ignite: 'barrel',
  icon: '/textures/explosive-barrel.svg' });
define(BLOCK.LIT_BARREL, 'lit explosive barrel', { color: 0xd8502e, transparent: true, breakable: false, hardness: Infinity, drops: null,
  shape: 'litBarrel', emission: 6, icon: '/textures/explosive-barrel.svg' });
// Iron caltrop: four spikes along the cube's body diagonals (shared/spikeGeometry.js).
// Solid; hurts hostile things that touch it (server/spikes.js).
define(BLOCK.SPIKE_BARRICADE, 'iron spike barricade', { color: 0x7d8288, hardness: SPIKES.hardness, breakTime: SPIKES.breakTime,
  blastArmor: SPIKES.blastArmor, transparent: true, lightOpaque: false, shape: 'spikes',
  icon: '/textures/spike-barricade.svg' });
// Steam-powered drawbridge mechanism (a container: server/drawbridge.js) and
// the deck sections it lays. A broken deck section drops the planks it was
// built from.
define(BLOCK.DRAWBRIDGE, 'drawbridge', { color: 0x6b5a3e, transparent: true, hardness: DRAWBRIDGE.hardness, breakTime: DRAWBRIDGE.breakTime,
  tileEntity: 'drawbridge', shape: 'drawbridge', icon: '/textures/drawbridge.svg' });
define(BLOCK.BRIDGE_DECK, 'bridge deck', { color: 0x9a6f3c, transparent: true, hardness: DRAWBRIDGE.deckHardness, breakTime: DRAWBRIDGE.deckBreakTime,
  drops: BLOCK.PLANKS, dropCount: DRAWBRIDGE.sectionPlanks, shape: 'bridgeDeck', icon: '/textures/bridge-deck.svg' });
// Creative testing: gives unlimited steam to every pipe network touching it
// (server/fluids.js). Not craftable; only in the creative inventory.
define(BLOCK.STEAM_SOURCE, 'creative steam source', { color: 0xb46ad8, hardness: 1, breakTime: 0.3,
  icon: '/textures/steam-source.svg' });
// Signal blocks (shared/signals.js; simulated in server/signals.js). Every
// variant drops its plain item. Powered wire, lit gates and lamps glow.
const SIGNAL_LOOK = {
  wire: { solid: false, transparent: true, lightOpaque: false, blocksAttack: false, hardness: 0, breakTime: 0.1, shape: 'wire',
    color: SIGNALS.wireColor, icon: '/textures/signal-wire.svg' },
  lever: { solid: false, transparent: true, lightOpaque: false, blocksAttack: false, hardness: 0, breakTime: 0.3, shape: 'lever',
    color: 0x8a6a44, icon: '/textures/lever.svg' },
  button: { solid: false, transparent: true, lightOpaque: false, blocksAttack: false, hardness: 0, breakTime: 0.3, shape: 'button',
    color: 0x8a8a8a, icon: '/textures/button.svg' },
  plate: { solid: false, transparent: true, lightOpaque: false, blocksAttack: false, hardness: 0, breakTime: 0.5, shape: 'plate',
    color: 0xa07a4a, icon: '/textures/pressure-plate.svg' },
  daySensor: { transparent: true, hardness: 1, breakTime: 0.6, shape: 'daySensor', color: 0x6a5a44, icon: '/textures/day-sensor.svg' },
  clock: { transparent: true, hardness: 1, breakTime: 0.6, shape: 'clock', color: 0x7b7f86, icon: '/textures/clock.svg' },
  lamp: { hardness: 1, breakTime: 0.4, color: 0x5f5544, icon: '/textures/lamp.svg' },
  monkeySignal: { transparent: true, hardness: 1, breakTime: 0.6, shape: 'monkeySignal', color: 0x8a5a2b,
    icon: '/textures/monkey-signal.svg' },
};
for (const kind of SIGNAL_GATES) SIGNAL_LOOK[kind] = { transparent: true, hardness: 1, breakTime: 0.8, shape: 'gate',
  color: 0x7d7d80, icon: `/textures/gate-${kind}.svg` };
for (const id of signalBlockIds()) {
  const info = signalInfo(id), look = SIGNAL_LOOK[info.kind];
  const support = info.kind === 'plate' ? [0, -1, 0] : info.kind === 'lever' || info.kind === 'button'
    ? (info.attach < 0 ? [0, -1, 0] : [FACING_DIRS[info.attach][0], 0, FACING_DIRS[info.attach][1]]) : null;
  const emission = !info.on ? 0 : info.kind === 'wire' ? SIGNALS.wireEmission : info.kind === 'lamp' ? SIGNALS.lampEmission
    : SIGNAL_GATES.includes(info.kind) ? SIGNALS.gateEmission : info.kind === 'clock' || info.kind === 'monkeySignal' ? 3
      : info.kind === 'daySensor' ? 2 : 0;
  define(id, SIGNAL_NAMES[info.kind], { ...look, drops: info.base, support, emission, signal: info.kind, powered: info.on,
    ...(info.kind === 'wire' && info.on ? { color: SIGNALS.wirePowered } : {}),
    ...(info.kind === 'lamp' && info.on ? { color: 0xffe2a0 } : {}) });
}
// Crafts its chosen recipe from the chests around it on steam (server/assembler.js).
define(BLOCK.STEAM_ASSEMBLER, 'steam assembler', { color: 0x8d6b3e, hardness: ASSEMBLER.hardness, breakTime: ASSEMBLER.breakTime,
  tileEntity: 'assembler', shape: 'assembler', transparent: true, icon: '/textures/steam-assembler.svg' });
// Saves the blocks in a box beside it as a Blueprint item, or crafts a ready-made one (server/blueprints.js).
define(BLOCK.BLUEPRINT_BENCH, 'blueprint workbench', { color: 0x3f6fa8, breakTime: 1, tileEntity: 'blueprintBench',
  shape: 'blueprintBench', transparent: true, icon: '/textures/blueprint-bench.svg' });
define(BLOCK.SHRINE_BRICKS, 'shrine bricks', { color: 0x9a8f78, breakable: false, hardness: Infinity, drops: null });
// Where the Sky Merchant's airship docks (one per team). A container: items
// put in its selling slots are sold while he's docked; coins come out of
// the coin slots (server/containers.js, server/merchants.js).
define(BLOCK.MERCHANT_DEPOT, 'merchant depot', { color: 0x8a5a9e, hardness: 2, breakTime: 2,
  tileEntity: 'depot', icon: '/textures/merchant-depot.svg' });
define(BLOCK.MOSSY_STONE_BRICKS, 'mossy stone bricks', { color: 0x778a70, hardness: METALS.hardness.ironTierBlocks, breakTime: 1.5 });
define(BLOCK.CRACKED_STONE_BRICKS, 'cracked stone bricks', { color: 0x858480, hardness: METALS.hardness.ironTierBlocks, breakTime: 1.5 });
define(BLOCK.WATER, 'water', { solid: false, transparent: true, color: 0x3a6fd8, breakable: false, hardness: 0,
  skyFilter: LIGHTING.skyFilter.water });
for (let level = 1; level <= 7; level++) {
  define(BLOCK.WATER_FLOW_1 + level - 1, 'flowing water', {
    solid: false, transparent: true, color: 0x3a6fd8, breakable: false, hardness: 0, drops: null,
    skyFilter: LIGHTING.skyFilter.water,
  });
}
define(BLOCK.LAVA, 'lava', { solid:false, transparent:true, lightOpaque:false,
  color:ELEMENTAL.colors.lava, emission:ELEMENTAL.lavaEmission, breakable:false, hardness:0, drops:null });
for(let level=1;level<=ELEMENTAL.lavaFlowDistance;level++)define(BLOCK.LAVA_FLOW_1+level-1,'flowing lava',{
  solid:false,transparent:true,lightOpaque:false,color:ELEMENTAL.colors.lava,
  emission:ELEMENTAL.lavaEmission,breakable:false,hardness:0,drops:null });
define(BLOCK.BASALT,'basalt',{color:ELEMENTAL.colors.basalt,hardness:ELEMENTAL.blocks.basaltHardness,breakTime:ELEMENTAL.blocks.rockBreakTime});
define(BLOCK.ASH,'ash',{color:ELEMENTAL.colors.ash,breakTime:ELEMENTAL.blocks.ashBreakTime});
define(BLOCK.MAGMA,'magma block',{color:ELEMENTAL.colors.magma,hardness:ELEMENTAL.blocks.magmaHardness,breakTime:ELEMENTAL.blocks.rockBreakTime,
  emission:ELEMENTAL.magmaEmission});
define(BLOCK.SNOW,'snow block',{color:ELEMENTAL.colors.snow,breakTime:ELEMENTAL.blocks.snowBreakTime});
define(BLOCK.PACKED_ICE,'packed ice',{color:ELEMENTAL.colors.packedIce,hardness:ELEMENTAL.blocks.packedIceHardness,breakTime:ELEMENTAL.blocks.rockBreakTime});
define(BLOCK.ICE,'ice',{color:ELEMENTAL.colors.ice,transparent:true,lightOpaque:false,hardness:ELEMENTAL.blocks.iceHardness,breakTime:ELEMENTAL.blocks.iceBreakTime});
define(BLOCK.COBBLE,'cobble',{color:ELEMENTAL.colors.cobble,hardness:ELEMENTAL.blocks.cobbleHardness,breakTime:ELEMENTAL.blocks.rockBreakTime});
define(BLOCK.BASALT_BRICKS, 'basalt bricks', { color: 0x29292d, hardness: FIRE_TEMPLE.brickHardness, breakTime: FIRE_TEMPLE.brickBreakTime });
define(BLOCK.CHISELED_BASALT, 'chiseled basalt', { color: 0x39343a, hardness: FIRE_TEMPLE.brickHardness, breakTime: FIRE_TEMPLE.brickBreakTime });
define(BLOCK.FIRE_PORTAL, 'fire portal', { color: 0xff6a27, solid: false, transparent: true,
  lightOpaque: false, blocksAttack: false, breakable: false, hardness: Infinity, drops: null, emission: FIRE_TEMPLE.portalEmission });
define(BLOCK.OBSIDIAN, 'obsidian', { color: 0x19171e, hardness: FIRE_TEMPLE.obsidianHardness, breakTime: FIRE_TEMPLE.brickBreakTime });
// Keeps are built by world gen around each flag. No tool is strong enough.
define(BLOCK.KEEP, 'keep', { color: 0x4b5263, hardness: Infinity });
define(BLOCK.PEDESTAL, 'pedestal', { color: 0xd4af37, hardness: Infinity });
define(BLOCK.WOOD, 'wood', { color: 0x6b4a2b, breakTime: 1 });
for (const id of [BLOCK.WOOD_X, BLOCK.WOOD_Z]) define(id, 'wood', { color: 0x6b4a2b, breakTime: 1, drops: BLOCK.WOOD });
// Branches stay in trees but aren't an item: breaking one drops a log.
define(BLOCK.BRANCH, 'branch', { color: 0x6b4a2b, breakTime: TREE_SETTINGS.branchBreakTime,
  transparent: true, lightOpaque: false, shape: 'branch', icon: '/textures/branch.svg', drops: BLOCK.WOOD });
define(BLOCK.LEAVES, 'leaves', { color: WORLD_LOOK.leaves, breakTime: 0.2, drops: null });
// Central core blocks. Crystals glow but are not signal sources.
define(BLOCK.CRYSTAL, 'glow crystal', { color: 0x8fe8ff, hardness: 2, breakTime: 1.2,
  emission: CORE.crystalCrater.crystalEmission });
define(BLOCK.METEORITE, 'meteorite stone', { color: 0x2b2a33, hardness: 3, breakTime: 3 });
define(BLOCK.VOID_STONE, 'void stone', { color: 0x1d1726, hardness: 3, breakTime: 2.5 });
define(BLOCK.MOSS, 'moss', { color: 0x3f6b2f, breakTime: 0.5, drops: BLOCK.DIRT });
// The Great Tree's leaves: like leaves, but sky light filters through them
// (LIGHTING.skyFilter), so its canopy shades the ground instead of blacking it out.
define(BLOCK.GIANT_LEAVES, 'leaves', { color: WORLD_LOOK.leaves, breakTime: 0.2, drops: null,
  lightOpaque: false, skyFilter: LIGHTING.skyFilter.giantLeaves });
// The Great Tree's wood (no rings: it is bark all round, since so much of it
// is exposed on top) and the planks it makes.
define(BLOCK.ANCIENT_WOOD, 'ancient wise wood', { color: 0x5a4a3b, breakTime: 1.5 });
define(BLOCK.ANCIENT_PLANKS, 'ancient wise planks', { color: 0x8c6e50, breakTime: 0.8 });
define(BLOCK.SAPLING, 'sapling', { color: 0x50a346, solid: false, transparent: true,
  breakTime: 0.15, drops: ITEM.TREE_SEED, shape: 'sapling' });
define(BLOCK.PLANKS, 'planks', { color: 0xb58a55, breakTime: 0.8 });
define(BLOCK.IRON_ORE, 'iron ore', { color: 0xb88a6a, hardness: METALS.hardness.ironOre, breakTime: 2 });
define(BLOCK.COPPER_ORE, 'copper ore', { color: 0xb87342, hardness: METALS.hardness.copperOre, breakTime: 2 });
define(BLOCK.TIN_ORE, 'tin ore', { color: 0xb7c6cc, hardness: METALS.hardness.tinOre, breakTime: 2 });
define(BLOCK.GLASS, 'glass', { color: 0xc9edf5, transparent: true, lightOpaque: false,
  hardness: 1, breakTime: 0.4, icon: '/textures/glass.svg' });
define(BLOCK.SAND, 'sand', { color: 0xdccf8e, breakTime: 0.5 });
// Right click opens a crafting screen. Transparent: the table is inset from its cell.
define(BLOCK.WORKBENCH, 'workbench', { color: 0xa0703f, breakTime: 1, shape: 'workbench', transparent: true,
  icon: '/textures/workbench.svg' });
// Furnaces and chests have their own inventory (server/containers.js);
// breaking one drops what's inside.
for (const id of FACED[BLOCK.FURNACE]) {
  define(id, 'furnace', {
    color: 0x6e6e72, hardness: 2, breakTime: 1.5, tileEntity: 'furnace', shape: 'furnace', drops: BLOCK.FURNACE,
    icon: '/textures/furnace.svg',
  });
}
for (const id of FACED[BLOCK.ALLOY_FURNACE]) {
  define(id, 'alloy furnace', {
    color: 0x9b765d, hardness: 2, breakTime: 1.5, tileEntity: 'alloyFurnace', shape: 'furnace', drops: BLOCK.ALLOY_FURNACE,
    icon: '/textures/alloy-furnace.svg',
  });
}
define(BLOCK.BRONZE_PIPE, 'bronze pipe', { color: 0xb8793e, hardness: FLUID.blocks.hardness, breakTime: FLUID.blocks.pipeBreakTime,
  transparent: true, lightOpaque: false, shape: 'pipe', icon: '/textures/bronze-pipe.svg' });
define(BLOCK.FLUID_TANK, 'fluid tank', { color: 0x8c9a9d, hardness: FLUID.blocks.hardness, breakTime: FLUID.blocks.tankBreakTime,
  transparent: true, lightOpaque: false, shape: 'fluidTank', tileEntity: 'tank', icon: '/textures/fluid-tank.svg' });
for (const id of FACED[BLOCK.FLUID_PUMP]) define(id, 'fluid pump', {
  color: 0x98683e, hardness: FLUID.blocks.hardness, breakTime: FLUID.blocks.pumpBreakTime, drops: BLOCK.FLUID_PUMP,
  shape: 'fluidPump', transparent: true, icon: '/textures/fluid-pump.svg',
});
define(BLOCK.BOILER, 'boiler', { color: 0x797b7c, hardness: FLUID.blocks.hardness, breakTime: FLUID.blocks.boilerBreakTime,
  tileEntity: 'boiler', shape: 'boiler', transparent: true, icon: '/textures/boiler.svg' });
define(BLOCK.CRUSHER, 'crusher', { color: 0x555c61, hardness: FLUID.blocks.hardness, breakTime: FLUID.blocks.crusherBreakTime,
  tileEntity: 'crusher', shape: 'crusher', transparent: true, icon: '/textures/crusher.svg' });
for (const id of FACED[BLOCK.CHEST]) {
  define(id, 'chest', {
    color: 0x9c6b30, breakTime: 1, tileEntity: 'chest', shape: 'chest', transparent: true, drops: BLOCK.CHEST,
    icon: '/textures/chest.svg',
  });
}
// Thin shapes: neighbours draw their faces against them (transparent).
for (let facing = 0; facing < 4; facing++) {
  define(ladderBlock(facing), 'ladder', {
    solid: false, transparent: true, shape: 'ladder', color: 0x9a6b3c, breakTime: 0.4, drops: ITEM.LADDER,
  });
  for (const open of [false, true]) {
    for (const upper of [false, true]) {
      // Breaking either half drops one door; the server handles the pair.
      define(doorBlock(facing, open, upper), 'door', {
        solid: !open, transparent: true, lightOpaque: !open, shape: 'door', color: 0x8b5a2b, breakTime: 0.6, drops: ITEM.DOOR,
      });
      define(doorBlock(facing, open, upper, true), 'reinforced door', {
        solid: !open, transparent: true, lightOpaque: !open, shape: 'door', color: 0xa5a8ac,
        hardness: METALS.hardness.ironTierBlocks, breakTime: 2, drops: ITEM.REINFORCED_DOOR,
      });
    }
  }
}

// Anvils hold one item to reroll its modifiers (server/containers.js). The
// horn points the way the front faces.
for (const id of FACED[BLOCK.ANVIL]) {
  define(id, 'anvil', {
    color: 0x3b3d42, hardness: 2, breakTime: 2, tileEntity: 'anvil', shape: 'anvil', transparent: true, drops: BLOCK.ANVIL,
  });
}
define(BLOCK.SCORCHED_EARTH, 'scorched earth', { color: 0x3a2f29, breakTime: 0.5, drops: BLOCK.DIRT });
define(BLOCK.ARROW_TURRET, 'arrow turret', { color: 0x85888c, hardness: 3, breakTime: 2 });
// Dark, soft and solid: players can stand on it and dig through it by hand.
// Daylight seeps through it, so its hollow inside isn't pitch black.
define(BLOCK.STORM_CLOUD, 'storm cloud', { color: 0x4d5059, breakTime: 0.35, lightOpaque: false });

// Rope breaks in one tick and leaves nothing behind.
define(BLOCK.ROPE, 'rope', {
  solid: false, transparent: true, shape: 'rope', color: 0xb89a62, breakTime: 0, drops: null,
});

// Plants that drop (themselves, and wheat seeds from tufts and ferns) only
// when broken with a hoe. Mushrooms and glow moss drop however they break.
export const HOE_DROPS = new Set(VEGETATION_IDS.filter((id) =>
  id !== BLOCK.MUSHROOM && id !== BLOCK.GLOW_MUSHROOM && id !== BLOCK.GLOW_MOSS));

// What breaking a block yields, as [{ item, count }] (doors aside, which the
// server drops as a pair). Random parts use `random` (0..1). `tool` is the
// breaking item's tool kind ('hoe', 'hammer'...), or null (bare hands, or
// not broken by anyone: explosions, lost support).
export function blockDrops(id, random = Math.random, tool = null) {
  const out = [];
  if (HOE_DROPS.has(id) && tool !== 'hoe') return out;
  const crop = cropAt(id);
  if (crop) {
    if (crop.stage === crop.crop.stages.length - 1) {
      const [lo, hi] = FARMING.matureSeeds;
      out.push({ item: crop.crop.produce, count: 1 }, { item: crop.crop.seed, count: lo + Math.floor(random() * (hi - lo + 1)) });
    } else out.push({ item: crop.crop.seed, count: 1 });
    return out;
  }
  const drop = getBlockDef(id).drops;
  if (drop !== null && drop !== undefined) out.push({ item: drop, count: getBlockDef(id).dropCount ?? 1 });
  if (id === BLOCK.LEAVES && random() < SAPLING_DROP_CHANCE) out.push({ item: ITEM.TREE_SEED, count: 1 });
  if ((id === BLOCK.GRASS_TUFT || id === BLOCK.FERN) && random() < FARMING.seedFromGrass) out.push({ item: ITEM.WHEAT_SEEDS, count: 1 });
  return out;
}

export function getBlockDef(id) {
  return defs[id] ?? defs[BLOCK.AIR];
}

// Enumerate the actual registry, including air and encoded block variants.
export function registeredBlockIds() { return defs.filter(Boolean).map(d => d.id); }
export function creativeBlockIds() { return registeredBlockIds(); }

export function isSolid(id) {
  return getBlockDef(id).solid;
}

export function isTransparent(id) {
  return getBlockDef(id).transparent;
}

// Blocks the crosshair stops on: anything you can collide with or mine.
export function isTargetable(id) {
  const def = getBlockDef(id);
  return def.solid || def.breakable || isLiquid(id);
}

// Ticks the break button must be held on a block before it breaks, with a
// tool of the given speed (shared/tools.js; hands are 1).
export function breakTicks(id, speed = 1, breakAny = false) {
  if (breakAny) return 1;
  return Math.max(1, Math.round((getBlockDef(id).breakTime * TICK_RATE) / speed));
}

export function canBreak(id, toolStrength) {
  const def = getBlockDef(id);
  return def.breakable && toolStrength >= def.hardness;
}

// Mining still targets decorations; combat rays explicitly pass through them.
export function blocksAttack(id) { return isTargetable(id) && !isLiquid(id) && getBlockDef(id).blocksAttack; }

export const TREE_SIDES = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
// Whether a lever, button or pressure plate attached to this block powers it
// (server/signals.js): only solid, full-cube building blocks. No glass,
// leaves, doors, ladders, rope, signal blocks, shaped blocks or containers
// and machines (anything with a tile entity).
export function conductsPower(id) {
  const def = getBlockDef(id);
  return !!def && def.solid && !def.transparent && !def.shape && !def.tileEntity && !def.signal && id !== BLOCK.LEAVES;
}
export function isTreeSupport(id) { return isLog(id) || id === BLOCK.BRANCH || id === BLOCK.LEAVES; }
export function isDecayingTreeBlock(id) { return id === BLOCK.LEAVES || id === BLOCK.BRANCH; }
// Cache all neighbour masks once. Physics, raycasts and meshing use the same
// disjoint boxes: a square core plus up to six arms, with no hidden cube.
const branchShapes = Array.from({ length: 64 }, (_, mask) => {
  const lo = (1 - TREE_SETTINGS.branchWidth) / 2, hi = 1 - lo;
  const boxes = [[lo,lo,lo,hi,hi,hi]];
  boxes[0].hiddenFaces=0;
  TREE_SIDES.forEach((side, i) => {
    if (!(mask & (1 << i))) return;
    const box = [lo,lo,lo,hi,hi,hi], axis = side.findIndex(v => v !== 0);
    if (side[axis] > 0) { box[axis] = hi; box[axis+3] = 1; }
    else { box[axis] = 0; box[axis+3] = lo; }
    box.hiddenFaces=1<<i;
    boxes[0].hiddenFaces |= 1<<(i^1);
    boxes.push(box);
  });
  return boxes;
});
export function branchBoxes(world, x, y, z) {
  let mask = 0;
  TREE_SIDES.forEach(([dx,dy,dz], i) => {
    if (isTreeSupport(world.getBlock(x+dx,y+dy,z+dz))) mask |= 1 << i;
  });
  return branchShapes[mask];
}
