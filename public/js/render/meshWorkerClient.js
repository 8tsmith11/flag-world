import * as THREE from 'three';
import { chunkKey } from '/shared/world.js';
import { LIGHTING as C } from '/shared/config.js';
import { BLOCK } from '/shared/blocks.js';

// Only a chunk's 3x3x3 neighbourhood is copied. The bounded queue (at most
// meshWorkerBatch jobs per worker) keeps memory and main-thread copying
// independent of the total size of the world. Several workers (LIGHTING.
// workers, up to the cores the page can spare) mesh in parallel.
export class MeshWorkerClient {
  constructor(world) {
    this.world=world;this.pending=new Map();
    const spare=Math.max(1,(globalThis.navigator?.hardwareConcurrency??4)-2);
    this.workers=Array.from({length:Math.max(1,Math.min(C.workers,spare))},()=>{
      const worker=new Worker(new URL('../meshWorker.js',import.meta.url),{type:'module'});
      worker.jobs=0;
      worker.onmessage=({data})=>{
        if(data.error){this.error=new Error(data.error);console.error('Mesh worker:',this.error);return;}
        worker.jobs--;
        const job=this.pending.get(data.key);
        if(job&&job.worker===worker) {
          if (job.started !== undefined) world.renderTimings?.record('meshing', performance.now() - job.started);
          job.result=data;
        }
      };
      worker.onerror=event=>{this.error=new Error(event.message);console.error('Mesh worker:',this.error);};
      return worker;
    });
  }
  get capacity() {return C.meshWorkerBatch*this.workers.length;}
  full() {return this.pending.size>=this.capacity;}
  request(key,chunk) {
    if(this.pending.has(key)||this.full())return false;
    const world=this.world,chunks=new Map(),lightChunks=new Map();
    for(let dy=-1;dy<=1;dy++)for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++) {
      const k=chunkKey(chunk.cx+dx,chunk.cy+dy,chunk.cz+dz),neighbour=world.chunks.get(k);
      if(neighbour)chunks.set(k,{cx:neighbour.cx,cy:neighbour.cy,cz:neighbour.cz,blocks:neighbour.blocks});
      const light=world.lightChunks?.get(k);if(light)lightChunks.set(k,light);
    }
    // Water surfaces darken with the depth below them: send the column's next
    // chunks down too, so the worker can see up to 48 blocks of water.
    if(chunk.blocks.includes(BLOCK.WATER))for(let dy=-3;dy<=-2;dy++) {
      const k=chunkKey(chunk.cx,chunk.cy+dy,chunk.cz),below=world.chunks.get(k);
      if(below)chunks.set(k,{cx:below.cx,cy:below.cy,cz:below.cz,blocks:below.blocks});
    }
    const worker=this.workers.reduce((a,b)=>b.jobs<a.jobs?b:a);worker.jobs++;
    this.pending.set(key,{chunk,stale:false,result:null,worker,started:world.renderTimings ? performance.now() : undefined});
    worker.postMessage({key,world:{sizeX:world.sizeX,sizeY:world.sizeY,sizeZ:world.sizeZ,minY:world.minY,chunks,lightChunks}});
    return true;
  }
  invalidate(key) {const job=this.pending.get(key);if(job)job.stale=true;}
  dispose() {for(const worker of this.workers)worker.terminate();this.pending.clear();}
}

// All expensive geometry construction and bounds calculations happened in the
// worker. These transferred arrays can be installed without copying them again.
export function restoreGeometries(data) {
  const result={};
  for(const [name,buffer] of Object.entries(data)) {
    if(!buffer){result[name]=null;continue;}
    const geometry=new THREE.BufferGeometry();
    for(const [key,attribute] of Object.entries(buffer.attributes))
      geometry.setAttribute(key,new THREE.BufferAttribute(attribute.array,attribute.itemSize));
    geometry.setIndex(new THREE.BufferAttribute(buffer.index,1));
    geometry.boundingSphere=new THREE.Sphere(new THREE.Vector3().fromArray(buffer.center),buffer.radius);
    result[name]=geometry;
  }
  return result;
}
