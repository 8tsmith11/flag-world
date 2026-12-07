// Working monkeys: taming, configuration and the work itself.
//
// A tamed monkey thinks every MONKEY_WORK.thinkTicks: it keeps doing its
// current task (walk somewhere, then act there), or picks the next one:
// deliver when it carries enough, else its role's work, else deliver what's
// left, else wait (at home if it has one). Availability is always checked
// from afar first, so an idle monkey never walks back and forth to look.
//
// Roles (shared/monkeys.js): courier, collector, lumberjack, quarry, farmer,
// fisherman (here), guard and lookout (monkeyGuard.js), operator, rancher and
// builder (monkeyAutomation.js, which also has the Monkey Signal switch).
// Destinations take turns (round robin). Breaking speed and ability come
// from the hammer in its tool slot, like a player's. Monkeys climb walls
// (pathfinding `climb`), drawn with the 'climb' pose.
import { Npc } from './npcs.js';
import { findPath, canStand } from './pathfind.js';
import { stepMobPath } from '../shared/mobMovement.js';
import { playerFitsAt, stepPlayer } from '../shared/physics.js';
import { BLOCK, isSolid, isLiquid, getBlockDef, canBreak, breakTicks, blockDrops, cropAt, isMatureCrop, isCrop,
  CROPS, isDoor, isLadder } from '../shared/blocks.js';
import { ITEM, getItemDef, registeredItemIds } from '../shared/items.js';
import { FUEL, SMELTING } from '../shared/recipes.js';
import { breakingStats } from '../shared/tools.js';
import { MONKEY_WORK as C, TICK_RATE, TICK_DT } from '../shared/config.js';
import { NPC_KIND } from '../shared/npcs.js';
import { MONKEY_ROLES, MONKEY_NAMES, MONKEY_FIELDS, defaultMonkeyConfig, monkeyFilter, monkeyRange,
  quarryCells, quarryLots, quarryLotKeysAt, farmBox, QUARRY_OPTIONS, GATHERING_ROLES, SLOT_OPTIONS, MONKEY_GAMES } from '../shared/monkeys.js';
import { MONKEY_DUTY as D, ITEM_POP_SPEED, ITEM_PICKUP_DELAY } from '../shared/config.js';
import { guardTick, guardPatrol, lookoutWatch, holdsWeapon } from './monkeyGuard.js';
import { mergeInto, OUTPUT, INPUT, FUEL_SLOT, ALLOY_INPUTS, ALLOY_FUEL, ALLOY_OUTPUT, DEPOT_OUTPUTS } from './containers.js';
import { S2C } from '../shared/protocol.js';
import { MonkeyTaming } from './monkeyTaming.js';
import { Inventory, clickSlot } from './inventory.js';
import { modValue } from '../shared/modifiers.js';
import { rodStats, isBait } from '../shared/fishing.js';
import { FACING_DIRS } from '../shared/blocks.js';
import { automationRoles, extraToolItems } from './monkeyAutomation.js';
import { RANCHER, BLUEPRINT } from '../shared/config.js';

const key=p=>`${p.x},${p.y},${p.z}`;
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const items=new Set(registeredItemIds());
const inside=(b,p)=>p.x>=b.x0&&p.x<=b.x1&&p.y>=b.y0&&p.y<=b.y1&&p.z>=b.z0&&p.z<=b.z1;
const cloneStack=(s,count=s.count)=>({...s,count,...(s.mods?{mods:s.mods.map(m=>({...m}))}:{})});
const TOOL=0,ARMOR=1;
const CROP_SEEDS=new Set(Object.values(CROPS).map(c=>c.seed));

export class WorkMonkey extends Npc {
  constructor(id,manager,site) {
    super(id,{...site,npc:NPC_KIND.WORK_MONKEY,yaw:0},null,manager.game.tick);
    this.manager=manager;this.name=MONKEY_NAMES[Math.floor(manager.random()*MONKEY_NAMES.length)];
    this.config=defaultMonkeyConfig();this.revision=0;this.inventory=new Inventory(C.inventorySize);
    // [tool, armor] stacks.
    this.gear=[null,null];
    this.path=[];this.pathKey=null;this.stuck=0;this.status='Wild';
    this.task=null;this.badSpots=new Map();this.destIndex=0;this.sourceIndex=0;
    // Target key -> { until, count, what }: what it failed to get to, and
    // when it may try again (MonkeyWorkers.failedAt).
    this.failed=new Map();
    this.quarry={cells:[],lots:[],lotMap:new Map(),signature:null,wrapAt:0};
    // Farmland cell key -> crop kind last seen growing there.
    this.cropMemory=new Map();this.farmScan=null;
    this.idleUntil=0;this.working=false;
    this.state.edgeGuard=true;
    // Babies (bought from the Sky Merchant) grow up at growAt; until then
    // they can't take a role or fight.
    this.baby=false;this.growAt=0;
    // Guards and lookouts: patrol progress, combat target, reports.
    this.patrolIndex=0;this.target=null;this.nextAttack=0;this.drawTicks=0;this.reports=new Map();
    // Arrows a monkey shoots only hit what is hostile to its team.
    this.teamShooter=true;
  }
  step(world,players,tick) {this.lookAtNearest(players);this.manager.run(this,tick);}
  get tool() {return this.gear[TOOL];}
  armorPoints() {const a=this.gear[ARMOR];return a?(getItemDef(a.item).armorPoints||0)+modValue(a,'sturdy'):0;}
  count(test) {return this.inventory.slots.reduce((n,s)=>n+(s&&test(s.item)?s.count:0),0);}
  take(item,count) {this.inventory.remove(item,count);}
  snapshot() {
    return {...super.snapshot(),role:this.config.role,tamed:this.team!==null,tool:this.gear[TOOL]?.item??null,
      armor:this.gear[ARMOR]?.item??null,...(this.baby?{baby:true}:{}),...(this.drawTicks?{draw:1}:{})};
  }
}

export class MonkeyWorkers {
  constructor(game,random=Math.random) {
    this.game=game;this.random=random;this.sessions=new Map();this.nextSession=1;
    this.pathBudget=C.pathsPerTick;this.pathSearches=0;
    // Quarry lots per team: lot key -> {claims: monkey id -> {until,
    // strength, cells, at}, hardFor, hardUntil}. Not saved.
    this.quarryLotTables=new Map();
  }

  // ---- Spawning ----

  spawn() {
    const {world}=this.game;
    for(let i=0;i<world.keeps.length;i++) {
      const keep=world.keeps[i];
      const island=world.islands.filter(s=>s.kind==='team').reduce((a,b)=>!a||Math.hypot(b.x-keep.cx,b.z-keep.cz)<Math.hypot(a.x-keep.cx,a.z-keep.cz)?b:a,null);
      if(!island)continue;
      const count=Math.max(C.minSpawns,Math.min(C.maxSpawns,Math.ceil(Math.PI*island.radius**2/C.spawnArea)));
      this.spawnOn(island,count,0.75,(x,z)=>Math.hypot(x-keep.cx,z-keep.cz)>=8);
    }
    this.spawnInCentralTrees();
    for(const island of world.islands.filter(s=>s.kind==='tiny')) {
      if(this.random()>=C.tinyIslandChance)continue;
      const count=C.tinyIslandCount[0]+Math.floor(this.random()*(C.tinyIslandCount[1]-C.tinyIslandCount[0]+1));
      this.spawnOn(island,count,0.6,(x,z)=>![...this.game.npcs.values()].some(n=>Math.hypot(n.state.x-x-0.5,n.state.z-z-0.5)<2));
    }
  }
  // A baby monkey (bought from the Sky Merchant) at a standing cell. It
  // starts wild: win its game to tame it, as with any wild monkey. It grows
  // up on its timer either way, and can't work until it has.
  spawnBaby(spot) {
    const m=new WorkMonkey(this.game.nextId++,this,{x:spot.x+0.5,y:spot.y,z:spot.z+0.5});
    m.baby=true;m.growAt=this.game.tick+Math.round(D.baby.growSeconds*TICK_RATE);m.status='Growing up';
    m.home={x:m.state.x,y:m.state.y,z:m.state.z,yaw:0};
    this.game.npcs.set(m.id,m);
    this.game.broadcast?.({type:S2C.ENTITY_SPAWN,entity:m.describe()});
    return m;
  }
  // Wild monkeys up in the central island's tallest trees, now and then:
  // never many, so team and tiny islands stay the main place to find them.
  spawnInCentralTrees() {
    const {world}=this.game,T=D.centralTrees,center=world.islands.find(i=>i.kind==='center');
    if(!center)return 0;
    const random=this.random,spots=[];
    const r=center.radius*0.9;
    for(let i=0;i<6000&&spots.length<T.max*20;i++) {
      const angle=random()*Math.PI*2,d=Math.sqrt(random())*r;
      const x=Math.floor(center.x+Math.cos(angle)*d),z=Math.floor(center.z+Math.sin(angle)*d);
      const top=world.getSurfaceY(x,z,isSolid);
      if(top<world.minY||world.getBlock(x,top,z)!==BLOCK.LEAVES)continue;
      // A tall trunk under the canopy.
      let y=top,trunk=0;
      while(y>top-24&&world.getBlock(x,y,z)!==BLOCK.WOOD)y--;
      while(world.getBlock(x,y,z)===BLOCK.WOOD){trunk++;y--;}
      if(trunk<T.minHeight||!this.stand(x,top+1,z))continue;
      if(spots.some(p=>Math.hypot(p.x-x,p.z-z)<12))continue;
      spots.push({x,y:top+1,z});
    }
    // 0 to max of them, each tall tree equally likely (varies by world).
    const count=Math.min(spots.length,Math.floor(random()*(T.max+1)));
    for(let i=0;i<count;i++) {
      const p=spots.splice(Math.floor(random()*spots.length),1)[0];
      const monkey=new WorkMonkey(this.game.nextId++,this,{x:p.x+0.5,y:p.y,z:p.z+0.5});
      monkey.treeMonkey=true;this.game.npcs.set(monkey.id,monkey);
    }
    return count;
  }
  spawnOn(island,count,spread,ok) {
    const {world}=this.game;let spawned=0;
    for(let attempt=0;attempt<C.spawnAttempts&&spawned<count;attempt++) {
      const angle=this.random()*Math.PI*2,r=Math.sqrt(this.random())*island.radius*spread;
      const x=Math.floor(island.x+Math.cos(angle)*r),z=Math.floor(island.z+Math.sin(angle)*r);
      const y=world.getSurfaceY(x,z,id=>isSolid(id)&&![BLOCK.WOOD,BLOCK.BRANCH,BLOCK.LEAVES].includes(id))+1;
      if(![BLOCK.GRASS,BLOCK.DIRT].includes(world.getBlock(x,y-1,z))||!this.stand(x,y,z)||!ok(x,z))continue;
      const monkey=new WorkMonkey(this.game.nextId++,this,{x:x+0.5,y,z:z+0.5});
      this.game.npcs.set(monkey.id,monkey);spawned++;
    }
  }

