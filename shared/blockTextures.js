import { BLOCK_TEXTURE as C } from './config.js';
import { BLOCK, blockBase, getBlockDef } from './blocks.js';
export const TEXTURE_TILES = ['ore', 'copperOre', 'tinOre', 'bricks', 'mossyBricks', 'crackedBricks', 'planks', 'woodSides', 'woodEnds', 'quarry', 'goblinBricks', 'torch', 'basaltBricks', 'chiseledBasalt', 'reinforcedWall', 'depotSide', 'depotTop', 'shrineBricks', 'farmland',
  'grassTop', 'dirt', 'stone', 'lamp', 'lampLit',
  'sand', 'leaves', 'giantLeaves', 'scorchedEarth', 'basalt', 'ash', 'magma', 'snow', 'packedIce', 'ice', 'cobble',
  'obsidian', 'crystal', 'meteorite', 'voidStone', 'moss', 'ancientWood', 'ancientPlanks',
  'gateAnd', 'gateOr', 'gateXor', 'gateNot', 'gateDelay', 'gateLatch', 'gateExtender'];
// A gate's name plate (render/signalParts.js): its tile, and the plate's
// width over its height, which the tile's lettering is drawn for.
export const gateLabelTile = (kind) => `gate${kind[0].toUpperCase()}${kind.slice(1)}`;
export const GATE_LABEL_ASPECT = 0.8 / 0.34;
export const ATLAS_ROWS = 2 ** Math.ceil(Math.log2(Math.ceil(TEXTURE_TILES.length / C.atlasColumns)));
export function atlasUV(tile, u, v) {
  const index = TEXTURE_TILES.indexOf(tile), pad = (C.tileStride - C.tileSize) / 2;
  return [(index % C.atlasColumns * C.tileStride + pad + u * C.tileSize) / (C.atlasColumns * C.tileStride),
    1 - (Math.floor(index / C.atlasColumns) * C.tileStride + pad + (1 - v) * C.tileSize) / (ATLAS_ROWS * C.tileStride)];
}

// Full blocks drawn with one atlas tile on every face.
export const TILE_OF = {
  [BLOCK.GRASS]: 'grassTop', [BLOCK.DIRT]: 'dirt', [BLOCK.STONE]: 'stone', [BLOCK.SAND]: 'sand',
  [BLOCK.LEAVES]: 'leaves', [BLOCK.GIANT_LEAVES]: 'giantLeaves', [BLOCK.SCORCHED_EARTH]: 'scorchedEarth',
  [BLOCK.BASALT]: 'basalt', [BLOCK.ASH]: 'ash', [BLOCK.MAGMA]: 'magma', [BLOCK.SNOW]: 'snow',
  [BLOCK.PACKED_ICE]: 'packedIce', [BLOCK.ICE]: 'ice', [BLOCK.COBBLE]: 'cobble', [BLOCK.OBSIDIAN]: 'obsidian',
  [BLOCK.CRYSTAL]: 'crystal', [BLOCK.METEORITE]: 'meteorite', [BLOCK.VOID_STONE]: 'voidStone', [BLOCK.MOSS]: 'moss',
  [BLOCK.ANCIENT_WOOD]: 'ancientWood', [BLOCK.ANCIENT_PLANKS]: 'ancientPlanks',
};
// Other textured cubes, as the mesher draws them.
const SAME = {
  [BLOCK.PLANKS]: 'planks', [BLOCK.IRON_ORE]: 'ore', [BLOCK.COPPER_ORE]: 'copperOre', [BLOCK.TIN_ORE]: 'tinOre',
  [BLOCK.STONE_BRICKS]: 'bricks', [BLOCK.MOSSY_STONE_BRICKS]: 'mossyBricks', [BLOCK.CRACKED_STONE_BRICKS]: 'crackedBricks',
  [BLOCK.BASALT_BRICKS]: 'basaltBricks', [BLOCK.CHISELED_BASALT]: 'chiseledBasalt', [BLOCK.GOBLIN_BRICKS]: 'goblinBricks',
  [BLOCK.POISON_TRAP]: 'goblinBricks', [BLOCK.REINFORCED_WALL]: 'reinforcedWall', [BLOCK.SHRINE_BRICKS]: 'shrineBricks',
  [BLOCK.QUARRY_STONE]: 'quarry',
};
// The tiles on a block's faces ({ top, bottom, side }), or null for blocks
// drawn in plain colour or as shapes. Item models and icons use it.
export function blockFaceTiles(id) {
  const base = blockBase(id).base ?? id;
  const one = TILE_OF[id] ?? SAME[id] ?? SAME[base];
  if (one) return { top: one, bottom: one, side: one };
  if (id === BLOCK.WOOD) return { top: 'woodEnds', bottom: 'woodEnds', side: 'woodSides' };
  if (id === BLOCK.FARMLAND) return { top: 'farmland', bottom: 'dirt', side: 'dirt' };
  if (id === BLOCK.MERCHANT_DEPOT) return { top: 'depotTop', bottom: 'depotTop', side: 'depotSide' };
  if (getBlockDef(id)?.signal === 'lamp') { const t = getBlockDef(id).powered ? 'lampLit' : 'lamp'; return { top: t, bottom: t, side: t }; }
  return null;
}
