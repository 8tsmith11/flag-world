import { plantUV } from './plantAtlas.js';
import { atlasUV, TILE_OF } from '/shared/blockTextures.js';
// Builds vertex buffers for one chunk, emitting only faces that border a
// transparent block of a different type. Opaque and transparent (water) blocks
// go into separate buffers so they can use different materials.

import { chunkKey, Chunk } from '/shared/world.js';
import { CHUNK_SIZE, LIGHTING as C, VEGETATION as P, GLASS_SETTINGS } from '/shared/config.js';
import { BLOCK, getBlockDef, LADDER_DEPTH, ladderFacing, doorState, blockBase, isWater, waterLevel, isLava, lavaLevel, isSolid, branchBoxes, fluidKind, isLog, logAxis } from '/shared/blocks.js';
import { PUMP_PARTS, BOILER_PARTS, CRUSHER_PARTS, pipeParts, tankFrameParts } from '/shared/fluidModels.js';
import { FLUID_FACES } from '/shared/fluidFaces.js';
import { ANVIL_PARTS } from './anvilParts.js';
import { WORKBENCH_PARTS, FURNACE_PARTS, CHEST_PARTS } from './blockParts.js';
import { DEFENSE_SHAPES } from './defenseParts.js';
import { automationParts } from './signalParts.js';

// Workers load Three from its vendor URL; pages use the import map.

