import fs from 'node:fs/promises';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const local=path.join(root,'node_modules/typescript/lib/tsc.js');
const hasLocal=await fs.stat(local).then(s=>s.isFile()).catch(()=>false);
const result=hasLocal?spawnSync(process.execPath,[local,'-p',path.join(root,'tsconfig.json')],{cwd:root,stdio:'inherit'}):spawnSync(process.platform==='win32'?'tsc.cmd':'tsc',['-p',path.join(root,'tsconfig.json')],{cwd:root,stdio:'inherit',shell:process.platform==='win32'});
if(result.error)throw new Error('TypeScript compiler not available. The shipped app already runs without rebuilding. For source changes, run npm install first.');
if(result.status!==0)process.exit(result.status??1);
// Build-tool regressions require TypeScript; keep the shipped CLI/Node suite dependency-free.
const buildTests=spawnSync(process.execPath,['--test','tests/build/standalone.test.mjs'],{cwd:root,stdio:'inherit'});
if(buildTests.error)throw buildTests.error;
if(buildTests.status!==0)process.exit(buildTests.status??1);
const web=path.join(root,'web');
await fs.mkdir(web,{recursive:true});
// Copy only these fixed project-owned trees. No cleanup or unrelated path traversal.
// apps/web/public is the canonical public-asset source; web/* is generated release output.
await fs.cp(path.join(root,'dist'),path.join(web,'dist'),{recursive:true,force:true});
await fs.cp(path.join(root,'apps/web/public'),web,{recursive:true,force:true});
await fs.mkdir(path.join(web,'runtime'),{recursive:true});
for(const [src,dst] of [['packages/runtime/bedrock-main.js','main.js'],['dist/packages/runtime/engine.js','engine.js'],['dist/packages/core/types.js','types.js'],['packages/runtime/encounters.js','encounters.js'],['packages/runtime/war-wave-engine.js','wave-engine.js']])await fs.copyFile(path.join(root,src),path.join(web,'runtime',dst));
await fs.writeFile(path.join(web,'initial.json'),'{"explicit":false}\n');
console.log('TypeScript compiled; portable web assets and runtime synchronized.');
const {buildStandalone}=await import('./standalone.mjs');await buildStandalone(root);
