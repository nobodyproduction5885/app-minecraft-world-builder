import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {defaultManifest} from '../dist/packages/core/defaults.js';
import {copyWorldAsNew} from '../dist/packages/core/world-copy.js';
import {compile} from '../dist/packages/core/compiler.js';
import {uuidFor} from '../dist/packages/core/hash.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const cli=(...args)=>spawnSync(process.execPath,[path.join(root,'apps/cli/mwb.mjs'),...args],{cwd:root,encoding:'utf8'});
test('copy preserves original manifest and produces a separately identified pack',()=>{
 const original=defaultManifest();
 const before=structuredClone(original);
 const copy=copyWorldAsNew(original,'my-family-arena','My Family Arena');
 assert.deepEqual(original,before);
 assert.equal(copy.revision,before.revision);
 assert.equal(copy.layout.radius,before.layout.radius);
 assert.equal(copy.id,'my-family-arena');
 assert.equal(copy.name,'My Family Arena');
 assert.notEqual(uuidFor(copy.id+'/header'),uuidFor(original.id+'/header'));
 assert.notEqual(compile(copy).planHash,compile(original).planHash);
 assert.throws(()=>copyWorldAsNew(original,original.id,'same'),/distinct/);
 assert.throws(()=>copyWorldAsNew(original,'INVALID ID','other'),/id:/i);
});
test('copy accepts a valid older manifest without changing its revision',async()=>{
 const old=JSON.parse(await fs.readFile(path.join(root,'examples/four-base-war-1.0.2.world.manifest.json'),'utf8'));
 const copy=copyWorldAsNew(old,'family-v2-copy','Family V2 Copy');
 assert.equal(copy.revision,2);
 assert.equal(Object.hasOwn(copy.layout,'starterStorage'),false);
 assert.equal(Object.hasOwn(copy,'encounters'),false);
});
test('CLI world copy uses an independent output, never overwrites it or source',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'mwb-world-copy-'));
 try{
  const src=path.join(directory,'original.json'),out=path.join(directory,'copy.json');
  const original=JSON.stringify(defaultManifest(),null,2)+'\n';
  await fs.writeFile(src,original);
  const first=cli('world','copy',src,'--id','my-new-world','--name','My New World','--out',out);
  assert.equal(first.status,0,first.stderr);
  const copy=JSON.parse(await fs.readFile(out,'utf8'));
  assert.equal(copy.id,'my-new-world');
  assert.deepEqual(await fs.readFile(src,'utf8'),original);
  const already=await fs.readFile(out);
  const second=cli('world','copy',src,'--id','my-second-world','--name','Other Name','--out',out);
  assert.notEqual(second.status,0);
  assert.deepEqual(await fs.readFile(out),already);
  const bad=cli('world','copy',src,'--id','my-third-world','--name','Other','--out',out,'--overwrite');
  assert.notEqual(bad.status,0,'Copy never supports overwrite, even when requested.');
 }finally{await fs.rm(directory,{recursive:true,force:true});}
});
