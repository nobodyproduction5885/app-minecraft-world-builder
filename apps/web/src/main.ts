import { defaultManifest } from '../../../packages/core/defaults.js';
import {compile} from '../../../packages/core/compiler.js';
import { parseManifest } from '../../../packages/core/schema.js';
import { prefabGeometry,rotate } from '../../../packages/core/geometry.js';
import type { BuildPlan,Rotation,WorldManifest } from '../../../packages/core/types.js';
import { messageOf } from '../../../packages/core/types.js';
import { exportPack,commandLines } from '../../../packages/export/pack.js';
import { Viewport } from './viewport.js';
import {createCompilerWorker,disposeWorkerSource} from './worker-factory.js';
import { ManifestStore,setField } from './state.js';
import { renderLibrary,renderInspector,renderDock,type LibraryTab,type DockTab } from './panels.js';
import { esc,icon } from './icons.js';
import { copyText,saveFile,saveText,loadRuntime } from './io.js';
import {openNativeManifest} from './native-bridge.js';
import {copyWorldAsNew} from '../../../packages/core/world-copy.js';
import {uuidFor} from '../../../packages/core/hash.js';

const $=<T extends HTMLElement=HTMLElement>(id:string):T=>{const e=document.getElementById(id);if(!e)throw new Error(`Missing UI element ${id}`);return e as T;};
const STORAGE='mwb:manifest:v1';
let initial=defaultManifest(),startupMessage='';
try {const saved=localStorage.getItem(STORAGE);if(saved){try{initial=parseManifest(saved);}catch{startupMessage='An invalid saved browser draft was ignored. Your project files were not changed.';}}}catch{startupMessage='Draft storage is unavailable. Use Save project to download your JSON file.';}
try{if(!window.__MWB_EMBEDDED_RUNTIME__){const response=await fetch(new URL('initial.json',document.baseURI));if(response.ok){const data=await response.json() as {explicit?:boolean;manifest?:unknown};if(data.explicit&&data.manifest)initial=parseManifest(JSON.stringify(data.manifest));}}}catch{/* Static/native mode has a valid built-in default. */}
const store=new ManifestStore(initial);
let libraryTab:LibraryTab='world',dockTab:DockTab='safety',inspectorTab:'inspect'|'code'='inspect';
type CopyIntent='copy'|'light'|'siege';
let copyIntent:CopyIntent='copy';
let selected='',plan:BuildPlan|null=null,pending=true,error='',previewHash='',draftDirty=false;
let worker:Worker|null=null,compileId=0,compileTimer=0,workerTimeout=0,toastTimer=0;
let grid=true,topView=false,exportBusy=false;

