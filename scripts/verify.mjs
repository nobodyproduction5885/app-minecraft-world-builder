import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {parseManifest} from '../dist/packages/core/schema.js';
import {compile} from '../dist/packages/core/compiler.js';
import {exportPack,commandLines} from '../dist/packages/export/pack.js';
import {readZipStore} from '../dist/packages/export/zip.js';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const release=process.argv.includes('--release');
if(process.argv.slice(2).some(a=>a!=='--release'))throw new Error('Supported option: --release (requires fresh retained browser evidence and TypeScript).');
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const read=p=>fs.readFile(path.join(root,p));
const text=async p=>(await read(p)).toString('utf8');
const checks=[];
function pass(name){checks.push({name,passed:true});console.log(`PASS ${name}`);}
function run(args){const r=spawnSync(process.execPath,args,{cwd:root,encoding:'utf8',maxBuffer:8*1024*1024});if(r.error)throw r.error;if(r.status!==0)throw new Error(`node ${args.join(' ')} failed:\n${r.stdout}\n${r.stderr}`);return r.stdout;}
try{
  assert(Number(process.versions.node.split('.')[0])>=22,'Node.js 22+ is required.');
  for(const source of ['apps/cli/mwb.mjs','apps/cli/filesystem.mjs','apps/cli/server.mjs','packages/runtime/bedrock-main.js','packages/runtime/encounters.js','packages/runtime/war-wave-engine.js','dist/packages/runtime/engine.js'])run(['--check',source]);
  pass('CLI, runtime adapter and compiled engine JavaScript syntax');
  let typecheck='not run; shipped compiled release is being checked';
  if(release){
    const local=path.join(root,'node_modules/typescript/lib/tsc.js');
    const installed=await fs.stat(local).then(s=>s.isFile()).catch(()=>false);
    const r=installed?spawnSync(process.execPath,[local,'--noEmit','-p','tsconfig.json'],{cwd:root,encoding:'utf8'}):spawnSync(process.platform==='win32'?'tsc.cmd':'tsc',['--noEmit','-p','tsconfig.json'],{cwd:root,encoding:'utf8',shell:process.platform==='win32'});
    if(r.error||r.status!==0)throw new Error(`Release TypeScript check failed: ${r.error?.message??r.stdout+'\n'+r.stderr}`);
    typecheck='passed';pass('Strict TypeScript source typecheck');
  }
  const testFiles=(await fs.readdir(path.join(root,'tests'))).filter(p=>p.endsWith('.test.mjs')).sort().map(p=>`tests/${p}`);
  const tap=run(['--test','--test-reporter=tap',...testFiles]);
  await fs.writeFile(path.join(root,'artifacts',release?'release-node-tests.tap':'local-node-tests.tap'),tap);
  const count=Number(tap.match(/^# tests (\d+)$/m)?.[1]);
  const passed=Number(tap.match(/^# pass (\d+)$/m)?.[1]);
  const failed=Number(tap.match(/^# fail (\d+)$/m)?.[1]);
  assert(count>0&&passed===count&&failed===0,'Not all Node tests passed.');
  pass(`${passed}/${count} Node tests`);
  const manifest=parseManifest(await text('worlds/four-base-war/world.manifest.json'));
  const plan=compile(manifest);
  const runtime={main:await text('packages/runtime/bedrock-main.js'),engine:await text('dist/packages/runtime/engine.js'),types:await text('dist/packages/core/types.js')};
  const regenerated=exportPack(manifest,runtime),pack=await read('artifacts/four-base-war.mcpack');
  assert.deepEqual(pack,Buffer.from(regenerated.bytes),'Bundled pack is stale. Run npm run map.');
  const files=readZipStore(new Uint8Array(pack));assert.equal(Object.keys(files).length,8);
  const embedded=JSON.parse(new TextDecoder().decode(files['build-report.json']));assert.equal(embedded.planHash,plan.planHash);assert.equal(embedded.liveMinecraftVerified,false);
  pass('Bundled MCPACK ZIP integrity and deterministic regeneration');
  for(const [source,target]of [['packages/runtime/bedrock-main.js','web/runtime/main.js'],['dist/packages/runtime/engine.js','web/runtime/engine.js'],['dist/packages/core/types.js','web/runtime/types.js'],['packages/runtime/encounters.js','web/runtime/encounters.js'],['packages/runtime/war-wave-engine.js','web/runtime/wave-engine.js'],['apps/web/public/styles.css','web/styles.css'],['apps/web/public/index.html','web/index.html'],['dist/apps/web/src/main.js','web/dist/apps/web/src/main.js']])assert.deepEqual(await read(source),await read(target),`${target} is stale. Run npm run build.`);
  pass('Module-app assets and runtime are synchronized');
  const standalone=await read('World Builder.html');assert(standalone.length>100000&&standalone.length<4*1024*1024);
  assert(standalone.includes(Buffer.from('window.__MWB_EMBEDDED_RUNTIME__='))&&standalone.includes(Buffer.from('window.__MWB_WORKER_SOURCE__=')));
  pass('Self-contained editor includes real compiler worker and export runtime');
  assert.equal(commandLines(plan).menu,`/scriptevent mwb:${plan.id}.menu open`);
  for(const c of Object.values(commandLines(plan)).filter(c=>c.startsWith('/scriptevent ')))assert.equal(c.split(' ').length,3,'Every script event requires an explicit payload.');
  pass('In-game commands contain project scope and required payloads');
  compile(parseManifest(await text('examples/blueprint.world.manifest.json')));
  const schema=JSON.parse(await text('packages/schema/world.schema.json'));
  assert.equal(schema.additionalProperties,false);assert.equal(schema.properties.actors.maxItems,0);assert.equal(schema.properties.scenes.maxItems,0);
  pass('Bounded blueprint example compiles and authoring schema is present');
  let browser={available:false,current:false,scope:'Not rerun by this command.'};
  try{
    const b=JSON.parse(await text('artifacts/browser-report.json'));
    const exported=await read('artifacts/browser-export.mcpack');
    browser={available:true,current:b.standaloneSha256===sha(standalone)&&b.browserExportSha256===sha(exported)&&pack.equals(exported),passed:b.passed,failed:b.failed,utc:b.utc,method:b.method,scope:'Retained actual browser acceptance; not rerun by this verification command.'};
    if(browser.current&&browser.failed===0)pass(`Retained ${browser.passed}-check browser evidence matches current HTML and pack`);
    else console.warn('PENDING Browser evidence is stale; rerun tests/browser_acceptance.py.');
  }catch(e){console.warn(`PENDING Browser evidence unavailable: ${e.message}`);}
  if(release)assert(browser.current&&browser.failed===0,'Release requires matching actual browser evidence.');
  const fingerprints={};
  for(const p of ['World Builder.html','artifacts/four-base-war.mcpack','worlds/four-base-war/world.manifest.json','packages/runtime/bedrock-main.js','dist/packages/runtime/engine.js','apps/cli/mwb.mjs'])fingerprints[p]=sha(await read(p));
  const packageMeta=JSON.parse(await text('package.json'));
  const report={release:packageMeta.version,utc:new Date().toISOString(),environment:{platform:process.platform,node:process.version,typecheck},nodeTests:{tests:count,passed,failed,skipped:Number(tap.match(/^# skipped (\d+)$/m)?.[1]??0)},checks,browser,planHash:plan.planHash,stats:plan.stats,sha256:fingerprints,liveMinecraftVerified:false,tabletMultiplayerVerified:false,windowsShellVerified:false,nativeTauriBuilt:false,limitations:['Runtime unit tests use a fake adapter, not Minecraft.','Browser HTML was mounted unchanged in Chromium; Windows file associations and file-URL behavior require owner acceptance.','Reset players refills/teleports; it is not terrain rollback.','Tauri wrapper is source only. NPCs and scenes are not implemented.']};
  const destination=path.join(root,'artifacts',release?'release-verification.json':'local-verification.json');
  await fs.writeFile(destination,JSON.stringify(report,null,2)+'\n');
  console.log(`\nVerification report: ${destination}\nMinecraft / tablets / Windows-native acceptance: NOT RUN.`);
}catch(e){console.error(`VERIFICATION FAILED: ${e instanceof Error?e.message:String(e)}`);process.exitCode=1;}
