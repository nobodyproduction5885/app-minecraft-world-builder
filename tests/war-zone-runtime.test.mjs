import test from 'node:test';
import assert from 'node:assert/strict';
import { WarWaveEngine } from '../packages/runtime/war-wave-engine.js';
const stations=['north','east','south','west'].flatMap(base=>['left','right'].map(side=>({
 id:base+'-station-'+side,base,position:{x:0,y:0,z:0},core:{x:0,y:2,z:0},
 pads:[{x:4,y:1,z:0},{x:-4,y:1,z:0}]
})));
const plan={planHash:'1234567890abcdef1234567890abcdef',encounters:{mode:'siege',stations,intervalTicks:400,perWave:2,livePerBase:6,liveGlobal:24,totalCreated:48,maxCycles:64}};
function fake(){
 let state,worldReady=true,running=true,peaceful=false,nearby=true,core=true,pad=true,tagFailure=false;
 const entries=new Map(),removed=[],spawns=[];
 const adapter={
  readState:()=>state?structuredClone(state):undefined,
  writeState:s=>{state=structuredClone(s);},
  readBuild:()=>worldReady?{phase:'ready',planHash:plan.planHash,anchor:{x:0,y:-61,z:0}}:undefined,
  isMatchRunning:()=>running,isPeaceful:()=>peaceful,
  hasNearbyPlayer:()=>nearby,coreIntact:()=>core,padSafe:()=>pad,
  spawnMob:(type,p,anchor,tag)=>{if(tagFailure)throw Error('tagging error');const id='m'+(spawns.length+1);spawns.push({id,type,tag});entries.set(id,tag);return id;},
  removeOwned:(id,tag)=>{if(entries.get(id)!==tag)return 'unresolved';removed.push(id);entries.delete(id);return 'removed';}
 };
 const engine=new WarWaveEngine(plan,adapter);
 return {engine,adapter,entries,removed,spawns,get state(){return state;},set running(v){running=v;},set peaceful(v){peaceful=v;},set nearby(v){nearby=v;},set core(v){core=v;},set pad(v){pad=v;},set tagFailure(v){tagFailure=v;},set worldReady(v){worldReady=v;}};
}
test('no waves run until exact READY, active match, difficulty and explicit host start',()=>{
 const f=fake();
 assert.equal(f.engine.tick(1000),0);
 f.worldReady=false;assert.throws(()=>f.engine.start(0),/READY/);
 f.worldReady=true;f.running=false;assert.throws(()=>f.engine.start(0),/match/);
 f.running=true;f.peaceful=true;assert.throws(()=>f.engine.start(0),/difficulty/);
 f.peaceful=false;f.engine.start(0);
 assert.equal(f.engine.tick(399),0);assert.equal(f.engine.tick(400),8);
 assert.equal(f.spawns.length,8);
 assert.throws(()=>f.engine.start(500),/already active/);
});
test('finite per-base/global/lifetime caps prevent unbounded mob creation',()=>{
 const f=fake();f.engine.start(0);
 for(let now=400;now<=16000;now+=400)f.engine.tick(now);
 const s=f.engine.status();
 assert(s.created<=48);assert(s.entries.length<=24);assert(f.spawns.length<=24);
 for(const b of ['north','east','south','west'])assert(s.entries.filter(x=>x.base===b).length<=6);
});
test('pause and reload stay paused without clearing foreign mobs',()=>{
 const f=fake();f.engine.start(0);f.engine.tick(400);
 f.engine.pause();assert.equal(f.engine.tick(800),0);
 f.engine.start(1000);f.engine.reload();assert.equal(f.engine.tick(1400),0);
 assert.equal(f.engine.status().status,'paused');
 f.entries.set('foreign','minecraft:foreign');assert.equal(f.engine.stopAndClear().unresolved,0);
 assert(f.entries.has('foreign'));
});
test('broken stations, unloaded pads and absent players cannot spawn',()=>{
 for(const key of ['nearby','core','pad']){
   const f=fake();f[key]=false;f.engine.start(0);assert.equal(f.engine.tick(400),0);
 }
});

