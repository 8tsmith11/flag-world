import { World, Chunk, chunkKey } from '/shared/world.js';
import { VoxelLighting } from '/shared/lighting.js';
let lighting;
function send(type, buffers, extra = {}) {
  const copies=buffers.map(({cx,cy,cz,light,sky,void:voidLight})=>({cx,cy,cz,light:light.slice(),sky:sky.slice(),void:voidLight.slice()}));
  self.postMessage({type,buffers:copies,...extra},copies.flatMap(b=>[b.light.buffer,b.sky.buffer,b.void.buffer]));
}
self.onmessage=({data})=>{
  try {
    if(data.type==='init') {
      const world=World.fromData(data.world);
      lighting=new VoxelLighting(world);
    } else if(data.type==='load') {
      // Exactly the chunks asked for (the page asks for each neighbourhood).
      const buffers=[];
      for(const [cx,cy,cz] of data.chunks) {
        if(lighting.buffers.has(chunkKey(cx,cy,cz)))continue;
        buffers.push(lighting.load(cx,cy,cz));
      }
      send('load',buffers,{chunks:data.chunks,seq:data.seq});
    } else if(data.type==='column') {
      lighting.setColumn(data.cx,data.cz,data.chunks.map(({cy,blocks})=>Object.assign(new Chunk(data.cx,cy,data.cz),{blocks})));
    } else if(data.type==='dropColumn') {
      lighting.dropColumn(data.cx,data.cz);
    } else if(data.type==='unload') {
      for(const key of data.keys)lighting.buffers.delete(key);
    } else if(data.type==='edit') {
      const buffers=lighting.editMany(data.edits);
      send('edit',buffers,{dirty:[...lighting.lastDirty],seq:data.seq});
    }
  } catch(error) { self.postMessage({type:'error',message:error.message}); }
};
