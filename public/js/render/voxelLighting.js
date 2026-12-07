import { chunkKey } from '/shared/world.js';
import { getBlockDef } from '/shared/blocks.js';
import { CHUNK_SIZE, LIGHTING as C } from '/shared/config.js';

// Several workers each mirror the blocks (LIGHTING.workers, up to the
// machine's spare cores) and light the chunks they own (by position). Only
// light buffers for chunks near the camera return to the main thread. A chunk
// is ready to mesh once its own buffer and its 26 neighbours' have arrived.
// Edits go to every worker; each worker's FIFO keeps newer illumination from
// being overwritten by an older load.
const NEIGHBOURS=[];
for(let dy=-1;dy<=1;dy++)for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++)NEIGHBOURS.push([dx,dy,dz]);
export class LightingClient {
  constructor(world, dirty) {
    this.world=world; this.dirty=dirty; this.ready=new Set();this.pending=new Set();this.edits=0;
    world.lightChunks=new Map();
    this.samples=new Map();
    // Chunks wanted (key -> [cx, cy, cz]) until their neighbourhood is lit;
    // buffers asked of a worker (key -> worker index) and received.
    this.wanted=new Map();this.asked=new Map();this.have=new Set();
    world.requestLight=(x,y,z)=>this.requestCell(x,y,z);
    const spare=Math.max(1,(globalThis.navigator?.hardwareConcurrency??4)-2);
    this.workers=Array.from({length:Math.max(1,Math.min(C.workers,spare))},(_,index)=>{
      const worker=new Worker(new URL('../lightingWorker.js',import.meta.url),{type:'module'});
      worker.postMessage({type:'init',world:{sizeX:world.sizeX,sizeY:world.sizeY,sizeZ:world.sizeZ,minY:world.minY,
        chunks:world.chunks}});
      worker.inFlight=0;
      worker.onmessage=({data})=>this.received(worker,data);
      worker.onerror=event=>{this.error=new Error(event.message);console.error(this.error);};
      worker.index=index;
      return worker;
    });
  }
  received(worker,data) {
    if(data.type==='error') {this.error=new Error(data.message);console.error('Lighting worker:',this.error);return;}
    const world=this.world;
    for(const b of data.buffers) {
      const key=chunkKey(b.cx,b.cy,b.cz); world.lightChunks.set(key,b);
      const chunk=world.chunks.get(key);if(chunk) {chunk.light=b.light;chunk.skylight=b.sky;chunk.voidlight=b.void;}
    }
    if(data.type==='load') {
      worker.inFlight--;
      for(const [cx,cy,cz] of data.chunks)this.have.add(chunkKey(cx,cy,cz));
      for(const [key,[cx,cy,cz]] of this.wanted) {
        if(!NEIGHBOURS.every(([dx,dy,dz])=>this.have.has(chunkKey(cx+dx,cy+dy,cz+dz))))continue;
        this.wanted.delete(key);this.ready.add(key);this.pending.delete(key);
      }
    }
    if(data.type==='edit'){this.edits--;for(const key of data.dirty)this.dirty.add(key);}
    this.request();
  }
  owner(cx,cy,cz) {
    return this.workers[((Math.imul(cx,73856093)^Math.imul(cy,19349663)^Math.imul(cz,83492791))>>>0)%this.workers.length];
  }
  setQueue(chunks) {this.queue=chunks;this.cursor=0;this.request();}
  requestCell(x,y,z) {
    const cx=Math.floor(x/CHUNK_SIZE),cy=Math.floor(y/CHUNK_SIZE),cz=Math.floor(z/CHUNK_SIZE);
    const key=chunkKey(cx,cy,cz);
    if(this.ready.has(key)||this.pending.has(key))return;
    this.samples.set(key,[cx,cy,cz]);this.request();
  }
  // Wants chunk cx, cy, cz lit: asks the owners for every buffer of its
  // neighbourhood not asked for yet.
  want(key,cx,cy,cz,batches) {
    this.pending.add(key);this.wanted.set(key,[cx,cy,cz]);
    for(const [dx,dy,dz] of NEIGHBOURS) {
      const k=chunkKey(cx+dx,cy+dy,cz+dz);
      if(this.asked.has(k))continue;
      const worker=this.owner(cx+dx,cy+dy,cz+dz);this.asked.set(k,worker.index);
      (batches[worker.index]??=[]).push([cx+dx,cy+dy,cz+dz]);
    }
  }
  request() {
    if(this.error)return;
    // Keep every worker busy: at most two batches in flight each.
    const batches=[],busy=()=>this.workers.every(w=>w.inFlight+(batches[w.index]?1:0)>=2)||this.pending.size>=C.workerBatch*this.workers.length;
    for(const [key,chunk] of this.samples) {
      if(busy())break;
      this.samples.delete(key);
      if(this.ready.has(key)||this.pending.has(key))continue;
      this.want(key,...chunk,batches);
    }
    while(!busy()&&this.cursor<(this.queue?.length??0)) {
      const chunk=this.queue[this.cursor++],k=chunkKey(chunk.cx,chunk.cy,chunk.cz);
      if(this.ready.has(k)||this.pending.has(k))continue;
      this.want(k,chunk.cx,chunk.cy,chunk.cz,batches);
    }
    batches.forEach((chunks,index)=>{
      if(!chunks)return;
      const worker=this.workers[index];worker.inFlight++;worker.postMessage({type:'load',chunks});
    });
    // A chunk whose neighbourhood was all asked for earlier may be ready now.
    for(const [key,[cx,cy,cz]] of this.wanted) {
      if(!NEIGHBOURS.every(([dx,dy,dz])=>this.have.has(chunkKey(cx+dx,cy+dy,cz+dz))))continue;
      this.wanted.delete(key);this.ready.add(key);this.pending.delete(key);
    }
  }
  // Edits made in the same task (a whole blockChanges message) go to every
  // worker as one batch, which relights them in a single pass.
  edit(x,y,z,id,oldId){
    const a=getBlockDef(id),b=getBlockDef(oldId);
    if(a.emission===b.emission&&a.lightOpaque===b.lightOpaque&&a.solid===b.solid)return;
    if(!this.batch){
      this.batch=[];this.edits+=this.workers.length;
      queueMicrotask(()=>{const edits=this.batch;this.batch=null;for(const worker of this.workers)worker.postMessage({type:'edit',edits});});
    }
    this.batch.push({x,y,z,id,oldId});}
  dispose(){for(const worker of this.workers)worker.terminate();}
}

