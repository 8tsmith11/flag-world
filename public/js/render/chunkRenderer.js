import { BLOCK_TEXTURE as TEXTURES } from '/shared/config.js';
import { plantMaterial } from './plantMaterial.js';
import { TEXTURE_TILES, ATLAS_ROWS } from '/shared/blockTextures.js';
import { tileCanvas } from './blockTiles.js';
// Keeps chunk meshes in the scene for chunks within the view distance of the
// camera (horizontally), building the nearest ones first, a few per frame,
// rebuilding any marked dirty, and unloading ones that fall out of range.
// Only chunks that exist are considered; the world stores no empty ones.

import * as THREE from 'three';
import { litMaterial } from './voxelLighting.js';
import { ATMOS, setWorldFog } from './atmosphere.js';
import { waterMaterial, lavaMaterial, glowMaterial } from './waterMaterial.js';
import { ATMOSPHERE } from '/shared/config.js';
import { CHUNK_SIZE, LIGHTING as C, GLASS_SETTINGS, FAR_TERRAIN, MESH_COLUMN_REACH as COLUMN_REACH } from '/shared/config.js';
import { chunkKey } from '/shared/world.js';
import { MeshWorkerClient, restoreGeometries } from './meshWorkerClient.js';
import { LodRenderer } from './lodRenderer.js';
import { getBlockDef, BLOCK } from '/shared/blocks.js';
import { TerrainPriority } from './terrainPriority.js';
import { TerrainFade } from './terrainFade.js';
import { lodPalette } from './lodPalette.js';

// Blocks that hide whatever touches them and are drawn as plain cubes: a chunk
// made only of these, whose neighbours' touching layers are too, has nothing
// to draw (about a quarter of an island world's chunks are buried like that).
const FULL = new Uint8Array(256);
for (let id = 1; id < 256; id++) {
  const def = getBlockDef(id);
  FULL[id] = def && !def.transparent && !def.shape && id !== BLOCK.BRANCH ? 1 : 0;
}
function allFull(blocks) { for (let i = 0; i < blocks.length; i++) if (!FULL[blocks[i]]) return false; return true; }
// The layer of `chunk` touching its neighbour along axis (0 x, 1 y, 2 z) at side 0 or 15.
function layerFull(chunk, axis, side) {
  if (!chunk) return false;
  const S = CHUNK_SIZE, b = chunk.blocks;
  for (let p = 0; p < S; p++) for (let q = 0; q < S; q++) {
    const i = axis === 0 ? side + S * (q + S * p) : axis === 1 ? p + S * (q + S * side) : p + S * (side + S * q);
    if (!FULL[b[i]]) return false;
  }
  return true;
}

// Meshes built per frame.
const BUILDS_PER_FRAME = C.buildsPerFrame;
// Loaded chunks are kept until this much past the view distance, so walking
// back and forth over the edge doesn't rebuild them.
const UNLOAD_MARGIN = C.unloadMargin;
// Light buffers stay this much further out than meshes before being freed.
const LIGHT_KEEP_MARGIN = 48;

function lavaTexture() {
  const canvas=document.createElement('canvas');canvas.width=canvas.height=32;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#a62d12';ctx.fillRect(0,0,32,32);
  for(let y=0;y<32;y+=4)for(let x=0;x<32;x+=4){
    const n=(Math.imul(x+19,1103515245)^Math.imul(y+7,12345))>>>0;
    ctx.fillStyle=n%5===0?'#ffe46b':n%3===0?'#ff9e31':'#e6501d';
    ctx.fillRect(x+(n%3),y+((n>>>3)%3),3,2);
  }
  const texture=new THREE.CanvasTexture(canvas);
  texture.colorSpace=THREE.SRGBColorSpace;texture.magFilter=THREE.NearestFilter;
  texture.minFilter=THREE.NearestMipmapNearestFilter;
  texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
  return texture;
}