// Both construct the same mesher, including colors, shapes and illumination.
export function createChunkMesher(THREE) {
  // Corner offsets are wound counter-clockwise when viewed from outside.
  // Triangles per face: (0,1,2) and (2,1,3). `shade` fakes directional variation.
  const FACES = [
    { dir: [-1, 0, 0], shade: 0.8, corners: [[0, 1, 0], [0, 0, 0], [0, 1, 1], [0, 0, 1]] },
    { dir: [1, 0, 0], shade: 0.8, corners: [[1, 1, 1], [1, 0, 1], [1, 1, 0], [1, 0, 0]] },
    { dir: [0, -1, 0], shade: 0.55, corners: [[1, 0, 1], [0, 0, 1], [1, 0, 0], [0, 0, 0]] },
    { dir: [0, 1, 0], shade: 1.0, corners: [[0, 1, 1], [1, 1, 1], [0, 1, 0], [1, 1, 0]] },
    { dir: [0, 0, -1], shade: 0.7, corners: [[1, 0, 0], [0, 0, 0], [1, 1, 0], [0, 1, 0]] },
    { dir: [0, 0, 1], shade: 0.7, corners: [[0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]] },
  ];
  FACES.forEach((face,i)=>{
    face.shade=C.faceShades[i];
    const axes=[0,1,2].filter(axis=>face.dir[axis]===0);
    face.samples=face.corners.map(corner=>{
      const a=[...face.dir],b=[...face.dir],d=[...face.dir];
      a[axes[0]]+=corner[axes[0]]?1:-1;
      b[axes[1]]+=corner[axes[1]]?1:-1;
      d[axes[0]]=a[axes[0]];d[axes[1]]=b[axes[1]];
      return [a,b,d];
    });
  });

  // Linear-space colors per block id, converted once.
  const colorCache = new Map();
  function blockColor(id) {
    let c = colorCache.get(id);
    if (!c) {
      c = new THREE.Color().setHex(getBlockDef(id).color);
      colorCache.set(id, c);
    }
    return c;
  }

  // Linear-space colors for shape part hex colors, converted once.
  const hexCache = new Map();
  function hexColor(hex) {
    let c = hexCache.get(hex);
    if (!c) {
      c = new THREE.Color().setHex(hex);
      hexCache.set(hex, c);
    }
    return c;
  }

  const WHITE = new THREE.Color(1, 1, 1);
  // Water surface darkening by depth below: none above `start` blocks, down
  // to (1 - darkest) at `full` blocks or more.
  const WATER_DEPTH = { start: 4, full: 48, darkest: 0.78 };

  // Small deterministic per-block brightness jitter so flat colors read as texture.
  function jitter(x, y, z) {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return 0.94 + (((h ^ (h >>> 16)) & 0xff) / 255) * 0.12;
  }

  function createBuffers(animated=false) {
    return { animated, positions: [], normals: [], colors: [], uvs: [], lights: [], wind: [], flow: [], indices: [] };
  }

  // Face samples are outside the solid cell. Never average illumination across
  // an opaque side/corner, which would visibly leak through thin walls.
  let lightingWorld;
  let lightSamples, lightBlocks, lightOrigin;
  const LIGHT_SPAN = CHUNK_SIZE + 2;
  const lightIndex = (x,y,z) => x-lightOrigin.x + LIGHT_SPAN*(z-lightOrigin.z + LIGHT_SPAN*(y-lightOrigin.y));
  // The padded cache serves both face visibility and light sampling. Interior
  // rows come straight from the chunk; only its boundary needs world lookups.
  function meshBlock(x,y,z) {
    const i = lightIndex(x,y,z);
    if (lightBlocks[i] < 0) lightBlocks[i] = lightingWorld.getBlock(x,y,z);
    return lightBlocks[i];
  }
  function lightingBlock(x,y,z) { return getBlockDef(meshBlock(x,y,z)); }
  const local = n => (n % CHUNK_SIZE + CHUNK_SIZE) % CHUNK_SIZE;
  function sampleLight(x,y,z) {
    const key = lightIndex(x,y,z);
    const cached = lightSamples[key];
    if (cached) return cached;
    const def=lightingBlock(x,y,z);
    if(def.lightOpaque)return lightSamples[key] = [0,0,0];
    const cx=Math.floor(x/CHUNK_SIZE),cy=Math.floor(y/CHUNK_SIZE),cz=Math.floor(z/CHUNK_SIZE);
    const data=lightingWorld.meshLight?.(cx,cy,cz)??lightingWorld.lightChunks?.get(chunkKey(cx,cy,cz));
    const i=Chunk.index(local(x),local(y),local(z));
    const value = [Math.min(C.maxLevel,Math.max(def.emission, data?.light[i]??0))/C.maxLevel,(data?.sky[i]??0)/255,(data?.void[i]??0)/255];
    lightSamples[key] = value;
    return value;
  }
  const faceValues=Array.from({length:4},()=>({ao:0,block:0,sky:0,void:0}));
  function faceLighting(face,x,y,z) {
    const normal=face.dir;
    const center=sampleLight(x+normal[0],y+normal[1],z+normal[2]);
    for(let i=0;i<4;i++) {
      const [a,b,d]=face.samples[i];
      const sideA=lightingBlock(x+a[0],y+a[1],z+a[2]).lightOpaque;
      const sideB=lightingBlock(x+b[0],y+b[1],z+b[2]).lightOpaque;
      const diagonal=lightingBlock(x+d[0],y+d[1],z+d[2]).lightOpaque;
      const occupied=sideA&&sideB?3:Number(sideA)+Number(sideB)+Number(diagonal);
      let block=center[0],sky=center[1],voidLight=center[2],count=1;
      if(!sideA){const s=sampleLight(x+a[0],y+a[1],z+a[2]);block+=s[0];sky+=s[1];voidLight+=s[2];count++;}
      if(!sideB){const s=sampleLight(x+b[0],y+b[1],z+b[2]);block+=s[0];sky+=s[1];voidLight+=s[2];count++;}
      if(!sideA&&!sideB&&!diagonal){const s=sampleLight(x+d[0],y+d[1],z+d[2]);block+=s[0];sky+=s[1];voidLight+=s[2];count++;}
      const value=faceValues[i];value.ao=C.ao[occupied];
      value.block=block/count;value.sky=sky/count;value.void=voidLight/count;
    }
    return faceValues;
  }
  function finishQuad(buf,base,values) {
    if(values[0].ao+values[3].ao > values[1].ao+values[2].ao)
      buf.indices.push(base,base+1,base+3,base,base+3,base+2);
    else buf.indices.push(base,base+1,base+2,base+2,base+1,base+3);
  }
  function pushFace(buf, face, x, y, z, color, light, tile = null, swap = false) {
    const base=buf.positions.length/3, values=faceLighting(face,x,y,z);
    face.corners.forEach(([cx,cy,cz],i)=>{
      buf.positions.push(x+cx,y+cy,z+cz);buf.normals.push(...face.dir);
      const v=values[i],shade=light*v.ao;buf.colors.push(color.r*shade,color.g*shade,color.b*shade);
      buf.lights.push(v.block,v.sky,v.void);
      let u=face.dir[0]?cz:cx,vv=face.dir[1]?cz:cy;if(swap)[u,vv]=[vv,u];
      buf.uvs.push(...(tile?atlasUV(tile,u,vv):[u,vv]));
    });
    finishQuad(buf,base,values);
  }

  function pushFaceRect(buf, face, x, y, z, u0, v0, u1, v1, color, light, offset = 0.002) {
    const base = buf.positions.length / 3;
    for (const [u, v] of [[u0, v0], [u0, v1], [u1, v0], [u1, v1]]) {
      const left = face.corners[0], lowerLeft = face.corners[1];
      const right = face.corners[2], lowerRight = face.corners[3];
      for (let axis = 0; axis < 3; axis++) {
        const position = left[axis] * (1 - u) * (1 - v)
          + lowerLeft[axis] * (1 - u) * v
          + right[axis] * u * (1 - v) + lowerRight[axis] * u * v;
        buf.positions.push([x, y, z][axis] + position + face.dir[axis] * offset);
        buf.normals.push(face.dir[axis]);
      }
      buf.colors.push(color.r * light, color.g * light, color.b * light);
      buf.lights.push(...sampleLight(x + face.dir[0], y + face.dir[1], z + face.dir[2]));
      buf.uvs.push(u, v);
    }
    buf.indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
  }

  // Deterministic hairline cracks over a dark face. A separate unlit buffer
  // gives a few segments a faint glow in caves without adding a texture file.
  function pushQuarryFace(opaque, glow, face, x, y, z, light) {
    pushFace(opaque, face, x, y, z, hexColor(0x303840), light);
    let seed = Math.imul(x + 71, 73856093) ^ Math.imul(y + 37, 19349663)
      ^ Math.imul(z + 13, 83492791) ^ Math.imul(face.dir[0] + 3 * face.dir[1] + 9 * face.dir[2], 2654435761);
    const next = () => { seed = Math.imul(seed ^ (seed >>> 15), 2246822519); return (seed >>> 0) / 4294967296; };
    for (let i = 0; i < 6; i++) {
      const u = 0.08 + next() * 0.72, v = 0.08 + next() * 0.72;
      const horizontal = next() < 0.5;
      const length = 0.08 + next() * 0.22;
      const rect = horizontal ? [u, v, Math.min(0.94, u + length), v + 0.018]
        : [u, v, u + 0.018, Math.min(0.94, v + length)];
      pushFaceRect(opaque, face, x, y, z, ...rect, hexColor(0x101a20), light, 0.004);
      if (i % 3 === 0) pushFaceRect(glow, face, x, y, z, ...rect, hexColor(0x579da6), 0.55, 0.006);
    }
  }

  function pushPatternedFace(buf, face, x, y, z, id, light) {
    const brick = id === BLOCK.STONE_BRICKS || id === BLOCK.MOSSY_STONE_BRICKS
      || id === BLOCK.CRACKED_STONE_BRICKS;
    const base = brick ? 0x555752 : isLog(id) ? 0x4c331f : 0x7b5731;
    pushFace(buf, face, x, y, z, hexColor(base), light);
    if (brick) {
      const tile = blockColor(id);
      for (let row = 0; row < 3; row++) {
        for (let column = -1; column < 3; column++) {
          const shift = row % 2 ? 0.22 : 0;
          const u0 = Math.max(0.012, column * 0.5 + shift + 0.014);
          const u1 = Math.min(0.988, (column + 1) * 0.5 + shift - 0.014);
          if (u1 <= u0) continue;
          const v0 = row / 3 + 0.016, v1 = (row + 1) / 3 - 0.016;
          pushFaceRect(buf, face, x, y, z, u0, v0, u1, v1, tile, light * (0.94 + row * 0.03));
          if (id === BLOCK.MOSSY_STONE_BRICKS && (row + column + x + z) % 3 === 0) {
            pushFaceRect(buf, face, x, y, z, u0 + 0.04, v1 - 0.06,
              Math.min(u1, u0 + 0.2), v1 - 0.02, hexColor(0x466b40), light, 0.004);
          }
          if (id === BLOCK.CRACKED_STONE_BRICKS && (row + column + x + y) % 2 === 0) {
            const middle = (u0 + u1) / 2;
            pushFaceRect(buf, face, x, y, z, middle, v0 + 0.03,
              middle + 0.018, v1 - 0.03, hexColor(0x424541), light, 0.004);
          }
        }
      }
    } else if (id === BLOCK.PLANKS) {
      for (let row = 0; row < 4; row++) {
        const color = hexColor(row % 2 ? 0xb58a55 : 0xa87c48);
        pushFaceRect(buf, face, x, y, z, 0.01, row / 4 + 0.012,
          0.99, (row + 1) / 4 - 0.012, color, light);
        const seam = row % 2 ? 0.35 : 0.68;
        pushFaceRect(buf, face, x, y, z, seam, row / 4 + 0.015,
          seam + 0.012, (row + 1) / 4 - 0.015, hexColor(0x704b2c), light, 0.004);
      }
    } else if (face.dir[1] !== 0) {
      for (let ring = 0; ring < 3; ring++) {
        const inset = 0.1 + ring * 0.13;
        pushFaceRect(buf, face, x, y, z, inset, inset, 1 - inset, 1 - inset,
          hexColor(ring % 2 ? 0xb18857 : 0x9b7245), light, 0.002 + ring * 0.002);
      }
    } else {
      for (let stripe = 0; stripe < 5; stripe++) {
        const u = 0.08 + stripe * 0.19;
        pushFaceRect(buf, face, x, y, z, u, 0.02, u + 0.04, 0.98,
          hexColor(stripe % 2 ? 0x805634 : 0x694528), light);
      }
    }
  }

  // flow: [u, v, foam] per face: the direction (in the face's world-aligned
  // texture coordinates) its surface pattern slides, and how much foam it has.
  function pushWaterFace(buf, face, x, y, z, color, light, heights, molten=false, flow=null) {
    const base = buf.positions.length / 3;
    for (const [cx, cy, cz] of face.corners) {
      buf.positions.push(x + cx, y + (cy ? heights[cx + 2 * cz] : 0), z + cz);
      buf.normals.push(...face.dir);
      buf.colors.push(color.r * light, color.g * light, color.b * light);
      buf.lights.push(...sampleLight(x + face.dir[0], y + face.dir[1], z + face.dir[2]));
      const u=face.dir[1]?x+cx:face.dir[0]?z+cz:x+cx;
      const v=face.dir[1]?z+cz:y+(cy?heights[cx+2*cz]:0);
      buf.uvs.push(u,v);
      buf.flow.push(...(flow ?? [0, 0, 0]));
    }
    buf.indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
  }

  function waterHeight(world, x, y, z, molten=false) {
    const id = world.getBlock(x, y, z);
    const liquid=molten?isLava:isWater,level=molten?lavaLevel:waterLevel;
    if (!liquid(id)) return 0;
    // A falling column fills its entire block, so its sides join into a sheet.
    if (liquid(world.getBlock(x, y + 1, z))) return 1;
    const maximum=molten?3:7;
    return id === (molten?BLOCK.LAVA:BLOCK.WATER) ? 1 : 0.13 + level(id) * 0.87 / maximum;
  }

  // The four cells touching a corner share one height. Their top surfaces join
  // as slopes instead of ending in a stair-step at each flowing-water level.
  function waterCornerHeight(world, x, y, z, cx, cz, molten=false) {
    let total = 0, count = 0;
    for (const dx of [cx - 1, cx]) for (const dz of [cz - 1, cz]) {
      const bx = x + dx, bz = z + dz;
      const id = world.getBlock(bx, y, bz);
      const h = waterHeight(world, bx, y, bz, molten);
      if (h === 1) return 1;
      // Air pulls the last flowing block down to a thin edge. Solid shore
      // blocks do not lower water along the bank.
      if (h > 0 || id === BLOCK.AIR) { total += h; count++; }
    }
    return count ? total / count : 0;
  }

  // A box from (x0, y0, z0) to (x1, y1, z1) in block-local units, all six faces.
  // flipFaces: faces (bits, FACES order) whose tile runs the other way across,
  // so text on them reads left to right from outside.
  function pushBox(buf, [x0, y0, z0, x1, y1, z1], x, y, z, color, light, tile = null, hiddenFaces = 0, flipFaces = 0) {
    const opaque=lightingBlock(x,y,z).lightOpaque;
    for (let fi=0;fi<FACES.length;fi++) {
      if(hiddenFaces&(1<<fi))continue;
      const face=FACES[fi];
      const base = buf.positions.length / 3;
      const values=opaque ? sampleLight(x+face.dir[0],y+face.dir[1],z+face.dir[2]) : sampleLight(x,y,z);
      for (const [cx, cy, cz] of face.corners) {
        buf.positions.push(x + (cx ? x1 : x0), y + (cy ? y1 : y0), z + (cz ? z1 : z0));
        buf.normals.push(face.dir[0], face.dir[1], face.dir[2]);
        buf.colors.push(color.r * face.shade * light, color.g * face.shade * light, color.b * face.shade * light);
        buf.lights.push(...values);
        let u=face.dir[0]?cz:cx;const v=face.dir[1]?cz:cy;if(flipFaces&(1<<fi))u=1-u;
        buf.uvs.push(...(tile?atlasUV(tile,u,v):[u,v]));
      }
      buf.indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
    }
  }

  // Turns a box laid out for facing north (-Z side / looking -Z) to another
  // facing, rotating around the block's vertical center line.
  function rotateBox([x0, y0, z0, x1, y1, z1], facing) {
    const turn = ([x, z]) => {
      for (let i = 0; i < facing; i++) [x, z] = [1 - z, x];
      return [x, z];
    };
    const [ax, az] = turn([x0, z0]), [bx, bz] = turn([x1, z1]);
    return [Math.min(ax, bx), y0, Math.min(az, bz), Math.max(ax, bx), y1, Math.max(az, bz)];
  }

  // Faces where u = x or z runs right to left seen from outside (+X, -Z).
  const LABEL_FLIP = (1 << 1) | (1 << 4);

  // Shaped blocks are lists of boxes in block-local units, laid out facing
  // north (front toward -Z) and turned to the block's facing. Each box has an
  // optional color (else the block's).
  // Ladder against the north side of its cell: two rails and four rungs.
  const LADDER = [
    [0.1, 0, 0, 0.22, 1, LADDER_DEPTH],
    [0.78, 0, 0, 0.9, 1, LADDER_DEPTH],
    ...[0.125, 0.375, 0.625, 0.875].map((y) => [0.22, y - 0.04, 0.01, 0.78, y + 0.04, LADDER_DEPTH - 0.01]),
  ].map((box) => ({ box }));

  // Doors are panels described across the door (u, 0-1), up it (v, 0-1) and
  // through it (w, around 0). Closed, the panel spans the cell's middle; open,
  // it has swung to lie along the west (left-hand) side.
  const DOOR_THICKNESS = 0.1875;
  const GLASS = 0x9fd3e6;
  const FRAME = 0.15, BAR = 0.03;
  const panel = (u0, v0, u1, v1, w = DOOR_THICKNESS / 2, color) => ({ panel: [u0, v0, u1, v1, w], color });
  const DOOR_LOWER = [panel(0, 0, 1, 1), panel(0.78, 0.45, 0.88, 0.55, DOOR_THICKNESS / 2 + 0.06, 0xd4af37)];
  // Upper half: a frame around four panes, split by a cross bar.
  const DOOR_UPPER = [
    panel(0, 0, FRAME, 1), panel(1 - FRAME, 0, 1, 1),
    panel(FRAME, 0, 1 - FRAME, FRAME), panel(FRAME, 1 - FRAME, 1 - FRAME, 1),
    panel(0.5 - BAR, FRAME, 0.5 + BAR, 1 - FRAME), panel(FRAME, 0.5 - BAR, 1 - FRAME, 0.5 + BAR),
    ...[[FRAME, 0.5 + BAR], [0.5 + BAR, 1 - FRAME]].flatMap(([u0, u1]) => [[FRAME, 0.5 - BAR], [0.5 + BAR, 1 - FRAME]]
      .map(([v0, v1]) => panel(u0, v0, u1, v1, 0.02, GLASS))),
  ];

  function doorBox({ panel: [u0, v0, u1, v1, w], color }, open) {
    const mid = open ? DOOR_THICKNESS / 2 : 0.5;
    const box = open
      ? [mid - w, v0, u0, mid + w, v1, u1]
      : [u0, v0, mid - w, u1, v1, mid + w];
    return { box, color };
  }

  const SAPLING = [
    { box: [0.46, 0, 0.46, 0.54, 0.4, 0.54], color: 0x71512c },
    { box: [0.22, 0.24, 0.43, 0.78, 0.48, 0.57], color: 0x55a94c },
    { box: [0.43, 0.3, 0.22, 0.57, 0.54, 0.78], color: 0x3c8d3b },
  ];

  // Rope: a thin strand down the middle of the cell with a knot halfway.
  const ROPE = [
    { box: [0.45, 0, 0.45, 0.55, 1, 0.55] },
    { box: [0.42, 0.44, 0.42, 0.58, 0.56, 0.58], color: 0x8f7446 },
  ];

  // Anvil: a wide base, a narrow waist and a flat face with a horn toward +X,
  // in dark iron with a worn, lighter face (the same boxes as its item model).
  const ANVIL = ANVIL_PARTS.map(({ box, light }, i) => ({ box, color: light ? 0x5c5f66 : i % 2 ? 0x34363b : 0x3b3d42 }));

  const MUSHROOM = [{ box: [0.4, 0, 0.4, 0.6, 0.4, 0.6], color: 0xc8bb92 },
    { box: [0.15, 0.35, 0.15, 0.85, 0.55, 0.85], color: 0x9f705c }];
  const SHAPES = { mushroom: MUSHROOM, workbench: WORKBENCH_PARTS, furnace: FURNACE_PARTS,
    fluidPump:PUMP_PARTS, boiler:BOILER_PARTS, crusher:CRUSHER_PARTS,
    chest: CHEST_PARTS, sapling: SAPLING, rope: ROPE, anvil: ANVIL, ...DEFENSE_SHAPES };

  // [{ box, color }] for a shaped block, turned to its facing.
  function shapeBoxes(id, def, x, y, z) {
    const turn = (parts, facing) => parts.map(({ box, color }) => ({ box: rotateBox(box, facing), color }));
    if (def.shape === 'torch') {
      const {width:w,height:h,headHeight:hh,wallOffset:o}=C.torch;
      const wall=id!==BLOCK.TORCH, centerZ=wall?o:0.5;
      return turn([{box:[0.5-w/2,0,centerZ-w/2,0.5+w/2,h,centerZ+w/2]},
        {box:[0.5-w, h-hh,centerZ-w,0.5+w,h+hh,centerZ+w],color:0xffe8aa}],wall?blockBase(id).facing:0);
    }
    // Signal blocks, the Steam Assembler and the Blueprint Workbench (wire links to its neighbours).
    const auto=automationParts(id,(dx,dy,dz)=>meshBlock(x+dx,y+dy,z+dz));
    if(auto)return auto;
    if(def.shape==='pipe') {
      return pipeParts(i=>{const [dx,dy,dz]=FLUID_FACES[i];return !!fluidKind(meshBlock(x+dx,y+dy,z+dz));});
    }
    if(def.shape==='fluidTank')return tankFrameParts((dx,dy,dz)=>meshBlock(x+dx,y+dy,z+dz)===BLOCK.FLUID_TANK);
    if (def.shape === 'ladder') return turn(LADDER, ladderFacing(id));
    if (def.shape === 'door') {
      const { facing, open, upper } = doorState(id);
      return turn((upper ? DOOR_UPPER : DOOR_LOWER).map((p) => doorBox(p, open)), facing);
    }
    return turn(SHAPES[def.shape], blockBase(id).facing);
  }

  function toGeometry(buf) {
    if (buf.indices.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(buf.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(Int8Array.from(buf.normals, n => Math.round(n * 127)), 3, true));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(buf.colors, 3));
    geo.setAttribute('voxelLight', new THREE.BufferAttribute(Uint8Array.from(buf.lights, n => Math.round(n * 255)), 3, true));
    if(buf.wind.length)geo.setAttribute('plantWind',new THREE.Float32BufferAttribute(buf.wind,1));
    if(buf.flow.length)geo.setAttribute('waterFlow',new THREE.Float32BufferAttribute(buf.flow,3));
    geo.setIndex(buf.indices);
    if (buf.uvs.length === buf.positions.length / 3 * 2) {
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uvs, 2));
    }
    geo.computeBoundingSphere();
    if(buf.animated)geo.boundingSphere.radius+=Math.max(P.sway,P.hangingSway);
    return geo;
  }

  // Two crossed quads share one alpha-tested chunk draw call. Wind is pinned
  // at the soil for plants and at the upper attachment for hanging strands.
  function pushPlant(buf,id,def,x,y,z,j) {
    const light=sampleLight(x,y,z),h=def.plantHeight;
    for(const plane of [[[0,0],[1,1]],[[0,1],[1,0]]]) {
      const base=buf.positions.length/3;
      for(const [u,v] of [[0,0],[0,1],[1,0],[1,1]]) {
        const width=def.hanging?P.hangingWidth:1;
        const [px,pz]=plane[u].map(p=>0.5+(p-0.5)*width);buf.positions.push(x+px,y+v*h,z+pz);
        buf.normals.push(0,1,0);buf.colors.push(j,j,j);buf.lights.push(...light);
        buf.uvs.push(...plantUV(id,u,v));buf.wind.push((def.hanging?1-v:v)*(def.hanging?P.hangingSway:P.sway));
      }
      buf.indices.push(base,base+1,base+2,base+2,base+1,base+3);
    }
  }
  // A rigid tilt about the wall attachment, followed by the facing rotation.
  function pushTorch(buf,id,def,x,y,z,j) {
    const wall=id!==BLOCK.TORCH,parts=shapeBoxes(BLOCK.TORCH,def);
    for(const part of parts) {
      const begin=buf.positions.length/3;
      pushBox(buf,part.box,x,y,z,part.color===undefined?WHITE:hexColor(part.color),j,'torch');
      if(!wall)continue;
      const angle=C.torch.wallLean,c=Math.cos(angle),s=Math.sin(angle),facing=blockBase(id).facing;
      for(let i=begin;i<buf.positions.length/3;i++) {
        let px=buf.positions[i*3]-x,py=buf.positions[i*3+1]-y,pz=buf.positions[i*3+2]-z-0.5;
        [py,pz]=[C.torch.wallHeight+py*c-pz*s,C.torch.wallOffset+py*s+pz*c];
        let nx=buf.normals[i*3],ny=buf.normals[i*3+1],nz=buf.normals[i*3+2];
        [ny,nz]=[ny*c-nz*s,ny*s+nz*c];
        for(let t=0;t<facing;t++){[px,pz]=[1-pz,px];[nx,nz]=[-nz,nx];}
        buf.positions.splice(i*3,3,x+px,y+py,z+pz);buf.normals.splice(i*3,3,nx,ny,nz);
      }
    }
  }

  // Returns { opaque, transparent } BufferGeometries (either may be null).
  // Vertex positions are in world space.
  function meshChunk(world, chunk) {
    lightingWorld=world;
    lightSamples=new Array(LIGHT_SPAN ** 3);
    lightBlocks=new Int16Array(LIGHT_SPAN ** 3).fill(-1);
    lightOrigin={x:chunk.cx*CHUNK_SIZE-1,y:chunk.cy*CHUNK_SIZE-1,z:chunk.cz*CHUNK_SIZE-1};
    for(let y=0;y<CHUNK_SIZE;y++)for(let z=0;z<CHUNK_SIZE;z++) {
      const start=Chunk.index(0,y,z);
      lightBlocks.set(chunk.blocks.subarray(start,start+CHUNK_SIZE),1+LIGHT_SPAN*(z+1+LIGHT_SPAN*(y+1)));
    }
    const opaque = createBuffers();
    const transparent = createBuffers(), glass = createBuffers(), lava = createBuffers(), water = createBuffers();
    // Every atlas tile shares one buffer and one draw call per chunk.
    const textured = createBuffers(), glow = createBuffers(), plants=createBuffers(true), frosted = createBuffers();
    const ore = textured, bricks = textured, goblinBricks = textured,
      mossyBricks = textured, crackedBricks = textured, planks = textured,
      woodSides = textured, woodEnds = textured;
    const ox = chunk.cx * CHUNK_SIZE, oy = chunk.cy * CHUNK_SIZE, oz = chunk.cz * CHUNK_SIZE;

    for (let ly = 0; ly < CHUNK_SIZE; ly++) {
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const id = chunk.get(lx, ly, lz);
          if (id === BLOCK.AIR) continue;
          if (id === BLOCK.FIRE_PORTAL) continue; // drawn as one animated membrane per frame
          const def = getBlockDef(id);
          const x = ox + lx, y = oy + ly, z = oz + lz;
          const color = blockColor(id);
          const j = id === BLOCK.BRONZE_PIPE ? 1 : jitter(x, y, z);
          // Thin shapes (ladders, doors) are drawn whole; nothing culls them.
          if(def.shape==='plant'){pushPlant(plants,id,def,x,y,z,j);continue;}
          if(def.shape==='torch'){pushTorch(textured,id,def,x,y,z,j);continue;}
          if(id===BLOCK.BRANCH){for(const box of branchBoxes(world,x,y,z))pushBox(textured,box,x,y,z,WHITE,j,'woodSides',box.hiddenFaces);continue;}
          if(id===BLOCK.GLASS) {
            const w=GLASS_SETTINGS.edgeWidth,frame=hexColor(0xf4fbff);
            for(const a of [0,1-w])for(const b of [0,1-w]) {
              pushBox(opaque,[0,a,b,1,a+w,b+w],x,y,z,frame,1);
              pushBox(opaque,[a,0,b,a+w,1,b+w],x,y,z,frame,1);
              pushBox(opaque,[a,b,0,a+w,b+w,1],x,y,z,frame,1);
            }
          }
          if (def.shape) {
            for (const part of shapeBoxes(id, def, x, y, z)) {
              // A label (a gate's name): its tile on the outward face only.
              if (part.tile) {
                const fi = FACES.findIndex((f) => f.dir.every((d, i) => d === part.side[i]));
                pushBox(textured, part.box, x, y, z, WHITE, j, part.tile, 63 & ~(1 << fi), LABEL_FLIP);
                continue;
              }
              pushBox(def.shape === 'torch' ? planks : opaque, part.box, x, y, z,
                part.color === undefined ? (def.shape === 'torch' ? WHITE : color) : hexColor(part.color),
                j, def.shape === 'torch' ? 'torch' : null, part.hiddenFaces ?? 0);
            }
            continue;
          }
          const oreTile = id === BLOCK.IRON_ORE ? 'ore' : id === BLOCK.COPPER_ORE ? 'copperOre'
            : id === BLOCK.TIN_ORE ? 'tinOre' : null;
          const buf = id === BLOCK.GLASS ? glass : oreTile ? ore : def.transparent ? transparent : opaque;

          if (isWater(id) || isLava(id)) {
            const molten=isLava(id),liquid=molten?isLava:isWater;
            const visibleFaces = FACES.filter((face) => {
              const n = meshBlock(x + face.dir[0], y + face.dir[1], z + face.dir[2]);
              return !liquid(n) && getBlockDef(n).transparent;
            });
            if (visibleFaces.length === 0) continue;
            const heights = [
              waterCornerHeight(world, x, y, z, 0, 0, molten),
              waterCornerHeight(world, x, y, z, 1, 0, molten),
              waterCornerHeight(world, x, y, z, 0, 1, molten),
              waterCornerHeight(world, x, y, z, 1, 1, molten),
            ];
            // Deep water looks darker from above: the surface darkens with the
            // depth of water under it (shallow ponds and rivers are unchanged).
            let depthShade = 1;
            if (!molten && visibleFaces.some(face => face.dir[1] === 1)) {
              let depth = 0;
              while (depth < WATER_DEPTH.full && isWater(world.getBlock(x, y - depth - 1, z))) depth++;
              depthShade = 1 - WATER_DEPTH.darkest * Math.max(0, (depth - WATER_DEPTH.start) / (WATER_DEPTH.full - WATER_DEPTH.start));
            }
            // Surfaces slide downhill along their slope; a falling column's sides
            // pour down. Foam where flow is fast and where falls land.
            const falling = liquid(world.getBlock(x, y + 1, z));
            const gx = (heights[1] + heights[3] - heights[0] - heights[2]) / 2;
            const gz = (heights[2] + heights[3] - heights[0] - heights[1]) / 2;
            const slope = Math.min(1, Math.hypot(gx, gz) * 3), scale = slope > 0 ? slope / Math.hypot(gx, gz) : 0;
            let landing = 0;
            if (!falling) for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]])
              if (liquid(world.getBlock(x + dx, y, z + dz)) && liquid(world.getBlock(x + dx, y + 1, z + dz))) landing = 1;
            for (const face of visibleFaces) {
              const flow = face.dir[1] === 1 ? [-gx * scale, -gz * scale, Math.min(1, slope * 0.8 + landing)]
                : face.dir[1] === 0 && falling ? [0, -0.7, 0.08] : [0, 0, landing * 0.4];
              pushWaterFace(molten?lava:water, face, x, y, z,
                molten?WHITE:color, molten?1:face.shade*j*(face.dir[1] === 1 ? depthShade : 1), heights, molten, flow);
            }
            continue;
          }

          if (id === BLOCK.STONE_BRICKS || id === BLOCK.MOSSY_STONE_BRICKS || id === BLOCK.CRACKED_STONE_BRICKS
            || id === BLOCK.BASALT_BRICKS || id === BLOCK.CHISELED_BASALT
            || id === BLOCK.GOBLIN_BRICKS || blockBase(id).base === BLOCK.POISON_TRAP) {
            const goblin = id === BLOCK.GOBLIN_BRICKS || blockBase(id).base === BLOCK.POISON_TRAP;
            const tile = goblin ? 'goblinBricks' : id === BLOCK.BASALT_BRICKS ? 'basaltBricks'
              : id === BLOCK.CHISELED_BASALT ? 'chiseledBasalt'
              : id === BLOCK.MOSSY_STONE_BRICKS ? 'mossyBricks' : id === BLOCK.CRACKED_STONE_BRICKS ? 'crackedBricks' : 'bricks';
            const textureBuffer = goblin ? goblinBricks : id === BLOCK.MOSSY_STONE_BRICKS ? mossyBricks
              : id === BLOCK.CRACKED_STONE_BRICKS ? crackedBricks : bricks;
            for (const face of FACES) {
              const neighbour = meshBlock(x + face.dir[0], y + face.dir[1], z + face.dir[2]);
              if (neighbour === id || !getBlockDef(neighbour).transparent) continue;
              pushFace(textureBuffer, face, x, y, z, WHITE, face.shade * j, tile);
            }
            continue;
          }

          if (id === BLOCK.REINFORCED_WALL || id === BLOCK.MERCHANT_DEPOT || id === BLOCK.SHRINE_BRICKS) {
            for (const face of FACES) {
              const neighbour = meshBlock(x + face.dir[0], y + face.dir[1], z + face.dir[2]);
              if (neighbour === id || !getBlockDef(neighbour).transparent) continue;
              const tile = id === BLOCK.REINFORCED_WALL ? 'reinforcedWall' : id === BLOCK.SHRINE_BRICKS ? 'shrineBricks'
                : face.dir[1] ? 'depotTop' : 'depotSide';
              pushFace(textured, face, x, y, z, WHITE, face.shade * j, tile);
            }
            continue;
          }

          if (id === BLOCK.QUARRY_STONE) {
            for (const face of FACES) {
              const neighbour = meshBlock(x + face.dir[0], y + face.dir[1], z + face.dir[2]);
              if (neighbour === id || !getBlockDef(neighbour).transparent) continue;
              pushQuarryFace(opaque, glow, face, x, y, z, face.shade * j);
            }
            continue;
          }

          if (isLog(id) || id === BLOCK.PLANKS) {
            // Ends on the faces across the log's axis; bark grain runs along it.
            const axis = id === BLOCK.PLANKS ? 0 : logAxis(id);
            for (const face of FACES) {
              const neighbour = meshBlock(x + face.dir[0], y + face.dir[1], z + face.dir[2]);
              if (neighbour === id || !getBlockDef(neighbour).transparent) continue;
              const end = face.dir[[1, 0, 2][axis]] !== 0;
              const swap = axis === 1 || (axis === 2 && face.dir[0] !== 0);
              pushFace(id === BLOCK.PLANKS ? planks : end ? woodEnds : woodSides,
                face, x, y, z, WHITE, face.shade * j, id === BLOCK.PLANKS ? 'planks' : end ? 'woodEnds' : 'woodSides', !end && swap);
            }
            continue;
          }

          // Farmland: a furrowed top (lines of tilled soil), plain dirt sides.
          if (id === BLOCK.FARMLAND) {
            for (const face of FACES) {
              const n = meshBlock(x + face.dir[0], y + face.dir[1], z + face.dir[2]);
              if (n === id || !getBlockDef(n).transparent) continue;
              if (face.dir[1] === 1) pushFace(textured, face, x, y, z, WHITE, face.shade * j, 'farmland');
              else pushFace(buf, face, x, y, z, color, face.shade * j, null);
            }
            continue;
          }

          // Natural ground and the lamp: atlas tiles (grass uses its grass
          // texture on every face, sides and bottom included).
          const groundTile = def.signal === 'lamp' ? (def.powered ? 'lampLit' : 'lamp') : TILE_OF[id];
          if (groundTile) {
            // Ice is see-through: its own textured, transparent buffer.
            const target = id === BLOCK.ICE ? frosted : textured;
            for (const face of FACES) {
              const n = meshBlock(x + face.dir[0], y + face.dir[1], z + face.dir[2]);
              if (n === id || !getBlockDef(n).transparent) continue;
              pushFace(target, face, x, y, z, WHITE, face.shade * j, groundTile);
            }
            continue;
          }

          for (const face of FACES) {
            const n = meshBlock(x + face.dir[0], y + face.dir[1], z + face.dir[2]);
            if (n === id || !getBlockDef(n).transparent) continue;
            pushFace(buf, face, x, y, z, oreTile ? WHITE : color, face.shade * j, oreTile);
          }
        }
      }
    }

    return { opaque: toGeometry(opaque), transparent: toGeometry(transparent), glass: toGeometry(glass), lava: toGeometry(lava), water: toGeometry(water),
      textured: toGeometry(textured), glow: toGeometry(glow), plants: toGeometry(plants), frosted: toGeometry(frosted) };
  }

  return meshChunk;
}
