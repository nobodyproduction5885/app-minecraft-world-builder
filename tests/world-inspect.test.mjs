import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {deflateRawSync} from 'node:zlib';
import {inspectWorldArchive} from '../apps/cli/world-inspect.mjs';
import {crc32,zipStore} from '../dist/packages/export/zip.js';
import {uuidFor} from '../dist/packages/core/hash.js';

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const id=uuidFor('four-base-war/header');
const list=JSON.stringify([{pack_id:id,version:[1,0,2]}]);
const packManifest=version=>JSON.stringify({
  format_version:2,header:{name:'World Builder',uuid:id,version},
  modules:[{type:'data',uuid:'ea7a1e06-8c24-4a65-b4b3-610edbcaa103',version}]
});
const world=()=>zipStore({'world_behavior_packs.json':list,'level.dat':new Uint8Array([0,255,7,0,8])});
const companion=version=>zipStore({'manifest.json':packManifest(version),'scripts/main.js':'Example, not executed.'});
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

test('world reports external pack references without interpreting LevelDB payloads',()=>{
 const bytes=world(),before=Buffer.from(bytes);
 const result=inspectWorldArchive(bytes);
 assert.equal(result.ok,true);
 assert.equal(result.scope,'read-only-world-archive-metadata');
 assert.equal(result.archive.sha256,sha(bytes));
 assert.equal(result.archive.metadataEntriesVerified,1);
 assert.equal(result.referenceFiles.behavior,true);
 assert.equal(result.referenceFiles.resource,false);
 assert.equal(result.referencedPacks.length,1);
 assert.equal(result.referencedPacks[0].status,'external-or-missing');
 assert.equal(result.referencedPacks[0].uuid,id);
 assert.equal(result.worldRestoredInMinecraft,false);
 assert.deepEqual(Buffer.from(bytes),before);
 assert.deepEqual(inspectWorldArchive(bytes),result,'Inspection receipt must be deterministic.');
});
test('exact matching companion reports SHA and reference match without claiming restoration',()=>{
 const bytes=world(),pack=companion([1,0,2]);
 const result=inspectWorldArchive(bytes,pack);
 assert.equal(result.companion.sha256,sha(pack));
 assert.deepEqual(result.companion.matchingReferences,['behavior']);
 assert.equal(result.referencedPacks[0].matchingCompanionSupplied,true);
 assert.equal(result.referencedPacks[0].status,'external-companion-match');
 assert.equal(result.worldRestoredInMinecraft,false);
});
test('mismatched companion does not silently substitute an unrelated version',()=>{
 const result=inspectWorldArchive(world(),companion([1,0,3]));
 assert.deepEqual(result.companion.matchingReferences,[]);
 assert.equal(result.referencedPacks[0].status,'external-or-missing');
});
test('embedded pack manifest and script path presence are reported without content claims',()=>{
 const zip=zipStore({
  'world_behavior_packs.json':list,
  'behavior_packs/test/manifest.json':JSON.stringify({
     header:{uuid:id,version:[1,0,2]},
     modules:[{type:'script',entry:'scripts/main.js'}]
  }),
  'behavior_packs/test/scripts/main.js':'Untrusted script is never executed or interpreted.'
 });
 const report=inspectWorldArchive(zip);
 assert.equal(report.referencedPacks[0].status,'embedded-manifest');
 assert.equal(report.referencedPacks[0].embeddedScriptEntriesPresent,true);
 assert.equal(report.archive.metadataEntriesVerified,2);
});
function zipDeflated(name,text){
 const nb=Buffer.from(name,'utf8'),raw=Buffer.from(text,'utf8'),compressed=deflateRawSync(raw);
 const crc=crc32(raw),local=Buffer.alloc(30+nb.length);
 local.writeUInt32LE(0x04034b50,0);
 local.writeUInt16LE(20,4);local.writeUInt16LE(0x0800,6);local.writeUInt16LE(8,8);
 local.writeUInt32LE(crc,14);local.writeUInt32LE(compressed.length,18);local.writeUInt32LE(raw.length,22);
 local.writeUInt16LE(nb.length,26);nb.copy(local,30);
 const central=Buffer.alloc(46+nb.length);
 central.writeUInt32LE(0x02014b50,0);
 central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);
 central.writeUInt16LE(0x0800,8);central.writeUInt16LE(8,10);
 central.writeUInt32LE(crc,16);central.writeUInt32LE(compressed.length,20);
 central.writeUInt32LE(raw.length,24);central.writeUInt16LE(nb.length,28);nb.copy(central,46);
 const tail=Buffer.alloc(22);
 tail.writeUInt32LE(0x06054b50,0);tail.writeUInt16LE(1,8);tail.writeUInt16LE(1,10);
 tail.writeUInt32LE(central.length,12);tail.writeUInt32LE(local.length+compressed.length,16);
 return Buffer.concat([local,compressed,central,tail]);
}
test('valid DEFLATE world-reference metadata is supported under explicit size caps',()=>{
 const result=inspectWorldArchive(zipDeflated('world_behavior_packs.json',list));
 assert.equal(result.referencedPacks[0].uuid,id);
 assert.equal(result.archive.metadataEntriesVerified,1);
});

