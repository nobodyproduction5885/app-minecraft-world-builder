import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {compile,verifyPlanHash} from '../dist/packages/core/compiler.js';
import {defaultManifest} from '../dist/packages/core/defaults.js';
import {validateManifest} from '../dist/packages/core/schema.js';
import {translated} from '../dist/packages/core/geometry.js';

const preserved = defaultManifest();
const v2=JSON.parse(fs.readFileSync(new URL('../examples/four-base-war-1.0.2.world.manifest.json',import.meta.url),'utf8'));
const siege=JSON.parse(fs.readFileSync(new URL('../worlds/four-base-war-siege/world.manifest.json',import.meta.url),'utf8'));
test('old manifest hashes are exact, and no encounter metadata appears in either plan',()=>{
  const p2=compile(v2),p3=compile(preserved);
  assert.equal(p2.planHash,'c456234c36efe40e239529a9eba14f5d7ad5293f3f1b88cd84fa743f4f94d633');
  assert.equal(p3.planHash,'ed2f88bafeda3ba1a0467e6da0d91d6344b3df8e81f86ca8b5c216a7ef874199');
  assert.equal(Object.hasOwn(p2,'encounters'),false);
  assert.equal(Object.hasOwn(p3,'encounters'),false);
});
test('opt-in siege creates exactly eight fourfold-rotated visible stations and safe pads',()=>{
  const plan=compile(siege),enc=plan.encounters;
  assert(enc);assert(verifyPlanHash(plan));assert.equal(enc.mode,'siege');
  assert.equal(enc.stations.length,8);
  assert.equal(plan.instances.filter(i=>i.prefab==='war-station').length,8);
  assert.deepEqual([...new Set(enc.stations.map(s=>s.base))].sort(),['east','north','south','west']);
  const key=p=>p.x+','+p.y+','+p.z;
  const cells=new Map();
  for(const chunk of plan.chunks)for(let i=0;i<chunk.cells.length;i+=4)
    cells.set(key({x:chunk.cells[i],y:chunk.cells[i+1],z:chunk.cells[i+2]}),plan.palette[chunk.cells[i+3]]);
  const get=p=>cells.get(key(p));
  const stationPositions=new Set(),padPositions=new Set();
  for(const s of enc.stations){
    const fort=plan.instances.find(instance=>instance.id===s.base);
    assert(fort,'Every station belongs to a known starting fort.');
    const side=s.id.endsWith('-left')?-30:30;
    assert.deepEqual(s.position,translated({x:side,y:0,z:8},fort.position,fort.rotation));
    assert(!stationPositions.has(key(s.position)),'Stations must not occupy the same cells.');
    stationPositions.add(key(s.position));
    assert.equal(get(s.core)?.id,'minecraft:glowstone');
    assert.equal(s.pads.length,2);
    for(const p of s.pads){
      assert(!padPositions.has(key(p)),'Two stations must not share a spawn pad.');
      padPositions.add(key(p));
      assert.equal(get(p)?.id??'minecraft:air','minecraft:air');
      assert.equal(get({...p,y:p.y+1})?.id??'minecraft:air','minecraft:air');
      assert(Math.max(Math.abs(p.x-fort.position.x),Math.abs(p.z-fort.position.z))>18,'Pad cannot sit inside the fort.');
      assert(Math.abs(p.x)>2&&Math.abs(p.z)>2,'Pad cannot obstruct a center-to-base road.');
    }
  }
  assert.equal(stationPositions.size,8);
  assert.equal(padPositions.size,16);
  assert.equal(enc.totalCreated,48);
  assert.equal(enc.maxCycles,64);
  assert.equal(enc.liveGlobal,24);
  assert.equal(enc.livePerBase,6);
});
test('war-zone schema rejects unknown settings, old revisions and unsupported mob injection',()=>{
  for(const mutation of [
    m=>m.encounters={mode:'siege',entity:'minecraft:creeper'},
    m=>m.encounters={mode:'endless'},
    m=>m.revision=3,
  ]){
    const m=structuredClone(siege);mutation(m);
    assert.throws(()=>validateManifest(m));
  }
  const off=structuredClone(preserved);
  off.encounters={mode:'off'};
  assert.doesNotThrow(()=>validateManifest(off));
});
test('light mode has stricter bounded wave budgets',()=>{
  const m=structuredClone(siege);m.encounters.mode='light';
  const light=compile(m).encounters;
  assert(light);
  assert.equal(light.stations.length,8);
  assert(light.liveGlobal<compile(siege).encounters.liveGlobal);
  assert.equal(light.totalCreated,16);
  assert.equal(light.maxCycles,32);
});