// Extruded gutters isolate tiles through the useful mip levels.
function blockAtlas(renderer) {
  const sources = Object.fromEntries(TEXTURE_TILES.map((name) => [name, { image: tileCanvas(name), dispose() {} }]));
  const size = TEXTURES.tileSize;
  const canvas = document.createElement('canvas'), stride = TEXTURES.tileStride, pad = (stride - size) / 2;
  canvas.width = TEXTURES.atlasColumns * stride; canvas.height = ATLAS_ROWS * stride;
  const ctx = canvas.getContext('2d'); ctx.imageSmoothingEnabled = false;
  TEXTURE_TILES.forEach((name, index) => {
    const tile = document.createElement('canvas'); tile.width = tile.height = size;
    const tileContext = tile.getContext('2d'); tileContext.imageSmoothingEnabled = false;
    tileContext.drawImage(sources[name].image, 0, 0, size, size);
    const x = index % TEXTURES.atlasColumns * stride, y = Math.floor(index / TEXTURES.atlasColumns) * stride;
    ctx.drawImage(tile, x + pad, y + pad);
    ctx.drawImage(tile, 0, 0, size, 1, x + pad, y, size, pad);
    ctx.drawImage(tile, 0, size - 1, size, 1, x + pad, y + pad + size, size, pad);
    ctx.drawImage(tile, 0, 0, 1, size, x, y + pad, pad, size);
    ctx.drawImage(tile, size - 1, 0, 1, size, x + pad + size, y + pad, pad, size);
    for (const [sx, sy, dx, dy] of [[0, 0, 0, 0], [size - 1, 0, pad + size, 0],
      [0, size - 1, 0, pad + size], [size - 1, size - 1, pad + size, pad + size]]) ctx.drawImage(tile, sx, sy, 1, 1, x + dx, y + dy, pad, pad);
    sources[name].dispose();
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace; texture.generateMipmaps = true;
  // Three disables anisotropic sampling with NearestFilter magnification.
  // Linear sampling keeps thin grain/mortar lines stable during motion and
  // enables the anisotropy below, especially on floors at shallow angles.
  texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return texture;
}

export class ChunkRenderer {
  constructor(scene, world, viewDistance, renderer, { includeChunk = null, plantFade = true } = {}) {
    this.scene = scene;
    this.world = world;
    this.viewDistance = viewDistance;
    this.includeChunk = includeChunk;
    // chunkKey -> { opaque: Mesh|null, transparent: Mesh|null }
    this.meshes = new Map();
    this.dirty = new Set();
    // Chunks in range, nearest first; recomputed when the camera changes chunk.
    this.queue = [];
    this.queueFrom = null;
    this.viewDirection=new THREE.Vector3();
    this.priority=new TerrainPriority();

    this.daylight={value:C.daySky,tint:{value:new THREE.Color(0xffedc9)}};
    this.windTime={value:0};
    this.opaqueMaterial = litMaterial(new THREE.MeshBasicMaterial({ vertexColors: true }),this.daylight);
    this.atlas = blockAtlas(renderer);
    const textured = litMaterial(new THREE.MeshBasicMaterial({ map: this.atlas, vertexColors: true }),this.daylight);
    this.texturedMaterial = textured;
    this.glowMaterial = glowMaterial();
    this.waterMaterial = waterMaterial(this.daylight);
    this.transparentMaterial = litMaterial(new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),this.daylight);
    // See-through blocks with a texture (ice).
    this.frostedMaterial = litMaterial(new THREE.MeshBasicMaterial({ map: this.atlas, vertexColors: true,
      transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }), this.daylight);
    this.lavaTexture=lavaTexture();
    this.lavaMaterial=lavaMaterial(this.lavaTexture);
    this.glassMaterial = litMaterial(new THREE.MeshBasicMaterial({ vertexColors: true,
      transparent: true, opacity: GLASS_SETTINGS.opacity, depthWrite: false }),this.daylight);
    const plants=plantMaterial(this.daylight,this.windTime,plantFade);this.plantMaterial=plants.material;this.plantReady=plants.ready;
    this.fade=new TerrainFade(world);
    this.fade.setViewDistance(viewDistance);
    ATMOS.atmosHazeStart.value = viewDistance * ATMOSPHERE.hazeStart;
    setWorldFog(world);
    this.materials=[this.opaqueMaterial,this.texturedMaterial,this.glowMaterial,this.transparentMaterial,this.waterMaterial,
      this.frostedMaterial,this.lavaMaterial,this.glassMaterial,this.plantMaterial];
    this.fadingMaterials=new Map();
    for(const material of this.materials) {
      const fading=material.clone();
      fading.onBeforeCompile=material.onBeforeCompile;fading.customProgramCacheKey=material.customProgramCacheKey;
      this.fade.patch(material,{dither:false});this.fade.patch(fading);
      this.fadingMaterials.set(material,fading);
    }
    this.meshing=new MeshWorkerClient(world,this.dirty);
    this.lastRemeshMs=0;this.buildCount=0;this.detailedColumns=new Set();
    this.changedColumns=new Set();
    this.buried=new Map();
    // Far terrain past the view distance (off until setLodDistance).
    this.lod=new LodRenderer(scene,world,this.daylight,this.fade,lodPalette(this.atlas.image,this.lavaTexture.image));this.lodDistance=0;
    world.onBlockChanged = (x,y,z,id,oldId) => {this.markBlockDirty(x,y,z);this.meshing.edit(x,y,z,id,oldId);this.lod.blockChanged(x,y,z,id);};
  }

  setViewDistance(distance) {
    this.viewDistance = distance;
    this.fade.setViewDistance(distance);
    ATMOS.atmosHazeStart.value = distance * ATMOSPHERE.hazeStart;
    this.queueFrom = null;
    this.lod.setDistances(distance, this.lodDistance);
    this.fade.uniforms.terrainFadeEnabled.value = this.lod.enabled&&!this.lod.suspended;ATMOS.atmosHaze.value=+this.fade.uniforms.terrainFadeEnabled.value;
  }

  // How far the low-detail far terrain reaches (0 or <= the view distance: none).
  setLodDistance(distance) {
    this.lodDistance = distance;
    this.lod.setDistances(this.viewDistance, distance);
    this.fade.uniforms.terrainFadeEnabled.value = this.lod.enabled&&!this.lod.suspended;ATMOS.atmosHaze.value=+this.fade.uniforms.terrainFadeEnabled.value;
  }

  setLodSuspended(suspended) {
    if(this.lod.suspended===suspended)return;
    this.lod.suspended=suspended;
    this.lod.queueFrom=null;
    this.fade.uniforms.terrainFadeEnabled.value=this.lod.enabled&&!suspended;ATMOS.atmosHaze.value=+this.fade.uniforms.terrainFadeEnabled.value;
  }

  // A block change can expose faces in neighbouring chunks when it sits on a border.
  markBlockDirty(x, y, z) {
    const cx = Math.floor(x / CHUNK_SIZE), cy = Math.floor(y / CHUNK_SIZE), cz = Math.floor(z / CHUNK_SIZE);
    const lx = x - cx * CHUNK_SIZE, ly = y - cy * CHUNK_SIZE, lz = z - cz * CHUNK_SIZE;
    // Water corner heights also depend on diagonally adjacent cells.
    const xs = [cx], ys = [cy], zs = [cz];
    if (lx === 0) xs.push(cx - 1);
    if (lx === CHUNK_SIZE - 1) xs.push(cx + 1);
    if (ly === 0) ys.push(cy - 1);
    if (ly === CHUNK_SIZE - 1) ys.push(cy + 1);
    if (lz === 0) zs.push(cz - 1);
    if (lz === CHUNK_SIZE - 1) zs.push(cz + 1);
    for (const ax of xs) for (const ay of ys) for (const az of zs) {
      const key=chunkKey(ax,ay,az);this.dirty.add(key);this.meshing.invalidate(key);
      this.changedColumns.add(ax+','+az);
    }
    // Any edit can unbury the chunk and its six neighbours.
    for (const [dx,dy,dz] of [[0,0,0],[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
      const key=chunkKey(cx+dx,cy+dy,cz+dz);
      if(this.buried.get(key)){this.buried.delete(key);this.dirty.add(key);}else this.buried.delete(key);
    }
    // A block placed in empty sky may have created a chunk the queue doesn't know.
    if (!this.meshes.has(chunkKey(cx, cy, cz))) this.queueFrom = null;
  }

  // Streamed worlds (worldStreamClient.js): a chunk column arrived or was
  // replaced. Its neighbours' light and meshes may have depended on it.
  columnArrived(cx, cz, chunks) {
    this.world.renderTimings?.columns.set(cx + ',' + cz, performance.now());
    this.meshing.setColumn(cx, cz, chunks);
    this.forColumns(cx, cz, COLUMN_REACH, (key,x,z) => {
      this.buried.delete(key);
      this.changedColumns.add(x+','+z);
      if (this.meshes.has(key)) { this.dirty.add(key); this.meshing.invalidate(key); }
    });
    this.queueStale = true;
  }

  columnDropped(cx, cz) {
    this.world.renderTimings?.columns.delete(cx + ',' + cz);
    this.meshing.dropColumn(cx, cz);
    this.forColumns(cx, cz, 0, (key) => { this.unload(key); this.dirty.delete(key); });
    this.changedColumns.add(cx+','+cz);
    this.forColumns(cx, cz, COLUMN_REACH, (key) => this.buried.delete(key));
    this.queueStale = true;
  }

  forColumns(cx, cz, reach, fn) {
    const w = this.world;
    for (let cy = Math.floor(w.minY / CHUNK_SIZE) - 1; cy <= Math.floor((w.sizeY - 1) / CHUNK_SIZE) + 1; cy++)
      for (let dz = -reach; dz <= reach; dz++) for (let dx = -reach; dx <= reach; dx++) fn(chunkKey(cx + dx, cy, cz + dz),cx+dx,cz+dz);
  }

  // A mesh samples neighbouring light buffers, which need their full source halo.
  columnsReady(chunk) {
    const ready = this.world.columnReady;
    if (!ready) return true;
    for (let dz = -COLUMN_REACH; dz <= COLUMN_REACH; dz++) for (let dx = -COLUMN_REACH; dx <= COLUMN_REACH; dx++) if (!ready(chunk.cx + dx, chunk.cz + dz)) return false;
    return true;
  }

  // Nothing to draw: solid all through, with solid neighbours (cached).
  isBuried(chunk) {
    const key=chunkKey(chunk.cx,chunk.cy,chunk.cz);
    let value=this.buried.get(key);
    if(value===undefined) {
      const n=(dx,dy,dz)=>this.world.chunks.get(chunkKey(chunk.cx+dx,chunk.cy+dy,chunk.cz+dz));
      value=allFull(chunk.blocks)&&layerFull(n(1,0,0),0,0)&&layerFull(n(-1,0,0),0,CHUNK_SIZE-1)
        &&layerFull(n(0,1,0),1,0)&&layerFull(n(0,-1,0),1,CHUNK_SIZE-1)&&layerFull(n(0,0,1),2,0)&&layerFull(n(0,0,-1),2,CHUNK_SIZE-1);
      this.buried.set(key,value);
    }
    return value;
  }

  // Horizontal distance from (x, z) to a chunk's center.
  distanceTo(chunk, x, z) {
    return Math.hypot((chunk.cx + 0.5) * CHUNK_SIZE - x, (chunk.cz + 0.5) * CHUNK_SIZE - z);
  }

  update(x, z, camera) {
    if(this.disposed)return;
    this.updateMeshes(x, z, camera);
    if(camera)this.finishFrame(camera);
  }

  // Handoff is per chunk. Keep a column counter for measurement and loading.
  finishFrame(camera) {
    this.handoff();
    const now=performance.now();
    this.fade.update(now);
    camera.getWorldDirection(this.viewDirection);
    const p=camera.position,d=this.viewDirection;
    const lodVisible=this.lod.enabled&&!this.lod.suspended;
    const full=this.viewDistance**2, fadeEnd=(this.viewDistance+FAR_TERRAIN.fadeDistance)**2;
    for(const entry of this.meshes.values()) {
      const {cx,cz}=entry.chunk;
      const distance=(p.x-(cx+0.5)*CHUNK_SIZE)**2+(p.z-(cz+0.5)*CHUNK_SIZE)**2;
      const leaving=lodVisible&&distance>full&&this.lod.meshReady(cx,cz);
      const fading=lodVisible&&(leaving||entry.fadeUntil>now);
      if(fading!==entry.fading) {
        entry.fading=fading;
        for(const mesh of entry.draws) {
          const material=mesh.userData.terrainMaterial;
          mesh.material=fading?this.fadingMaterials.get(material):material;
        }
      }
      for(const mesh of entry.draws) {
        // Linear fog is completely opaque at its far distance. Skip whole
        // meshes beyond it, including caves far below the camera in tall worlds.
        const sphere=mesh.geometry.boundingSphere;
        // Three's fog uses camera depth, rather than radial distance. Matching
        // that plane also preserves terrain at the sides of a wide field of view.
        const c=sphere.center;
        const depth=(c.x-p.x)*d.x+(c.y-p.y)*d.y+(c.z-p.z)*d.z;
        mesh.visible=(!leaving||distance<fadeEnd)&&depth<=this.scene.fog.far+sphere.radius;
      }
    }
    this.lod.update(camera);
  }

  // Columns whose every drawable chunk (not buried) has a mesh. Recomputed
  // only when meshes or chunks come or go.
  handoff() {
    const w=this.world;
    for(const column of this.changedColumns) {
      const [cx,cz]=column.split(',').map(Number);
      let any=false,complete=true;
      for(let cy=Math.floor(w.minY/CHUNK_SIZE);cy<Math.ceil(w.sizeY/CHUNK_SIZE);cy++) {
        const key=chunkKey(cx,cy,cz),chunk=w.chunks.get(key);
        if(!chunk||this.isBuried(chunk))continue;
        any=true;
        if(!this.meshes.has(key)){complete=false;break;}
      }
      if(any&&complete)this.detailedColumns.add(column);
      else this.detailedColumns.delete(column);
    }
    this.changedColumns.clear();
  }

  updateMeshes(x, z, camera) {
    this.windTime.value=performance.now()/1000;
    this.lavaTexture.offset.set(this.windTime.value*0.015,this.windTime.value*0.01);
    const y = camera?.position.y ?? 0;
    const key = this.priority.update(x,z,camera) + ',' + Math.floor(y / CHUNK_SIZE);
    // Columns arriving refresh the queue, at most a few times a second.
    if (this.queueStale && performance.now() - (this.queueBuiltAt ?? 0) > 60) this.queueFrom = null;
    if (key !== this.queueFrom) {
      this.queueStale = false; this.queueBuiltAt = performance.now();
      this.queueFrom = key;
      this.queue = [];
      for (const chunk of this.world.chunks.values()) {
        if (this.includeChunk && !this.includeChunk(chunk)) continue;
        const d = this.distanceTo(chunk, x, z);
        // Buried chunks need neither light nor a mesh.
        if (d <= this.viewDistance && this.columnsReady(chunk) && !this.isBuried(chunk)) {
          const priority=this.priority.score((chunk.cx+0.5)*CHUNK_SIZE,(chunk.cz+0.5)*CHUNK_SIZE);
          this.queue.push({ chunk, priority:priority+Math.min(14,0.25*Math.abs((chunk.cy+0.5)*CHUNK_SIZE-y)) });
          const timings = this.world.renderTimings, column = chunk.cx + ',' + chunk.cz;
          const arrival = timings?.columns.get(column);
          if (arrival !== undefined) {
            timings.record('neighbours', performance.now() - arrival);
            timings.columns.delete(column);
          }
        }
      }
      this.queue.sort((a, b) => a.priority - b.priority);
      this.buildCursor = 0;
      for (const [meshKey, entry] of this.meshes) {
        if (this.distanceTo(entry.chunk, x, z) > this.viewDistance + UNLOAD_MARGIN) this.unload(meshKey);
      }
      // Light data well past the meshed range is dropped too (relit on return).
      const trimFrom=`${Math.floor(x/32)},${Math.floor(z/32)},${this.viewDistance}`;
      if(this.trimFrom!==trimFrom) {
        this.trimFrom=trimFrom;
        this.meshing.trim(x,z,this.viewDistance+UNLOAD_MARGIN+LIGHT_KEEP_MARGIN);
      }
    }

    if(this.meshing.edits || this.error)return;
    let budget = BUILDS_PER_FRAME;
    const deadline = performance.now() + C.buildBudgetMs;
    for(const [key,job] of this.meshing.pending) {
      if(!job.result)continue;
      this.meshing.pending.delete(key);
      if(this.distanceTo(job.chunk,x,z)>this.viewDistance+UNLOAD_MARGIN)continue;
      // Edits can arrive while the worker is building. Keep the old mesh until
      // its replacement uses both the latest blocks and the latest illumination.
      if(job.stale||this.dirty.has(key)){this.dirty.add(key);continue;}
      this.build(key,job.chunk,restoreGeometries(job.result.geometries));
      if(--budget===0||performance.now()>=deadline)break;
    }
    // Edits have priority. Idle frames never walk the full chunk queue.
    for (const k of this.dirty) {
      const chunk=this.world.chunks.get(k);
      if(!chunk||this.distanceTo(chunk,x,z)>this.viewDistance+UNLOAD_MARGIN){this.dirty.delete(k);continue;}
      if(!this.columnsReady(chunk))continue;
      if(this.isBuried(chunk)){this.dirty.delete(k);this.unload(k);continue;}
      if(this.meshing.request(k,chunk))this.dirty.delete(k);
      if(this.meshing.full()||performance.now()>=deadline)return;
    }
    while (this.buildCursor < this.queue.length && !this.meshing.full()) {
      const { chunk } = this.queue[this.buildCursor];
      const k = chunkKey(chunk.cx, chunk.cy, chunk.cz);
      this.buildCursor++;
      if (this.meshes.has(k)||this.meshing.pending.has(k)||this.world.chunks.get(k)!==chunk)continue;
      if (!this.columnsReady(chunk))continue;
      this.meshing.request(k,chunk);
      if (performance.now() >= deadline) break;
    }
  }

  build(key, chunk, geo) {
    const started=performance.now();
    const previous=this.meshes.get(key);
    const fadeUntil=previous ? previous.fadeUntil : this.lod.enabled&&!this.lod.suspended&&this.lod.meshReady(chunk.cx,chunk.cz)
      ? started+FAR_TERRAIN.fadeTickMs*FAR_TERRAIN.fadeTicks : 0;
    this.unload(key,true);
    this.dirty.delete(key);
    const entry = {
      chunk, column: chunk.cx + ',' + chunk.cz, fadeUntil, fading: fadeUntil>started,
      plants:geo.plants&&new THREE.Mesh(geo.plants,this.plantMaterial),
      opaque: geo.opaque && new THREE.Mesh(geo.opaque, this.opaqueMaterial),
      textured: geo.textured && new THREE.Mesh(geo.textured, this.texturedMaterial),
      glow: geo.glow && new THREE.Mesh(geo.glow, this.glowMaterial),
      transparent: geo.transparent && new THREE.Mesh(geo.transparent, this.transparentMaterial),
      frosted: geo.frosted && new THREE.Mesh(geo.frosted, this.frostedMaterial),
      lava: geo.lava && new THREE.Mesh(geo.lava, this.lavaMaterial),
      water: geo.water && new THREE.Mesh(geo.water, this.waterMaterial),
      glass: geo.glass && new THREE.Mesh(geo.glass, this.glassMaterial),
    };
    entry.draws=[entry.opaque,entry.textured,entry.glow,entry.transparent,entry.water,entry.frosted,entry.lava,entry.glass,entry.plants].filter(Boolean);
    for(const mesh of entry.draws) {
      // Terrain vertices already use world coordinates; these transforms never change.
      mesh.matrixAutoUpdate=false;
      mesh.matrixWorldAutoUpdate=false;
      mesh.userData.terrainMaterial=mesh.material;
      if(entry.fading)mesh.material=this.fadingMaterials.get(mesh.material);
    }
    if(entry.plants)this.scene.add(entry.plants);
    if (entry.opaque) this.scene.add(entry.opaque);
    if (entry.textured) this.scene.add(entry.textured);
    if (entry.glow) { entry.glow.renderOrder = 2; this.scene.add(entry.glow); }
    if (entry.transparent) {
      entry.transparent.renderOrder = 1;
      this.scene.add(entry.transparent);
    }
    if (entry.water) { entry.water.renderOrder = 1; this.scene.add(entry.water); }
    // Ice always draws after the water under it, whatever the chunks' distances.
    if (entry.frosted) { entry.frosted.renderOrder = 1.5; this.scene.add(entry.frosted); }
    if(entry.lava){entry.lava.renderOrder=2;this.scene.add(entry.lava);}
    if (entry.glass) { entry.glass.renderOrder = 1; this.scene.add(entry.glass); }
    this.meshes.set(key, entry);
    this.fade.set(chunk,true,started,!fadeUntil);
    this.changedColumns.add(entry.column);
    this.lastRemeshMs=performance.now()-started;this.buildCount++;
    this.world.renderTimings?.record('handoff',this.lastRemeshMs);
  }

  unload(key, replacing=false) {
    const entry = this.meshes.get(key);
    if (!entry) return;
    for (const mesh of entry.draws) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
    }
    this.meshes.delete(key);
    if(!replacing) {
      this.fade.set(entry.chunk,false);
      this.changedColumns.add(entry.column);
    }
  }

  // Every chunk in range is built and nothing is waiting to rebuild.
  get idle() {
    return !!this.queue.length && this.buildCursor >= this.queue.length && !this.meshing.pending.size && !this.meshing.edits && !this.dirty.size;
  }

  get loadedCount() {
    return this.meshes.size;
  }

  get error() {return this.meshing.error??this.lod.error;}

  dispose() {
    this.disposed=true;
    this.meshing.dispose();this.lod.dispose();
    for(const key of this.meshes.keys())this.unload(key);
    this.fade.dispose();this.atlas.dispose();this.lavaTexture.dispose();
    for(const material of this.materials)material.dispose();
    for(const material of this.fadingMaterials.values())material.dispose();
  }
}