  // ---- Sessions and views ----

  beginTick() {
    this.pathBudget=C.pathsPerTick;
    for(const [id,s]of this.sessions)if(this.game.tick>=s.expires||!s.player.connected||s.player.dead
      ||s.monkey.dead||distance(s.player.state,s.monkey.state)>C.configureReach) {
      this.sessions.delete(id);this.send(s.player,s.monkey,{closed:true});
    } else if(s.kind==='memory'&&s.hideAt&&this.game.tick>=s.hideAt) {
      s.view(this.game.tick);this.send(s.player,s.monkey,{mode:'tame',...s.view(this.game.tick)});
    } else if(s.kind==='simon'&&!s.readySent&&this.game.tick>=s.ready) {
      s.readySent=true;this.send(s.player,s.monkey,{mode:'tame',...s.view(this.game.tick)});
    }
    if(this.game.tick%TICK_RATE===0)for(const player of this.game.players.values()) {
      const monkey=this.game.npcs.get(player.monkeyViewing);
      if(!monkey){if(player.monkeyViewing){player.monkeyViewing=null;}continue;}
      if(player.dead||!player.connected||distance(player.state,monkey.state)>C.configureReach) {
        player.monkeyViewing=null;this.game.stowCursor(player);this.send(player,monkey,{closed:true});
      } else this.view(player,monkey);
    }
  }
  // A block changed: cached routes through it are dropped.
  // Targets it gave up on near the change may be reachable now: try again.
  changed(x,y,z) {
    // A lot that held only blocks too hard for some tools may not any more.
    for(const t of this.quarryLotTables.values()) {
      if(!t.size)continue;
      for(const k of quarryLotKeysAt({x,y,z})){const e=t.get(k);if(e)e.hardFor=-1;}
    }
    for(const m of this.game.npcs.values()) {
      if(!(m instanceof WorkMonkey))continue;
      if(m.routeBounds&&inside(m.routeBounds,{x,y,z})){m.path=[];m.pathKey=null;m.routeBounds=null;}
      if(!m.failed.size)continue;
      for(const k of m.failed.keys()) {
        const [fx,fy,fz]=k.split(',').map(Number);
        if(Math.abs(fx-x)<=3&&Math.abs(fy-y)<=3&&Math.abs(fz-z)<=3){m.failed.delete(k);m.idleUntil=0;}
      }
    }
  }
  send(player,monkey,data) {this.game.send(player,{type:S2C.MONKEY,id:monkey.id,name:monkey.name,team:monkey.team,...data});}
  view(player,m,message=null) {
    const baby=m.baby?{baby:{progress:Math.min(1,1-(m.growAt-this.game.tick)/(D.baby.growSeconds*TICK_RATE)),
      secondsLeft:Math.max(0,Math.ceil((m.growAt-this.game.tick)/TICK_RATE))}}:{};
    this.send(player,m,{mode:'configure',editable:m.team===player.team,config:m.config,revision:m.revision,
      slots:m.inventory.slots,gear:m.gear,hp:m.hp,maxHp:C.hp,status:m.status,...baby,...(message?{message}:{}),
      ...(m.config.role==='builder'?{blueprint:this.builderView(m)}:{})});
  }
  viewAll(m) {for(const p of this.game.players.values())if(p.monkeyViewing===m.id)this.view(p,m);}
  open(player,m) {
    const old=this.sessions.get(player.id);
    if(old?.monkey===m) {this.send(player,m,{mode:'tame',...old.view(this.game.tick)});return;}
    this.sessions.delete(player.id);
    player.monkeyViewing=null;
    if(m.team!==null){player.monkeyViewing=m.id;this.view(player,m);return;}
    if([...this.sessions.values()].some(s=>s.monkey===m)) {
      this.send(player,m,{mode:'result',won:false,message:'The monkey is playing with someone else. Try again shortly.'});return;
    }
    // A wild monkey keeps the game it first picked (closing the screen or
    // losing doesn't reroll it); only the round's contents are new each try.
    m.tameGame??=MONKEY_GAMES[Math.floor(this.random()*MONKEY_GAMES.length)];
    const s=new MonkeyTaming(this.nextSession++,m,player,this.game.tick,this.random,m.tameGame);
    this.sessions.set(player.id,s);this.send(player,m,{mode:'tame',...s.view(this.game.tick)});
    this.sound(player,m,'grunt','The monkey invites you to play.');
  }
  sound(player,m,sound,text) {this.game.send(player,{type:S2C.SPEAK,id:m.id,name:m.name,voice:'ancientMonkey',sound,text});}
  action(player,msg) {
    const m=this.game.npcs.get(msg.id);
    if(!(m instanceof WorkMonkey)||player.dead||!player.connected)return;
    if(msg.action==='close') {
      this.sessions.delete(player.id);player.monkeyViewing=null;this.game.stowCursor(player);return;
    }
    if(distance(player.state,m.state)>C.configureReach)return;
    if(m.team===null) {
      if(msg.action==='retry'){this.open(player,m);return;}
      const s=this.sessions.get(player.id);
      if(s?.monkey!==m||s.id!==msg.session)return;
      // Simon answers come exclusively from authoritative player movement.
      if(s.kind==='simon')return;
      this.tamingResult(s,s.action(msg.action,msg.value,this.game.tick));
      return;
    }
    if(m.team!==player.team){this.view(player,m,'Only its team can configure this monkey.');return;}
    if(msg.action==='inventory') this.inventoryClick(player,m,msg);
    // Babies can be Idle (waiting at a home spot), but no other job yet.
    else if(msg.action==='configure'&&m.baby&&msg.config?.role!=='idle') this.view(player,m,'It is too young to work. It can only be Idle until it grows up.');
    else if(msg.action==='configure') {
      if(msg.revision!==m.revision){this.view(player,m,'A teammate changed these settings. Review and save again.');return;}
      const config=this.parseConfig(msg.config);
      if(!config){this.view(player,m,'Those settings are not valid.');return;}
      // One Builder per blueprint placement.
      const b=config.role==='builder'&&config.build?.confirmed?config.build:null;
      if(b&&[...this.game.npcs.values()].some(o=>o!==m&&o instanceof WorkMonkey&&o.team===m.team&&o.config.role==='builder'
        &&o.config.build?.confirmed&&o.config.build.x===b.x&&o.config.build.y===b.y&&o.config.build.z===b.z)) {
        this.view(player,m,'Another Builder is already building there.');return;
      }
      this.applyConfig(m,config);
    } else if(msg.action==='teleportHome') this.teleportHome(player,m);
    else if(msg.action==='retry')this.open(player,m);
  }
  applyConfig(m,config) {
    const was=JSON.stringify(m.config);
    m.config=config;m.revision++;
    if(was!==JSON.stringify(config)){this.dropTask(m);m.quarry.signature=null;m.farmScan=null;m.idleUntil=0;m.badSpots.clear();m.failed.clear();
      m.opLast=undefined;m.offRipe=null;
      m.target=null;m.patrolIndex=0;m.drawTicks=0;}
    m.status='Ready';this.viewAll(m);
    if(config.role!=='idle')this.game.teamProgress?.event(m.team,`role:${config.role}`);
  }
  inventoryClick(player,m,msg) {
    if(player.monkeyViewing!==m.id||!Number.isInteger(msg.slot)||!['left','right'].includes(msg.button))return;
    const inv=player.inventory;
    const slots=msg.grid==='player'?inv.slots:msg.grid==='monkey'?m.inventory.slots:msg.grid==='gear'?m.gear:null;
    if(!slots||msg.slot<0||msg.slot>=slots.length)return;
    // The tool slot takes any tool or weapon (hammer, sword, axe, bow,
    // crossbow, spyglass...); the armor slot takes armor.
    const accepts=msg.grid!=='gear'?()=>true:msg.slot===TOOL?item=>!!getItemDef(item).tool||extraToolItems.has(item)
      :item=>!!getItemDef(item).armorPoints;
    let moved=false;
    if(msg.shift) {
      const stack=slots[msg.slot];if(!stack)return;
      if(msg.grid==='player') {
        // Shift from the player: gear goes to its slot if empty, else the inventory.
        const def=getItemDef(stack.item),gear=def.tool||extraToolItems.has(stack.item)?TOOL:def.armorPoints?ARMOR:-1;
        if(gear>=0&&!m.gear[gear]){m.gear[gear]=stack;slots[msg.slot]=null;moved=true;}
        else {const left=m.inventory.addStack(stack);moved=left<stack.count;stack.count=left;if(!left)slots[msg.slot]=null;}
      } else {
        const left=inv.addStack(stack);moved=left<stack.count;stack.count=left;if(!left)slots[msg.slot]=null;
      }
    } else moved=clickSlot(slots,msg.slot,inv,msg.button,{accepts});
    if(!moved)return;
    player.inventoryDirty=true;
    this.game.markNpcChanged?.(m);
    this.viewAll(m);
  }
  playerInput(player,input,wasGrounded) {
    const s=this.sessions.get(player.id);
    if(s?.kind!=='simon'||player.dead||!player.connected)return;
    const jump=!!input.jump,crouch=!!input.crouch;
    const value=jump&&!s.jumpHeld&&wasGrounded&&player.state.vy>0?'jump':
      crouch&&!s.crouchHeld&&player.state.crouching?'crouch':null;
    s.jumpHeld=jump;s.crouchHeld=crouch;
    if(!value||this.game.tick<s.ready||s.monkey.dead||distance(player.state,s.monkey.state)>C.configureReach)return;
    this.tamingResult(s,s.action('simon',value,this.game.tick));
  }
  // Creative Taming Rod: a wild monkey joins the player's team at once.
  tameNow(player,m) {
    if(m.team!==null)return;
    this.tamingResult({player,monkey:m},'won');
  }
  tamingResult(s,result) {
    const {player,monkey:m}=s;
    if(result==='won') {
      m.team=player.team;m.status=m.baby?'Growing up':'Idle';
      this.game.teamProgress?.event(player.team,'tame');
      for(const [id,other]of this.sessions)if(other.monkey===m) {
        this.sessions.delete(id);other.player.monkeyViewing=m.id;
        this.view(other.player,m,other.player.team===m.team?'Tamed for your team!':'Another team tamed this monkey.');
      }
      this.sound(player,m,'huff','The monkey joins your team.');
    } else if(result==='lost'||result==='expired') {
      this.sessions.delete(player.id);this.send(player,m,{mode:'result',won:false,message:'Try again when you are ready.'});
      this.sound(player,m,'grunt','The monkey wants another game.');
    } else this.send(player,m,{mode:'tame',...s.view(this.game.tick)});
  }

