// Review harness uses the actual renderer and worker; no network match needed.
import { LOOK_CAPTURE as C, LIGHTING } from '/shared/config.js';
import { BLOCK, isSolid, isWater } from '/shared/blocks.js';
import { generateClientWorld } from './worldGeneration.js';
import { createScene, setViewDistance } from './render/scene.js';
import { playerFitsAt } from '/shared/physics.js';
import { Sky } from './render/sky.js';
import { ChunkRenderer } from './render/chunkRenderer.js';
import { CoreEffects } from './render/coreEffects.js';
import { World } from '/shared/world.js';
import { scanRows, lodRuns, encodeColumns, columnIndex, FRAME } from '/shared/worldStream.js';
import { ChunkStream } from './worldStreamClient.js';
import { TerrainTimings, percentiles } from './render/terrainTimings.js';
const params=new URLSearchParams(location.search);
const {renderer,scene,camera,ambient,sun}=createScene(C.viewDistance);
renderer.setPixelRatio(1);
const world=await generateClientWorld({seed:Number(params.get('seed')??C.seed),teamCount:C.teamCount,worldSize:params.get('size')??C.worldSize,core:params.get('core')??'random'},()=>{},new AbortController().signal);
// ?stream=1: render the way a match client does, from a world that starts
// with no chunks and fetches columns (here answered from the generated world
// after STREAM_DELAY ms, as if from a server).
const STREAM_DELAY=40;
let shown=world,stream=null;
if(params.has('stream')){
 shown=Object.assign(Object.create(World.prototype),world,{chunks:new Map()});
 shown.lightRows=scanRows(world);
 const index=columnIndex(world);shown.lodColumns=[];
 for(let i=0;i<index.length;i+=2)shown.lodColumns.push({cx:index[i],cz:index[i+1],cells:lodRuns(world,index[i],index[i+1])});
 shown.columnIndex=new Set(shown.lodColumns.map(c=>c.cx+','+c.cz));
 const handlers=new Map(),conn={onBinary:(kind,fn)=>handlers.set(kind,fn),send:(msg)=>{
  const columns=[];for(let i=0;i<msg.columns.length;i+=2)columns.push([msg.columns[i],msg.columns[i+1]]);
  setTimeout(()=>handlers.get(FRAME.COLUMNS)(encodeColumns(world,columns)),STREAM_DELAY);}};
 stream=new ChunkStream(shown,conn);
}
const chunks=new ChunkRenderer(scene,shown,C.viewDistance,renderer),sky=new Sky(scene,{ambient,sun});
if(stream){stream.onColumn=(cx,cz,installed)=>chunks.columnArrived(cx,cz,installed);stream.onDrop=(cx,cz)=>chunks.columnDropped(cx,cz);}
// One frame of loading: streamed columns, then meshes.
const step=()=>{stream?.update(camera.position.x,camera.position.z,chunks.viewDistance,camera);chunks.update(camera.position.x,camera.position.z,camera);};
const streamDone=()=>!stream||(!stream.pending.size&&(([got,need])=>got===need)(stream.progressAround(camera.position.x,camera.position.z,chunks.viewDistance)));
const center=world.islands.find(i=>i.kind==='center');
const terrain=world.centralTerrain;
let forest={x:center.x,y:center.surfaceY,z:center.z}, best=-1;
for(let z=terrain.z0;z<terrain.z0+terrain.width;z+=C.forestStride)for(let x=terrain.x0;x<terrain.x0+terrain.width;x+=C.forestStride){
 const y=terrain.top[x-terrain.x0+terrain.width*(z-terrain.z0)];if(y===-32768||world.biomeAt(x,z)!=='forest')continue;
 let count=0;for(let dz=-C.forestRadius;dz<=C.forestRadius;dz+=C.forestStride)for(let dx=-C.forestRadius;dx<=C.forestRadius;dx+=C.forestStride)for(let dy=1;dy<=C.canopyHeight;dy++)if(world.getBlock(x+dx,y+dy,z+dz)===8)count++;
 if(count>best){best=count;forest={x,y,z};}
}
let ancient=null,ancientScore=-1;
for(const tree of world.trees??[]) {
 if(tree.species!=='ancient'||tree.width<2||world.biomeAt(tree.x,tree.z)!=='ancientForest')continue;
 if(tree.x<terrain.x0||tree.x>=terrain.x0+terrain.width||tree.z<terrain.z0||tree.z>=terrain.z0+terrain.width)continue;
 let count=0;
 for(let dz=-C.forestRadius;dz<=C.forestRadius;dz+=C.forestStride)for(let dx=-C.forestRadius;dx<=C.forestRadius;dx+=C.forestStride)for(let dy=1;dy<=C.ancientCanopyHeight;dy++)if(world.getBlock(tree.x+dx,tree.ground+dy,tree.z+dz)===BLOCK.LEAVES)count++;
 if(count>ancientScore){ancientScore=count;ancient={x:tree.x,y:tree.ground,z:tree.z};}
}
const coreEffects=new CoreEffects(scene,world,null);
window.look={world,chunks,renderer,scene,camera,sky,forest,ancient,forestScore:best,ancientScore,coreEffects};
function forestEye(point) {
 let fallback=null;
 const offsets=[0];
 for(let d=C.forestStride;d<=C.forestRadius;d+=C.forestStride)offsets.push(-d,d);
 for(const dx of offsets)for(const dz of offsets) {
  const x=point.x+C.forestOffset+dx+0.5,z=point.z+C.forestOffset+dz+0.5;
  const bx=Math.floor(x),bz=Math.floor(z);
  const y=world.getSurfaceY(bx,bz,id=>isSolid(id)&&id!==BLOCK.WOOD&&id!==BLOCK.LEAVES&&id!==BLOCK.BRANCH);
  if(!isSolid(world.getBlock(bx,y,bz)))continue;
  const feet=world.getBlock(Math.floor(x),y+1,Math.floor(z));
  if(isWater(feet)||isSolid(feet)||isSolid(world.getBlock(Math.floor(x),Math.floor(y+C.eyeHeight),Math.floor(z))))continue;
  if(!playerFitsAt(world,{x,y:y+1,z},y+1))continue;
  const eye={x,y:y+C.eyeHeight,z};fallback??=eye;
  if(world.getSurfaceY(bx,bz,id=>isSolid(id)&&id!==BLOCK.BRANCH)>eye.y)return eye;
 }
 if(fallback)return fallback;
 throw Error('No standing space in forest review');
}
window.look.setView=async(view,time=C.dayTime)=>{
 const start=chunks.buildCount,distance=view==='above'||view.startsWith('core')?C.overviewDistance:C.viewDistance;
 // ?detail=N&lod=M: review the far-terrain LOD (detailed chunks to N, LOD to M).
 const detail=params.has('detail')?Number(params.get('detail')):distance,lod=Number(params.get('lod')??0);
 if(chunks.viewDistance!==detail||chunks.lodDistance!==lod){chunks.setViewDistance(detail);chunks.setLodDistance(lod);setViewDistance(scene,camera,detail,1,lod);}
 if(view==='forest'||view==='ancient'){const point=view==='ancient'?ancient:forest;if(!point)throw Error('No ancient forest in review world');const eye=forestEye(point);camera.position.set(eye.x,eye.y,eye.z);camera.lookAt(point.x,point.y+C.eyeHeight,point.z);}
 else if(view==='edgeSide'||view==='edgeApproach'){const R=center.radius,sy=center.surfaceY;
  // Beside the island in the void, looking along its side; or inland, heading for the edge.
  if(view==='edgeSide'){camera.position.set(center.x+R+45,sy-5,center.z-160);camera.lookAt(center.x+R-10,sy-35,center.z+40);}
  else{camera.position.set(center.x+R-260,sy+70,center.z+20);camera.lookAt(center.x+R+40,sy+10,center.z+20);}}
 else if(view==='border'){const px=Math.round(center.x),pz=Math.round(center.z+center.radius*0.3),sy=world.getSurfaceY(px,pz,isSolid);
  camera.position.set(px+0.5,sy+70,pz+0.5);camera.lookAt(px+110,sy-10,pz+40);}
 else if(view==='ground'||view==='groundUp'){const px=Math.round(center.x+center.radius*0.45),pz=Math.round(center.z+center.radius*0.1),sy=world.getSurfaceY(px,pz,isSolid);
  camera.position.set(px+0.5,sy+(view==='ground'?2.6:30),pz+0.5);camera.lookAt(px+200,sy+(view==='ground'?-4:-40),pz+60);}
 else if(view==='fireClose'||view==='iceClose'){const isl=world.islands.find(i=>i.kind===view.slice(0,-5));
  const px=Math.round(isl.x+isl.radius*0.35),pz=Math.round(isl.z+isl.radius*0.2),sy=world.getSurfaceY(px,pz,isSolid);
  camera.position.set(px+0.5,sy+5,pz+0.5);const tx=px-9,tz=pz-4;camera.lookAt(tx,world.getSurfaceY(tx,tz,isSolid),tz);}
 else if(view==='treeClose'){const c=world.core,y=Math.round(c.surfaceY+12);let x=Math.round(c.x);const z=Math.round(c.z);
  while(x<c.x+200&&world.getBlock(x,y,z)!==BLOCK.ANCIENT_WOOD)x++;while(x<c.x+200&&world.getBlock(x,y,z)===BLOCK.ANCIENT_WOOD)x++;
  camera.position.set(x+7,y+3,z+3);camera.lookAt(x-2,y-1,z);}
 else if(view==='fire'||view==='ice'){const isl=world.islands.find(i=>i.kind===view);if(!isl)throw Error(`No ${view} island`);
  const sy=world.getSurfaceY(Math.round(isl.x),Math.round(isl.z),isSolid);camera.position.set(isl.x+isl.radius*0.55,sy+28,isl.z+isl.radius*0.55);camera.lookAt(isl.x,sy,isl.z);}
 else if(view==='horizon'){camera.position.set(center.x+center.radius*0.3,center.surfaceY+45,center.z+center.radius*0.3);camera.lookAt(center.x+center.radius*2,center.surfaceY-10,center.z+center.radius*1.2);}
 else if(view==='above'){camera.position.set(center.x,center.surfaceY+center.radius*C.aboveHeight,center.z+center.radius*C.aboveOffset);camera.lookAt(center.x,center.surfaceY,center.z);}
 // The central core: from outside its reserve (core), from its rim (coreClose)
 // or from far below the island (coreBelow).
 else if(view==='core'||view==='coreClose'||view==='coreBelow'){const c=world.core,far=view==='core'?c.reserve*2.4:c.reserve*1.05;
  const y=view==='coreBelow'?c.surfaceY-150:c.surfaceY+(view==='core'?55:22);
  camera.position.set(c.x+far*0.8,y,c.z+far*0.6);const t=c.center??{x:c.x,y:c.surfaceY,z:c.z};camera.lookAt(t.x,view==='coreBelow'?c.surfaceY-60:t.y+(view==='core'?20:0),t.z);}
 else {camera.position.set(center.x+center.radius*C.sideDistance,center.surfaceY+(view==='below'? -C.belowDepth:C.sideHeight),center.z);camera.lookAt(center.x,center.surfaceY-C.targetDepth,center.z);}
 sky.update(time,camera);chunks.daylight.value=LIGHTING.nightSky+(LIGHTING.daySky-LIGHTING.nightSky)*sky.daylight;chunks.daylight.tint.value.copy(sky.light.color);
 const started=performance.now();
 while(true){step();if(chunks.error)throw chunks.error;
 const lodDone=!lod||(!chunks.lod.inFlight&&chunks.lod.queue.every(({rk})=>chunks.lod.regions.get(rk)&&!chunks.lod.regions.get(rk).pending));
 if(lodDone&&streamDone()&&chunks.idle)break;
 if(performance.now()-started>C.timeoutMs)throw Error('review load timeout');await new Promise(requestAnimationFrame);}
 for(let i=0;i<12;i++)coreEffects.update(0.05,camera,false);
 coreEffects.effects?.strike?.(camera,null);
 renderer.render(scene,camera);return {builds:chunks.buildCount-start,chunks:chunks.loadedCount};
};
// Moves the camera by (dx, dz) blocks over `seconds`, rendering every frame
// without waiting for chunks: shows streaming and the far-terrain hand-off in motion.
// Waits until everything in range is built (as setView does).
window.look.settle=async()=>{
 const started=performance.now();
 while(true){step();if(chunks.error)throw chunks.error;
  const lodDone=!chunks.lodDistance||(!chunks.lod.inFlight&&chunks.lod.queue.every(({rk})=>chunks.lod.regions.get(rk)&&!chunks.lod.regions.get(rk).pending));
  if(lodDone&&streamDone()&&chunks.idle)break;
  if(performance.now()-started>C.timeoutMs)throw Error('review load timeout');await new Promise(requestAnimationFrame);}
 renderer.render(scene,camera);
};
// Nearest column with terrain not drawn in detail (blocks), and how many lie within 64.
window.look.gap=()=>{let near=Infinity,count=0;const p=camera.position;
 for(const key of (shown.columnIndex??[])){if(chunks.detailedColumns.has(key))continue;const [cx,cz]=key.split(',').map(Number);
  const d=Math.hypot((cx+0.5)*16-p.x,(cz+0.5)*16-p.z);if(d<near)near=d;if(d<64)count++;}
 return {near:Math.round(near),count,meshes:chunks.meshes.size,queue:chunks.queue.length,cursor:chunks.buildCursor};};
