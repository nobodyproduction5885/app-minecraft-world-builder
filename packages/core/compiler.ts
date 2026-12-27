import { TEAMS } from './defaults.js';
import { hashObject } from './hash.js';
import { block, prefabGeometry, rotateBlock, translated } from './geometry.js';
import { makeLoadout } from './loadout.js';
import { validateManifest, BUILTINS } from './schema.js';
import { ValidationError, type BlockSpec, type BuildPlan, type ChunkPlan, type EncounterPlan, type InstancePlan, type Rotation, type Vec3, type WorldManifest } from './types.js';
export function cellKey(x: number,y: number,z: number): number { return ((x+256)*513+(z+256))*64+y; }
export function decodeKey(key: number): Vec3 { const y=key%64; const q=Math.floor(key/64); return {x:Math.floor(q/513)-256,y,z:q%513-256}; }
function issue(path: string,message: string): never { throw new ValidationError([{path,message}]); }
const plusRotation=(a:Rotation,b:Rotation) => ((a+b)%360) as Rotation;
const intersects=(a:InstancePlan,b:InstancePlan) => a.min.x<=b.max.x && a.max.x>=b.min.x && a.min.y<=b.max.y && a.max.y>=b.min.y && a.min.z<=b.max.z && a.max.z>=b.min.z;
function rng(seed:number):()=>number { let x=seed>>>0; return () => { x=(Math.imul(1664525,x)+1013904223)>>>0; return x/4294967296; }; }