  // ---- Configuration ----

  position(p) {
    return p&&['x','y','z'].every(k=>Number.isInteger(p[k]))&&this.game.world.inBounds(p.x,p.y,p.z)?{x:p.x,y:p.y,z:p.z}:null;
  }
  positions(list,max) {
    if(!Array.isArray(list)||list.length>max)return null;
    const out=[];
    for(const p of list){const pos=this.position(p);if(!pos)return null;if(!out.some(o=>key(o)===key(pos)))out.push(pos);}
    return out;
  }
  parseConfig(input) {
    const int=(v,lo,hi)=>Number.isInteger(v)&&v>=lo&&v<=hi;
    // Craftsmen were replaced by the Steam Assembler: they load as Idle.
    if(input?.role==='craftsman')input={...input,role:'idle'};
    if(!input||!MONKEY_ROLES.includes(input.role)||!int(input.radius,1,C.maxRadius)
      ||!['whitelist','blacklist'].includes(input.filter?.mode)||!Array.isArray(input.filter.items)
      ||input.filter.items.length>C.maxFilter||input.filter.items.some(id=>!items.has(id)||id===BLOCK.AIR))return null;
    const q=input.quarry;
    if(!q||!(q.shape in QUARRY_OPTIONS.shape.values)||!(q.axis in QUARRY_OPTIONS.axis.values)
      ||!['depth','radius','returnAt'].every(f=>int(q[f],QUARRY_OPTIONS[f].min,QUARRY_OPTIONS[f].max)))return null;
    const sources=this.positions(input.sources,MONKEY_FIELDS.sources.max),dests=this.positions(input.dests,MONKEY_FIELDS.dests.max);
    const sites=this.positions(input.sites,MONKEY_FIELDS.sites.max),blocks=this.positions(input.blocks,MONKEY_FIELDS.blocks.max);
    // Fields added later default when a saved configuration lacks them.
    const waypoints=this.positions(input.waypoints??[],MONKEY_FIELDS.waypoints.max);
    const targets=this.positions(input.targets??[],MONKEY_FIELDS.targets.max);
    if(!sources||!dests||!sites||!blocks||!waypoints||!targets)return null;
    for(const f of ['cornerA','cornerB','home','post','fishSpot','deposit','supply'])if(input[f]&&!this.position(input[f]))return null;
    if(input.herdSize!==undefined&&!int(input.herdSize,1,RANCHER.maxHerd))return null;
    // A Builder's placement: lowest corner, quarter turns, mirrored, confirmed.
    let build=null;
    if(input.build) {
      const b=input.build,at=this.position(b);
      if(!at||!int(b.rot??0,0,3))return null;
      build={...at,rot:b.rot??0,mirror:!!b.mirror,confirmed:!!b.confirmed};
    }
    if(input.castDir!==undefined&&!int(input.castDir,0,3))return null;
    if(input.collect!==undefined&&typeof input.collect!=='boolean')return null;
    if(input.surplus!==undefined&&!['deliver','discard'].includes(input.surplus))return null;
    // A slot choice per destination, only where that machine offers one.
    const destSlots={};
    if(input.destSlots!==undefined&&(typeof input.destSlots!=='object'||input.destSlots===null))return null;
    for(const d of dests) {
      const mode=input.destSlots?.[key(d)],options=SLOT_OPTIONS[this.container(d)?.kind];
      if(mode&&mode!=='auto'&&options?.includes(mode))destSlots[key(d)]=mode;
    }
    // Up to destFilterSize items per destination (couriers and collectors
    // route by them); empty lists are dropped.
    const destFilters={};
    if(input.destFilters!==undefined&&(typeof input.destFilters!=='object'||input.destFilters===null))return null;
    for(const d of dests) {
      const list=input.destFilters?.[key(d)];
      if(list===undefined)continue;
      if(!Array.isArray(list)||list.length>C.destFilterSize||list.some(id=>!items.has(id)||id===BLOCK.AIR))return null;
      if(list.length)destFilters[key(d)]=[...new Set(list)];
    }
    const config={role:input.role,sources,dests,blocks,home:this.position(input.home),
      cornerA:this.position(input.cornerA),cornerB:this.position(input.cornerB),
      quarry:{shape:q.shape,axis:q.axis,depth:q.depth,radius:q.radius,returnAt:q.returnAt},
      radius:input.radius,filter:{mode:input.filter.mode,items:[...new Set(input.filter.items)]},sites:[],
      waypoints,post:this.position(input.post),
      collect:input.collect!==false,surplus:input.surplus??'discard',destSlots,destFilters,
      fishSpot:this.position(input.fishSpot),castDir:input.castDir??0,
      targets,deposit:this.position(input.deposit),supply:this.position(input.supply),
      herdSize:input.herdSize??RANCHER.defaultHerd,build};
    // A soil selection marks the cell above it (where the sapling goes).
    for(const pos of sites) {
      const site=[BLOCK.GRASS,BLOCK.DIRT].includes(this.game.world.getBlock(pos.x,pos.y,pos.z))?{...pos,y:pos.y+1}:pos;
      if(this.position(site)&&!config.sites.some(s=>key(s)===key(site)))config.sites.push(site);
    }
    if(config.role==='farmer'&&config.cornerA&&config.cornerB
      &&(Math.abs(config.cornerA.x-config.cornerB.x)>=C.maxFarmWidth||Math.abs(config.cornerA.z-config.cornerB.z)>=C.maxFarmWidth))return null;
    return config;
  }
  container(p) {
    if(!p)return null;
    const c=this.game.world.tileEntities.get(key(p));
    c?.populate?.(this.game.seed,p.x,p.y,p.z);return c;
  }
  teleportHome(player,m) {
    const keep=player.keep;
    if(!keep)return;
    const y=keep.floorY+1;
    const offsets=[[2,0],[-2,0],[0,2],[0,-2],[3,0],[-3,0],[0,3],[0,-3]];
    const site=offsets.map(([dx,dz])=>({x:keep.cx+dx,y,z:keep.cz+dz})).find(p=>this.stand(p.x,p.y,p.z));
    if(!site){this.view(player,m,'No clear spot beside the keep.');return;}
    this.dropTask(m);
    Object.assign(m.state,{x:site.x+0.5,y:site.y,z:site.z+0.5,vx:0,vy:0,vz:0,kx:0,kz:0,onGround:true});
    m.home={x:m.state.x,y:m.state.y,z:m.state.z,yaw:m.state.yaw};
    m.status='At the keep';
    for(const viewer of this.game.players.values())if(viewer.monkeyViewing===m.id) {
      viewer.monkeyViewing=null;this.game.stowCursor(viewer);this.send(viewer,m,{closed:true});
    }
  }
  // A tamed monkey died: everything it carried falls where it was.
  died(m) {
    this.releaseClaim(m);
    const s=m.state;
    for(const stack of [...m.inventory.slots,...m.gear])if(stack)this.game.spawnItem(stack.item,stack.count,s.x,s.y+0.5,s.z,
      (Math.random()-0.5)*2,3,(Math.random()-0.5)*2,0.5,stack.mods);
    m.inventory.slots.fill(null);m.gear.fill(null);
    for(const viewer of this.game.players.values())if(viewer.monkeyViewing===m.id) {
      viewer.monkeyViewing=null;this.game.stowCursor(viewer);this.send(viewer,m,{closed:true});
    }
  }

  // ---- Inventory ----

