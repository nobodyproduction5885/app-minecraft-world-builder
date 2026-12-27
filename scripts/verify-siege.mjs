import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {compile} from '../dist/packages/core/compiler.js';
import {exportPack} from '../dist/packages/export/pack.js';
import {readZipStore} from '../dist/packages/export/zip.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const read=async file=>fs.readFile(path.join(root,file));
const text=async file=>(await read(file)).toString('utf8');
const digest=x=>crypto.createHash('sha256').update(x).digest('hex');
try {
  const old=JSON.parse(await text('worlds/four-base-war/world.manifest.json'));
  const siege=JSON.parse(await text('worlds/four-base-war-siege/world.manifest.json'));
  assert.equal(compile(old).planHash,'ed2f88bafeda3ba1a0467e6da0d91d6344b3df8e81f86ca8b5c216a7ef874199');
  const runtime={main:await text('packages/runtime/bedrock-main.js'),
    engine:await text('dist/packages/runtime/engine.js'),types:await text('dist/packages/core/types.js'),
    encounters:await text('packages/runtime/encounters.js'),
    waveEngine:await text('packages/runtime/war-wave-engine.js')};
  const oldPack=await read('artifacts/four-base-war.mcpack');
  assert.equal(oldPack.length,765182);assert.equal(digest(oldPack),'a55eb3064f835666c1f11c270a7e65b9bdc94aaaebc44167cf52e1a6d2c78449');
  assert.deepEqual(oldPack,Buffer.from(exportPack(old,runtime).bytes),'Default pack changed.');
  const wanted=exportPack(siege,runtime);
  const actual=await read('artifacts/four-base-war-siege.mcpack');
  assert.deepEqual(actual,Buffer.from(wanted.bytes),'Siege pack differs from deterministic regeneration. Run npm run map:siege.');
  const files=readZipStore(new Uint8Array(actual));
  assert.equal(Object.keys(files).length,10);
  assert(wanted.plan.encounters?.stations.length===8);
  assert.equal(wanted.plan.encounters.totalCreated,48);
  console.log(JSON.stringify({ok:true,scope:'offline binary integrity only',basePlanHash:compile(old).planHash,
    siegePlanHash:wanted.plan.planHash,siegeBytes:actual.length,siegeSha256:digest(actual),
    stations:8,liveMinecraftVerified:false},null,2));
}catch(e){console.error('SIEGE VERIFICATION FAILED: '+String(e));process.exitCode=1;}