$('app').innerHTML=`
<header class="topbar"><div class="brand"><img src="${window.__MWB_ICON__??'./mark.svg'}" alt=""><div><strong>World Builder</strong><small>Build together. Play together.</small></div></div><div class="titlebar"><span id="project-title">Four Base War</span><span class="bedrock-tag">BEDROCK</span></div><div class="top-actions"><button class="ghost help-wide" data-action="help">${icon('help')} Minecraft steps</button><button id="export-button" class="primary" data-action="export" disabled title="Download a .mcpack to import into a new Minecraft Bedrock world">${icon('download')} Export for Minecraft</button></div></header>
<nav class="toolbar" aria-label="Project tools"><button class="ghost" data-action="new">${icon('plus')} New</button><button class="ghost" data-action="open">${icon('folder')} Open</button><button class="ghost" data-action="save" title="Download the current .json project; this is not a Minecraft world">${icon('save')} Save project</button><span class="divider"></span><button class="ghost icon-button" id="undo-button" data-action="undo" aria-label="Undo" title="Undo (Ctrl+Z)">${icon('undo')}</button><button class="ghost icon-button" id="redo-button" data-action="redo" aria-label="Redo" title="Redo (Ctrl+Shift+Z)">${icon('redo')}</button><span class="divider"></span><button class="ghost" data-action="toggle-code" title="Edit advanced manifest JSON">${icon('code')} JSON</button><span class="filename mono" id="filename"></span><span class="autosave" id="autosave"><i class="dot"></i> Draft saved locally</span></nav>
<nav class="compact-guide" aria-label="Get started"><p>1 Customize → 2 Preview → 3 Export</p><div class="quick-actions"><button data-action="open-build-palette">Add a building</button><button data-action="help">Minecraft steps</button></div></nav>
<main class="workspace"><aside class="library" aria-label="Building palette"><div class="library-head"><h2>World palette</h2></div><div class="tabs" role="tablist" aria-label="Palette sections"><button role="tab" data-library="world" aria-selected="true">World</button><button role="tab" data-library="build" aria-selected="false">Build</button><button role="tab" data-library="gear" aria-selected="false">Gear</button></div><div class="library-body" id="library-body"></div></aside>
<section class="stage" aria-label="Interactive world preview"><canvas id="viewport" aria-label="3D world preview; drag to orbit, right-drag to pan, scroll to zoom" tabindex="0"></canvas><div class="stage-overlay" id="stage-overlay"></div><div class="stage-top"><div class="stage-heading">Four bases. One battlefield.<small>Shared build plan · relative block coordinates</small></div><div class="view-switch"><button id="view-3d" data-action="view-3d" class="active">3D</button><button id="view-top" data-action="view-top">Top</button><button data-action="fit" title="Fit entire map" aria-label="Fit entire map">${icon('focus')}</button><button data-action="grid" title="Toggle chunk grid" aria-label="Toggle chunk grid">${icon('grid')}</button><button data-action="snapshot" title="Save a viewport image" aria-label="Save viewport image">${icon('camera')}</button></div></div><div class="axis-corner"><strong>Y ↑</strong><br>X / Z ground plane</div><div class="stage-bottom"><span>Drag to orbit · Right-drag to pan · Scroll to zoom</span><span class="renderer" id="renderer-name">Preparing viewport</span></div><div id="busy-shade" class="busy-shade"><span>Validating & compiling…</span></div></section>
<aside class="inspector" id="inspector" aria-label="Inspector and manifest"><div class="inspector-head"><h2>Details</h2><button class="ghost icon-button" data-action="close-inspector" aria-label="Close inspector">${icon('close')}</button></div><div class="tabs" role="tablist" aria-label="Inspector mode"><button role="tab" data-inspector="inspect" aria-selected="true">Selection</button><button role="tab" data-inspector="code" aria-selected="false">Advanced JSON</button></div><div class="inspector-content" id="inspector-content"></div><div class="code-panel" id="code-panel" hidden><div class="code-caption"><strong>world.manifest.json</strong><br>Buttons edit this data. Apply code to update the same world.</div><textarea id="code-editor" class="code-editor" spellcheck="false" autocapitalize="off" aria-label="World manifest JSON"></textarea><div class="code-state" id="code-state">In sync with the visual editor</div><div class="code-actions"><button id="apply-code" class="primary" data-action="apply-code" disabled>Apply code</button><button data-action="discard-code">Reset draft</button></div></div></aside>
<section class="dock" aria-label="Build information"><div class="dock-top"><div class="tabs" role="tablist" aria-label="Build details"><button role="tab" data-dock="safety" aria-selected="true">Safety checks</button><button role="tab" data-dock="loadout" aria-selected="false">Loadout</button><button role="tab" data-dock="cli" aria-selected="false">CLI</button><button role="tab" data-dock="guide" aria-selected="false">In Minecraft</button></div><span class="build-hash" id="build-hash">—</span></div><div class="dock-content" id="dock-content"></div></section></main>
<footer class="statusbar"><span id="status-pill" class="status-pill pending"><i class="dot"></i><span id="status-text">Compiling</span></span><span>Blocks <strong id="stat-blocks">—</strong></span><span>Chests <strong id="stat-chests">—</strong></span><span class="chunk-stat">Chunks <strong id="stat-chunks">—</strong></span><span class="right">Local files · no cloud · no background generation</span></footer>
<input type="file" id="open-file" accept="application/json,.json" hidden><div class="toast" id="toast" role="status" hidden></div><dialog id="dialog" class="dialog"><header><h2 id="dialog-title"></h2><button class="ghost icon-button" data-action="close-dialog" aria-label="Close dialog">${icon('close')}</button></header><div class="dialog-body" id="dialog-body"></div><footer><button data-action="close-dialog">Close</button></footer></dialog>`;