  store(m,stack) {
    const left=m.inventory.addStack(stack);
    if(left) this.game.spawnItem(stack.item,left,m.state.x,m.state.y+1,m.state.z,0,0,0,0.5,stack.mods);
    return stack.count-left;
  }
  // What a gathering monkey gets from a block or crop at p: kept (Collect
  // drops on), or left on the ground there for collectors and players. With
  // Collect drops off it still keeps the saplings or seeds it replants with.
  // Surplus seeds or saplings (past the reserve) with Seeds/Saplings: Discard
  // are deleted on the spot instead.
  gathered(m,stack,p) {
    const keep=Math.max(0,Math.min(stack.count,this.reserve(m,stack.item)-m.count(i=>i===stack.item)));
    if(this.discards(m,stack.item)){if(keep)this.store(m,{...stack,count:keep});return;}
    if(this.collects(m)){this.store(m,stack);return;}
    if(keep)this.store(m,{...stack,count:keep});
    if(stack.count>keep)this.game.dropAt?.(stack.item,p.x,p.y,p.z,stack.count-keep,stack.mods??null);
  }
  // A lumberjack's saplings or a farmer's seeds.
  surplusItem(m,item) {
    return m.config.role==='lumberjack'&&item===ITEM.TREE_SEED||m.config.role==='farmer'&&CROP_SEEDS.has(item);
  }
  // Seeds/Saplings: Discard (the default) deletes the surplus of `item`.
  discards(m,item) {return this.surplusItem(m,item)&&m.config.surplus!=='deliver';}
  // Deletes discarded surplus it holds past the reserve (after a pickup).
  trimSurplus(m) {
    for(const item of new Set(m.inventory.slots.filter(Boolean).map(s=>s.item))) {
      if(!this.discards(m,item))continue;
      const extra=m.count(i=>i===item)-this.reserve(m,item);
      if(extra>0)m.inventory.remove(item,extra);
    }
  }
  room(m) {return m.inventory.slots.some(s=>!s);}
  // Kept back from deliveries: a couple of saplings for a lumberjack, seeds
  // for a farmer's replanting.
  reserve(m,item) {
    if(m.config.role==='lumberjack'&&item===ITEM.TREE_SEED)return C.saplingReserve;
    if(m.config.role==='farmer'&&CROP_SEEDS.has(item))return C.seedReserve;
    // A fisherman keeps all its bait.
    if(m.config.role==='fisherman'&&isBait(item))return Infinity;
    // A rancher keeps its wheat; a builder its blueprint and materials.
    if(m.config.role==='rancher'&&item===ITEM.WHEAT)return Infinity;
    if(m.config.role==='builder'&&(item===ITEM.BLUEPRINT||m.buildNeeds?.has(item)))return Infinity;
    return 0;
  }
  // [{slot, stack, count}] of what it would deliver.
  deliverable(m) {
    const kept=new Map(),out=[];
    for(let slot=0;slot<m.inventory.slots.length;slot++) {
      const stack=m.inventory.slots[slot];
      if(!stack||!monkeyFilter(m.config,stack.item))continue;
      const reserve=Math.max(0,this.reserve(m,stack.item)-(kept.get(stack.item)??0));
      const held=Math.min(reserve,stack.count);kept.set(stack.item,(kept.get(stack.item)??0)+held);
      if(stack.count-held>0)out.push({slot,stack,count:stack.count-held});
    }
    return out;
  }
  carried(m) {return this.deliverable(m).reduce((n,d)=>n+d.count,0);}
  threshold(m) {
    if(m.config.role==='quarry')return m.config.quarry.returnAt;
    if(m.config.role==='courier'||m.config.role==='collector')return 1;
    if(m.config.role==='fisherman')return C.fishermanReturnAt;
    return C.capacity;
  }
  // The slots of container c that `item` may go into with slot mode `mode`
  // ('auto', 'input' or 'fuel'), in the order they're filled.
  targetSlots(c,item,mode='auto') {
    if(c.kind==='furnace') {
      const fuel=item in FUEL?[FUEL_SLOT]:[],input=item in SMELTING?[INPUT]:[];
      return mode==='fuel'?fuel:mode==='input'?input:[...fuel,...input];
    }
    if(c.kind==='alloyFurnace') {
      const fuel=item in FUEL?[ALLOY_FUEL]:[],input=ALLOY_INPUTS.filter(i=>c.accepts(i,item));
      return mode==='fuel'?fuel:mode==='input'?input:[...fuel,...input];
    }
    return null;
  }
  // Puts what fits of `load` into the container at p; returns the count moved.
  insertInto(c,load,mode='auto') {
    const before=load.count;
    const slots=this.targetSlots(c,load.item,mode);
    if(slots){for(const i of slots)if(load.count)mergeInto(c.slots,i,load);}
    else c.insert(load);
    if(load.count!==before)c.dirty=true;
    return before-load.count;
  }
  slotMode(m,p) {return m.config.destSlots?.[key(p)]??'auto';}
  // Couriers and collectors route by destination item lists: an item goes
  // to the destinations that list it, else to those with no list (catch-all).
  // The indices of the destinations `item` may go to (all, for other roles).
  routes(m,item) {
    const dests=m.config.dests,all=dests.map((_,i)=>i);
    if(m.config.role!=='courier'&&m.config.role!=='collector')return all;
    const lists=dests.map(d=>m.config.destFilters?.[key(d)]??[]);
    const listed=all.filter(i=>lists[i].includes(item));
    return listed.length?listed:all.filter(i=>!lists[i].length);
  }
  // Whether it has somewhere to put `item` (it doesn't take what it can't).
  routable(m,item) {return this.routes(m,item).length>0;}
  // Whether the destination at p could take any of `stacks` (non-containers always can).
  accepts(p,stacks,mode='auto') {
    const c=this.container(p);if(!c)return true;
    if(c.kind==='tank')return false;
    return stacks.some(({stack})=>{
      const fits=i=>!c.slots[i]||c.slots[i].item===stack.item&&!c.slots[i].mods&&!stack.mods&&c.slots[i].count<getItemDef(stack.item).maxStack;
      const slots=this.targetSlots(c,stack.item,mode);
      if(slots)return slots.some(fits);
      if(c.kind==='depot')return c.sellable(stack.item)&&c.inputSlots().some(fits);
      if(c.rules)return c.rules.some((r,i)=>!r.takeOnly&&r.accepts(stack.item)&&fits(i));
      return c.slots.some((_,i)=>fits(i));
    });
  }
  // Source slots a courier may take from.
  sourceSlots(c) {
    return c.kind==='furnace'?[OUTPUT]:c.kind==='alloyFurnace'?[ALLOY_OUTPUT]:c.kind==='crusher'?[1]
      :c.kind==='depot'?DEPOT_OUTPUTS:c.kind==='boiler'||c.kind==='tank'?[]:c.slots.map((_,i)=>i);
  }

  // ---- Movement ----

  stand(x,y,z) {
    return canStand(this.game.world,x,y,z,Math.ceil(C.box.height))
      &&playerFitsAt(this.game.world,{x:x+0.5,y,z:z+0.5,box:C.box},y);
  }
  cellOf(m) {return {x:Math.floor(m.state.x),y:Math.round(m.state.y),z:Math.floor(m.state.z)};}
  // Body center close enough to reach the center of block p.
  reaches(m,p) {
    const s=m.state;
    return Math.hypot(s.x-p.x-0.5,s.y+C.box.height*0.6-p.y-0.5,s.z-p.z-0.5)<=C.reach;
  }
  // Standing spots from which block p is in reach, best first: never on top
  // of p or in its own cell unless nothing else will do; then spots that
  // need no climb (not above p's level) before raised ones; then the closest
  // to p (beside it first); the monkey's own distance breaks ties.
  spotsNear(m,p) {
    const spots=[],r=3;
    for(let dy=-3;dy<=3;dy++)for(let dx=-r;dx<=r;dx++)for(let dz=-r;dz<=r;dz++) {
      const x=p.x+dx,y=p.y+dy,z=p.z+dz;
      if(Math.hypot(dx,dy+C.box.height*0.6-0.5,dz)>C.reach)continue;
      if(!this.stand(x,y,z))continue;
      spots.push({x,y,z,on:dx===0&&dz===0&&y>=p.y-1&&y<=p.y+1,raised:y>p.y+1,side:Math.hypot(dx,dz),rise:Math.abs(dy)});
    }
    const c=this.cellOf(m);
    return spots.sort((a,b)=>(a.on-b.on)||(a.raised-b.raised)||(a.side-b.side)||(a.rise-b.rise)||distance(a,c)-distance(b,c));
  }
  // Close enough to use block p without walking nearer (workReach sideways,
  // within reach overall).
  closeTo(m,p) {
    const s=m.state;
    return Math.hypot(s.x-p.x-0.5,s.z-p.z-0.5)<=C.workReach&&this.reaches(m,p);
  }
  // Walk to somewhere block p is in reach. Returns 'there', 'going',
  // 'waiting' (no path search budget this tick) or 'failed'.
  // It walks up close (closeTo); arriving at the best spot it could find a
  // path to is enough too, as long as p is in reach from there.
  approach(m,p) {
    if(m.state.onGround&&!m.path.length&&this.closeTo(m,p))return 'there';
    const goal=`reach:${key(p)}`;
    if(m.pathKey===goal&&m.path.length)return 'going';
    if(m.pathKey===goal&&!m.path.length&&m.arrived)return this.reaches(m,p)?'there':'failed';
    const now=this.game.tick;
    // Stuck on the way a few times: give up on it (doTask remembers that).
    if(m.stuckOut>=3){m.stuckOut=0;return 'failed';}
    const spots=this.spotsNear(m,p).filter(s=>(m.badSpots.get(key(s))??0)<=now);
    if(!spots.length)return 'failed';
    if(this.pathBudget<=0)return 'waiting';
    this.pathBudget--;this.pathSearches++;
    const start=this.cellOf(m),spot=spots[0];
    const path=findPath(this.game.world,start,spot,{height:Math.ceil(C.box.height),halfWidth:C.box.halfW,
      maxNodes:C.pathNodes,goalHeight:true,climb:C.climbHeight,maxDrop:2});
    const end=path.at(-1)??start;
    if(key(end)!==key(spot)) {
      m.badSpots.set(key(spot),now+C.badSpotTicks);
      return spots.length>1?'waiting':'failed';
    }
    m.path=path.map(n=>({...n,grounded:!n.climb}));m.pathKey=goal;m.arrived=false;
    const pts=[start,...path];
    m.routeBounds={x0:Math.min(...pts.map(n=>n.x))-1,x1:Math.max(...pts.map(n=>n.x))+1,
      y0:Math.min(...pts.map(n=>n.y))-1,y1:Math.max(...pts.map(n=>n.y))+2,
      z0:Math.min(...pts.map(n=>n.z))-1,z1:Math.max(...pts.map(n=>n.z))+1};
    if(!path.length){m.arrived=true;return this.reaches(m,p)?'there':'failed';}
    return 'going';
  }
  // Straight up or down a wall: no physics while climbing (the path checked
  // the column is open), then onto the ledge or down to the landing.
  climbStep(m,n) {
    const s=m.state,speed=C.climbSpeed*TICK_DT,cx=n.x+0.5,cz=n.z+0.5;
    s.vx=s.vy=s.vz=s.kx=s.kz=s.ix=s.iz=0;
    const toward=()=>{
      const dx=cx-s.x,dz=cz-s.z,d=Math.hypot(dx,dz);
      if(d>0.01)s.yaw=Math.atan2(-dx,-dz);
      const step=Math.min(d,C.speed*4.3*TICK_DT);
      if(d>0){s.x+=dx/d*step;s.z+=dz/d*step;}
      return d-step<0.02;
    };
    let done=false;
    if(n.climb==='up') {
      const ox=Math.floor(s.x)+0.5,oz=Math.floor(s.z)+0.5;
      if(s.y<n.y+0.01&&Math.hypot(ox-s.x,oz-s.z)>0.05){s.x+=Math.sign(ox-s.x)*Math.min(Math.abs(ox-s.x),speed);s.z+=Math.sign(oz-s.z)*Math.min(Math.abs(oz-s.z),speed);}
      else if(s.y<n.y+0.01){s.y=Math.min(n.y+0.01,s.y+speed);const dx=cx-s.x,dz=cz-s.z;if(Math.hypot(dx,dz)>0.01)s.yaw=Math.atan2(-dx,-dz);}
      else done=toward();
    } else {
      if(Math.hypot(cx-s.x,cz-s.z)>0.02)toward();
      else {s.y=Math.max(n.y,s.y-speed);done=s.y<=n.y;}
    }
    if(done){s.x=cx;s.z=cz;s.y=n.y;s.onGround=true;s.edgeFloorY=n.y;m.path.shift();}
    m.climbing=true;m.walking=true;
    return speed;
  }