test('host station status inspects all eight cores without spawning or changing persisted state',()=>{
 const f=fake(),checked=[];
 f.adapter.coreIntact=(station,anchor)=>{
   checked.push({id:station.id,anchor});
   return station.id!=='north-station-left';
 };
 const statuses=f.engine.stationStatus();
 assert.equal(statuses.length,8);
 assert.deepEqual(statuses.map(s=>s.id),stations.map(s=>s.id));
 assert.deepEqual(statuses.filter(s=>!s.coreIntact).map(s=>s.id),['north-station-left']);
 assert.equal(checked.length,8);
 assert(checked.every(s=>s.anchor.y===-61));
 assert.equal(f.state,undefined);
 assert.equal(f.spawns.length,0);
 f.worldReady=false;
 assert.throws(()=>f.engine.stationStatus(),/READY/);
 assert.equal(checked.length,8,'An unready world must not inspect station blocks.');
});
test('failed spawn consumes budget and permanently blocks repeated attempts',()=>{
 const f=fake();f.tagFailure=true;f.engine.start(0);
 assert.throws(()=>f.engine.tick(400),/tagging error/);
 assert.equal(f.engine.status().status,'failed');
 assert.equal(f.engine.status().created,1);
 assert.throws(()=>f.engine.start(1000),/halted after an error/);
 assert.equal(f.engine.tick(1400),0);
 assert.equal(f.engine.status().created,1,'A halted controller must not reserve another spawn.');
});
test('owned identities must be preserved for selective cleanup; unresolved is not success',()=>{
 const f=fake();f.engine.start(0);f.engine.tick(400);
 const first=f.engine.status().entries[0].id;f.entries.delete(first);
 const r=f.engine.stopAndClear();
 assert.equal(r.unresolved,1);assert.equal(r.status,'failed');
 assert.equal(f.engine.status().entries.length,1);
});
test('foreign plan state and malformed state fail closed',()=>{
 const f=fake();f.engine.start(0);
 f.adapter.writeState({...f.state,planHash:'other'});
 assert.throws(()=>f.engine.tick(400),/corrupt|another plan/);
});

test('total world spawn budget pauses automatically after 48 creations despite repeated deaths',()=>{
 const f=fake();f.engine.start(0);
 for(let now=400;now<=4000;now+=400){
   f.engine.tick(now);
   for(const e of f.engine.status().entries){f.entries.delete(e.id);f.engine.died(e.id);}
   if(f.engine.status().status==='paused')break;
 }
 assert.equal(f.engine.status().created,48);
 assert.equal(f.engine.status().status,'paused');
 assert.equal(f.spawns.length,48);
 assert.throws(()=>f.engine.start(5000),/budget/);
});

test('normal match pause suspends waves on the next short poll before a spawn interval',()=>{
 const f=fake();f.engine.start(0);
 f.running=false;
 assert.equal(f.engine.tick(20),0);
 assert.equal(f.engine.status().status,'paused');
 assert.equal(f.spawns.length,0);
});
test('difficulty becoming Peaceful pauses an active controller promptly',()=>{
 const f=fake();f.engine.start(0);f.peaceful=true;
 assert.equal(f.engine.tick(20),0);
 assert.equal(f.engine.status().status,'paused');
 assert.equal(f.spawns.length,0);
});

test('finite wave attempts stop even when no participants approach stations',()=>{
  const f=fake();f.nearby=false;f.engine.start(0);
  for(let n=1;n<=64;n++)f.engine.tick(n*400);
  assert.equal(f.engine.status().created,0);
  assert.equal(f.engine.status().cycles,64);
  assert.equal(f.engine.status().status,'paused');
  assert.throws(()=>f.engine.start(26000),/wave budget/);
});
test('malformed and over-budget wave journals are rejected',()=>{
  const f=fake();f.engine.start(0);
  f.adapter.writeState({...f.state,cycles:65});
  assert.throws(()=>f.engine.tick(400),/corrupt/);
});
