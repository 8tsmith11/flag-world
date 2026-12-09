// Module workers use the existing vendor route instead of a document import map.
import * as THREE from '/vendor/three/three.module.js';
import { World, Chunk, chunkKey } from '/shared/world.js';
import { CHUNK_SIZE } from '/shared/config.js';
import { VoxelLighting } from '/shared/lighting.js';
import { createChunkMesher } from './render/chunkMesher.js';

const meshChunk=createChunkMesher(THREE);
let world, lighting, lightMs = 0;
const published = new Set();

function publish(data) {
  published.add(chunkKey(data.cx, data.cy, data.cz));
  return { ...data, light: data.light.slice(), sky: data.sky.slice(), void: data.void.slice() };
}
const transferLight = ({ light, sky, void: voidLight }) => [light.buffer, sky.buffer, voidLight.buffer];

self.onmessage=({data})=>{
  try {
    switch (data.type) {
      case 'init':
        world = World.fromData(data.world);
        if (!world.chunkGrid) world.indexChunks();
        lighting = new VoxelLighting(world);
        world.meshLight = (cx, cy, cz) => {
          const cached = lighting.buffers.get(chunkKey(cx, cy, cz));
          if (cached) return cached;
          const start = performance.now(), result = lighting.load(cx, cy, cz);
          lightMs += performance.now() - start;
          return result;
        };
        return;
      case 'column':
        lighting.setColumn(data.cx, data.cz, data.chunks.map(({ cy, blocks }) => Object.assign(new Chunk(data.cx, cy, data.cz), { blocks })));
        return;
      case 'drop':
        lighting.dropColumn(data.cx, data.cz);
        for (const key of published) if (!lighting.buffers.has(key)) published.delete(key);
        return;
      case 'trim':
        for (const [key, b] of lighting.buffers) {
          if (Math.hypot((b.cx + 0.5) * CHUNK_SIZE - data.x, (b.cz + 0.5) * CHUNK_SIZE - data.z) <= data.radius) continue;
          lighting.buffers.delete(key); published.delete(key);
        }
        return;
      case 'edit': {
        const lights = lighting.editMany(data.edits).filter(b => published.has(chunkKey(b.cx, b.cy, b.cz))).map(publish);
        self.postMessage({ type: 'edit', revision: data.revision, relights: data.relights, lights, dirty: [...lighting.lastDirty] }, lights.flatMap(transferLight));
        return;
      }
      case 'sample': {
        lightMs = 0;
        const light = publish(world.meshLight(data.cx, data.cy, data.cz));
        self.postMessage({ type: 'sample', key: data.key, revision: data.revision, light, lightMs }, transferLight(light));
        return;
      }
    }
    const started=performance.now();lightMs=0;
    const chunk=world.chunks.get(data.key),geometries=meshChunk(world,chunk);
    const light=publish(world.meshLight(chunk.cx,chunk.cy,chunk.cz));
    const buffers=transferLight(light);
    for(const [name,geometry] of Object.entries(geometries)) {
      if(!geometry)continue;
      const attributes={};
      for(const [key,attribute] of Object.entries(geometry.attributes)) {
        attributes[key]={array:attribute.array,itemSize:attribute.itemSize,normalized:attribute.normalized};
        buffers.push(attribute.array.buffer);
      }
      buffers.push(geometry.index.array.buffer);
      geometries[name]={attributes,index:geometry.index.array,
        center:geometry.boundingSphere.center.toArray(),radius:geometry.boundingSphere.radius};
    }
    self.postMessage({type:'mesh',key:data.key,revision:data.revision,geometries,light,lightMs,ms:performance.now()-started-lightMs},buffers);
  } catch(error) {self.postMessage({error:error.message});}
};
