import PLAN from './plan.js';
import { world,system,Difficulty,GameMode } from '@minecraft/server';
import { ActionFormData,MessageFormData } from '@minecraft/server-ui';
import { WarWaveEngine } from './wave-engine.js';

if(!PLAN.encounters)throw new Error('War-zone extension was packaged without a matching encounter plan.');
const EVENT='mwbwar:'+PLAN.id+'.menu';
const ADMIN='mwb_admin';
const STATE='mwb:war-zone';
const BUILD='mwb:build';
const ROUND='mwb:round';
const dim=()=>world.getDimension('overworld');
const absolute=(p,a)=>({x:p.x+a.x,y:p.y+a.y,z:p.z+a.z});
const readJson=(key)=>{
  const v=world.getDynamicProperty(key);
  if(v===undefined)return undefined;
  if(typeof v!=='string'||v.length>16000)throw new Error('Unexpected persisted World Builder state.');
  return JSON.parse(v);
};
const canUse=(player)=>player?.typeId==='minecraft:player'&&player.hasTag(ADMIN);
const activeParticipants=()=>{
  const round=readJson(ROUND);
  if(round?.planHash!==PLAN.planHash||round.phase!=='running'||!Array.isArray(round.participants)||
     round.participants.length<1||round.participants.length>4||
     round.participants.some(p=>!p||typeof p.name!=='string'||!PLAN.spawns.some(s=>s.id===p.base)))return null;
  const names=round.participants.map(p=>p.name);
  return new Set(names).size===names.length?new Set(names):null;
};
const api={
  readState:()=>readJson(STATE),
  writeState:s=>world.setDynamicProperty(STATE,JSON.stringify(s)),
  readBuild:()=>readJson(BUILD),
  isMatchRunning:()=>activeParticipants()!==null,
  isPeaceful:()=>world.getDifficulty()===Difficulty.Peaceful,
  hasNearbyPlayer:(station,anchor)=>{
    const p=absolute(station.position,anchor);
    const participants=activeParticipants();
    if(!participants)return false;
    return world.getAllPlayers().some(player=>{
      if(!participants.has(player.name)||player.dimension.id!=='minecraft:overworld'||player.getGameMode()!==GameMode.Survival)return false;
      const q=player.location;
      return Math.abs(q.x-p.x)<=56&&Math.abs(q.z-p.z)<=56&&Math.abs(q.y-p.y)<=24;
    });
  },
  coreIntact:(station,anchor)=>{
    const p=absolute(station.core,anchor);
    return dim().isChunkLoaded(p)&&dim().getBlock(p)?.typeId==='minecraft:glowstone';
  },
  padSafe:(pad,anchor)=>{
    const p=absolute(pad,anchor);
    if(!dim().isChunkLoaded(p))return false;
    const b=dim().getBlock(p),head=dim().getBlock({...p,y:p.y+1});
    const ground=dim().getBlock({...p,y:p.y-1});
    const occupiedByPlayer=world.getAllPlayers().some(player=>{
      if(player.dimension.id!=='minecraft:overworld')return false;
      const q=player.location;
      return Math.abs(q.x-(p.x+0.5))<2&&Math.abs(q.z-(p.z+0.5))<2&&Math.abs(q.y-p.y)<3;
    });
    if(occupiedByPlayer||b?.typeId!=='minecraft:air'||head?.typeId!=='minecraft:air'||
      !['minecraft:grass_block','minecraft:grass','minecraft:dirt'].includes(ground?.typeId))return false;
    // Keep successive waves from stacking enemies on the same pad or a foreign entity.
    return dim().getEntities({
      location:{x:p.x+0.5,y:p.y+0.8,z:p.z+0.5},maxDistance:1.8
    }).length===0;
  },
  spawnMob:(type,pad,anchor,tag)=>{
    if(!['minecraft:husk','minecraft:pillager'].includes(type))throw new Error('Unapproved war-zone mob type.');
    const p=absolute(pad,anchor);
    const entity=dim().spawnEntity(type,{x:p.x+0.5,y:p.y,z:p.z+0.5});
    try {
      if(!entity.addTag(tag))throw new Error('Ownership tag was not applied.');
      return entity.id;
    } catch(e) {
      try{entity.remove();}catch {throw new Error('Spawned entity could not be tagged or safely removed; restore test world. '+String(e));}
      throw new Error('Spawned entity tagging failed and the new entity was removed. '+String(e));
    }
  },
  removeOwned:(id,tag)=>{
    const entity=world.getEntity(id);
    if(!entity||!entity.isValid)return 'unresolved';
    if(entity.dimension.id!=='minecraft:overworld'||!entity.hasTag(tag)||
      !['minecraft:husk','minecraft:pillager'].includes(entity.typeId))return 'foreign';
    entity.remove();return 'removed';
  }
};
const engine=new WarWaveEngine(PLAN,api);
let menuBusy=false;
let startupReady=false;
const say=(player,message)=>player?.sendMessage('[World Builder War Zone] '+message);
async function showForm(form,player){
  for(let attempt=0;attempt<6;attempt++){
    const result=await form.show(player);
    if(!result.canceled||result.cancelationReason!=='UserBusy')return result;
    await new Promise(resolve=>system.runTimeout(resolve,5));
  }
  throw new Error('Close chat/other forms and reopen the war-zone menu.');
}
async function confirm(player,title,body){
  const result=await showForm(new MessageFormData().title(title).body(body).button1('Cancel').button2('Confirm'),player);
  return !result.canceled&&result.selection===1;
}
async function menu(player){
  if(!startupReady)throw new Error('War-zone startup is not verified. Wait for world load or inspect the content log.');
  if(!canUse(player))throw new Error('Host access is required to change war-zone state.');
  if(menuBusy)throw new Error('Another war-zone host action is running.');
  menuBusy=true;
  try {
    const state=engine.status();
    const build=api.readBuild();
    const stations=build?.phase==='ready'&&build.planHash===PLAN.planHash
      ?engine.stationStatus().map(s=>s.id+': '+(s.coreIntact?'core intact':'disabled or unloaded')).join('\n')
      :'Station status requires a matching READY build.';
    const form=new ActionFormData().title('War Zone · Host Controls')
      .body('Plan '+PLAN.planHash.slice(0,12)+'\n'+
        'Mode: '+PLAN.encounters.mode+' · '+state.status+
        '\nCreated: '+state.created+'/'+PLAN.encounters.totalCreated+
        '\nWave attempts: '+state.cycles+'/'+PLAN.encounters.maxCycles+
        '\nTracked living/uncertain: '+state.entries.length+
        '\n'+(state.error||'Easy/Normal/Hard required. Start an arena match first.')+
        '\n\nStations (unloaded areas are not forced to load):\n'+stations)
      .button('Enable bounded waves')
      .button('Pause new waves')
      .button('Stop + clear proven owned mobs')
      .button('Close');
    const choice=await showForm(form,player);
    if(choice.canceled)return;
    if(!canUse(player))throw new Error('Host authorization changed while the menu was open; no action applied.');
    if(choice.selection===0){
      if(!await confirm(player,'Enable mob waves',
        'Requires READY and an active arena match. Eight stations; finite hostile spawns. Difficulty must not be Peaceful. Existing foreign mobs are never managed.'))return;
      if(!canUse(player))throw new Error('Host authorization changed during confirmation; waves were not started.');
      engine.start(system.currentTick);
      say(player,'Waves enabled. First bounded wave begins after the configured interval.');
    }else if(choice.selection===1){
      engine.pause();say(player,'Waves paused. Already spawned mobs remain.');
    }else if(choice.selection===2){
      if(!await confirm(player,'Remove owned war-zone mobs',
        'Only known entity IDs with this exact plan tag may be removed. Missing/unloaded IDs remain unresolved. No terrain will be restored.'))return;
      if(!canUse(player))throw new Error('Host authorization changed during confirmation; no cleanup applied.');
      const result=engine.stopAndClear();
      say(player,result.unresolved?'STOP: '+result.unresolved+' identities unresolved. Restore a clean backup if full cleanup is required.':result.status==='failed'?'Known tagged mobs removed, but an earlier partial-effect failure remains; restore a clean world.':'Removed '+result.removed+' owned mobs; spawn budget is not reset.');
    }
  } finally {menuBusy=false;}
}
system.afterEvents.scriptEventReceive.subscribe(event=>{
  if(event.id!==EVENT||event.message.length>128||event.message.trim()!=='open'||event.sourceBlock)return;
  const player=event.sourceEntity;
  if(!canUse(player))return;
  system.run(()=>menu(player).catch(e=>say(player,'ERROR: '+String(e))));
});
world.afterEvents.entityDie.subscribe(event=>{
  try{engine.died(event.deadEntity.id);}catch(e){console.warn('[MWB War] Death checkpoint: '+String(e));}
});
world.afterEvents.worldLoad.subscribe(()=>{
  system.run(()=>{
    try{
      const state=engine.reload();
      startupReady=true;
      console.warn('[MWB War] Loaded '+PLAN.planHash+'. Waves '+state.status+'. No automatic enemy spawning.');
    }catch(e){startupReady=false;console.error('[MWB War] Reload state rejected: '+String(e));}
  });
});
system.runInterval(()=>{
  if(!startupReady)return; // No persisted active state may spawn before load-time pause.
  try{engine.tick(system.currentTick);}
  catch(e){
    try{engine.failed(e);}catch(f){console.error('[MWB War] Could not persist STOP: '+String(f));}
    console.error('[MWB War] STOPPED: '+String(e));
  }
},20);