function toast(message:string,bad=false):void{const box=$('toast');box.textContent=message;box.classList.toggle('error',bad);box.hidden=false;clearTimeout(toastTimer);toastTimer=window.setTimeout(()=>{box.hidden=true;},bad?9000:4500);}
function exportReady():boolean{return !pending&&!error&&!draftDirty&&!exportBusy&&!!plan&&plan.planHash===previewHash;}
const viewport=new Viewport($<HTMLCanvasElement>('viewport'),$('stage-overlay'),{
  select:id=>{selected=id;inspectorTab='inspect';$('inspector').classList.add('mobile-open');renderFields();viewport.select(id);},
  rendered:hash=>{if(hash!==previewHash){previewHash=hash;renderStatus();} $('renderer-name').textContent=viewport.rendererName;},
  error:message=>{error=message;previewHash='';renderStatus();renderDetails();toast(message,true);}
});
function renderStatus():void{
  $<HTMLButtonElement>('export-button').disabled=!exportReady();
  $<HTMLButtonElement>('undo-button').disabled=!store.canUndo;
  $<HTMLButtonElement>('redo-button').disabled=!store.canRedo;
  $('status-pill').className=`status-pill ${error?'invalid':pending||draftDirty?'pending':''}`;
  $('status-text').textContent=error?'Build blocked':draftDirty?'Unapplied code':pending?'Compiling':previewHash===plan?.planHash?'Preview ready':'Rendering';
  $('busy-shade').hidden=!pending;
  $('stat-blocks').textContent=plan?.stats.solidBlocks.toLocaleString()??'—';$('stat-chests').textContent=String(plan?.stats.containers??'—');$('stat-chunks').textContent=String(plan?.stats.chunks??'—');
  $('build-hash').textContent=plan?.planHash.slice(0,12)??'—';
  $('code-state').textContent=draftDirty?'Unapplied JSON draft · export blocked':'In sync with the visual editor';
  $<HTMLButtonElement>('apply-code').disabled=!draftDirty;
}
function renderDetails():void{$('dock-content').innerHTML=renderDock(dockTab,store.manifest,plan,error);}
function renderFields():void{
  const m=store.manifest;
  $('project-title').textContent=m.name;document.title=`World Builder · ${m.name}`;$('filename').textContent=`${m.id}/world.manifest.json`;
  $('library-body').innerHTML=renderLibrary(libraryTab,m,plan,selected);
  $('inspector-content').innerHTML=renderInspector(m,plan,selected);
  $('inspector-content').hidden=inspectorTab!=='inspect';$('code-panel').hidden=inspectorTab!=='code';
  document.querySelectorAll<HTMLElement>('[data-library]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.library===libraryTab)));
  document.querySelectorAll<HTMLElement>('[data-inspector]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.inspector===inspectorTab)));
  document.querySelectorAll<HTMLElement>('[data-dock]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.dock===dockTab)));
  if(!draftDirty)$<HTMLTextAreaElement>('code-editor').value=JSON.stringify(m,null,2);
  renderStatus();renderDetails();
}
function changed():void{
  try{localStorage.setItem(STORAGE,JSON.stringify(store.manifest));$('autosave').innerHTML='<i class="dot"></i> Draft saved locally';}catch{$('autosave').textContent='Draft storage unavailable · Save project';}
  renderFields();queueCompile();
}
function queueCompile():void{
  pending=true;error='';previewHash='';renderStatus();renderDetails();clearTimeout(compileTimer);clearTimeout(workerTimeout);worker?.terminate();worker=null;
  const id=++compileId;
  compileTimer=window.setTimeout(()=>{
    try{worker=createCompilerWorker();}catch(e){pending=false;error=`Compiler worker could not start: ${messageOf(e)}`;renderStatus();renderDetails();return;}
    workerTimeout=window.setTimeout(()=>{worker?.terminate();worker=null;if(id===compileId){pending=false;error='Compiler time budget exceeded (8 seconds). Reduce repeats or world size.';renderStatus();renderDetails();}},8000);
    worker.onmessage=(event:MessageEvent)=>{
      if(id!==compileId)return;clearTimeout(workerTimeout);worker?.terminate();worker=null;
      const data=event.data as {plan?:BuildPlan;error?:string};pending=false;
      if(data.error||!data.plan){error=data.error??'Compiler returned no plan.';renderStatus();renderDetails();return;}
      plan=data.plan;error='';
      try{viewport.setPlan(plan);viewport.select(selected);renderFields();}catch(e){error=messageOf(e);renderStatus();renderDetails();}
    };
    worker.onerror=event=>{clearTimeout(workerTimeout);worker?.terminate();worker=null;if(id===compileId){pending=false;error=`Compiler could not start: ${event.message}. Open the complete World Builder.html file or use the packaged local server.`;renderStatus();renderDetails();}};
    worker.postMessage({id,manifest:store.manifest});
  },120);
}
function discardDraft():void{draftDirty=false;$<HTMLTextAreaElement>('code-editor').value=JSON.stringify(store.manifest,null,2);renderStatus();}
function permitEdit():boolean{if(!draftDirty)return true;if(!window.confirm('Discard unapplied JSON edits before changing the visual world?'))return false;discardDraft();return true;}
function edit(fn:(m:WorldManifest)=>void):void{if(!permitEdit())return;try{store.edit(fn);changed();}catch(e){toast(messageOf(e),true);renderFields();}}
function selectedIndex():number{return store.manifest.placements.findIndex(p=>p.id===selected||selected.startsWith(p.id+'.'));}
function nextId(prefab:string):string{const ids=new Set(['north','east','south','west','center','cover-1','cover-2','cover-3','cover-4',...store.manifest.placements.map(p=>p.id),...(plan?.instances??[]).map(p=>p.id)]);let n=1;while(ids.has(`${prefab}-${n}`)&&n<1000)n++;if(n===1000)throw new Error('Placement ID budget exceeded.');return `${prefab}-${n}`;}
function freePosition(prefab:string,rotation:Rotation=0):{x:number;z:number}{
  const m=store.manifest,g=prefabGeometry(prefab,m.layout.theme),a0=rotate(g.min,rotation),b0=rotate(g.max,rotation);
  g.min={x:Math.min(a0.x,b0.x),y:g.min.y,z:Math.min(a0.z,b0.z)};g.max={x:Math.max(a0.x,b0.x),y:g.max.y,z:Math.max(a0.z,b0.z)};
  for(let z=40;z<=m.bounds.halfSize;z+=40)for(let x=40;x<=m.bounds.halfSize;x+=40)for(const [sx,sz]of[[1,1],[-1,1],[1,-1],[-1,-1]]){
    const xx=x*sx!,zz=z*sz!,a={x:xx+g.min.x,z:zz+g.min.z},b={x:xx+g.max.x,z:zz+g.max.z};
    if(Math.max(Math.abs(a.x),Math.abs(a.z),Math.abs(b.x),Math.abs(b.z))>m.bounds.halfSize)continue;
    if(!(plan?.instances??[]).some(i=>a.x<=i.max.x&&b.x>=i.min.x&&a.z<=i.max.z&&b.z>=i.min.z))return{x:xx,z:zz};
  }
  throw new Error('No free preset slot fits. Move existing objects or enlarge the boundary within the hard limit.');
}
function add(prefab:string):void{
  if(pending||error){toast('Wait for a valid preview before adding another object.',true);return;}
  if(!permitEdit())return;
  try{const position=freePosition(prefab),id=nextId(prefab);store.edit(m=>m.placements.push({id,prefab,...position,y:0,rotation:0}));selected=id;inspectorTab='inspect';$('inspector').classList.add('mobile-open');changed();}catch(e){toast(messageOf(e),true);}
}
function openDialog(title:string,body:string):void{$('dialog-title').textContent=title;$('dialog-body').innerHTML=body;const dialog=$<HTMLDialogElement>('dialog');if(!dialog.open)dialog.showModal();}
function help():void{
  const commands=plan?commandLines(plan):null;
  openDialog('Your first family match',`
    <div class="guide-step"><span class="step">1</span><div><h3>Export your map</h3><p>Choose Export for Minecraft to download a .mcpack file, then open it with Minecraft for Windows. This exports a pack, not a prebuilt world.</p></div></div>
    <div class="guide-step"><span class="step">2</span><div><h3>Create a separate, flat test world</h3><p>Choose Creative, Flat, cheats ON. Activate World Builder in Behavior Packs → My Packs. Leave Beta APIs off. Turn multiplayer OFF until generation finishes. Do not use an existing family world.</p></div></div>
    <div class="guide-step"><span class="step">3</span><div><h3>Authorize yourself, then open the host menu</h3><p>Stand on the original grass, not flying. Run these two chat commands as the world operator:</p><pre class="command">${esc(commands?.authorize??'/tag @s add mwb_admin')}
${esc(commands?.menu??'The menu command appears after a valid compile.')}</pre><button data-action="copy-menu" class="ghost" style="font-size:11px">${icon('copy')} Copy commands</button></div></div>
    <div class="guide-step"><span class="step">4</span><div><h3>Build, verify, and preserve the clean world</h3><p>Choose Build arena and read the confirmation. The job loads small areas, checks for conflicts, builds, fills chests, and verifies. Require READY. Do not close Minecraft mid-build. Then save/quit and export or copy the world as your pristine backup.</p></div></div>
    <div class="guide-step"><span class="step">5</span><div><h3>Join and start</h3><p>Reopen the world, enable multiplayer, and let the tablets join. The host menu's Start match supports 1–4 players including you. It clears inventories and worn gear, refills chests, assigns bases, and starts a 10-second countdown. Gear is in each keep's chest.</p></div></div>
    <div class="notice"><strong>Reset players is not terrain rollback.</strong> It clears gear, refills chests, and returns players to bases. To undo TNT damage or player construction, restore your clean world backup. Reopening the world never rebuilds the arena.</div>
    ${plan?.encounters? `<div class="notice"><strong>War-zone test worlds only:</strong> Build and verify this revision-4 map in a separate Flat world. Start the match and set a non-Peaceful difficulty before using the separate host war menu: <code>${esc(commands?.warMenu??'')}</code>. Mob waves start only after you confirm them. This mode still requires real Minecraft acceptance.</div>` : ''}
    <p class="footer-note">The editor is local and offline-capable. CLI commands compile, package, and deploy files; they do not remotely control Minecraft. Installed-game and tablet acceptance must be performed on your devices.</p>`);
}
async function doExport():Promise<void>{
  if(!exportReady()||!plan){toast('Apply your code and obtain a valid rendered preview before exporting.',true);return;}
  const snapshot=store.manifest,expectedHash=plan.planHash;
  exportBusy=true;renderStatus();
  try{
    const runtime=await loadRuntime();
    if(pending||draftDirty||plan?.planHash!==expectedHash)throw new Error('The world changed while export was preparing. Review the new preview and export again.');
    const result=exportPack(snapshot,runtime);
    if(result.plan.planHash!==expectedHash)throw new Error('Export/preview identity mismatch. Export refused.');
    if(!await saveFile(`${snapshot.id}.mcpack`,result.bytes))return;
    openDialog('Bedrock pack exported',`<div class="notice success">${esc(snapshot.id)}.mcpack · ${(result.bytes.length/1048576).toFixed(2)} MiB<br>The pack matches preview <span class="mono">${expectedHash.slice(0,12)}</span>.</div><div class="export-summary"><div><span class="stat-number">${result.plan.stats.solidBlocks.toLocaleString()}</span><small>placed blocks</small></div><div><span class="stat-number">4</span><small>starting bases</small></div><div><span class="stat-number">${result.plan.stats.inventorySlots}/${result.plan.containers[0]?.capacity??27}</span><small>slots per starter chest</small></div></div><p>Open the pack with Minecraft, activate it in a new Flat Creative world, and use the host menu. Generation is an explicit in-game step; this file is not a pre-generated .mcworld.</p><pre class="command">${esc(commandLines(result.plan).authorize)}
${esc(commandLines(result.plan).menu)}${commandLines(result.plan).warMenu?'\n'+esc(commandLines(result.plan).warMenu!):''}</pre><div class="row-end"><button data-action="copy-menu">${icon('copy')} Copy commands</button><button data-action="help" class="primary">Minecraft steps ${icon('arrow')}</button></div><p class="footer-note">For a changed pack with the same ID, increase the manifest revision before reimporting. Restore a fresh flat world for a changed plan hash.</p>`);
  }catch(e){toast(messageOf(e),true);}finally{exportBusy=false;renderStatus();}
}
function openCopyWorldDialog(intent:CopyIntent='copy'):void{
  if(draftDirty||pending||error||exportBusy||!plan)throw new Error('Finish the preview/export and apply any JSON draft before saving a separate project.');
  copyIntent=intent;
  const source=store.manifest;
  const suffix=intent==='copy'?'copy':intent;
  const proposal=source.id.slice(0,39-suffix.length).replace(/-+$/,'')+'-'+suffix;
  const proposedName=(source.name+(intent==='copy'?' Copy':intent==='siege'?' Siege':' Light')).slice(0,64);
  const isWar=intent!=='copy';
  const title=isWar?'Create a war-zone copy':'Save a copy';
  const detail=isWar?
    `Make a separate revision-${Math.max(4,source.revision)} ${intent==='siege'?'Siege':'Light'} project with bounded enemy waves. The current map and pack are unchanged. This option needs a fresh Flat Creative world and separate Minecraft testing.`:
    'Download a separate JSON project. This is not a Minecraft world; the current project and its pack are unchanged.';
  openDialog(title,`<p>${esc(detail)}</p>
    <div class="field"><label for="new-world-id">New project ID</label><input id="new-world-id" type="text" maxlength="40" value="${esc(proposal)}" autocomplete="off"><div class="field-help">Used to create a different Minecraft pack identity. Must differ from ${esc(source.id)}.</div></div>
    <div class="field"><label for="new-world-name">Project name</label><input id="new-world-name" type="text" maxlength="64" value="${esc(proposedName)}" autocomplete="off"></div>
    <p class="field-help">${isWar?'The copied project will use revision 4 or newer. Enemy waves remain off until a host enables them in Minecraft.':'The current revision and settings will be preserved.'} Save your original project separately if you want a permanent file copy of your unsaved browser draft.</p>
    <div class="row-end"><button data-action="save-as-confirm" class="primary">Save separate JSON project</button></div>`);
}
async function confirmCopyWorld():Promise<void>{
  if(draftDirty||pending||error||exportBusy||!plan)throw new Error('The current project must be valid and preview-ready, with no export in progress, before copying.');
  const old=store.manifest,intent=copyIntent;
  const id=$<HTMLInputElement>('new-world-id').value.trim();
  const name=$<HTMLInputElement>('new-world-name').value.trim();
  const next=copyWorldAsNew(old,id,name);
  if(intent!=='copy'){
    next.revision=Math.max(4,next.revision);
    next.encounters={mode:intent};
  }
  compileCheck(next);
  if(!await saveText(`${next.id}.world.manifest.json`,JSON.stringify(next,null,2)+'\n'))return;
  // Native cancellation/errors leave the selected project unchanged; the browser requests a download.
  store.replace(next);selected='';draftDirty=false;copyIntent='copy';
  $<HTMLDialogElement>('dialog').close();
  changed();
  const header=uuidFor(next.id+'/header');
  toast(`${intent==='copy'?'Separate project':'War-zone project'} saved/download requested. Pack identity: ${header}. Original project file unchanged.`);
}
function compileCheck(value:WorldManifest):void{
  // Match the CLI's full geometry checks rather than relying on JSON-shape validation only.
  // The worker will independently recompile after the new draft is selected.
  compile(value);
}
async function importText(text:string):Promise<void>{
  try{const manifest=parseManifest(text);if(!permitEdit())return;store.replace(manifest);selected='';draftDirty=false;changed();toast('Manifest opened. The same compiler is rebuilding the preview.');}catch(e){toast(messageOf(e),true);}
}
async function chooseFile():Promise<void>{
  const text=await openNativeManifest();
  if(text===undefined){$<HTMLInputElement>('open-file').click();return;}
  if(text!==null)await importText(text); // null is a user-cancelled native dialog.
}
async function action(name:string):Promise<void>{
  switch(name){
    case 'new':if(permitEdit()&&window.confirm('Start a new four-base world? Your current project is in browser draft storage; use Save project to download a separate JSON copy.')){store.replace(defaultManifest());selected='';changed();}break;
    case 'open':await chooseFile();break;
    case 'save-as':openCopyWorldDialog();break;
    case 'open-build-palette':libraryTab='build';renderFields();break;
    case 'save-as-confirm':await confirmCopyWorld();break;
    case 'save':if(draftDirty)throw new Error('Apply or reset your JSON draft before saving.');if(!await saveText(`${store.manifest.id}.world.manifest.json`,JSON.stringify(store.manifest,null,2)+'\n'))return;toast('Project save requested. Your JSON project is separate from your Minecraft world.');break;
    case 'undo':if(permitEdit()){store.undo();changed();}break;
    case 'redo':if(permitEdit()){store.redo();changed();}break;
    case 'toggle-code':inspectorTab='code';$('inspector').classList.add('mobile-open');renderFields();break;
    case 'close-inspector':$('inspector').classList.remove('mobile-open');break;
    case 'apply-code':{const value=parseManifest($<HTMLTextAreaElement>('code-editor').value);store.replace(value);draftDirty=false;selected='';changed();break;}
    case 'discard-code':discardDraft();break;
    case 'view-3d':topView=false;viewport.view(false);$('view-3d').classList.add('active');$('view-top').classList.remove('active');break;
    case 'view-top':topView=true;viewport.view(true);$('view-top').classList.add('active');$('view-3d').classList.remove('active');break;
    case 'fit':viewport.fit();if(topView)viewport.view(true);break;
    case 'grid':grid=!grid;viewport.grid(grid);break;
    case 'focus':viewport.focus(selected);break;
    case 'snapshot':{if(!plan)throw new Error('Create a preview first.');const data=viewport.screenshot().split(',')[1]!;const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));await saveFile(`${store.manifest.id}-preview.png`,bytes,'image/png');break;}
    case 'rotate':{const i=selectedIndex();if(i>=0)edit(m=>{m.placements[i]!.rotation=((m.placements[i]!.rotation+90)%360) as Rotation;});break;}
    case 'delete':{const i=selectedIndex();if(i>=0){edit(m=>{m.placements.splice(i,1);});selected='';renderFields();viewport.select('');}break;}
    case 'duplicate':{const i=selectedIndex();const p=store.manifest.placements[i];if(p){if(p.prefab.startsWith('custom-'))throw new Error('Duplicate custom blueprints through the manifest or CLI.');if(!permitEdit())break;const position=freePosition(p.prefab,p.rotation),id=nextId(p.prefab);store.edit(m=>m.placements.push({...p,...position,id}));selected=id;changed();}break;}
    case 'copy-cli':await copyText($('cli-text').textContent??'');toast('CLI commands copied.');break;
    case 'copy-menu':if(!plan)throw new Error('Compile a valid world first.');{const c=commandLines(plan);await copyText(`${c.authorize}\n${c.menu}${c.warMenu?'\n'+c.warMenu:''}`);toast('Host commands copied. Run them one at a time in Minecraft chat.');}break;
    case 'help':help();break;
    case 'close-dialog':$<HTMLDialogElement>('dialog').close();break;
    case 'export':await doExport();break;
  }
}
document.addEventListener('click',event=>{
  const target=(event.target as Element).closest<HTMLElement>('button');if(!target||target.hasAttribute('disabled'))return;
  if(target.dataset.action){action(target.dataset.action).catch(e=>toast(messageOf(e),true));return;}
  if(target.dataset.library){libraryTab=target.dataset.library as LibraryTab;renderFields();return;}
  if(target.dataset.dock){dockTab=target.dataset.dock as DockTab;renderFields();return;}
  if(target.dataset.inspector){inspectorTab=target.dataset.inspector as typeof inspectorTab;renderFields();return;}
  if(target.dataset.add){add(target.dataset.add);return;}
  if(target.dataset.select){selected=target.dataset.select;inspectorTab='inspect';$('inspector').classList.add('mobile-open');renderFields();viewport.select(selected);return;}
  if(target.dataset.move){const [x,z]=target.dataset.move.split(',').map(Number);const i=selectedIndex();const step=(event as MouseEvent).shiftKey?10:1;if(i>=0)edit(m=>{m.placements[i]!.x+=x!*step;m.placements[i]!.z+=z!*step;});return;}
  if(target.dataset.kit){const kit=target.dataset.kit;edit(m=>{m.loadout=defaultManifest().loadout;if(kit==='max')m.loadout.tier='netherite';if(kit==='light')Object.assign(m.loadout,{protection:2,sharpness:2,power:2,food:32,arrows:32,tnt:8,goldenApples:2,cobblestone:64,stoneBricks:64,planks:64});});}
});
document.addEventListener('change',event=>{
  const input=event.target as HTMLInputElement|HTMLSelectElement;
  if(!input.dataset.field)return;const value=input instanceof HTMLInputElement&&input.type==='checkbox'?input.checked:input instanceof HTMLInputElement&&['number','range'].includes(input.type)?Number(input.value):input.value;
  if(input.dataset.field==='encounters.mode'){
    if(value!=='off'&&value!=='light'&&value!=='siege'){renderFields();toast('Unknown war-zone preset.',true);return;}
    if(value!=='off'&&store.manifest.revision<4){
      // Restore the visible selector before the modal: cancellation must not imply a mode change.
      renderFields();
      try{openCopyWorldDialog(value);}catch(e){toast(messageOf(e),true);}
      return;
    }
    edit(m=>{
      if(value==='off'){delete m.encounters;return;}
      m.encounters={mode:value};
    });
  }else edit(m=>setField(m,input.dataset.field!,value));
});
document.addEventListener('input',event=>{
  const input=event.target as HTMLInputElement;
  if(input.id==='field-layout.radius'){$('radius-label').textContent=`${input.value} blocks`;$('opposite-distance').textContent=String(Number(input.value)*2);}
  if(input.id==='code-editor'){draftDirty=true;renderStatus();}
});
$<HTMLInputElement>('open-file').addEventListener('change',async event=>{const input=event.target as HTMLInputElement,file=input.files?.[0];input.value='';if(!file)return;if(file.size>131072){toast('Manifest exceeds 128 KiB.',true);return;}await importText(await file.text());});
document.addEventListener('dragover',event=>{event.preventDefault();});
document.addEventListener('drop',async event=>{event.preventDefault();const file=event.dataTransfer?.files[0];if(!file)return;if(!file.name.toLowerCase().endsWith('.json')||file.size>131072){toast('Open a JSON manifest of at most 128 KiB. Import .mcpack files in Minecraft, not here.',true);return;}await importText(await file.text());});
document.addEventListener('keydown',event=>{
  if(!(event.ctrlKey||event.metaKey))return;
  const editing=event.target instanceof HTMLInputElement||event.target instanceof HTMLTextAreaElement||event.target instanceof HTMLSelectElement;
  if(event.key.toLowerCase()==='s'){event.preventDefault();action('save').catch(e=>toast(messageOf(e),true));}
  if(event.key.toLowerCase()==='z'&&!editing){event.preventDefault();action(event.shiftKey?'redo':'undo').catch(e=>toast(messageOf(e),true));}
});
window.addEventListener('beforeunload',event=>{if(draftDirty){event.preventDefault();event.returnValue='';}});
window.addEventListener('pagehide',()=>{viewport.dispose();worker?.terminate();disposeWorkerSource();});
renderFields();queueCompile();if(startupMessage){toast(startupMessage,true);if(startupMessage.includes('storage is unavailable'))$('autosave').textContent='Use Save project to keep edits';}