// Basic materials use baked illumination rather than global Three lights.
// Day/night scales only the skylight attribute, never block light or geometry.
export function litMaterial(material, daylight) {
  material.onBeforeCompile=shader=>{
    shader.uniforms.voxelDaylight=daylight;
    shader.uniforms.voxelSkyTint=daylight.tint;
    shader.uniforms.voxelNightOpen={get value(){return C.nightOpenSky*(1-Math.min(1,Math.max(0,(daylight.value-C.nightSky)/(C.daySky-C.nightSky))));}};
    shader.uniforms.voxelVoidStrength={get value(){return C.voidNight+(C.voidDay-C.voidNight)
      *Math.min(1,Math.max(0,(daylight.value-C.nightSky)/(C.daySky-C.nightSky)));}};
    shader.vertexShader=shader.vertexShader.replace('#include <common>',
      '#include <common>\nattribute vec3 voxelLight; varying vec3 vVoxelLight;')
      .replace('#include <color_vertex>','#include <color_vertex>\nvVoxelLight = voxelLight;');
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',
      '#include <common>\nuniform float voxelDaylight; uniform vec3 voxelSkyTint; uniform float voxelVoidStrength; uniform float voxelNightOpen; varying vec3 vVoxelLight;')
      .replace('#include <alphatest_fragment>',`#include <alphatest_fragment>
        diffuseColor.rgb *= vec3(${C.ambientFloor}) + vVoxelLight.x * vec3(${C.blockTint.join(',')}) * ${C.blockStrength}
          + voxelSkyTint * vVoxelLight.y * voxelDaylight
          + voxelSkyTint * pow(vVoxelLight.y, 4.0) * voxelNightOpen
          + vec3(${C.voidTint.join(',')}) * vVoxelLight.z * (1.0 - vVoxelLight.y) * voxelVoidStrength;`);
  };
  material.customProgramCacheKey=()=> 'voxel-light-v5';return material;
}
