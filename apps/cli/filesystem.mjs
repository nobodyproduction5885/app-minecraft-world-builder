import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {parseManifest} from '../../dist/packages/core/schema.js';
export async function readManifest(file){const stat=await fs.stat(file);if(!stat.isFile()||stat.size>131072)throw new Error('Manifest must be a file no larger than 128 KiB.');return parseManifest(await fs.readFile(file,'utf8'));}
export async function rejectLinks(target){
  let current=path.resolve(target);const seen=[];
  while(true){seen.push(current);const parent=path.dirname(current);if(parent===current)break;current=parent;}
  for(const item of seen.reverse()){try{const stat=await fs.lstat(item);if(stat.isSymbolicLink())throw new Error(`Symlink/reparse-point traversal is not allowed: ${item}`);}catch(e){if(e.code!=='ENOENT')throw e;}}
}
export async function atomicWrite(file,data,overwrite=false){
  const target=path.resolve(file);await rejectLinks(target);await fs.mkdir(path.dirname(target),{recursive:true});await rejectLinks(target);
  let exists=false;try{const s=await fs.lstat(target);if(!s.isFile())throw new Error('Output target is not a regular file.');exists=true;}catch(e){if(e.code!=='ENOENT')throw e;}
  if(exists&&!overwrite)throw new Error(`Output already exists: ${target}. Use --overwrite explicitly or choose another filename.`);
  const temporary=path.join(path.dirname(target),`.mwb-write-${crypto.randomBytes(8).toString('hex')}.tmp`);
  let handle;
  try{handle=await fs.open(temporary,'wx',0o600);await handle.writeFile(data);await handle.sync();await handle.close();handle=undefined;
    // No target deletion fallback: a failed replacement leaves the original intact.
    if(!overwrite){await fs.link(temporary,target);await fs.unlink(temporary);}else await fs.rename(temporary,target);
  }catch(e){if(handle)await handle.close().catch(()=>{});await fs.unlink(temporary).catch(()=>{});throw e;}
  return target;
}
export function packRoots(env=process.env){
  const candidates=[];
  if(env.APPDATA)candidates.push(path.join(env.APPDATA,'Minecraft Bedrock','users','shared','games','com.mojang','development_behavior_packs'));
  if(env.LOCALAPPDATA)candidates.push(path.join(env.LOCALAPPDATA,'Packages','Microsoft.MinecraftUWP_8wekyb3d8bbwe','LocalState','games','com.mojang','development_behavior_packs'));
  return candidates;
}
export async function doctor(){
  const candidates=await Promise.all(packRoots().map(async p=>({path:p,exists:await fs.stat(p).then(s=>s.isDirectory()).catch(()=>false)})));
  return {node:process.version,nodeSupported:Number(process.versions.node.split('.')[0])>=22,platform:process.platform,portableUI:'available with a local browser',minecraftVersion:'Not detected. Confirm the installed version in Minecraft.',developmentPackRoots:candidates,nativeShell:'Source included. Windows executable has not been built or tested here.',worldDatabaseAccess:false};
}
export async function deployFiles(files,manifest,plan,{root,confirm=false,dryRun=false}={}){
  if(!root){const available=[];for(const candidate of packRoots())if(await fs.stat(candidate).then(s=>s.isDirectory()).catch(()=>false))available.push(candidate);if(available.length!==1)throw new Error(available.length?'Multiple Minecraft installations found. Use --pack-root with the intended development_behavior_packs directory.':'No Minecraft development pack folder detected. Launch Minecraft once, or import the .mcpack. Do not guess a machine-specific path.');root=available[0];}
  root=path.resolve(root);await rejectLinks(root);
  if(path.basename(root).toLowerCase()!=='development_behavior_packs'||!(await fs.stat(root)).isDirectory())throw new Error('--pack-root must name an existing development_behavior_packs directory.');
  const destination=path.join(root,`mwb_${manifest.id}`),markerName='mwb-managed.json';
  await rejectLinks(destination);
  let existing=false;
  try{
    const stat=await fs.lstat(destination);existing=true;if(!stat.isDirectory())throw new Error('The target pack path is not a directory.');
    await rejectLinks(path.join(destination,markerName));
    if((await fs.stat(path.join(destination,markerName))).size>8192)throw new Error('Managed marker exceeds its size budget.');
    const marker=JSON.parse(await fs.readFile(path.join(destination,markerName),'utf8'));
    if(marker.kind!=='mwb.managed.behavior-pack'||marker.worldId!==manifest.id)throw new Error('The target folder is not owned by this world builder.');
    // Refuse nested symlinks, even though replacement uses a rename rather than traversal.
    const stack=[destination];let checked=0;
    while(stack.length){const dir=stack.pop();for(const entry of await fs.readdir(dir,{withFileTypes:true})){if(++checked>256)throw new Error('Managed folder entry budget exceeded.');const full=path.join(dir,entry.name);const s=await fs.lstat(full);if(s.isSymbolicLink())throw new Error('Managed pack contains a symbolic link.');if(s.isDirectory())stack.push(full);}}
  }catch(e){if(e.code==='ENOENT'&&!existing){}else throw new Error(`Deployment refused: ${e.message}`);}
  if(dryRun||!confirm)return {mode:'dry-run',destination,willReplaceManagedPack:existing,writesPerformed:false,planHash:plan.planHash,next:'Add --confirm to perform this scoped deployment. Close Minecraft before deploying.'};
  const suffix=`${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const stage=path.join(root,`.mwb-stage-${manifest.id}-${suffix}`),backup=existing?path.join(root,`.mwb-backup-${manifest.id}-${suffix}`):null;
  await fs.mkdir(stage,{recursive:false});
  try{
    for(const [name,content]of Object.entries(files)){
      if(name.split('/').some(p=>p==='..'||!p)||path.isAbsolute(name))throw new Error('Unsafe generated path.');
      await atomicWrite(path.join(stage,...name.split('/')),content,false);
    }
    await atomicWrite(path.join(stage,markerName),JSON.stringify({kind:'mwb.managed.behavior-pack',worldId:manifest.id,planHash:plan.planHash,version:1},null,2),false);
    if(existing){await fs.rename(destination,backup);try{await fs.rename(path.join(backup,'manifest.json'),path.join(backup,'manifest.json.disabled'));}catch(e){await fs.rename(backup,destination);throw e;}}
    try{await fs.rename(stage,destination);}catch(e){if(backup){await fs.rename(path.join(backup,'manifest.json.disabled'),path.join(backup,'manifest.json'));await fs.rename(backup,destination).catch(restoreError=>{throw new Error(`Deployment and restoration failed. Preserved backup: ${backup}. ${restoreError.message}`);});}throw e;}
    return {mode:'deployed',destination,backup,backupManifestDisabled:!!backup,writesPerformed:true,planHash:plan.planHash,worldsModified:false};
  }catch(e){throw new Error(`${e.message}\nStaging files, if present, are preserved for inspection at ${stage}. No recursive cleanup was attempted.`);}
}