  // ---- Per tick ----

  run(m,tick) {
    const s=m.state;
    if(s.y<this.game.world.minY+2){Object.assign(s,m.home,{vy:0});this.dropTask(m);}
    const game=[...this.sessions.values()].find(t=>t.monkey===m&&t.kind==='simon');
    if(game) {
      const elapsed=tick-game.start-C.simonStepTicks,index=Math.floor(elapsed/C.simonStepTicks);
      const phase=elapsed%C.simonStepTicks;
      const cue=index>=0&&index<game.sequence.length?game.sequence[index]:null;
      const crouch=cue==='crouch'&&phase<C.simonStepTicks*0.7;
      stepPlayer(s,{forward:0,strafe:0,yaw:s.yaw,pitch:0,crouch,jump:cue==='jump'&&phase===0},this.game.world);
      m.pose=crouch?'crouch':s.onGround?'ready':'jump';return;
    }
    if(m.baby&&tick>=m.growAt){m.baby=false;m.status=m.team===null?'Wild':'Ready';this.viewAll(m);
      if(m.team!==null)this.game.teamNotice?.(m.team,`${m.name} has grown up and is ready to work!`,'monkey');}
    m.climbing=false;
    // Guards fight every tick (aiming, swinging, chasing); out of a fight
    // they patrol on think ticks like any other role.
    // Any other tamed monkey holding a weapon fights back when attacked,
    // then goes back to work from where it was hit.
    let fighting=false;
    // Monkey Signal: switched off, it finishes the round of work it's on and
    // sits at home. m.off is the raw signal state. m.wake belongs only to the
    // round-start check in nextTask: set when the signal comes on, so a pulse
    // shorter than a think still lets one round start.
    const off=m.team!==null&&!m.baby&&this.switchedOff(m);
    if(off!==!!m.off){m.off=off;m.idleUntil=0;if(!off){m.wake=true;m.offRipe=null;}}
    if(m.team!==null&&!m.baby) {
      if(m.config.role==='guard'&&off) {
        // A switched-off guard still defends itself, and its home.
        this.offGuardAlert(m);
        if(m.provoker||m.defendFrom) {
          m.defendFrom??=this.cellOf(m);
          fighting=guardTick(this,m,tick,[m.defendFrom],true);
          if(!fighting){m.defendFrom=null;m.path=[];m.pathKey=null;}
        }
      }
      else if(m.config.role==='guard')fighting=guardTick(this,m,tick);
      else if(holdsWeapon(m)&&(m.provoker||m.defendFrom)) {
        m.defendFrom??=this.cellOf(m);
        fighting=guardTick(this,m,tick,[m.defendFrom],true);
        if(!fighting){m.defendFrom=null;m.path=[];m.pathKey=null;}
      } else m.provoker=null;
    }
    const moved=m.path[0]?.climb?this.climbStep(m,m.path[0]):stepMobPath(m,this.game.world,fighting?C.speed*1.35:C.speed);
    if(m.path.length&&moved<0.005) {
      if(++m.stuck>=C.stuckTicks){m.path=[];m.pathKey=null;m.stuck=0;m.stuckOut=(m.stuckOut??0)+1;}
    } else m.stuck=0;
    if(!m.path.length&&m.pathKey)m.arrived=true;
    // A fisherman with its line out holds the rod still ('fish'); other work swings a tool.
    m.pose=m.climbing?'climb':m.walking?'walk':m.working&&this.game.fishing?.bobberOf(m)?'fish'
      :m.working||tick<(m.swingUntil??0)?'work':m.team!==null&&m.config.role!=='idle'&&!m.baby&&!m.off?'ready':'sit';
    if(m.team===null||(m.baby&&m.config.role!=='idle')||fighting||tick%C.thinkTicks!==m.id%C.thinkTicks)return;
    m.working=false;
    this.think(m,tick);
    // A wake lasts one think, work found or not (no stale wakes).
    m.wake=false;
  }
  think(m,tick) {
    const role=m.config.role;
    if(m.off&&!m.task&&(role==='guard'||role==='lookout'||role==='idle')){this.idle(m);m.status='Switched off';return;}
    if(role==='guard'){guardPatrol(this,m,tick);return;}
    if(role==='lookout'){lookoutWatch(this,m,tick);return;}
    if(m.task){this.doTask(m,tick);return;}
    if(tick<m.idleUntil){this.idle(m);if(m.off)m.status='Switched off';return;}
    m.skipped=null;
    const task=this.nextTask(m);
    if(task){m.task=task;this.doTask(m,tick);return;}
    m.idleUntil=Math.max(m.idleUntil,tick+(role==='quarry'?this.quarryRecheck(m.quarry):C.idleRecheckTicks));
    // Nothing to do but targets it couldn't get to: say so, and stay home
    // until the first of them may be tried again (no shuttling back and forth).
    if(m.skipped){m.status=`Can't reach ${m.skipped.what}`;m.idleUntil=Math.max(m.idleUntil,m.skipped.until);}
    this.idle(m);
    if(m.off)m.status='Switched off';
  }
  // keepClaim: a quarry batch finished, so its lot stays claimed (the lease
  // runs out if it doesn't come back to it).
  dropTask(m,keepClaim=false) {m.task=null;m.path=[];m.pathKey=null;m.working=false;m.stuckOut=0;if(!keepClaim)this.releaseClaim(m);}
  // A short arm swing for using something (chests, planting, picking up).
  gesture(m) {m.swingUntil=this.game.tick+C.gestureTicks;}
  // Whether it may try target p now (not waiting after failing to get there).
  // A skipped target is remembered for the "Can't reach" status.
  tryable(m,p) {
    const f=m.failed.get(key(p));
    if(!f||this.game.tick>=f.until)return true;
    if(!m.skipped||f.until<m.skipped.until)m.skipped=f;
    return false;
  }
  // It couldn't get to target `k` (a key): wait failBackoff before trying it
  // again, twice as long each time it fails.
  failedAt(m,k,what) {
    const f=m.failed.get(k)??{count:0},[first,most]=C.failBackoff;
    f.count++;f.what=what;f.until=this.game.tick+Math.round(Math.min(most,first*2**(f.count-1))*TICK_RATE);
    m.failed.set(k,f);
  }
  idle(m) {
    const home=m.config.home;
    if(home&&Math.hypot(m.state.x-home.x-0.5,m.state.z-home.z-0.5)>1.5) {
      const result=this.approachStand(m,home);
      if(result==='failed')m.status='Can\'t reach its home';
    }
    if(m.config.role==='idle')m.status=home?'Idle at home':'Idle';
  }
  // Walk to stand at (or beside) a home spot.
  approachStand(m,p) {
    const goal=`home:${key(p)}`;
    if(m.pathKey===goal&&(m.path.length||m.arrived))return 'going';
    if(this.pathBudget<=0)return 'waiting';
    const spots=[{x:p.x,y:p.y+1,z:p.z},{x:p.x,y:p.y,z:p.z}].filter(s=>this.stand(s.x,s.y,s.z));
    const spot=spots[0]??this.spotsNear(m,p)[0];if(!spot)return 'failed';
    this.pathBudget--;
    const start=this.cellOf(m);
    const path=findPath(this.game.world,start,spot,{height:Math.ceil(C.box.height),halfWidth:C.box.halfW,
      maxNodes:C.pathNodes,goalHeight:true,climb:C.climbHeight,maxDrop:2});
    if(key(path.at(-1)??start)!==key(spot))return 'failed';
    m.path=path.map(n=>({...n,grounded:!n.climb}));m.pathKey=goal;m.arrived=!path.length;
    return 'going';
  }