/** Pure, deterministic and bounded. Input is never mutated. */
export function compile(input: unknown): BuildPlan {
  const manifest=validateManifest(input);
  const palette: BlockSpec[]=[block('air')];
  const paletteIds=new Map<string,number>([[JSON.stringify(palette[0]),0]]);
  const voxels=new Map<number,number>();
  const instances: InstancePlan[]=[];
  const containers: BuildPlan['containers']=[];
  const spawns: BuildPlan['spawns']=[];
  let encounterPlan: EncounterPlan|undefined;
  let operations=0,referenceCalls=0;
  const pid=(material:BlockSpec):number => {
    const key=JSON.stringify(material); let index=paletteIds.get(key);
    if(index===undefined) { index=palette.length; palette.push(material); paletteIds.set(key,index); }
    return index;
  };
  const fill=(min:Vec3,max:Vec3,material:BlockSpec):void => {
    if (min.x>max.x || min.y>max.y || min.z>max.z) issue('geometry','Inverted box.');
    for(const p of [min,max]) if(!Number.isSafeInteger(p.x)||!Number.isSafeInteger(p.y)||!Number.isSafeInteger(p.z)||Math.abs(p.x)>manifest.bounds.halfSize||Math.abs(p.z)>manifest.bounds.halfSize||p.y<1||p.y>manifest.bounds.maxY) issue('bounds',`Geometry outside allowed bounds at (${p.x}, ${p.y}, ${p.z}).`);
    const volume=(max.x-min.x+1)*(max.y-min.y+1)*(max.z-min.z+1);
    if (!Number.isSafeInteger(volume) || operations+volume>manifest.safety.maxOperations) issue('safety.maxOperations','Expansion work budget exceeded before rasterization.');
    operations+=volume; const index=pid(material);
    for(let x=min.x;x<=max.x;x++) for(let z=min.z;z<=max.z;z++) for(let y=min.y;y<=max.y;y++) {
      voxels.set(cellKey(x,y,z),index);
      if(voxels.size>manifest.safety.maxCells) issue('safety.maxCells','Unique cell budget exceeded.');
    }
  };
  const place=(prefab:string,id:string,position:Vec3,rotation:Rotation,accent='minecraft:white_wool',color='#a6bebd'):void => {
    if(instances.length>=manifest.safety.maxInstances) issue('safety.maxInstances','Expanded instance budget exceeded.');
    const g=prefabGeometry(prefab,manifest.layout.theme,accent,manifest.layout);
    const p1=translated(g.min,position,rotation),p2=translated(g.max,position,rotation);
    const instance:InstancePlan={id,prefab,position,rotation,color,min:{x:Math.min(p1.x,p2.x),y:p1.y,z:Math.min(p1.z,p2.z)},max:{x:Math.max(p1.x,p2.x),y:p2.y,z:Math.max(p1.z,p2.z)}};
    for(const other of instances) if(intersects(instance,other)) issue('placements',`${id} overlaps ${other.id}. Move the new object; existing bases cannot be overwritten.`);
    instances.push(instance);
    for(const b of g.boxes) {
      const a=translated(b.min,position,rotation),c=translated(b.max,position,rotation);
      fill({x:Math.min(a.x,c.x),y:Math.min(a.y,c.y),z:Math.min(a.z,c.z)}, {x:Math.max(a.x,c.x),y:Math.max(a.y,c.y),z:Math.max(a.z,c.z)},rotateBlock(b.block,rotation));
    }
    if(g.chests) {
      const items=makeLoadout(manifest.loadout,54);
      const positions=g.chests.map(chestPosition=>translated(chestPosition,position,rotation));
      const primaryChunk={x:Math.floor(positions[0]!.x/16),z:Math.floor(positions[0]!.z/16)};
      if (positions.some(p=>Math.floor(p.x/16)!==primaryChunk.x || Math.floor(p.z/16)!==primaryChunk.z)) {
        issue('containers',`${id}-chest double-chest halves must remain in one chunk; move the fort or use single storage.`);
      }
      containers.push({id:`${id}-chest`,position:positions[0]!,positions,capacity:54,items:structuredClone(items)});
    } else if(g.chest) {
      const items=makeLoadout(manifest.loadout,27);
      containers.push({id:`${id}-chest`,position:translated(g.chest,position,rotation),items:structuredClone(items)});
    }
  };
  const radius=manifest.layout.radius;
  // Roads are a single block above the existing flat ground; natural ground is never removed.
  if(manifest.layout.roads) {
    fill({x:-2,y:1,z:-radius},{x:2,y:1,z:radius},block('gravel'));
    fill({x:-radius,y:1,z:-2},{x:radius,y:1,z:2},block('gravel'));
  }
  if(manifest.layout.center) {
    fill({x:-20,y:1,z:-20},{x:20,y:1,z:20},block(manifest.layout.theme==='stone'?'stone_bricks':'sandstone'));
    fill({x:-16,y:1,z:-16},{x:16,y:1,z:16},block('smooth_stone'));
    fill({x:-2,y:1,z:-20},{x:2,y:1,z:20},block('gravel'));
    fill({x:-20,y:1,z:-2},{x:20,y:1,z:2},block('gravel'));
    fill({x:-2,y:1,z:-2},{x:2,y:1,z:2},block('glowstone'));
  }
  for(const team of TEAMS) {
    const position=translated({x:0,y:0,z:-radius},{x:0,y:0,z:0},team.rotation);
    place('fort',team.id,position,team.rotation,team.wool,team.color);
    spawns.push({id:team.id,name:team.name,color:team.color,rotation:team.rotation,position:translated({x:0,y:2,z:6},position,team.rotation)});
  }
  if(manifest.layout.cover) {
    const random=rng(manifest.layoutSeed);
    const a=Math.round(radius*0.39)+Math.floor(random()*4),b=12+Math.floor(random()*4);
    for(let i=0;i<4;i++) {
      const r=(i*90) as Rotation;
      place('cover',`cover-${i+1}`,translated({x:b,y:0,z:-a},{x:0,y:0,z:0},r),r);
    }
  }
  const byId=new Map(manifest.blueprints.map(b => [b.id,b]));
  const expand=(ref:string,id:string,position:Vec3,rotation:Rotation,depth:number):void => {
    if(++referenceCalls>manifest.safety.maxInstances*9) issue('safety.maxInstances','Reference expansion budget exceeded.');
    if(depth>manifest.safety.maxReferenceDepth) issue('safety.maxReferenceDepth','Reference depth exceeded.');
    if(BUILTINS.includes(ref as typeof BUILTINS[number])) { place(ref,id,position,rotation); return; }
    const blueprint=byId.get(ref);
    if(!blueprint) issue('blueprints',`Unknown blueprint ${ref}.`);
    blueprint.parts.forEach((part,i) => {
      for(let n=0;n<part.repeat.count;n++) {
        const offset={x:part.x+n*part.repeat.dx,y:part.y+n*part.repeat.dy,z:part.z+n*part.repeat.dz};
        expand(part.prefab,`${id}.${i}.${n}`,translated(offset,position,rotation),plusRotation(rotation,part.rotation),depth+1);
      }
    });
  };
  for(const p of manifest.placements) expand(p.prefab,p.id,{x:p.x,y:p.y,z:p.z},p.rotation,0);
  if (manifest.encounters?.mode && manifest.encounters.mode!=='off') {
    const mode=manifest.encounters.mode;
    const stations:EncounterPlan['stations']=[];
    for(const team of TEAMS) {
      const fort=translated({x:0,y:0,z:-radius},{x:0,y:0,z:0},team.rotation);
      for(const [side,x] of [['left',-30],['right',30]] as const) {
        const position=translated({x,y:0,z:8},fort,team.rotation);
        const id=`${team.id}-station-${side}`;
        place('war-station',id,position,team.rotation,team.wool,team.color);
        const core=translated({x:0,y:2,z:0},position,team.rotation);
        const pads=[-4,4].map(px=>translated({x:px,y:1,z:0},position,team.rotation));
        stations.push({id,base:team.id,position,core,pads});
      }
    }
    encounterPlan=mode==='siege'
      ? {mode,intervalTicks:400,perWave:2,livePerBase:6,liveGlobal:24,totalCreated:48,maxCycles:64,stations}
      : {mode,intervalTicks:600,perWave:1,livePerBase:2,liveGlobal:8,totalCreated:16,maxCycles:32,stations};
  }
  const at=(p:Vec3)=>voxels.get(cellKey(p.x,p.y,p.z)) ?? 0;
  for(const s of spawns) {
    if(at(s.position)!==0||at({...s.position,y:s.position.y+1})!==0||at({...s.position,y:s.position.y-1})===0) issue('spawns',`${s.id} does not have solid footing and two blocks of headroom.`);
  }
  if(encounterPlan) for(const station of encounterPlan.stations) {
    if (palette[at(station.core)]?.id!=='minecraft:glowstone') issue('encounters',`${station.id} has no intact compiled core.`);
    for(const pad of station.pads) {
      if(at(pad)!==0||at({...pad,y:pad.y+1})!==0)
        issue('encounters',`${station.id} spawn pad is obstructed at ${pad.x}, ${pad.y}, ${pad.z}.`);
      if(Math.abs(pad.x)>manifest.bounds.halfSize||Math.abs(pad.z)>manifest.bounds.halfSize)
        issue('encounters',`${station.id} spawn pad exceeds build bounds.`);
    }
  }
  for(const c of containers) {
    const positions=c.positions??[c.position];
    for (const position of positions) {
      if(palette[at(position)]?.id!=='minecraft:chest'||at({...position,y:position.y+1})!==0) issue('containers',`${c.id} is not an unobstructed chest.`);
    }
  }
  const grouped=new Map<string,ChunkPlan>();
  let solidBlocks=0;
  for(const [key,index] of voxels) {
    const p=decodeKey(key),cx=Math.floor(p.x/16),cz=Math.floor(p.z/16),groupKey=`${cx},${cz}`;
    let group=grouped.get(groupKey);
    if(!group) { group={x:cx,z:cz,cells:[]}; grouped.set(groupKey,group); }
    group.cells.push(p.x,p.y,p.z,index); if(index!==0) solidBlocks++;
  }
  if(grouped.size>manifest.safety.maxChunks) issue('safety.maxChunks',`This plan touches ${grouped.size} chunks; the budget is ${manifest.safety.maxChunks}.`);
  const chunks=[...grouped.values()].sort((a,b)=>a.x-b.x||a.z-b.z);
  for(const c of chunks) {
    const cells: number[][]=[];
    for(let i=0;i<c.cells.length;i+=4) cells.push(c.cells.slice(i,i+4));
    cells.sort((a,b)=>a[1]!-b[1]!||a[2]!-b[2]!||a[0]!-b[0]!); // Bottom-up: supports precede gravity-sensitive blocks.
    c.cells=cells.flat();
  }
  const stats={cells:voxels.size,solidBlocks,airChecks:voxels.size-solidBlocks,operations,chunks:chunks.length,instances:instances.length,containers:containers.length,inventorySlots:containers[0]?.items.length??0,volume:Math.pow(manifest.bounds.halfSize*2+1,2)*manifest.bounds.maxY};
  const data:Omit<BuildPlan,'planHash'>={
    version:'1.0',compilerVersion:'1.0.0',id:manifest.id,name:manifest.name,
    manifestHash:hashObject(manifest),palette,chunks,containers,spawns,instances,
    bounds:manifest.bounds,safety:manifest.safety,stats,
    ...(encounterPlan?{encounters:encounterPlan}:{}),
    warnings:[
      'Use a NEW flat Creative world with cheats enabled. This pack does not generate a Minecraft world database.',
      'The terrain plane in the preview is a reference surface, not a replacement for Minecraft terrain.',
      'Rebuilding a damaged arena requires restoring a saved world copy; chest refill is not terrain rollback.'
    ]
  };
  return {...data,planHash:hashObject(data)};
}
export function verifyPlanHash(plan:BuildPlan):boolean { const {planHash,...data}=plan; return hashObject(data)===planHash; }
export function countPalette(plan:BuildPlan):Record<string,number> { const out:Record<string,number>={}; for(const chunk of plan.chunks) for(let i=3;i<chunk.cells.length;i+=4) { const id=plan.palette[chunk.cells[i]!]!.id; out[id]=(out[id]??0)+1; } return out; }
