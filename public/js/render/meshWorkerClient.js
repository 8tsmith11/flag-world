import * as THREE from 'three';
import { chunkKey } from '/shared/world.js';
import { CHUNK_SIZE as S, LIGHTING as C, LIGHT_CHUNK_REACH, MESH_COLUMN_REACH } from '/shared/config.js';
import { getBlockDef } from '/shared/blocks.js';

// Workers keep block mirrors and light their own mesh samples on demand.
// The main thread receives geometry plus light for entity sampling. Jobs in
// the same area prefer the same worker so they reuse previously lit cells.
export class MeshWorkerClient {
  constructor(world, dirty) {
    this.world=world;this.dirty=dirty;this.pending=new Map();this.samples=new Map();
    this.edits=0;this.revision=0;
    world.lightChunks=new Map();
    world.requestLight=(x,y,z)=>this.sample(Math.floor(x/S),Math.floor(y/S),Math.floor(z/S));
    const spare=Math.max(1,(globalThis.navigator?.hardwareConcurrency??4)-2);
    this.workers=Array.from({length:Math.max(1,Math.min(C.workers,spare))},()=>{
      const worker=new Worker(new URL('../meshWorker.js',import.meta.url),{type:'module'});
      worker.jobs=0;
      worker.postMessage({ type:'init', world:{ sizeX:world.sizeX,sizeY:world.sizeY,sizeZ:world.sizeZ,minY:world.minY,
        chunks:world.chunks,lightRows:world.lightRows??null,extraRegions:world.extraRegions,dragonArena:world.dragonArena } });
      worker.onmessage=({data})=>this.receive(worker,data);
      worker.onerror=event=>{this.error=new Error(event.message);console.error('Mesh worker:',this.error);};
      return worker;
    });
  }
  receive(worker,data) {
    if(data.error){this.error=new Error(data.error);console.error('Terrain worker:',this.error);return;}
    if(data.type==='edit') {
      if(data.relights)this.edits--;
      for(const key of data.dirty){this.dirty.add(key);this.invalidate(key);}
      for(const light of data.lights)if(this.world.lightChunks.has(chunkKey(light.cx,light.cy,light.cz)))this.storeLight(light,data.revision);
      return;
    }
    worker.jobs--;
    const jobs = data.type==='sample' ? this.samples : this.pending, job=jobs.get(data.key);
    if(job?.worker!==worker)return;
    if(data.type==='sample')jobs.delete(data.key);
    const timings=this.world.renderTimings;
    if(timings){timings.record('lighting',data.lightMs);if(data.type==='mesh')timings.record('meshing',data.ms);}
    if(!job.stale)this.storeLight(data.light,data.revision);
    if(data.type==='mesh')job.result=data;
  }
  storeLight(light,revision) {
    const w=this.world,key=chunkKey(light.cx,light.cy,light.cz);
    if((w.lightChunks.get(key)?.revision??-1)>revision)return;
    light.revision=revision;
    w.lightChunks.set(key,light);
  }
  get capacity() {return C.meshWorkerBatch*this.workers.length;}
  full() {return this.pending.size>=this.capacity||this.workers.every(w=>w.jobs>=C.meshWorkerBatch);}
  select(cx,cz) {
    const preferred=((Math.floor(cx/4)^Math.floor(cz/4))>>>0)%this.workers.length;
    return this.workers[preferred].jobs<C.meshWorkerBatch ? this.workers[preferred] : this.workers.find(w=>w.jobs<C.meshWorkerBatch);
  }
  request(key,chunk) {
    if(this.pending.has(key)||this.full())return false;
    const worker=this.select(chunk.cx,chunk.cz);worker.jobs++;
    this.pending.set(key,{chunk,stale:false,result:null,worker});
    worker.postMessage({type:'mesh',key,revision:this.revision});
    return true;
  }
  sample(cx,cy,cz) {
    const key=chunkKey(cx,cy,cz),w=this.world;
    if(w.lightChunks.has(key)||this.pending.has(key)||this.samples.has(key)||this.samples.size>=this.workers.length)return;
    if(w.columnReady)for(let dz=-LIGHT_CHUNK_REACH;dz<=LIGHT_CHUNK_REACH;dz++)for(let dx=-LIGHT_CHUNK_REACH;dx<=LIGHT_CHUNK_REACH;dx++)if(!w.columnReady(cx+dx,cz+dz))return;
    const worker=this.select(cx,cz);
    if(!worker||worker.jobs)return;
    worker.jobs++;
    this.samples.set(key,{cx,cz,worker});
    worker.postMessage({type:'sample',key,cx,cy,cz,revision:this.revision});
  }
  invalidateColumn(cx,cz) {
    const near = (x,z,r) => Math.abs(x-cx)<=r&&Math.abs(z-cz)<=r;
    const lights=this.world.lightChunks,w=this.world;
    for(let dz=-LIGHT_CHUNK_REACH;dz<=LIGHT_CHUNK_REACH;dz++)for(let dx=-LIGHT_CHUNK_REACH;dx<=LIGHT_CHUNK_REACH;dx++)
      for(let cy=Math.floor(w.minY/S)-1;cy<=Math.floor((w.sizeY-1)/S)+1;cy++)lights.delete(chunkKey(cx+dx,cy,cz+dz));
    for(const job of this.pending.values())if(near(job.chunk.cx,job.chunk.cz,MESH_COLUMN_REACH))job.stale=true;
    for(const job of this.samples.values())if(near(job.cx,job.cz,LIGHT_CHUNK_REACH))job.stale=true;
  }
  setColumn(cx,cz,chunks) {
    this.invalidateColumn(cx,cz);
    for(const worker of this.workers) {
      const copies=chunks.map(({cy,blocks})=>({cy,blocks:blocks.slice()}));
      worker.postMessage({type:'column',cx,cz,chunks:copies},copies.map(c=>c.blocks.buffer));
    }
  }
  dropColumn(cx,cz) {
    this.invalidateColumn(cx,cz);
    for(const worker of this.workers)worker.postMessage({type:'drop',cx,cz});
  }
  trim(x,z,radius) {
    for(const [key,b] of this.world.lightChunks)if(Math.hypot((b.cx+0.5)*S-x,(b.cz+0.5)*S-z)>radius)this.world.lightChunks.delete(key);
    for(const worker of this.workers)worker.postMessage({type:'trim',x,z,radius});
  }
  edit(x,y,z,id,oldId) {
    if(!this.batch) {
      this.batch=[];
      queueMicrotask(()=>{
        if(this.disposed)return;
        const edits=this.batch,relights=this.relights;this.batch=null;this.relights=false;this.revision++;
        for(const worker of this.workers)worker.postMessage({type:'edit',edits,revision:this.revision,relights});
      });
    }
    if(!this.relights) {
      const before=getBlockDef(oldId),after=getBlockDef(id);
      if(before.emission!==after.emission||before.lightOpaque!==after.lightOpaque||before.skyFilter!==after.skyFilter) {
        this.relights=true;this.edits+=this.workers.length;
      }
    }
    this.batch.push({x,y,z,id,oldId});
  }
  invalidate(key) {const job=this.pending.get(key);if(job)job.stale=true;}
  dispose() {this.disposed=true;for(const worker of this.workers)worker.terminate();this.pending.clear();this.samples.clear();}
}

// All expensive geometry construction and bounds calculations happened in the
// worker. These transferred arrays can be installed without copying them again.
export function restoreGeometries(data) {
  const result={};
  for(const [name,buffer] of Object.entries(data)) {
    if(!buffer){result[name]=null;continue;}
    const geometry=new THREE.BufferGeometry();
    for(const [key,attribute] of Object.entries(buffer.attributes))
      geometry.setAttribute(key,new THREE.BufferAttribute(attribute.array,attribute.itemSize,attribute.normalized));
    geometry.setIndex(new THREE.BufferAttribute(buffer.index,1));
    geometry.boundingSphere=new THREE.Sphere(new THREE.Vector3().fromArray(buffer.center),buffer.radius);
    result[name]=geometry;
  }
  return result;
}