  // The next task, or null (with m.status saying why).
  // Whether this monkey keeps what it gathers (Collect drops on).
  collects(m) {return m.config.collect!==false||!GATHERING_ROLES.includes(m.config.role);}
  // Rounds (Monkey Signal): tasks that begin a new unit of work are marked
  // `starts` (a courier's fetch, a tree, a quarry lot, a cast, an operator
  // lap, the first cow of a pair, a builder's supply trip). Switched off, a
  // monkey may not begin one (m.mayStart false; role work checks it), but
  // finishes the unit it's on and delivers. m.wake is read here and only
  // here: a monkey woken by a pulse may begin one round.
  nextTask(m) {
    m.mayStart=!m.off||!!m.wake;
    const task=this.chooseTask(m);
    if(task?.starts){if(!m.mayStart)return null;m.wake=false;}
    return task;
  }
  chooseTask(m) {
    const role=m.config.role;
    if(role==='idle')return null;
    if(role==='operator')return this.operatorWork(m);
    if(role==='rancher')return this.rancherWork(m);
    if(role==='builder')return this.builderWork(m);
    if(!m.config.dests.length&&this.collects(m)){m.status='Select a destination';return null;}
    if(role==='fisherman'&&m.task?.kind!=='fish'&&this.game.fishing?.bobberOf(m))return this.fishermanWork(m);
    const carried=this.carried(m);
    if(carried&&(carried>=this.threshold(m)||!this.room(m))&&m.config.dests.length) {
      const d=this.deliveryTask(m);if(d)return d;
    }
    const work=role==='courier'?this.courierWork(m):role==='collector'?this.collectorWork(m)
      :role==='lumberjack'?this.lumberjackWork(m):role==='quarry'?this.quarryWork(m):role==='farmer'?this.farmerWork(m)
      :role==='fisherman'?this.fishermanWork(m):null;
    if(work)return work;
    if(carried&&m.config.dests.length)return this.deliveryTask(m);
    return null;
  }
  deliveryTask(m) {
    const stacks=this.deliverable(m),dests=m.config.dests;
    for(let i=0;i<dests.length;i++) {
      const index=(m.destIndex+i)%dests.length,mine=stacks.filter(({stack})=>this.routes(m,stack.item).includes(index));
      if(!mine.length||!this.tryable(m,dests[index]))continue;
      if(this.accepts(dests[index],mine,this.slotMode(m,dests[index])))return {kind:'deliver',index,at:dests[index],what:'its destination'};
    }
    m.status='Destinations are full';return null;
  }
  doTask(m,tick) {
    const t=m.task;
    // The target it chose (a break task's `at` moves along the blocks).
    t.target??=key(t.at);
    if(t.lot)this.renewClaim(m,t.lot);
    const result=t.stand?this.standAt(m,t.at):this.approach(m,t.at);
    if(result==='going'){m.status=t.going??'On the way';return;}
    if(result==='waiting')return;
    if(result==='failed'){
      m.status='Can\'t reach '+(t.what??'its target');
      this.failedAt(m,t.target,t.what??'its target');
      t.onFail?.();this.dropTask(m);m.idleUntil=tick+C.idleRecheckTicks;return;
    }
    // In reach.
    const s=m.state;if(!t.stand)s.yaw=Math.atan2(-(t.at.x+0.5-s.x),-(t.at.z+0.5-s.z));
    m.failed.delete(t.target);
    const finished=this[`act_${t.kind}`](m,t);
    if(finished)this.dropTask(m,!!t.lot);
  }

  // ---- Acts (true when the task is over) ----

  act_deliver(m,t) {
    const c=this.container(t.at);let moved=0;
    this.gesture(m);
    for(const {slot,stack,count}of this.deliverable(m)) {
      if(!this.routes(m,stack.item).includes(t.index))continue;
      const load=cloneStack(stack,count);
      if(c)moved+=this.insertInto(c,load,this.slotMode(m,t.at));
      else {
        // Dropped on the block: marked, so it doesn't gather it straight back up.
        const e=this.game.spawnItem(load.item,load.count,t.at.x+0.5,t.at.y+1.15,t.at.z+0.5,0,0,0,0.5,load.mods);
        if(e)e.monkeyDrop=m.id;
        moved+=load.count;load.count=0;
      }
      stack.count-=count-load.count;
      if(!stack.count)m.inventory.slots[slot]=null;
    }
    // Quest book: a monkey keeping a machine supplied (Monkey Business).
    if(moved&&c?.kind)this.game.teamProgress?.discover(m.team,`monkeyFed:${c.kind}`);
    m.destIndex=(t.index+1)%Math.max(1,m.config.dests.length);
    m.status=moved?'Delivered':'Destination is full';
    return true;
  }
  act_fetch(m,t) {
    const c=this.container(t.at);
    if(!c){m.status='Source is missing';return true;}
    this.gesture(m);
    let taken=0;
    for(const i of this.sourceSlots(c)) {
      const s=c.slots[i];
      if(!s||!monkeyFilter(m.config,s.item)||(t.item?s.item!==t.item:!this.routable(m,s.item)))continue;
      const want=Math.min(t.count??C.capacity-taken,s.count),left=m.inventory.addStack(cloneStack(s,want));
      const n=want-left;if(!n)break;
      s.count-=n;taken+=n;if(!s.count)c.slots[i]=null;c.dirty=true;
      if(taken>=(t.count??C.capacity))break;
    }
    m.sourceIndex=(t.index??0)+1;
    m.status=taken?'Carrying':'Source is empty';
    return true;
  }
  act_pickup(m,t) {
    const e=this.game.items.get(t.id);
    if(!e){return true;}
    if(Math.hypot(e.state.x-m.state.x,e.state.z-m.state.z)>1.8){t.at={x:Math.floor(e.state.x),y:Math.floor(e.state.y),z:Math.floor(e.state.z)};m.pathKey=null;return false;}
    const n=Math.min(C.capacity,e.count),left=m.inventory.addStack(cloneStack(e,n));
    e.count-=n-left;if(!e.count)this.game.removeItem(e);
    this.gesture(m);this.trimSurplus(m);
    m.status='Collecting';return true;
  }
  // Breaking work: progress counts think ticks against the block's break time
  // with its tool. t.cells: blocks to break in order (top of the list first).
  act_break(m,t) {
    const w=this.game.world,tool=breakingStats(m.tool);
    m.working=true;
    t.progress=(t.progress??0)+C.thinkTicks;
    while(t.cells.length) {
      const cell=t.cells[t.cells.length-1],id=w.getBlock(cell.x,cell.y,cell.z);
      if(id===BLOCK.AIR||isLiquid(id)||!canBreak(id,tool.strength)||t.check&&!t.check(cell,id)){t.cells.pop();t.progress=0;continue;}
      if(!t.anyReach&&!this.reaches(m,cell)){t.at=cell;m.pathKey=null;return false;}
      const need=breakTicks(id,tool.speed);
      if(t.progress<need)return false;
      t.progress-=need;t.cells.pop();
      w.setBlock(cell.x,cell.y,cell.z,BLOCK.AIR);
      for(const stack of blockDrops(id,this.random,getItemDef(m.tool?.item).tool??null))this.gathered(m,stack,cell);
      t.broke=(t.broke??0)+1;
      if(!this.room(m)&&this.carried(m))break;
    }
    t.after?.();
    return true;
  }
  act_place(m,t) {
    const w=this.game.world;
    if(w.getBlock(t.at.x,t.at.y,t.at.z)!==BLOCK.AIR||!m.count(i=>i===t.item))return true;
    if(t.soil&&!t.soil.includes(w.getBlock(t.at.x,t.at.y-1,t.at.z)))return true;
    m.take(t.item,1);w.setBlock(t.at.x,t.at.y,t.at.z,t.block);this.gesture(m);
    m.status=t.done??'Planted';return true;
  }
  act_harvest(m,t) {
    const w=this.game.world,id=w.getBlock(t.at.x,t.at.y,t.at.z);
    if(!isMatureCrop(id))return true;
    this.game.teamProgress?.discover(m.team,`monkeyHarvested:${cropAt(id).crop.name}`);
    this.game.harvestCrop(t.at.x,t.at.y,t.at.z,stack=>this.gathered(m,stack,t.at));
    this.gesture(m);
    m.status='Harvesting';return true;
  }

  // Standing on block p (a fishing spot): 'going', 'waiting', 'failed', or
  // undefined once there.
  standAt(m,p) {
    const s=m.state;
    if(Math.hypot(s.x-p.x-0.5,s.z-p.z-0.5)<=0.6&&Math.abs(s.y-p.y-1)<1)return undefined;
    const r=this.approachStand(m,p);
    if(r==='going'&&m.arrived&&!m.path.length&&m.pathKey===`home:${key(p)}`)return undefined;
    return r;
  }

  // ---- Roles ----

  // Fisherman: needs a rod in its tool slot, a fishing spot that casts into
  // somewhere the rod can fish, and bait (fetched from its sources). The
  // spot is checked before any bait is used. Fishing itself is
  // server/fishing.js (bait, conservation, bites, catches).
  fishermanWork(m) {
    const fishing=this.game.fishing,stats=rodStats(m.gear[TOOL]);
    if(!stats){m.status='Missing fishing rod';return null;}
    const spot=m.config.fishSpot;
    if(!spot){m.status='Select a fishing spot';return null;}
    const where=fishing.castTarget(spot,m.config.castDir);
    if(!where||!stats.environments.includes(where)){m.status='Invalid fishing location';return null;}
    if(!this.tryable(m,spot))return null;
    if(fishing.bobberOf(m))return {kind:'fish',at:spot,stand:true,cast:true,what:'its fishing spot',going:'Going back to its line'};
    if(!m.mayStart)return null;
    if(!fishing.monkeyBait(m)) {
      const sources=m.config.sources;
      if(!sources.length){m.status='Select a bait source';return null;}
      if(!this.room(m)){m.status='Inventory is full';return null;}
      for(let i=0;i<sources.length;i++) {
        const index=(m.sourceIndex+i)%sources.length,c=this.container(sources[index]);
        if(c&&this.tryable(m,sources[index])&&this.sourceSlots(c).some(j=>c.slots[j]&&isBait(c.slots[j].item)&&!c.slots[j].mods?.length))
          return {kind:'fetchBait',at:sources[index],index,what:'its bait source',going:'Retrieving bait',starts:true};
      }
      m.status='Missing bait';return null;
    }
    return {kind:'fish',at:spot,stand:true,what:'its fishing spot',going:'Going to its fishing spot',starts:true};
  }
  act_fetchBait(m,t) {
    const c=this.container(t.at);
    if(!c){m.status='Source is missing';return true;}
    this.gesture(m);
    let taken=0;
    for(const i of this.sourceSlots(c)) {
      const s=c.slots[i];
      if(!s||!isBait(s.item)||s.mods?.length)continue;
      const want=Math.min(C.fishermanBait-taken,s.count),left=m.inventory.addStack(cloneStack(s,want)),n=want-left;
      if(!n)break;
      s.count-=n;taken+=n;if(!s.count)c.slots[i]=null;c.dirty=true;
      if(taken>=C.fishermanBait)break;
    }
    m.sourceIndex=(t.index??0)+1;
    m.status=taken?'Carrying bait':'Missing bait';
    return true;
  }
  // At the spot: face the water and cast, then wait for the catch (the
  // fishing system reels in on the bite). Done once the line is in again.
  act_fish(m,t) {
    const fishing=this.game.fishing,[dx,dz]=FACING_DIRS[m.config.castDir]??FACING_DIRS[0];
    m.state.yaw=Math.atan2(-dx,-dz);
    const bobber=fishing.bobberOf(m);
    if(bobber) {
      // Settled where nothing can be caught (or with no bait left): reel in.
      if(!bobber.flying&&!bobber.attempt&&!bobber.bite){fishing.remove(bobber);m.status='Invalid fishing location';m.idleUntil=this.game.tick+C.idleRecheckTicks*4;return true;}
      m.working=true;m.status=bobber.flying?'Fishing':'Waiting for a bite';return false;
    }
    if(t.cast)return true;
    const stats=rodStats(m.gear[TOOL]),where=fishing.castTarget(m.config.fishSpot,m.config.castDir);
    if(!stats||!where||!stats.environments.includes(where)){m.status=stats?'Invalid fishing location':'Missing fishing rod';return true;}
    if(!fishing.monkeyBait(m)){m.status='Missing bait';return true;}
    fishing.monkeyCast(m,m.config.castDir);
    t.cast=true;m.status='Fishing';m.working=true;
    return false;
  }