function withDescriptor(bytes,signed){
 const zip=Buffer.from(bytes),central=zip.readUInt32LE(zip.length-6);
 zip.writeUInt16LE(zip.readUInt16LE(6)|8,6);
 zip.writeUInt16LE(zip.readUInt16LE(central+8)|8,central+8);
 const descriptor=Buffer.alloc(signed?16:12),start=signed?4:0;
 if(signed)descriptor.writeUInt32LE(0x08074b50,0);
 for(let i=0;i<3;i++)descriptor.writeUInt32LE(zip.readUInt32LE(central+16+i*4),start+i*4);
 const result=Buffer.concat([zip.subarray(0,central),descriptor,zip.subarray(central)]);
 result.writeUInt32LE(central+descriptor.length,result.length-6);
 return {bytes:result,descriptorOffset:central};
}

test('world inspection accepts signed and unsigned bounded ZIP data descriptors',()=>{
 for(const signed of [false,true]){
  const {bytes}=withDescriptor(zipDeflated('world_behavior_packs.json',list),signed);
  assert.equal(inspectWorldArchive(bytes).referencedPacks[0].uuid,id);
 }
});

test('world inspection rejects absent and corrupt ZIP data descriptors',()=>{
 const missing=Buffer.from(zipStore({'world_behavior_packs.json':'[]'}));
 const central=missing.readUInt32LE(missing.length-6);
 missing.writeUInt16LE(0x0808,6);missing.writeUInt16LE(0x0808,central+8);
 assert.throws(()=>inspectWorldArchive(missing),/data descriptor/);
 for(const signed of [false,true]){
  const {bytes,descriptorOffset}=withDescriptor(zipDeflated('world_behavior_packs.json',list),signed);
  bytes[descriptorOffset+(signed?4:0)]^=1;
  assert.throws(()=>inspectWorldArchive(bytes),/data descriptor/);
 }
});
function swapZipName(bytes,from,to){
 assert.equal(from.length,to.length);
 const copy=Buffer.from(bytes);
 const needle=Buffer.from(from);
 let at=-1,n=0;
 while((at=copy.indexOf(needle,at+1))!==-1){copy.write(to,at,'utf8');n++;}
 assert.equal(n,2,'The fixture name must occur in local and central headers.');
 return copy;
}
test('rejects duplicate and unsafe names, including case variants',()=>{
 const dual=zipStore({'aaa.json':'[]','bbb.json':'[]'});
 assert.throws(()=>inspectWorldArchive(swapZipName(dual,'bbb.json','aaa.json')),/Duplicate/);
 assert.throws(()=>inspectWorldArchive(swapZipName(zipStore({'safe.txt':'[]'}),'safe.txt','../a.txt')),/Unsafe/);
});
test('rejects truncated, corrupt, encrypted and unsupported archives',()=>{
 assert.throws(()=>inspectWorldArchive(world().slice(0,12)),/ZIP|Archive/);
 const malformed=zipStore({'world_behavior_packs.json':'not valid JSON'});
 assert.throws(()=>inspectWorldArchive(malformed),/Malformed/);
 const crcFailure=Buffer.from(zipStore({'world_behavior_packs.json':'[]'}));
 const offset=30+Buffer.byteLength('world_behavior_packs.json');
 crcFailure[offset]^=1;
 assert.throws(()=>inspectWorldArchive(crcFailure),/CRC/);
 const encrypted=Buffer.from(zipStore({'world_behavior_packs.json':'[]'}));
 const centralOffset=encrypted.readUInt32LE(encrypted.length-6);
 encrypted.writeUInt16LE(0x0801,6);encrypted.writeUInt16LE(0x0801,centralOffset+8);
 assert.throws(()=>inspectWorldArchive(encrypted),/Unsafe/);
 const excessive=Buffer.from(zipStore({'world_behavior_packs.json':'[]'}));
 const c=excessive.readUInt32LE(excessive.length-6);
 excessive.writeUInt32LE(200*1024*1024,c+24);
 assert.throws(()=>inspectWorldArchive(excessive),/budget|Unsafe/);
});
test('CLI world inspection performs no writes and reports the original archive hash',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mwb-world-inspect-'));
 try{
  const worldFile=path.join(dir,'untouched.mcworld'),packFile=path.join(dir,'original.mcpack');
  await fs.writeFile(worldFile,world());await fs.writeFile(packFile,companion([1,0,2]));
  const beforeWorld=await fs.readFile(worldFile),beforePack=await fs.readFile(packFile);
  const run=spawnSync(process.execPath,[path.join(ROOT,'apps/cli/mwb.mjs'),
    'inspect-world',worldFile,'--companion',packFile,'--json'],{cwd:ROOT,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  const response=JSON.parse(run.stdout);
  assert.equal(response.archive.sha256,sha(beforeWorld));
  assert.equal(response.companion.sha256,sha(beforePack));
  assert.deepEqual(await fs.readFile(worldFile),beforeWorld);
  assert.deepEqual(await fs.readFile(packFile),beforePack);
 } finally{await fs.rm(dir,{recursive:true,force:true});}
});
