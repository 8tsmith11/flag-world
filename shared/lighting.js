// Exact bounded flood fills, used by the lighting worker and focused checks.
// Only chunks requested for rendering own light buffers. No server tick work.
import { CHUNK_SIZE, LIGHTING as C, LIGHT_CHUNK_REACH, OPEN_AIR_REACH } from './config.js';
import { getBlockDef } from './blocks.js';
import { Chunk, chunkKey } from './world.js';
import { addOpaque, rowIndexX, rowIndexZ, RAY_NONE } from './worldStream.js';
export const LIGHT_DIRS = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
const mod = n => (n % CHUNK_SIZE + CHUNK_SIZE) % CHUNK_SIZE;
const LIGHT_OPAQUE = Uint8Array.from({ length: 256 }, (_, id) => getBlockDef(id)?.lightOpaque ? 1 : 0);
const EMISSION = Uint8Array.from({ length: 256 }, (_, id) => Math.min(C.maxLevel, getBlockDef(id).emission));
const SKY_FILTER = Float64Array.from({ length: 256 }, (_, id) => getBlockDef(id).skyFilter ?? 0);
const darkness = () => 0;
// Open-air light levels as 0-255 bytes.
const AIR_BYTE = Array.from({ length: 256 }, (_, v) => Math.round(255 * v / C.maxLevel));