  courierWork(m) {
    const sources=m.config.sources;
    if(!sources.length){m.status='Select a source';return null;}
    if(!m.mayStart)return null;
    if(!this.room(m)){m.status='Inventory is full';return null;}
    for(let i=0;i<sources.length;i++) {
      const index=(m.sourceIndex+i)%sources.length,c=this.container(sources[index]);
      if(!c||!this.tryable(m,sources[index]))continue;
      if(this.sourceSlots(c).some(j=>c.slots[j]&&monkeyFilter(m.config,c.slots[j].item)&&this.routable(m,c.slots[j].item)))
        return {kind:'fetch',at:sources[index],index,what:'a source',going:'Fetching',starts:true};
    }
    m.status='Waiting for source items';return null;
  }
  collectorWork(m) {
    const center=m.config.dests[0];
    if(!m.mayStart)return null;
    if(!this.room(m)){m.status='Inventory is full';return null;}
    const drops=[...(this.game.items.nearbyValues?.(center,m.config.radius)??this.game.items.values())].filter(e=>!e.pickupTicks
      &&monkeyRange(m.config,e.state)&&monkeyFilter(m.config,e.item)&&this.routable(m,e.item)&&e.monkeyDrop!==m.id
      &&this.tryable(m,{x:Math.floor(e.state.x),y:Math.floor(e.state.y),z:Math.floor(e.state.z)})
      &&!(Math.floor(e.state.x)===center.x&&Math.floor(e.state.z)===center.z&&e.state.y>=center.y&&e.state.y<=center.y+2));
    const chosen=drops.sort((a,b)=>distance(a.state,m.state)-distance(b.state,m.state))[0];
    if(!chosen){m.status='Waiting for items';return null;}
    return {kind:'pickup',id:chosen.id,at:{x:Math.floor(chosen.state.x),y:Math.floor(chosen.state.y),z:Math.floor(chosen.state.z)},
      what:'an item',going:'Collecting',starts:true};
  }
  // The connected logs and branches of the tree standing on `site` (up to
  // treeRadius sideways), or null when no leaves crown it (not grown).
  treeAt(site) {
    const w=this.game.world,wood=id=>id===BLOCK.WOOD||id===BLOCK.BRANCH;
    if(!wood(w.getBlock(site.x,site.y,site.z)))return null;
    const seen=new Set([key(site)]),queue=[site];let crown=false;
    for(let i=0;i<queue.length&&queue.length<C.maxTreeBlocks;i++) {
      const p=queue[i];
      for(const [dx,dy,dz]of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
        const n={x:p.x+dx,y:p.y+dy,z:p.z+dz},k=key(n);
        if(seen.has(k)||n.y<site.y||n.y>site.y+C.maxTreeHeight||Math.hypot(n.x-site.x,n.z-site.z)>C.treeRadius)continue;
        const id=w.getBlock(n.x,n.y,n.z);
        if(id===BLOCK.LEAVES)crown=true;
        if(!wood(id))continue;
        seen.add(k);queue.push(n);
      }
    }
    return crown?queue:null;
  }
  lumberjackWork(m) {
    const w=this.game.world,sites=m.config.sites;
    if(!sites.length){m.status='Select tree sites';return null;}
    if(!this.room(m)){m.status='Inventory is full';return null;}
    const near=s=>distance(s,m.state);
    // A new tree starts a round; replanting and saplings finish one.
    if(m.mayStart)for(const site of [...sites].sort((a,b)=>near(a)-near(b))) {
      const tree=this.treeAt(site);
      if(!tree||!this.tryable(m,site))continue;
      // Breaking list: lowest first in the array, so popping takes the top down.
      const cells=tree.sort((a,b)=>a.y-b.y);
      // A tree comes down from its trunk: no need to reach every branch.
      return {kind:'break',at:site,cells,anyReach:true,what:'a tree',going:'Going to a tree',starts:true,
        after:()=>{m.status='Tree chopped';}};
    }
    // Saplings that fell near the sites (not ones it dropped itself). With
    // Saplings: Discard it only goes for them while it has fewer than it
    // keeps; the rest despawn where they lie.
    const wantSaplings=m.config.surplus==='deliver'||m.count(i=>i===ITEM.TREE_SEED)<this.reserve(m,ITEM.TREE_SEED);
    const at=e=>({x:Math.floor(e.state.x),y:Math.floor(e.state.y),z:Math.floor(e.state.z)});
    const sapling=wantSaplings?[...(this.game.items.values())].find(e=>e.item===ITEM.TREE_SEED&&!e.pickupTicks&&e.monkeyDrop!==m.id
      &&sites.some(s=>Math.hypot(e.state.x-s.x-0.5,e.state.z-s.z-0.5)<=C.saplingReach&&Math.abs(e.state.y-s.y)<=4)
      &&this.tryable(m,at(e))):null;
    if(sapling)return {kind:'pickup',id:sapling.id,at:{x:Math.floor(sapling.state.x),y:Math.floor(sapling.state.y),z:Math.floor(sapling.state.z)},
      what:'a sapling',going:'Gathering saplings'};
    const empty=sites.filter(s=>w.getBlock(s.x,s.y,s.z)===BLOCK.AIR&&[BLOCK.GRASS,BLOCK.DIRT].includes(w.getBlock(s.x,s.y-1,s.z))
      &&this.tryable(m,s));
    if(empty.length) {
      if(m.count(i=>i===ITEM.TREE_SEED))return {kind:'place',at:empty.sort((a,b)=>near(a)-near(b))[0],item:ITEM.TREE_SEED,
        block:BLOCK.SAPLING,soil:[BLOCK.GRASS,BLOCK.DIRT],what:'a planting spot',going:'Planting',done:'Planted; waiting for growth'};
      // Take a sapling from a destination that has one.
      const index=m.config.dests.findIndex(d=>this.container(d)?.slots?.some(s=>s?.item===ITEM.TREE_SEED)&&this.tryable(m,d));
      if(index>=0)return {kind:'fetch',at:m.config.dests[index],item:ITEM.TREE_SEED,count:2,what:'a sapling',going:'Fetching a sapling'};
      m.status='Needs a sapling to plant';return null;
    }
    m.status='Waiting for trees to grow';return null;
  }
  // Removing this block would open a hole straight down into the void.
  exposesVoid(x,y,z) {
    const w=this.game.world;
    for(let by=y-1;by>=w.minY;by--)if(isSolid(w.getBlock(x,by,z))||isLiquid(w.getBlock(x,by,z)))return false;
    return true;
  }
  quarryable(m,cell,id) {
    const def=getBlockDef(id);
    if(id===BLOCK.AIR||isLiquid(id)||def.tileEntity||isDoor(id)||isLadder(id)||id===BLOCK.ROPE)return false;
    if(!canBreak(id,breakingStats(m.tool).strength))return false;
    if(m.config.dests.some(d=>d.x===cell.x&&d.z===cell.z&&d.y>=cell.y&&d.y<=cell.y+1))return false;
    return !this.exposesVoid(cell.x,cell.y,cell.z);
  }
  // ---- Quarry lots (several quarry monkeys share an area) ----

