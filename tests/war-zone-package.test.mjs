import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import {defaultManifest} from '../dist/packages/core/defaults.js';
import {compile} from '../dist/packages/core/compiler.js';
import {exportPack,commandLines} from '../dist/packages/export/pack.js';
import {readZipStore} from '../dist/packages/export/zip.js';
const read=path=>fs.readFile(new URL('../'+path,import.meta.url),'utf8');
const runtime={
 main:await read('packages/runtime/bedrock-main.js'),
 engine:await read('dist/packages/runtime/engine.js'),
 types:await read('dist/packages/core/types.js'),
 encounters:await read('packages/runtime/encounters.js'),
 waveEngine:await read('packages/runtime/war-wave-engine.js')
};
const siege=JSON.parse(await read('worlds/four-base-war-siege/world.manifest.json'));
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
test('opt-in 1.0.4 pack includes modular bounded war-zone code and commands',()=>{
 const exported=exportPack(siege,runtime),files=readZipStore(exported.bytes);
 assert.equal(exported.plan.encounters?.stations.length,8);
 assert.equal(exported.plan.encounters?.maxCycles,64);
 assert.deepEqual(Object.keys(files).sort(),[
 'README.txt','build-report.json','manifest.json',
 'scripts/core/types.js','scripts/encounters.js','scripts/main.js',
 'scripts/plan.js','scripts/runtime/engine.js','scripts/wave-engine.js',
 'world.manifest.json'
 ].sort());
 const text=new TextDecoder();
 const header=JSON.parse(text.decode(files['manifest.json']));
 assert.deepEqual(header.header.version,[1,0,4]);
 assert.match(text.decode(files['scripts/main.js']),/^import '.\/encounters.js';/);
 assert.match(text.decode(files['scripts/encounters.js']),/WarWaveEngine/);
 assert.match(text.decode(files['scripts/wave-engine.js']),/totalCreated/);
 assert.equal(commandLines(exported.plan).warMenu,'/scriptevent mwbwar:four-base-war.menu open');
});
test('1.0.3 canonical pack bytes stay exact with optional encounter sources supplied',()=>{
 const m=defaultManifest(),plan=compile(m);
 assert.equal(Object.hasOwn(plan,'encounters'),false);
 const bytes=exportPack(m,runtime).bytes;
 assert.equal(sha(bytes),'a55eb3064f835666c1f11c270a7e65b9bdc94aaaebc44167cf52e1a6d2c78449');
 assert.equal(bytes.length,765182);
 assert.equal(Object.keys(readZipStore(bytes)).length,8);
 assert.equal(commandLines(plan).warMenu,undefined);
});
test('LF and CRLF checkout modes produce identical siege pack bytes',()=>{
 const unix=Object.fromEntries(Object.entries(runtime).map(([k,v])=>[k,v.replace(/\r\n?/g,'\n')]));
 const win=Object.fromEntries(Object.entries(unix).map(([k,v])=>[k,v.replace(/\n/g,'\r\n')]));
 assert.deepEqual(exportPack(siege,win).bytes,exportPack(siege,unix).bytes);
});
test('siege output is always different from original 1.0.3 package and requires addon source',()=>{
 const v3=exportPack(defaultManifest(),runtime).bytes;
 const v4=exportPack(siege,runtime).bytes;
 assert.notEqual(sha(v3),sha(v4));
 assert.throws(()=>exportPack(siege,{main:runtime.main,engine:runtime.engine,types:runtime.types}),/Encounter runtime/);
});