export class VoxelLighting {
  constructor(world) {
    this.world = world;
    this.buffers = new Map();
    this.rays = [new Map(), new Map(), new Map()];
    this.extraRegions = [...(world.extraRegions ?? [])];
    if (world.dragonArena?.bounds) this.extraRegions.push(world.dragonArena.bounds);
    this.emitters = new Map();
    this.opaqueChunks = new Set();
    // Chunks holding any block that filters sky light (water, giant leaves).
    this.filterChunks = new Set();
    for (const [key, chunk] of world.chunks) this.indexChunk(key, chunk);
  }
  indexChunk(key, chunk) {
    const sources = new Map();
    this.filterChunks.delete(key); this.emitters.delete(key);
    let allOpaque = true;
    for (let i = 0; i < chunk.blocks.length; i++) {
      const id = chunk.blocks[i];
      allOpaque &&= LIGHT_OPAQUE[id] !== 0;
      if (SKY_FILTER[id]) this.filterChunks.add(key);
      const level = EMISSION[id];
      if (!level) continue;
      const x = chunk.cx * CHUNK_SIZE + i % CHUNK_SIZE;
      const y = chunk.cy * CHUNK_SIZE + Math.floor(i / (CHUNK_SIZE * CHUNK_SIZE));
      const z = chunk.cz * CHUNK_SIZE + Math.floor(i / CHUNK_SIZE) % CHUNK_SIZE;
      sources.set(this.key(x,y,z), {x,y,z,level});
    }
    if (sources.size) this.emitters.set(key, sources);
    if (allOpaque) this.opaqueChunks.add(key);
    else this.opaqueChunks.delete(key);
  }
  // A streamed world (world.lightRows set) gets whole chunk columns as they
  // arrive and loses them when dropped. Light buffers of the column and its
  // neighbours are discarded: they are relit when next requested.
  setColumn(cx, cz, chunks) {
    const w=this.world;
    this.dropColumn(cx, cz);
    for (const chunk of chunks) { const key=chunkKey(cx,chunk.cy,cz); w.putChunk(chunk); this.indexChunk(key,chunk); }
  }
  dropColumn(cx, cz) {
    const w=this.world;
    for (let cy=Math.floor(w.minY/CHUNK_SIZE);cy<=Math.floor((w.sizeY-1)/CHUNK_SIZE);cy++) {
      const key=chunkKey(cx,cy,cz); w.dropChunk(cx,cy,cz); this.emitters.delete(key); this.filterChunks.delete(key); this.opaqueChunks.delete(key);
      for (let dz=-LIGHT_CHUNK_REACH;dz<=LIGHT_CHUNK_REACH;dz++) for (let dx=-LIGHT_CHUNK_REACH;dx<=LIGHT_CHUNK_REACH;dx++) for (let dy=-1;dy<=1;dy++) this.buffers.delete(chunkKey(cx+dx,cy+dy,cz+dz));
    }
    // Vertical rays through the column.
    for (let z=cz*CHUNK_SIZE;z<(cz+1)*CHUNK_SIZE;z++) for (let x=cx*CHUNK_SIZE;x<(cx+1)*CHUNK_SIZE;x++) this.rays[1].delete(this.rayKey(1,x,0,z));
  }
  key(x,y,z) { return x + this.world.sizeX * (z + this.world.sizeZ * (y - this.world.minY)); }
  buffer(x,y,z) { return this.buffers.get(chunkKey(Math.floor(x/CHUNK_SIZE),Math.floor(y/CHUNK_SIZE),Math.floor(z/CHUNK_SIZE))); }
  light(x,y,z) { return this.buffer(x,y,z)?.light[Chunk.index(mod(x),mod(y),mod(z))] ?? 0; }
  // Cache first/last opaque cell on axis-aligned rays to the real boundaries.
  // Empty chunk segments are skipped. Transparent decorations never cast cover.
  rayBounds(axis, x, y, z) {
    // A streamed world doesn't hold far chunks: horizontal rows come from
    // the server's table (shared/worldStream.js), vertical ones from the
    // column, which is always whole.
    const w=this.world;
    if (axis!==1&&(x<0||z<0||x>=w.sizeX||z>=w.sizeZ||y<w.minY||y>=w.sizeY)) return [Infinity,-Infinity];
    if (axis !== 1 && w.lightRows) {
      const rows=axis===0?w.lightRows.x:w.lightRows.z, i=axis===0?rowIndexX(w,y,z):rowIndexZ(w,x,y);
      return rows[2*i]===RAY_NONE[0]?[Infinity,-Infinity]:[rows[2*i],rows[2*i+1]];
    }
    const key=this.rayKey(axis,x,y,z);
    const cache=this.rays[axis];if(cache.has(key))return cache.get(key);
    const lo=axis===1?w.minY:0,hi=[w.sizeX,w.sizeY,w.sizeZ][axis];
    let first=Infinity,last=-Infinity;
    const p=[x,y,z];
    for(let c=Math.floor(lo/CHUNK_SIZE);c<=Math.floor((hi-1)/CHUNK_SIZE);c++) {
      p[axis]=c*CHUNK_SIZE;
      if(!w.getChunk(Math.floor(p[0]/CHUNK_SIZE),Math.floor(p[1]/CHUNK_SIZE),Math.floor(p[2]/CHUNK_SIZE)))continue;
      for(let v=Math.max(lo,c*CHUNK_SIZE);v<Math.min(hi,(c+1)*CHUNK_SIZE);v++) {
        p[axis]=v;if(!LIGHT_OPAQUE[w.getBlock(p[0],p[1],p[2])])continue;
        first=Math.min(first,v);last=v;
      }
    }
    const bounds=[first,last];cache.set(key,bounds);return bounds;
  }
  rayKey(axis,x,y,z) {
    const w=this.world;
    if(axis===1) return x>=0&&x<w.sizeX&&z>=0&&z<w.sizeZ ? x+w.sizeX*z : x+','+z;
    return axis===0 ? z+w.sizeZ*(y-w.minY) : x+w.sizeX*(y-w.minY);
  }
  // Flood sources that can possibly influence a caller's region. Attenuation
  // caps each BFS, even in empty sky; walls are checked at every edge. Light
  // reaching the box can never pass through a cell more than maxLevel away.
  // Returns a lookup (x, y, z) -> level.
  flood(box) {
    const w=this.world, r=C.maxLevel;
    const x0=box.x0-r,y0=box.y0-r,z0=box.z0-r,sx=box.x1-box.x0+1+2*r,sy=box.y1-box.y0+1+2*r,sz=box.z1-box.z0+1+2*r;
    const sxz=sx*sz;
    let values, opaque, buckets;
    for (let cy=Math.floor((box.y0-r)/CHUNK_SIZE);cy<=Math.floor((box.y1+r)/CHUNK_SIZE);cy++)
      for (let cz=Math.floor((box.z0-r)/CHUNK_SIZE);cz<=Math.floor((box.z1+r)/CHUNK_SIZE);cz++)
        for (let cx=Math.floor((box.x0-r)/CHUNK_SIZE);cx<=Math.floor((box.x1+r)/CHUNK_SIZE);cx++) {
          const sources=this.emitters.get(chunkKey(cx,cy,cz)); if (!sources) continue;
          for (const s of sources.values()) {
            const distance=Math.max(box.x0-s.x,0,s.x-box.x1)+Math.max(box.y0-s.y,0,s.y-box.y1)+Math.max(box.z0-s.z,0,s.z-box.z1);
            if (distance >= s.level) continue;
            if (!values) {
              values = new Uint8Array(sxz*sy);
              opaque = new Uint8Array(sxz*sy); // 0 unknown, 1 clear, 2 opaque
              buckets = Array.from({length:r+1},()=>[]);
            }
            const i=s.x-x0+sx*(s.z-z0)+sxz*(s.y-y0);
            if (values[i]<s.level) { values[i]=s.level; buckets[s.level].push(i); }
          }
        }
    if (!values) return darkness;
    for (let v=r;v>1;v--) {
      const next=v-1, bucket=buckets[v];
      for (let b=0;b<bucket.length;b++) {
        const i=bucket[b]; if (values[i]!==v) continue;
        const lx=i%sx, lz=Math.floor(i/sx)%sz, ly=Math.floor(i/sxz);
        for (let d=0;d<6;d++) {
          const [dx,dy,dz]=LIGHT_DIRS[d], nx=lx+dx, ny=ly+dy, nz=lz+dz;
          if (nx<0||nx>=sx||ny<0||ny>=sy||nz<0||nz>=sz) continue;
          const n=i+dx+sx*dz+sxz*dy; if (values[n]>=next) continue;
          if (!opaque[n]) {
            const x=nx+x0,y=ny+y0,z=nz+z0;
            opaque[n]=!w.inBounds(x,y,z)||LIGHT_OPAQUE[w.getBlock(x,y,z)] ? 2 : 1;
          }
          if (opaque[n]===2) continue;
          values[n]=next; if (next>1) buckets[next].push(n);
        }
      }
    }
    return (x,y,z)=>{
      const lx=x-x0,ly=y-y0,lz=z-z0;
      return lx<0||lx>=sx||ly<0||ly>=sy||lz<0||lz>=sz ? 0 : values[lx+sx*lz+sxz*ly];
    };
  }
  // Sky light filtered away above each y in y0..y1 of a column (the sum of
  // skyFilter over the blocks above), or null when nothing filters it.
  columnFilter(x, z, y0, y1) {
    const w=this.world, cx=Math.floor(x/CHUNK_SIZE), cz=Math.floor(z/CHUNK_SIZE);
    let out=null, acc=0;
    for(let cy=Math.floor((w.sizeY-1)/CHUNK_SIZE);cy>=Math.floor(y0/CHUNK_SIZE);cy--) {
      const key=chunkKey(cx,cy,cz), base=cy*CHUNK_SIZE;
      if(!this.filterChunks.has(key)) { if(out) for(let y=Math.min(y1,base+CHUNK_SIZE-1);y>=Math.max(y0,base);y--)out[y-y0]=acc; continue; }
      const chunk=w.chunks.get(key); if(!chunk)continue;
      const offset=mod(x)+CHUNK_SIZE*mod(z);
      for(let y=Math.min(w.sizeY-1,base+CHUNK_SIZE-1);y>=base;y--) {
        if(y>=y0&&y<=y1){ if(acc&&!out)out=new Float32Array(y1-y0+1).fill(0); if(out)out[y-y0]=acc; }
        acc+=SKY_FILTER[chunk.blocks[offset+CHUNK_SIZE*CHUNK_SIZE*(y-base)]];
      }
    }
    return out;
  }
  // Sky and void light over a box (plus the reach of their floods): the raw
  // fields, read through airAt / fillAir / openAirFlood.
  openAirFields(box) {
    const w=this.world,r=OPEN_AIR_REACH;
    const outside = box.x0-r<0||box.z0-r<0||box.x1+r>=w.sizeX||box.z1+r>=w.sizeZ;
    const extra = outside&&this.extraRegions.some(b=>b.x0<=box.x1+r&&b.x1>=box.x0-r&&b.z0<=box.z1+r&&b.z1>=box.z0-r);
    const x0=extra?box.x0-r:Math.max(0,box.x0-r),z0=extra?box.z0-r:Math.max(0,box.z0-r),y0=Math.max(w.minY,box.y0-r);
    const x1=extra?box.x1+r:Math.min(w.sizeX-1,box.x1+r),z1=extra?box.z1+r:Math.min(w.sizeZ-1,box.z1+r),y1=Math.min(w.sizeY-1,box.y1+r);
    const sx=x1-x0+1,sz=z1-z0+1,sy=y1-y0+1,sxz=sx*sz;
    const length=sx>0&&sz>0&&sy>0?sx*sz*sy:0,sky=new Uint8Array(length),voidLight=new Uint8Array(length),opaque=new Uint8Array(length);
    const fields={x0,y0,z0,sx,sy,sz,sky,voidLight};
    if(!length)return fields;
    // Read each intersecting chunk once rather than mapping every voxel back
    // to a world chunk during the sky/void pass. Air chunks need no writes.
    const S=CHUNK_SIZE;
    for(let cy=Math.floor(y0/S);cy<=Math.floor(y1/S);cy++)
      for(let cz=Math.floor(z0/S);cz<=Math.floor(z1/S);cz++)
        for(let cx=Math.floor(x0/S);cx<=Math.floor(x1/S);cx++) {
          const blocks=w.getChunk(cx,cy,cz)?.blocks;
          if(!blocks)continue;
          const solid=this.opaqueChunks.has(chunkKey(cx,cy,cz));
          const bx=cx*S,by=cy*S,bz=cz*S, xa=Math.max(x0,bx),xb=Math.min(x1,bx+S-1);
          for(let y=Math.max(y0,by);y<=Math.min(y1,by+S-1);y++)
            for(let z=Math.max(z0,bz);z<=Math.min(z1,bz+S-1);z++) {
              let target=xa-x0+sx*(z-z0+sz*(y-y0)), source=xa-bx+S*(z-bz+S*(y-by));
              if(solid)opaque.fill(1,target,target+xb-xa+1);
              else for(let x=xa;x<=xb;x++)opaque[target++]=LIGHT_OPAQUE[blocks[source++]];
            }
        }
    // Sources outside the Manhattan halo cannot reach a requested cell.
    const yDistance = new Uint8Array(sy), zDistance = new Uint8Array(sz), xDistance = new Uint8Array(sx);
    for(let y=0;y<sy;y++) yDistance[y]=Math.max(0,box.y0-y-y0,y+y0-box.y1);
    for(let z=0;z<sz;z++) zDistance[z]=Math.max(0,box.z0-z-z0,z+z0-box.z1);
    for(let x=0;x<sx;x++) xDistance[x]=Math.max(0,box.x0-x-x0,x+x0-box.x1);
    const vertical = new Array(sx*sz);
    for(let z=0;z<sz;z++)for(let x=0;x<sx;x++) {
      const yr=r-xDistance[x]-zDistance[z];
      if(yr<0)continue;
      const wx=x+x0,wz=z+z0, ray=this.rayBounds(1,wx,y0,wz);
      vertical[x+sx*z]=ray;
      const start=Math.max(y0,box.y0-yr,ray[1]+1),end=Math.min(y1,box.y1+yr);
      if(start>end)continue;
      const filter=this.columnFilter(wx,wz,y0,y1);
      for(let y=start-y0,i=x+sx*z+sxz*y;y<=end-y0;y++,i+=sxz) {
        if(!opaque[i])sky[i]=filter?Math.max(0,Math.round(C.maxLevel-filter[y])):C.maxLevel;
      }
    }
    // Void light retains its shorter halo. Roof-and-floor-enclosed air is a
    // cavity unless an open horizontal axis admits glow between islands.
    const vr = Math.ceil(C.voidLevel / C.voidAirLoss) - 1;
    const vx0=Math.max(0,box.x0-vr-x0),vx1=Math.min(sx-1,box.x1+vr-x0);
    const vz0=Math.max(0,box.z0-vr-z0),vz1=Math.min(sz-1,box.z1+vr-z0);
    const vy0=Math.max(0,box.y0-vr-y0),vy1=Math.min(sy-1,box.y1+vr-y0);
    const raysZ=new Array(sx);
    for(let y=vy0;y<=vy1;y++) {
      const wy=y+y0;
      for(let x=vx0;x<=vx1;x++)raysZ[x]=this.rayBounds(2,x+x0,wy,z0);
      for(let z=vz0;z<=vz1;z++) {
        const wz=z+z0, xr=vr-yDistance[y]-zDistance[z];
        if(xr<0)continue;
        const lo=Math.max(vx0,box.x0-xr-x0),hi=Math.min(vx1,box.x1+xr-x0);
        const a=this.rayBounds(0,x0,wy,wz);
        for(let x=lo,i=lo+sx*(z+sz*y);x<=hi;x++,i++) {
          if(opaque[i])continue;
          const ray=vertical[x+sx*z], b=raysZ[x], wx=x+x0;
          const sideOpen=wx<a[0]||wx>a[1]||wz<b[0]||wz>b[1];
          const exterior=wy>ray[1]||!Number.isFinite(a[0])||!Number.isFinite(b[0]);
          if(wy<ray[0]||sideOpen&&exterior)voidLight[i]=C.voidLevel;
        }
      }
    }
    for(const [values, loss, max] of [[sky,C.openAirLoss,C.maxLevel],[voidLight,C.voidAirLoss,C.voidLevel]]) {
      const bucket=Array.from({length:max+1},()=>[]);
      // Sources only need a queue entry where they border darker air.
      const reach = Math.ceil(max / loss) - 1;
      for(let y=0;y<sy;y++)for(let z=0;z<sz;z++) {
        const xr=reach-yDistance[y]-zDistance[z];
        if(xr<0)continue;
        const lo=Math.max(0,box.x0-xr-x0), hi=Math.min(sx-1,box.x1+xr-x0);
        for(let x=lo,i=lo+sx*(z+sz*y);x<=hi;x++,i++) {
          const v=values[i];if(v<=loss)continue;
          const dim=v-loss;
          if(x+1<sx&&!opaque[i+1]&&values[i+1]<dim||x>0&&!opaque[i-1]&&values[i-1]<dim
            ||y+1<sy&&!opaque[i+sxz]&&values[i+sxz]<dim||y>0&&!opaque[i-sxz]&&values[i-sxz]<dim
            ||z+1<sz&&!opaque[i+sx]&&values[i+sx]<dim||z>0&&!opaque[i-sx]&&values[i-sx]<dim)bucket[v].push(i);
        }
      }
      for(let v=max;v>loss;v--)for(const i of bucket[v]) {
        if(values[i]!==v)continue;
        const x=i%sx,y=Math.floor(i/sxz),z=Math.floor(i/sx)%sz;
        for(const [dx,dy,dz] of LIGHT_DIRS) {
          if(x+dx<0||x+dx>=sx||y+dy<0||y+dy>=sy||z+dz<0||z+dz>=sz)continue;
          const n=i+dx+sx*(dz+sz*dy),next=v-loss;
          if(opaque[n]||values[n]>=next)continue;
          values[n]=next;if(next>loss)bucket[next].push(n);
        }
      }
    }
    return fields;
  }
  // [sky, void] light (0-255) at a cell from openAirFields.
  airAt(f,x,y,z) {
    const w=this.world;
    if(!w.inBounds(x,y,z))return [y>=w.sizeY||x<0||x>=w.sizeX||z<0||z>=w.sizeZ?255:0,AIR_BYTE[C.voidLevel]];
    const i=x-f.x0+f.sx*(z-f.z0+f.sz*(y-f.y0));
    return [AIR_BYTE[f.sky[i]??0],AIR_BYTE[f.voidLight[i]??0]];
  }
  openAirFlood(box) { const f=this.openAirFields(box);return (x,y,z)=>this.airAt(f,x,y,z); }
  // Writes the open-air light of the chunk at x0, y0, z0 into its buffer;
  // `changed` (if given) hears of each cell that changes.
  fillAir(data,x0,y0,z0,changed=null) {
    const w=this.world;
    if (this.opaqueChunks.has(chunkKey(x0/CHUNK_SIZE,y0/CHUNK_SIZE,z0/CHUNK_SIZE))) return;
    const f=this.openAirFields({x0,y0,z0,x1:x0+CHUNK_SIZE-1,y1:y0+CHUNK_SIZE-1,z1:z0+CHUNK_SIZE-1});
    const voidOut=AIR_BYTE[C.voidLevel];
    for(let bz=0;bz<CHUNK_SIZE;bz++)for(let by=0;by<CHUNK_SIZE;by++)for(let bx=0;bx<CHUNK_SIZE;bx++) {
      const x=x0+bx,y=y0+by,z=z0+bz,i=Chunk.index(bx,by,bz);
      let sky,voidLight;
      if(!w.inBounds(x,y,z)){sky=y>=w.sizeY||x<0||x>=w.sizeX||z<0||z>=w.sizeZ?255:0;voidLight=voidOut;}
      else {const j=x-f.x0+f.sx*(z-f.z0+f.sz*(y-f.y0));sky=AIR_BYTE[f.sky[j]??0];voidLight=AIR_BYTE[f.voidLight[j]??0];}
      if(data.sky[i]===sky&&data.void[i]===voidLight)continue;
      data.sky[i]=sky;data.void[i]=voidLight;changed?.(x,y,z);
    }
  }
  load(cx,cy,cz) {
    const key=chunkKey(cx,cy,cz); if (this.buffers.has(key)) return this.buffers.get(key);
    const data={cx,cy,cz,light:new Uint8Array(CHUNK_SIZE**3),sky:new Uint8Array(CHUNK_SIZE**3),void:new Uint8Array(CHUNK_SIZE**3)};
    this.buffers.set(key,data);
    const x0=cx*CHUNK_SIZE,y0=cy*CHUNK_SIZE,z0=cz*CHUNK_SIZE;
    const flood=this.flood({x0,y0,z0,x1:x0+CHUNK_SIZE-1,y1:y0+CHUNK_SIZE-1,z1:z0+CHUNK_SIZE-1});
    if(flood!==darkness)for(let z=0;z<CHUNK_SIZE;z++)for(let x=0;x<CHUNK_SIZE;x++) {
      for(let y=0;y<CHUNK_SIZE;y++) {
        const i=Chunk.index(x,y,z); data.light[i]=this.world.inBounds(x0+x,y0+y,z0+z) ? flood(x0+x,y0+y,z0+z) : 0;
      }
    }
    this.fillAir(data,x0,y0,z0);
    return data;
  }
  markCell(x,y,z) {
    const xs=[Math.floor(x/CHUNK_SIZE)],ys=[Math.floor(y/CHUNK_SIZE)],zs=[Math.floor(z/CHUNK_SIZE)];
    for(const [v,list] of [[x,xs],[y,ys],[z,zs]]) {
      if(mod(v)===0)list.push(list[0]-1);
      if(mod(v)===CHUNK_SIZE-1)list.push(list[0]+1);
    }
    for(const cx of xs)for(const cy of ys)for(const cz of zs)this.lastDirty.add(chunkKey(cx,cy,cz));
  }
  edit(x,y,z,id,oldId) { return this.editMany([{x,y,z,id,oldId}]); }
  // Applies block edits in order, then relights once. Block light is redone
  // over merged boxes around the edits, so a ring of hundreds of lava blocks
  // costs one flood instead of one per block.
  editMany(edits) {
    this.lastDirty=new Set();
    const w=this.world, changed=new Set(), r=C.maxLevel, regions=new Map(), airBoxes=[];
    const ra=OPEN_AIR_REACH;
    for (const {x,y,z,id,oldId} of edits) {
      const newDef=getBlockDef(id), oldDef=getBlockDef(oldId);
      const opaqueChanged=newDef.lightOpaque!==oldDef.lightOpaque;
      // A filter block coming or going changes the sky light below it.
      if((newDef.skyFilter??0)!==(oldDef.skyFilter??0)) {
        if(newDef.skyFilter)this.filterChunks.add(chunkKey(Math.floor(x/CHUNK_SIZE),Math.floor(y/CHUNK_SIZE),Math.floor(z/CHUNK_SIZE)));
        airBoxes.push({lo:[x-ra,w.minY,z-ra],hi:[x+ra,y+ra,z+ra]});
      }
      const before=opaqueChanged?[0,1,2].map(axis=>this.rayBounds(axis,x,y,z)):null;
      w.setBlock(x,y,z,id);
      // Placing a block can only widen a row's opaque span; removals keep the
      // server's bounds (it alone sees the whole row).
      if (w.lightRows && newDef.lightOpaque && !oldDef.lightOpaque) addOpaque(w,w.lightRows,x,y,z);
      const ck=chunkKey(Math.floor(x/CHUNK_SIZE),Math.floor(y/CHUNK_SIZE),Math.floor(z/CHUNK_SIZE));
      if (!newDef.lightOpaque) this.opaqueChunks.delete(ck);
      if (newDef.emission!==oldDef.emission) {
        let sources=this.emitters.get(ck); if (!sources) this.emitters.set(ck,sources=new Map());
        sources.delete(this.key(x,y,z));
        if(newDef.emission) sources.set(this.key(x,y,z),{x,y,z,level:Math.min(C.maxLevel,newDef.emission)});
      }
      if (newDef.emission!==oldDef.emission || opaqueChanged) {
        const region=regions.get(ck);
        if (!region) regions.set(ck,{x0:x,y0:y,z0:z,x1:x,y1:y,z1:z});
        else Object.assign(region,{x0:Math.min(region.x0,x),y0:Math.min(region.y0,y),z0:Math.min(region.z0,z),
          x1:Math.max(region.x1,x),y1:Math.max(region.y1,y),z1:Math.max(region.z1,z)});
      }
      if (before) {
        const p=[x,y,z];
        airBoxes.push({lo:p.map(v=>v-ra),hi:p.map(v=>v+ra)});
        // A changed boundary ray can create/remove direct sources arbitrarily
        // far away. Reflood only loaded chunks intersecting those changed beams.
        for(let axis=0;axis<3;axis++) {
          this.rays[axis].delete(this.rayKey(axis,x,y,z));
          const after=this.rayBounds(axis,x,y,z);
          for(let end=0;end<2;end++)if(before[axis][end]!==after[end]) {
            const lo=p.map(v=>v-ra),hi=p.map(v=>v+ra);
            lo[axis]=Math.min(before[axis][end],after[end])-ra;hi[axis]=Math.max(before[axis][end],after[end])+ra;
            airBoxes.push({lo,hi});
          }
        }
      }
    }
    for (const box of mergeBoxes([...regions.values()].map(b=>({x0:b.x0-r,y0:b.y0-r,z0:b.z0-r,x1:b.x1+r,y1:b.y1+r,z1:b.z1+r})))) {
      const flood=this.flood(box);
      for (const buffer of this.buffers.values()) {
        const bx0=buffer.cx*CHUNK_SIZE,by0=buffer.cy*CHUNK_SIZE,bz0=buffer.cz*CHUNK_SIZE;
        const xa=Math.max(box.x0,bx0),xb=Math.min(box.x1,bx0+CHUNK_SIZE-1);
        const ya=Math.max(box.y0,by0),yb=Math.min(box.y1,by0+CHUNK_SIZE-1);
        const za=Math.max(box.z0,bz0),zb=Math.min(box.z1,bz0+CHUNK_SIZE-1);
        if (xa>xb||ya>yb||za>zb) continue;
        for (let y=ya;y<=yb;y++) for (let z=za;z<=zb;z++) for (let x=xa;x<=xb;x++) {
          const i=Chunk.index(x-bx0,y-by0,z-bz0), level=w.inBounds(x,y,z) ? flood(x,y,z) : 0;
          if (buffer.light[i]===level) continue;
          buffer.light[i]=level; changed.add(chunkKey(buffer.cx,buffer.cy,buffer.cz)); this.markCell(x,y,z);
        }
      }
    }
    if (airBoxes.length) {
      for(const [key,buffer] of this.buffers) {
        const origin=[buffer.cx,buffer.cy,buffer.cz].map(v=>v*CHUNK_SIZE);
        if(!airBoxes.some(b=>origin.every((v,i)=>v<=b.hi[i]&&v+CHUNK_SIZE-1>=b.lo[i])))continue;
        const [x0,y0,z0]=origin;
        this.fillAir(buffer,x0,y0,z0,(x,y,z)=>{changed.add(key);this.markCell(x,y,z);});
      }
    }
    return [...changed].map(key=>this.buffers.get(key));
  }
}

const union=(a,b)=>({x0:Math.min(a.x0,b.x0),y0:Math.min(a.y0,b.y0),z0:Math.min(a.z0,b.z0),
  x1:Math.max(a.x1,b.x1),y1:Math.max(a.y1,b.y1),z1:Math.max(a.z1,b.z1)});
// Merge boxes while the union costs no more than flooding both separately
// (each flood also pays for a 2 * maxLevel margin).
function mergeBoxes(boxes) {
  const m=2*C.maxLevel, cost=b=>(b.x1-b.x0+1+m)*(b.y1-b.y0+1+m)*(b.z1-b.z0+1+m);
  for (let merged=true;merged;) {
    merged=false;
    for (let i=0;i<boxes.length&&!merged;i++) for (let j=i+1;j<boxes.length;j++) {
      const u=union(boxes[i],boxes[j]);
      if (cost(u)>cost(boxes[i])+cost(boxes[j])) continue;
      boxes[i]=u; boxes.splice(j,1); merged=true; break;
    }
  }
  return boxes;
}
