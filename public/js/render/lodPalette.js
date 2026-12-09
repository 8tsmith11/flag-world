import * as THREE from 'three';
import { BLOCK_TEXTURE as C } from '/shared/config.js';
import { BLOCK, getBlockDef } from '/shared/blocks.js';
import { blockFaceTiles, TEXTURE_TILES } from '/shared/blockTextures.js';

const linear = Float32Array.from({ length: 256 }, (_, channel) => new THREE.Color().setRGB(channel / 255, 0, 0, THREE.SRGBColorSpace).r);

function average(pixels, stride, x, y, width, height) {
  let r = 0, g = 0, b = 0, sum = 0;
  for (let row = y; row < y + height; row++) for (let col = x; col < x + width; col++) {
    const i = (row * stride + col) * 4, alpha = pixels[i + 3];
    r += linear[pixels[i]] * alpha; g += linear[pixels[i + 1]] * alpha; b += linear[pixels[i + 2]] * alpha;
    sum += alpha;
  }
  return sum ? [r / sum, g / sum, b / sum] : [0, 0, 0];
}

// Use the actual pixels sent to the detailed atlas, excluding its gutters.
export function lodPalette(atlas, lava) {
  const pixels = atlas.getContext('2d').getImageData(0, 0, atlas.width, atlas.height).data;
  const tiles = new Map(), pad = (C.tileStride - C.tileSize) / 2;
  TEXTURE_TILES.forEach((name, index) => {
    const x = index % C.atlasColumns * C.tileStride + pad;
    const y = Math.floor(index / C.atlasColumns) * C.tileStride + pad;
    tiles.set(name, average(pixels, atlas.width, x, y, C.tileSize, C.tileSize));
  });
  const lavaPixels = lava.getContext('2d').getImageData(0, 0, lava.width, lava.height).data;
  const lavaColor = average(lavaPixels, lava.width, 0, 0, lava.width, lava.height);
  const colors = new Float32Array(256 * 9);
  for (let id = 0; id < 256; id++) {
    const def = getBlockDef(id), color = new THREE.Color(def.color ?? 0x808080).toArray();
    const faces = id === BLOCK.BRANCH ? { top: 'woodEnds', side: 'woodSides', bottom: 'woodEnds' } : blockFaceTiles(id);
    for (const [channel, face] of ['top', 'side', 'bottom'].entries()) {
      colors.set(id === BLOCK.LAVA ? lavaColor : tiles.get(faces?.[face]) ?? color, id * 9 + channel * 3);
    }
  }
  return colors;
}