  lotEntry(team,k) {
    let t=this.quarryLotTables.get(team);if(!t)this.quarryLotTables.set(team,t=new Map());
    let e=t.get(k);if(!e)t.set(k,e={claims:new Map(),hardFor:-1,hardUntil:0});
    return e;
  }
  // A claim counts while leased and its monkey is still a quarry monkey of
  // the team holding a tool of the same strength (so death, a team or role
  // change and a tool change all end it, besides releaseClaim).
  liveClaim(team,id,c) {
    if(this.game.tick>=c.until)return false;
    const o=this.game.npcs.get(id);
    return !!o&&!o.dead&&o.team===team&&o.config?.role==='quarry'&&breakingStats(o.tool).strength===c.strength;
  }
  releaseClaim(m) {
    if(m.claim===undefined||m.claim===null)return;
    const t=this.quarryLotTables.get(m.claim.team),e=t?.get(m.claim.lot);
    if(e){e.claims.delete(m.id);if(!e.claims.size&&this.game.tick>=e.hardUntil)t.delete(m.claim.lot);}
    m.claim=null;
  }
  renewClaim(m,lot) {
    const c=this.quarryLotTables.get(m.team)?.get(lot)?.claims.get(m.id);
    if(c)c.until=this.game.tick+C.quarryLot.leaseTicks;
  }
  // The team's quarry monkeys that are working (not switched off), their
  // lots up to date. Once per tick per team.
  quarryCrew(team) {
    const tick=this.game.tick;
    if(this.crewTick!==tick){this.crewTick=tick;this.crews=new Map();this.monkeyColumns=null;}
    let crew=this.crews.get(team);
    if(!crew) {
      crew=[];
      for(const o of this.game.npcs.values())if(o instanceof WorkMonkey&&!o.dead&&!o.baby&&o.team===team&&o.config.role==='quarry'&&!o.off)
        {this.quarryArea(o);crew.push(o);}
      this.crews.set(team,crew);
    }
    return crew;
  }
  // Its cells and lots, rebuilt when the area changes.
  quarryArea(m) {
    const q=m.quarry,signature=JSON.stringify([m.config.quarry,m.config.cornerA,m.config.cornerB,m.config.blocks]);
    if(q.signature===signature)return q;
    q.signature=signature;q.cells=quarryCells(m.config);q.lots=quarryLots(m.config,q.cells);
    q.lotMap=new Map(q.lots.map(l=>[l.key,l]));q.wrapAt=0;q.lastLot=null;
    return q;
  }
  // Never dig a block another monkey stands on, or one with a monkey below
  // it in the same column (within quarryLot.safeBelow).
  safeToDig(m,c) {
    if(!this.monkeyColumns) {
      this.monkeyColumns=new Map();
      for(const o of this.game.npcs.values()) {
        if(!(o instanceof WorkMonkey)||o.dead)continue;
        const s=o.state,y=Math.floor(s.y+0.01),hw=C.box.halfW;
        const cols=new Set([[-hw,-hw],[-hw,hw],[hw,-hw],[hw,hw]].map(([dx,dz])=>`${Math.floor(s.x+dx)},${Math.floor(s.z+dz)}`));
        for(const k of cols){let a=this.monkeyColumns.get(k);if(!a)this.monkeyColumns.set(k,a=[]);a.push({id:o.id,y});}
      }
    }
    for(const o of this.monkeyColumns.get(`${c.x},${c.z}`)??[])if(o.id!==m.id&&o.y<=c.y+1&&o.y>=c.y-C.quarryLot.safeBelow)return false;
    return true;
  }
  // It may dig this block now (its tool, the area rules, not waiting after failing to reach it).
  canDig(m,c,id) {
    if(!this.quarryable(m,c,id))return false;
    const k=key(c),f=m.failed.get(k);
    return (m.quarry.skip?.get(k)??0)<=this.game.tick&&!(f&&this.game.tick<f.until);
  }
  // Lot `lot` still holds something one of the crew can dig (so the lot
  // under it stays closed: layers go strictly in order).
  lotHolds(lot,crew,memo) {
    if(memo.has(lot.key))return memo.get(lot.key);
    const w=this.game.world;let holds=false;
    for(const c of lot.cells) {
      const id=w.getBlock(c.x,c.y,c.z);
      if(id===BLOCK.AIR||isLiquid(id))continue;
      if(crew.some(o=>o.quarry.lotMap.has(lot.key)&&this.canDig(o,c,id))){holds=true;break;}
    }
    memo.set(lot.key,holds);
    return holds;
  }
  quarryWork(m) {
    const q=this.quarryArea(m),g=this.game,w=g.world,tick=g.tick,L=C.quarryLot;
    if(!q.cells.length){m.status=m.config.quarry.shape==='blocks'?'Select blocks to break':'Select the area';return null;}
    if(!m.mayStart)return null;
    if(!this.room(m)){m.status='Inventory is full';return null;}
    if(tick<q.wrapAt){m.status=q.status;return null;}
    const strength=breakingStats(m.tool).strength,crew=this.quarryCrew(m.team);
    const othersStrength=crew.reduce((n,o)=>o===m?n:Math.max(n,breakingStats(o.tool).strength),-Infinity);
    // Other monkeys' claims: the cells they reserved, and where they dig.
    const reserved=new Set(),claimed=[];
    for(const e of this.quarryLotTables.get(m.team)?.values()??[])for(const [id,c] of e.claims) {
      if(id===m.id)continue;
      if(!this.liveClaim(m.team,id,c)){e.claims.delete(id);continue;}
      for(const k of c.cells)reserved.add(k);
      claimed.push(c.at);
    }
    const memo=new Map(),s=m.state;
    let best=null,tooHard=false,pending=false;
    for(const lot of q.lots) {
      if(lot.clearUntil>tick)continue;
      const above=q.lotMap.get(lot.above);
      if(above&&this.lotHolds(above,crew,memo)){pending=true;continue;}
      const e=this.quarryLotTables.get(m.team)?.get(lot.key);
      if(e&&tick<e.hardUntil&&strength<=e.hardFor){tooHard=true;continue;}
      const mine=[];let empty=true,hard=false,breakable=false,onlyMine=false;
      for(const c of lot.cells) {
        const id=w.getBlock(c.x,c.y,c.z);
        if(id===BLOCK.AIR||isLiquid(id))continue;
        empty=false;
        if(!canBreak(id,strength)){hard=true;continue;}
        if(!this.quarryable(m,c,id))continue;
        breakable=true;
        const k=key(c);
        if(reserved.has(k)||!this.safeToDig(m,c)||(q.skip?.get(k)??0)>tick||!this.tryable(m,c)){pending=true;continue;}
        mine.push(c);
        if(!canBreak(id,othersStrength))onlyMine=true;
      }
      if(empty){lot.clearUntil=tick+this.quarryRecheck(q);continue;}
      if(hard)tooHard=true;
      // The lot remembers the strength that couldn't finish it: tools no
      // stronger pass it by for a while.
      if(hard&&!breakable){const h=this.lotEntry(m.team,lot.key);h.hardFor=Math.max(h.hardFor,strength);h.hardUntil=tick+C.quarryWrapTicks;}
      if(!mine.length)continue;
      const c0=mine[0];
      let score=Math.hypot(c0.x+0.5-s.x,c0.z+0.5-s.z)+Math.abs(c0.y-s.y)*L.climbWeight+lot.layer*L.layerWeight;
      for(const p of claimed){const d=distance(p,c0);if(d<L.claimRange)score+=L.claimPenalty*(1-d/L.claimRange);}
      if(onlyMine)score-=L.onlyMineBonus;
      if(lot.key===q.lastLot)score-=L.lastLotBonus;
      if(!best||score<best.score)best={lot,mine,score};
    }
    if(!best) {
      q.wrapAt=tick+this.quarryRecheck(q);
      q.status=tooHard?'Needs a stronger tool':pending?'Nothing it can dig right now':'Quarry finished';
      m.status=q.status;return null;
    }
    // Claim the lot: every cell in it its tool can break that no one else has.
    const {lot,mine}=best,first=mine[0];
    this.releaseClaim(m);
    const cells=new Set(lot.cells.filter(c=>{const id=w.getBlock(c.x,c.y,c.z);return id!==BLOCK.AIR&&!isLiquid(id)&&canBreak(id,strength);})
      .map(key).filter(k=>!reserved.has(k)));
    this.lotEntry(m.team,lot.key).claims.set(m.id,{until:tick+L.leaseTicks,strength,cells,at:first});
    m.claim={team:m.team,lot:lot.key};q.lastLot=lot.key;
    // This block and the next few of the lot in reach from the same spot
    // (reach is re-checked as each one comes up).
    const batch=mine.filter(c=>distance(c,first)<=2).slice(0,8);
    return {kind:'break',at:first,cells:batch.reverse(),lot:lot.key,what:'the next block',going:'Going to dig',starts:true,
      check:(c,id)=>this.quarryable(m,c,id)&&this.safeToDig(m,c),
      onFail:()=>{(q.skip??=new Map()).set(key(first),tick+C.badSpotTicks*4);}};
  }
  // How soon a finished quarry pass looks again for blocks that came back
  // (regrowing quarry stone, blocks placed in it): small regions and single
  // blocks every think, larger ones in proportion to their size.
  quarryRecheck(q) {
    const n=q.cells?.length??0;
    return n<=C.quickQuarryCells?C.thinkTicks:Math.min(C.quarryWrapTicks,Math.ceil(n/C.quickQuarryCells)*C.thinkTicks);
  }
  farmerWork(m) {
    const box=farmBox(m.config);
    if(!box){m.status='Select the farm area';return null;}
    const w=this.game.world,tick=this.game.tick;
    if(!m.farmScan||tick>=m.farmScan.at+C.farmScanTicks) {
      const farmland=[];
      for(let x=box.x0;x<=box.x1;x++)for(let z=box.z0;z<=box.z1;z++)for(let y=box.y0;y<=box.y1;y++)
        if(w.getBlock(x,y,z)===BLOCK.FARMLAND)farmland.push({x,y:y+1,z});
      m.farmScan={at:tick,cells:farmland};
    }
    const near=c=>distance(c,m.state);
    // A round is the crops ripe when it began: switched off, the ones ripe
    // then (m.offRipe); woken by a pulse, the ones ripe now.
    if(m.off&&(m.mayStart||!m.offRipe))m.offRipe=new Set(m.farmScan.cells.filter(c=>isMatureCrop(w.getBlock(c.x,c.y,c.z))).map(key));
    let ripe=null,bare=null,needSeed=false;
    for(const c of m.farmScan.cells) {
      const id=w.getBlock(c.x,c.y,c.z),crop=cropAt(id);
      if(crop){m.cropMemory.set(key(c),crop.crop.name);if(isMatureCrop(id)&&(!m.off||m.offRipe.has(key(c)))&&(!ripe||near(c)<near(ripe))&&this.tryable(m,c))ripe=c;continue;}
      if(id!==BLOCK.AIR||w.getBlock(c.x,c.y-1,c.z)!==BLOCK.FARMLAND||!this.tryable(m,c))continue;
      const kind=m.cropMemory.get(key(c))??m.lastCrop;if(!kind)continue;
      if(!m.count(i=>i===CROPS[kind].seed)){needSeed=true;continue;}
      if(!bare||near(c)<near(bare))bare=c;
    }
    if(ripe&&this.room(m)) {
      // The first harvest of a pulse's round starts it; the rest finish it.
      const starts=m.off&&m.mayStart;
      if(m.off)m.offRipe.delete(key(ripe));
      return {kind:'harvest',at:ripe,what:'a crop',going:'Going to harvest',starts};
    }
    if(bare) {
      const kind=m.cropMemory.get(key(bare))??m.lastCrop;m.lastCrop=kind;
      return {kind:'place',at:bare,item:CROPS[kind].seed,block:CROPS[kind].stages[0],soil:[BLOCK.FARMLAND],what:'farmland',going:'Replanting',done:'Replanted'};
    }
    for(const kind of m.cropMemory.values())m.lastCrop??=kind;
    m.status=!m.farmScan.cells.length?'No farmland in its area':needSeed?'Needs seeds to replant':'Waiting for crops to grow';
    return null;
  }
}

Object.assign(MonkeyWorkers.prototype,automationRoles);
