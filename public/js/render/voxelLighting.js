import { chunkKey } from '/shared/world.js';
import { getBlockDef } from '/shared/blocks.js';
import { CHUNK_SIZE, LIGHTING as C } from '/shared/config.js';

// One worker mirrors blocks; only light buffers for chunks near the camera
// return to the main thread. FIFO edits cannot overwrite newer illumination.
export class LightingClient {
  constructor(world, dirty) {
    this.world=world; this.dirty=dirty; this.ready=new Set();this.pending=new Set();this.edits=0;
    // Streamed worlds: columns changed after a load was asked for make its
    // answer stale around them (marks: {seq, cx, cz}).
    this.seq=0;this.marks=[];
    world.lightChunks=new Map();
    this.samples=new Map();
    world.requestLight=(x,y,z)=>this.requestCell(x,y,z);
    this.worker=new Worker(new URL('../lightingWorker.js',import.meta.url),{type:'module'});
    this.worker.postMessage({type:'init',world:{sizeX:world.sizeX,sizeY:world.sizeY,sizeZ:world.sizeZ,minY:world.minY,
      chunks:world.chunks,lightRows:world.lightRows??null}});
    this.worker.onmessage=({data})=>{
      if(data.type==='error') {this.error=new Error(data.message);console.error('Lighting worker:',this.error);return;}
      // Worker answers come in order: older marks can't matter any more.
      if(this.marks.length)this.marks=this.marks.filter(m=>m.seq>=data.seq);
      for(const b of data.buffers) {
        if(this.marks.some(m=>Math.abs(m.cx-b.cx)<=1&&Math.abs(m.cz-b.cz)<=1))continue;
        const key=chunkKey(b.cx,b.cy,b.cz); world.lightChunks.set(key,b);
        const chunk=world.chunks.get(key);if(chunk) {chunk.light=b.light;chunk.skylight=b.sky;chunk.voidlight=b.void;}
      }
      if(data.type==='load') {
        for(const [cx,cy,cz]of data.chunks){
          const k=chunkKey(cx,cy,cz);this.pending.delete(k);
          if(!this.marks.some(m=>Math.abs(m.cx-cx)<=2&&Math.abs(m.cz-cz)<=2))this.ready.add(k);
        }
      }
      if(data.type==='edit'){this.edits--;for(const key of data.dirty)this.dirty.add(key);}
      this.request();
    };
    this.worker.onerror=event=>{this.error=new Error(event.message);console.error(this.error);};
  }
  setQueue(chunks) {this.queue=chunks;this.cursor=0;this.request();}
  // Streamed worlds: a chunk column arrived (or was replaced) or was dropped.
  // The worker forgets light around it, so the same goes here.
  setColumn(cx,cz,chunks) {
    this.forgetAround(cx,cz);
    this.worker.postMessage({type:'column',cx,cz,chunks:chunks.map(c=>({cy:c.cy,blocks:c.blocks}))});
  }
  dropColumn(cx,cz) {this.forgetAround(cx,cz);this.worker.postMessage({type:'dropColumn',cx,cz});}
  forgetAround(cx,cz) {
    const w=this.world;
    if(this.pending.size||this.edits||this.batch)this.marks.push({seq:this.seq,cx,cz});
    for(let cy=Math.floor(w.minY/CHUNK_SIZE)-1;cy<=Math.floor((w.sizeY-1)/CHUNK_SIZE)+1;cy++)
      for(let dz=-2;dz<=2;dz++)for(let dx=-2;dx<=2;dx++) {
        // Light within a column of the change is stale; chunks two away keep
        // theirs but are relit (their neighbours' light is gone).
        const key=chunkKey(cx+dx,cy,cz+dz);this.ready.delete(key);
        if(Math.abs(dx)>1||Math.abs(dz)>1)continue;
        w.lightChunks.delete(key);
        const chunk=w.chunks.get(key);if(chunk){chunk.light=null;chunk.skylight=null;chunk.voidlight=null;}
      }
  }
  // Frees light buffers of chunks `far(cx,cz)` says are out of range, here and
  // in the worker (light is three times a chunk's block data). Their
  // neighbours stop counting as lit, so they are relit before any remesh.
  unloadFar(far) {
    const keys=[];
    for(const [key,b] of this.world.lightChunks) {
      if(!far(b.cx,b.cz)||this.pending.has(key))continue;
      keys.push(key);this.world.lightChunks.delete(key);
      const chunk=this.world.chunks.get(key);if(chunk){chunk.light=null;chunk.skylight=null;chunk.voidlight=null;}
      for(let dy=-1;dy<=1;dy++)for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++)this.ready.delete(chunkKey(b.cx+dx,b.cy+dy,b.cz+dz));
    }
    if(keys.length)this.worker.postMessage({type:'unload',keys});
    return keys.length;
  }
  requestCell(x,y,z) {
    const cx=Math.floor(x/CHUNK_SIZE),cy=Math.floor(y/CHUNK_SIZE),cz=Math.floor(z/CHUNK_SIZE);
    const key=chunkKey(cx,cy,cz);
    if(this.ready.has(key)||this.pending.has(key))return;
    this.samples.set(key,[cx,cy,cz]);this.request();
  }
  request() {
    if(this.error||this.pending.size>=C.workerBatch)return;
    const batch=[];
    for(const [key,chunk] of this.samples) {
      this.samples.delete(key);
      if(this.ready.has(key)||this.pending.has(key))continue;
      this.pending.add(key);batch.push(chunk);
      if(batch.length>=C.workerBatch)break;
    }
    while(batch.length<C.workerBatch&&this.cursor<(this.queue?.length??0)) {
      const chunk=this.queue[this.cursor++],k=chunkKey(chunk.cx,chunk.cy,chunk.cz);
      if(this.ready.has(k)||this.pending.has(k))continue;
      this.pending.add(k);batch.push([chunk.cx,chunk.cy,chunk.cz]);if(batch.length>=C.workerBatch)break;
    }
    if(batch.length)this.worker.postMessage({type:'load',chunks:batch,seq:++this.seq});
  }
  // Edits made in the same task (a whole blockChanges message) go to the
  // worker as one batch, which relights them in a single pass.
  edit(x,y,z,id,oldId){
    const a=getBlockDef(id),b=getBlockDef(oldId);
    if(a.emission===b.emission&&a.lightOpaque===b.lightOpaque&&a.solid===b.solid)return;
    if(!this.batch){
      this.batch=[];this.edits++;
      queueMicrotask(()=>{const edits=this.batch;this.batch=null;this.worker.postMessage({type:'edit',edits,seq:++this.seq});});
    }
    this.batch.push({x,y,z,id,oldId});}
  dispose(){this.worker.terminate();}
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
