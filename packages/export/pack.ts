import { compile } from '../core/compiler.js';
import { uuidFor, hashObject } from '../core/hash.js';
import { validateManifest } from '../core/schema.js';
import type { BuildPlan, WorldManifest } from '../core/types.js';
import { zipStore, type ArchiveFiles } from './zip.js';
export interface RuntimeSources { main:string; engine:string; types:string; encounters?:string; waveEngine?:string }
const canonicalText = (value:string) => value.replace(/\r\n?/g, '\n');
export function commandLines(plan:BuildPlan):Record<string,string> {
  const command=(action:string,argument='run')=>`/scriptevent mwb:${plan.id}.${action}${argument?' '+argument:''}`;
  return {
    authorize:'/tag @s add mwb_admin', menu:command('menu','open'),
    build:command('build',plan.planHash.slice(0,12)), resume:command('resume',plan.planHash.slice(0,12)),
    verify:command('verify'), refill:command('refill','CONFIRM'), start:command('start','CONFIRM'),
    stop:command('stop'), resetPlayers:command('reset','CONFIRM'), cancel:command('cancel'), status:command('status'),
    ...(plan.encounters?{warMenu:`/scriptevent mwbwar:${plan.id}.menu open`}:{})
  };
}
export function makePackFiles(input:unknown,runtime:RuntimeSources):{files:ArchiveFiles;plan:BuildPlan} {
  const manifest=validateManifest(input),plan=compile(manifest);
  for(const [name,value] of Object.entries(runtime)) if(typeof value!=='string'||value.length<50) throw new Error(`Runtime source is missing: ${name}`);
  if(plan.encounters&&(!runtime.encounters||!runtime.waveEngine))throw new Error('Encounter runtime source is missing; the siege pack cannot be exported.');
  const headerUuid=uuidFor(`${manifest.id}/header`),version=[1,0,manifest.revision];
  const packManifest={
    format_version:2,
    header:{name:`World Builder · ${manifest.name}`,description:`Four-base arena builder ${plan.planHash.slice(0,12)}. Explicit host action required. Flat test worlds only.`,uuid:headerUuid,version,min_engine_version:[1,21,90]},
    modules:[
      {type:'data',uuid:uuidFor(`${manifest.id}/data`),version},
      {type:'script',language:'javascript',uuid:uuidFor(`${manifest.id}/script`),version,entry:'scripts/main.js'}
    ],
    dependencies:[{module_name:'@minecraft/server',version:'2.6.0'},{module_name:'@minecraft/server-ui',version:'2.0.0'}],
    metadata:{authors:['World Builder'],product_type:'addon'}
  };
  const report={scope:'compiler-and-package-only',liveMinecraftVerified:false,planHash:plan.planHash,manifestHash:plan.manifestHash,packHeaderUuid:headerUuid,packVersion:version,stats:plan.stats,commands:commandLines(plan)};
  const files:ArchiveFiles={
    'manifest.json':JSON.stringify(packManifest,null,2),
    'scripts/main.js':plan.encounters?`import './encounters.js';\n${canonicalText(runtime.main)}`:canonicalText(runtime.main),
    'scripts/runtime/engine.js':canonicalText(runtime.engine).replace(/\n\/\/# sourceMappingURL=.*$/m,''),
    'scripts/core/types.js':canonicalText(runtime.types).replace(/\n\/\/# sourceMappingURL=.*$/m,''),
    'scripts/plan.js':`// Generated data only. Editing this without re-exporting is unsupported.\nexport default ${JSON.stringify(plan)};\n`,
    'world.manifest.json':JSON.stringify(manifest,null,2),
    'build-report.json':JSON.stringify(report,null,2),
    'README.txt':packReadme(manifest,plan)
  };
  if(plan.encounters){
    files['scripts/encounters.js']=canonicalText(runtime.encounters!);
    files['scripts/wave-engine.js']=canonicalText(runtime.waveEngine!);
  }
  return {files,plan};
}
export function exportPack(input:unknown,runtime:RuntimeSources):{bytes:Uint8Array;plan:BuildPlan} {
  const {files,plan}=makePackFiles(input,runtime); return {bytes:zipStore(files),plan};
}
export function packReadme(manifest:WorldManifest,plan:BuildPlan):string {
  const c=commandLines(plan);
  return `${manifest.name} — World Builder 1.0\n\nThis is a behavior pack, not a pre-generated .mcworld.\nTarget: Minecraft Bedrock / Minecraft for Windows, stable Script API 2.6.0+ (TickingAreaManager).\n\n1. Import this .mcpack.\n2. Create a NEW FLAT world, Creative, cheats ON, multiplayer OFF while building.\n3. Activate World Builder in Behavior Packs > My Packs. Do not enable Beta APIs.\n4. Stand on the original flat grass, in the Overworld, not flying.\n5. Run ${c.authorize}\n6. Run ${c.menu}\n7. Choose Build. Read and accept the confirmation. Wait for READY.\n8. Verify, then save/quit and export/copy the world as your clean backup.\n9. Reopen, enable multiplayer, let the tablets join (maximum four players including host).\n10. Open the host menu and Start match. This assigns bases, clears player inventories/armor and refills chests.\n\nStop pauses PvP. Reset players returns them to assigned bases and clears their gear.\nRefill replaces all contents of the four managed chests. It does NOT restore terrain.\nAfter TNT combat, restore your clean world backup for a fresh arena.\nA READY build never regenerates on load. Interrupted builds require explicit Resume.\nNew geometry or a changed build hash requires a fresh flat world.\nIncrement revision in the manifest before importing a changed pack with the same world ID.\n${plan.encounters?`\nWar-zone encounters: ${plan.encounters.mode}. Eight breakable stations; finite hostile husk/pillager waves.\nUse ${c.warMenu} for the separate host menu after starting a normal match.\nSet difficulty Easy/Normal/Hard explicitly. Spawning stays OFF until the host confirms; it pauses on reload.\nTotal world spawn budget: ${plan.encounters.totalCreated}. Stop only removes known plan-owned mobs. Restore a clean world for full rollback.\n`:''}\nPlan SHA-256: ${plan.planHash}\nManifest SHA-256: ${plan.manifestHash}\nStats: ${JSON.stringify(plan.stats)}\n\nCommands:\n${Object.entries(c).map(([k,v])=>`${k}: ${v}`).join('\n')}\n\nThe authoring app has automated tests. This artifact still requires live Windows/Bedrock/tablet acceptance.\nNPCs and cinematic timelines are future extensions, not implemented features.\nNot an official Minecraft product. Not approved by or associated with Mojang or Microsoft.\n`;
}
export function artifactIdentity(input:unknown):string { return hashObject(validateManifest(input)); }