// Flies without drawing (as fast as loading goes, not the software renderer), sampling the gap.
window.look.run=async(dx,dz,seconds,every=0.5)=>{const from=camera.position.clone(),started=performance.now(),out=[];let next=0;
 while(true){const t=Math.min(1,(performance.now()-started)/(seconds*1000));camera.position.set(from.x+dx*t,from.y,from.z+dz*t);step();chunks.finishFrame(camera);
  if(t*seconds>=next){out.push({t:+(t*seconds).toFixed(1),...window.look.gap()});next+=every;}
  if(t>=1)break;await new Promise(r=>setTimeout(r,16));}
 return out;};
window.look.fly=async(dx,dz,seconds)=>{
 const from=camera.position.clone(),started=performance.now();
 while(true){const t=Math.min(1,(performance.now()-started)/(seconds*1000));
  camera.position.set(from.x+dx*t,from.y,from.z+dz*t);step();
  renderer.render(scene,camera);if(t>=1)break;await new Promise(requestAnimationFrame);}
};
window.look.checkLodCoverage=async()=>{
 const started=performance.now(), expected=new Set();
 for(const {cx,cz,cells} of shown.lodColumns??[]) {
  if(cells.some(c=>c.runs.length||c.features.length||c.detail?.length))expected.add(Math.floor(cx/8)+','+Math.floor(cz/8));
 }
 while(chunks.lod.inFlight||[...expected].some(key=>!chunks.lod.regions.get(key)?.mesh)) {
  step();
  if(chunks.error)throw chunks.error;
  if(performance.now()-started>C.timeoutMs)throw Error('Missing far-terrain regions');
  await new Promise(requestAnimationFrame);
 }
 let coarse=0,fine=0,triangles=0,geometryMiB=0;
 for(const key of expected) {
  const region=chunks.lod.regions.get(key),geometry=region.mesh.geometry;
  const position=geometry.getAttribute('position');
  if(!position.array.every(Number.isFinite)||geometry.index.array.some(index=>index>=position.count))throw Error('Invalid LOD geometry in '+key);
  if(region.coarse)coarse++;else fine++;
  triangles+=geometry.index.count/3;
  geometryMiB+=geometry.index.array.byteLength;
  for(const attribute of Object.values(geometry.attributes))geometryMiB+=attribute.array.byteLength;
 }
 renderer.render(scene,camera);
 return {regions:expected.size,coarse,fine,triangles,geometryMiB:Math.round(geometryMiB/104857.6)/10};
};
// Cold streamed spawn, then a fixed flight across the core, followed by a
// stop. Full detail means every terrain column within 32 blocks is drawable.
async function benchmark() {
 const detail = Number(params.get('detail') ?? 96), lod = Number(params.get('lod') ?? 448);
 const pixelRatio=Number(params.get('pixelRatio')??1);
 renderer.setPixelRatio(pixelRatio);
 chunks.setViewDistance(detail);chunks.setLodDistance(lod);setViewDistance(scene,camera,detail,1,lod);
 shown.renderTimings = new TerrainTimings();
 const c = world.core, startX = c.x - 96, endX = c.x + 96, z = c.z + 12;
 const y = world.getSurfaceY(startX,z,isSolid) + 12;
 camera.position.set(startX,y,z);camera.lookAt(endX,y-45,z);
 const frameMs = [], updateMs = [], calls = [], triangles = [];
 let previous;
 function frame(now) {
  if(previous !== undefined) frameMs.push(now-previous);
  previous = now;
  const started = performance.now();
  step();
  updateMs.push(performance.now()-started);
  if(chunks.error)throw chunks.error;
  sky.update(C.dayTime,camera);
  chunks.daylight.value=LIGHTING.nightSky+(LIGHTING.daySky-LIGHTING.nightSky)*sky.daylight;
  chunks.daylight.tint.value.copy(sky.light.color);
  renderer.render(scene,camera);
  calls.push(renderer.info.render.calls);triangles.push(renderer.info.render.triangles);
 }
 async function fullDetail() {
  const start = performance.now();previous = undefined;
  while (performance.now()-start < 45000) {
   frame(await new Promise(requestAnimationFrame));
   if(window.look.gap().near > 32) return Math.round(performance.now()-start);
  }
  return null;
 }
 const spawnMs = await fullDetail();
 const started = performance.now(), flight = [], duration = 4000;
 previous = undefined;
 while (true) {
  const now = await new Promise(requestAnimationFrame), t = Math.min(1,(now-started)/duration);
  camera.position.x = startX + (endX-startX)*t;
  frame(now);
  flight.push(window.look.gap().count);
  if(t === 1) break;
 }
 const stopMs = await fullDetail();
 return {spawnMs,stopMs,flightMissingWithin64:percentiles(flight),frameMs:percentiles(frameMs),
  updateMs:percentiles(updateMs),calls:percentiles(calls),triangles:percentiles(triangles),
  stages:shown.renderTimings.report(),worldWidth:world.sizeX,detail,lod,pixelRatio,cores:navigator.hardwareConcurrency};
}
await chunks.plantReady;
if(params.has('benchmark')) window.look.benchmark = benchmark;
else await window.look.setView('side');
window.lookReady=true;
