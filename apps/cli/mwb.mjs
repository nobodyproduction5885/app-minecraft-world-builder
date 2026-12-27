#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {defaultManifest} from '../../dist/packages/core/defaults.js';
import {compile,verifyPlanHash} from '../../dist/packages/core/compiler.js';
import {setField} from '../../dist/packages/core/edit.js';
import {copyWorldAsNew} from '../../dist/packages/core/world-copy.js';
import {uuidFor} from '../../dist/packages/core/hash.js';
import {parseManifest} from '../../dist/packages/core/schema.js';
import {exportPack,makePackFiles,commandLines} from '../../dist/packages/export/pack.js';
import {readZipStore} from '../../dist/packages/export/zip.js';
import {readManifest,atomicWrite,doctor,deployFiles} from './filesystem.mjs';
import {startServer} from './server.mjs';
import {inspectWorldArchive} from './world-inspect.mjs';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const JSON_OUT=process.argv.includes('--json');
const help=`World Builder 1.0 — local, deterministic Minecraft Bedrock authoring

mwb doctor [--json]
mwb ui [world.manifest.json] [--port 3186] [--open]
mwb validate <manifest> [--json]
mwb compile <manifest> --out <plan.json> [--overwrite] [--json]
mwb export <manifest> --out <arena.mcpack> [--overwrite] [--json]
mwb build <manifest> --out <arena.mcpack> [--overwrite] [--json]
mwb preview <manifest> [--out <map.svg>] [--overwrite] [--port 3186]
mwb verify <arena.mcpack|plan.json|manifest.json> [--json]
mwb inspect-world <export.mcworld> [--companion <original.mcpack>] [--json]
mwb commands <manifest> [--json]
mwb deploy <manifest> [--pack-root <development_behavior_packs>] [--confirm|--dry-run] [--json]
mwb world create <id> --out <manifest.json> [--overwrite]
mwb world copy <source.manifest.json> --id <new-id> --name <display-name> --out <new.manifest.json>
mwb set <manifest> <existing.field.path> <JSON-value> [--write]
mwb add <manifest> <fort|tower|wall|bunker|supply-cache|cover|custom-id> --id <id> --x <n> --z <n> [--y 0] [--rotation 0] [--write]
mwb layout <manifest> --radius <48..200> [--write]

Without --write, edit commands print the new manifest without changing a file.
'build' compiles a behavior pack. It does NOT silently run Minecraft or build
inside a saved world. 'commands' prints explicit in-game host commands.
'deploy' is a dry run unless --confirm is given. It never opens world databases.
'preview --out' exports a top-down SVG of actual compiled blocks.
Export and verify are offline artifact checks, not live Minecraft acceptance.
`;
function argsOf(tokens){const positional=[],flags=Object.create(null);for(let i=0;i<tokens.length;i++){const t=tokens[i];if(t.startsWith('--')){const key=t.slice(2);if(!key||Object.hasOwn(flags,key))throw new Error(`Duplicate or empty option: ${t}`);if(['json','overwrite','open','confirm','dry-run','write','help'].includes(key))flags[key]=true;else{if(!tokens[i+1]||tokens[i+1].startsWith('--'))throw new Error(`Missing value for ${t}`);flags[key]=tokens[++i];}}else positional.push(t);}return {positional,flags};}
function allow(flags,names){for(const key of Object.keys(flags))if(![...names,'json','help'].includes(key))throw new Error(`Unsupported option --${key}. Run mwb help.`);}
function arity(pos,min,max=min){if(pos.length<min||pos.length>max)throw new Error('Wrong number of arguments. Run mwb help.');}
function number(value,label,fallback){if(value===undefined){if(fallback!==undefined)return fallback;throw new Error(`Missing ${label}.`);}if(!/^-?\d+$/.test(value))throw new Error(`${label} must be an integer.`);const n=Number(value);if(!Number.isSafeInteger(n))throw new Error(`${label} is out of range.`);return n;}
function output(value){if(typeof value==='string')console.log(value);else console.log(JSON.stringify(value,null,2));}
async function runtime(){return {main:await fs.readFile(path.join(ROOT,'packages/runtime/bedrock-main.js'),'utf8'),engine:await fs.readFile(path.join(ROOT,'dist/packages/runtime/engine.js'),'utf8'),types:await fs.readFile(path.join(ROOT,'dist/packages/core/types.js'),'utf8'),encounters:await fs.readFile(path.join(ROOT,'packages/runtime/encounters.js'),'utf8'),waveEngine:await fs.readFile(path.join(ROOT,'packages/runtime/war-wave-engine.js'),'utf8')};}
async function fileBytes(file,max=16777216){const stat=await fs.stat(file);if(!stat.isFile()||stat.size>max)throw new Error('Input is not a regular file or exceeds its size budget.');return new Uint8Array(await fs.readFile(file));}
async function editResult(file,value,write){const plan=compile(value);if(write){const original=await fs.readFile(file);await atomicWrite(file+'.before-'+Date.now()+'.json',original,false);await atomicWrite(file,JSON.stringify(value,null,2)+'\n',true);output({saved:path.resolve(file),planHash:plan.planHash});}else output(value);}
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
function svgPreview(plan){const top=new Map();for(const chunk of plan.chunks)for(let i=0;i<chunk.cells.length;i+=4){const [x,y,z,p]=chunk.cells.slice(i,i+4),block=plan.palette[p];if(block.id==='minecraft:air')continue;const key=`${x},${z}`,old=top.get(key);if(!old||old.y<y)top.set(key,{x,y,z,id:block.id});}const colors={red_wool:'#e8837e',blue_wool:'#7cb0ee',green_wool:'#85cb93',yellow_wool:'#e6c271',grass_block:'#719265',chest:'#b17b3e',gravel:'#686d64',glowstone:'#e4c679',oak_planks:'#b79662'};let min=-plan.bounds.halfSize,max=plan.bounds.halfSize,span=max-min+1;return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${min} ${min} ${span} ${span}" role="img" aria-label="${escape(plan.name)}"><title>${escape(plan.name)}</title><desc>Compiled top-down voxel preview. North is up. Plan ${plan.planHash}. Grass background is reference terrain, not generated geometry.</desc><rect x="${min}" y="${min}" width="${span}" height="${span}" fill="#26372c"/>${[...top.values()].map(v=>`<rect x="${v.x}" y="${v.z}" width="1.02" height="1.02" fill="${colors[v.id.split(':')[1]]??(v.id.includes('sandstone')?'#c5b98e':'#87918b')}"/>`).join('')}${plan.spawns.map(s=>`<circle cx="${s.position.x}" cy="${s.position.z}" r="2" fill="#fff"/>`).join('')}</svg>`;}
async function main(){
  if(Number(process.versions.node.split('.')[0])<22)throw new Error('Node.js 22 or later is required.');
  const [command='help',...tokens]=process.argv.slice(2);if(command==='help'||command==='--help'){output(help);return;}
  const {positional:p,flags:f}=argsOf(tokens);if(f.help){output(help);return;}
  if(command==='doctor'){arity(p,0);allow(f,[]);output(await doctor());return;}
  if(command==='ui'||command==='preview'){
    allow(f,command==='ui'?['port','open']:['port','open','out','overwrite']);arity(p,command==='ui'?0:1,1);
    const manifest=p[0]?await readManifest(p[0]):null;
    if(command==='preview'&&f.out){const plan=compile(manifest);if(path.extname(f.out).toLowerCase()!=='.svg')throw new Error('A static preview output must end in .svg.');const file=await atomicWrite(f.out,svgPreview(plan),!!f.overwrite);output({file,planHash:plan.planHash,kind:'compiled-top-down-preview'});return;}
    const {server,url}=await startServer(ROOT,{port:number(f.port,'--port',3186),open:!!f.open||command==='preview',manifest});
    output({url,scope:'loopback-only',worldWrites:false,message:'Keep this terminal open while using the editor. Ctrl+C stops it.'});
    for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close(()=>process.exit(0)));return;
  }
  if(command==='world'){
    arity(p,2);
    if(p[0]==='create'){
      allow(f,['out','overwrite']);
      if(!f.out)throw new Error('Use: mwb world create <id> --out <manifest.json>');
      const m=defaultManifest();m.id=p[1];m.name=p[1].split('-').map(w=>w.charAt(0).toUpperCase()+w.slice(1)).join(' ');const plan=compile(m);
      output({file:await atomicWrite(f.out,JSON.stringify(m,null,2)+'\n',!!f.overwrite),planHash:plan.planHash});return;
    }
    if(p[0]==='copy'){
      allow(f,['id','name','out']); // No overwrite option exists for copying a world.
      if(!f.id||!f.name||!f.out||path.extname(f.out).toLowerCase()!=='.json')
        throw new Error('Use: mwb world copy <source> --id <new-id> --name <name> --out <new.manifest.json>');
      const original=await readManifest(p[1]);
      const copied=copyWorldAsNew(original,f.id,f.name);
      const plan=compile(copied);
      const destination=await atomicWrite(f.out,JSON.stringify(copied,null,2)+'\n',false);
      output({file:destination,id:copied.id,name:copied.name,revision:copied.revision,
        packHeaderUuid:uuidFor(copied.id+'/header'),planHash:plan.planHash,sourceUnchanged:true});return;
    }
    throw new Error('Use: mwb world create or mwb world copy.');
  }
  if(['set','add','layout'].includes(command)){
    allow(f,command==='set'?['write']:command==='layout'?['radius','write']:['id','x','y','z','rotation','write']);arity(p,command==='set'?3:command==='add'?2:1);
    const m=await readManifest(p[0]);
    if(command==='set'){let value;try{value=JSON.parse(p[2]);}catch{throw new Error('The field value must be valid JSON (for example 120, true, or "sandstone").');}setField(m,p[1],value);}
    if(command==='layout')m.layout.radius=number(f.radius,'--radius');
    if(command==='add'){if(!f.id)throw new Error('--id is required.');m.placements.push({id:f.id,prefab:p[1],x:number(f.x,'--x'),y:number(f.y,'--y',0),z:number(f.z,'--z'),rotation:number(f.rotation,'--rotation',0)});}
    await editResult(p[0],m,!!f.write);return;
  }
  if(command==='inspect-world'){
    arity(p,1);allow(f,['companion']);
    if(path.extname(p[0]).toLowerCase()!=='.mcworld')
      throw new Error('inspect-world expects an exported .mcworld ZIP archive.');
    if(f.companion&&path.extname(f.companion).toLowerCase()!=='.mcpack')
      throw new Error('An explicitly supplied companion must end in .mcpack.');
    const world=await fileBytes(p[0],64*1024*1024);
    const companion=f.companion?await fileBytes(f.companion):undefined;
    output(inspectWorldArchive(world,companion));
    return;
  }
  if(command==='verify'){
    arity(p,1);allow(f,[]);const bytes=await fileBytes(p[0]);let result;
    if(path.extname(p[0]).toLowerCase()==='.mcpack'){
      const files=readZipStore(bytes),text=new TextDecoder();if(!files['world.manifest.json'])throw new Error('Pack has no world.manifest.json.');
      const manifest=parseManifest(text.decode(files['world.manifest.json']));const expected=exportPack(manifest,await runtime());
      if(bytes.length!==expected.bytes.length||bytes.some((v,i)=>v!==expected.bytes[i]))throw new Error('Artifact does not match deterministic regeneration using this release. It is corrupt, edited, or from another runtime version.');
      result={ok:true,scope:'package-integrity-and-deterministic-regeneration',planHash:expected.plan.planHash,files:Object.keys(files).length,liveMinecraftVerified:false};
    }else{
      const value=JSON.parse(new TextDecoder().decode(bytes));
      if(value.schemaVersion==='1.0'){const plan=compile(value);result={ok:true,scope:'manifest-compilation',planHash:plan.planHash,liveMinecraftVerified:false};}
      else{if(!verifyPlanHash(value))throw new Error('Build-plan hash mismatch.');result={ok:true,scope:'build-plan-self-integrity-only',planHash:value.planHash,liveMinecraftVerified:false,warning:'Self-integrity is not authenticity. Use .mcpack verification for full regeneration.'};}
    }output(result);return;
  }
  if(['validate','compile','export','build','commands','deploy'].includes(command)){
    arity(p,1);allow(f,command==='deploy'?['pack-root','confirm','dry-run']:['compile','export','build'].includes(command)?['out','overwrite']:[]);
    const manifest=await readManifest(p[0]);
    if(command==='validate'){const plan=compile(manifest);output({ok:true,planHash:plan.planHash,stats:plan.stats,warnings:plan.warnings});return;}
    if(command==='commands'){output(commandLines(compile(manifest)));return;}
    if(command==='deploy'){if(f.confirm&&f['dry-run'])throw new Error('Choose --confirm or --dry-run, not both.');const {files,plan}=makePackFiles(manifest,await runtime());output(await deployFiles(files,manifest,plan,{root:f['pack-root'],confirm:!!f.confirm,dryRun:!!f['dry-run']}));return;}
    if(!f.out)throw new Error('--out is required. Nothing was written.');
    if(command==='compile'){if(path.extname(f.out).toLowerCase()!=='.json')throw new Error('Build plan output must end in .json.');const plan=compile(manifest);output({file:await atomicWrite(f.out,JSON.stringify(plan),!!f.overwrite),planHash:plan.planHash,stats:plan.stats});return;}
    if(path.extname(f.out).toLowerCase()!=='.mcpack')throw new Error('Behavior pack output must end in .mcpack.');
    const {bytes,plan}=exportPack(manifest,await runtime());output({file:await atomicWrite(f.out,bytes,!!f.overwrite),planHash:plan.planHash,bytes:bytes.length,stats:plan.stats,liveMinecraftVerified:false});return;
  }
  throw new Error(`Unknown command: ${command}. Run mwb help.`);
}
main().catch(error=>{const result={ok:false,error:error instanceof Error?error.message:String(error),...(error?.diagnostics?{diagnostics:error.diagnostics}:{})};console.error(JSON_OUT?JSON.stringify(result,null,2):`World Builder: ${result.error}`);process.exitCode=1;});
