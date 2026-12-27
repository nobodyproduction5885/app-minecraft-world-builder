// Stable Bedrock adapter. No filesystem, HTTP, arbitrary eval, recursive builds, or automatic world generation.
import { world, system, ItemStack, EnchantmentTypes, BlockPermutation, GameMode, EquipmentSlot } from '@minecraft/server';
import { ActionFormData, MessageFormData } from '@minecraft/server-ui';
import { BuildEngine } from './runtime/engine.js';
import PLAN from './plan.js';

const PREFIX=`mwb:${PLAN.id}.`;
const STATE_KEY='mwb:build';
const ROUND_KEY='mwb:round';
const AREA=`mwb_${PLAN.id.replace(/-/g,'_')}`;
const ADMIN='mwb_admin';
const AIR_IDS=new Set(['minecraft:air','minecraft:cave_air','minecraft:void_air']);
let host;
let exclusiveBuild=false;
let taskBusy=false;
let roundToken=0;
let activeArea=false;
let lastSafetyTick=-1;
let taskStarted=0;
const permutations=new Map();
const itemTemplates=new Map();
const dim=()=>world.getDimension('overworld');
const tick=(ticks=1)=>new Promise(resolve=>system.runTimeout(resolve,ticks));
const errorText=e=>e instanceof Error?e.message:String(e);
function say(message,player=host) {
  console.warn(`[MWB ${PLAN.id}] ${message}`);
  try { player?.sendMessage(`[World Builder] ${message}`); } catch { /* Disconnected player; diagnostic remains in content log. */ }
}
function broadcast(message) { world.sendMessage(`[World Builder] ${message}`); }
function blockAt(position) {
  const b=dim().getBlock(position);
  if(!b) throw new Error(`Chunk not loaded at ${position.x}, ${position.y}, ${position.z}.`);
  return b;
}
function getJournal() {
  const raw=world.getDynamicProperty(STATE_KEY);
  if(raw===undefined) return undefined;
  if(typeof raw!=='string'||raw.length>8192) throw new Error('Invalid build journal; do not build in this world. Restore a backup.');
  const j=JSON.parse(raw);
  if(j.version!==1||typeof j.planHash!=='string'||!/^[a-f0-9]{64}$/.test(j.planHash)||!['building','populating','verifying','ready','failed'].includes(j.phase)||!j.anchor||!['x','y','z'].every(k=>Number.isSafeInteger(j.anchor[k]))||!Number.isInteger(j.nextChunk)||j.nextChunk<0||j.nextChunk>PLAN.chunks.length) throw new Error('Corrupt build journal; restore a backup.');
  return j;
}
function getRound() {
  const raw=world.getDynamicProperty(ROUND_KEY);
  if(raw===undefined) return {phase:'lobby',planHash:PLAN.planHash,participants:[]};
  if(typeof raw!=='string'||raw.length>4096) throw new Error('Corrupt match state.');
  const r=JSON.parse(raw);
  if(r.planHash!==PLAN.planHash||!['lobby','countdown','running'].includes(r.phase)||!Array.isArray(r.participants)||r.participants.length>4||r.participants.some(p=>!p||typeof p.name!=='string'||p.name.length>80||!PLAN.spawns.some(s=>s.id===p.base))) throw new Error('Match state does not match this build.');
  return r;
}
function setRound(r) { world.setDynamicProperty(ROUND_KEY,JSON.stringify(r)); }
function ensureAdmin(player) {
  if(!player||player.typeId!=='minecraft:player'||!player.hasTag(ADMIN)) throw new Error('Host access required. As the world operator, run /tag @s add mwb_admin.');
}
function resolveBlock(spec) {
  const key=JSON.stringify(spec);
  if(permutations.has(key)) return permutations.get(key);
  const options=[[spec.id,spec.states]];
  if(spec.id==='minecraft:stone_bricks') options.push(['minecraft:stonebrick',spec.states]);
  if(spec.id==='minecraft:oak_planks') options.push(['minecraft:planks',{wood_type:'oak',...spec.states}]);
  if(spec.id==='minecraft:smooth_sandstone') options.push(['minecraft:sandstone',{sand_stone_type:'smooth',...spec.states}]);
  let last;
  for(const [id,states] of options) {
    try { const p=BlockPermutation.resolve(id,states); permutations.set(key,p); return p; } catch(e) { last=e; }
  }
  throw new Error(`Unsupported block ${spec.id}: ${errorText(last)}. No fallback to a different-looking block is permitted.`);
}
function makeItem(spec) {
  const key=JSON.stringify(spec);
  const existing=itemTemplates.get(key);
  if(existing) return existing.clone();
  const options=[spec.id];
  if(spec.id==='minecraft:stone_bricks') options.push('minecraft:stonebrick');
  if(spec.id==='minecraft:oak_planks') options.push('minecraft:planks');
  let item;
  for(const id of options) { try { item=new ItemStack(id,spec.count); break; } catch { /* Try documented legacy identifier alias. */ } }
  if(!item) throw new Error(`Unsupported item: ${spec.id}.`);
  if(item.amount!==spec.count) throw new Error(`Invalid stack size for ${spec.id}.`);
  if(spec.enchantments.length) {
    const component=item.getComponent('minecraft:enchantable');
    if(!component) throw new Error(`Item cannot be enchanted: ${spec.id}.`);
    for(const enchantment of spec.enchantments) {
      const type=EnchantmentTypes.get(enchantment.id);
      if(!type) throw new Error(`Unknown enchantment ${enchantment.id}.`);
      const value={type,level:enchantment.level};
      if(!component.canAddEnchantment(value)) throw new Error(`Incompatible enchantment ${enchantment.id} on ${spec.id}.`);
      component.addEnchantment(value);
    }
  }
  itemTemplates.set(key,item.clone());
  return item;
}
function absolute(position,anchor) { return {x:anchor.x+position.x,y:anchor.y+position.y,z:anchor.z+position.z}; }
function chestContainer(chest,anchor) {
  const positions=Array.isArray(chest.positions)&&chest.positions.length?chest.positions:[chest.position];
  const expectedSize=chest.capacity??27;
  if(!Number.isInteger(expectedSize)||![27,54].includes(expectedSize)||positions.length!==(expectedSize===54?2:1)) throw new Error(`Invalid planned chest shape for ${chest.id}.`);
  let container;
  for(const position of positions) {
    const b=blockAt(absolute(position,anchor));
    if(b.typeId!=='minecraft:chest') throw new Error(`Missing chest ${chest.id}. Restore your clean world backup to repair it.`);
    const found=b.getComponent('minecraft:inventory')?.container;
    if(!found||found.size!==expectedSize) throw new Error(`Expected one ${expectedSize}-slot logical chest at ${chest.id}; chest halves may be missing or not joined.`);
    container??=found;
  }
  return container;
}
const adapter={
  getJournal,
  setJournal(value) { world.setDynamicProperty(STATE_KEY,JSON.stringify(value)); },
  assertBuildAllowed() {
    if(lastSafetyTick===system.currentTick) return;
    lastSafetyTick=system.currentTick;
    ensureAdmin(host);
    if(host.dimension.id!=='minecraft:overworld') throw new Error('The host must remain in the Overworld.');
    if(system.currentTick-taskStarted>72000) throw new Error('Job tick budget exceeded. The job will not restart automatically.');
    if(exclusiveBuild) {
      if(world.getAllPlayers().length!==1) throw new Error('Generation requires the host alone. Turn off multiplayer until READY.');
      if(host.getGameMode()!==GameMode.Creative) throw new Error('Generation requires Creative mode.');
    }
  },
  validateMaterials(plan) {
    for(const spec of plan.palette) resolveBlock(spec);
    for(const chest of plan.containers) for(const spec of chest.items) makeItem(spec);
  },
  async loadChunk(cx,cz,anchor) {
    // Script-owned ticking areas are isolated from command-created areas and other packs.
    // TickingAreaManager is stable in @minecraft/server 2.6.0+ and resolves only after the area is loaded.
    await this.unloadChunk();
    const x=anchor.x+cx*16,z=anchor.z+cz*16,y=anchor.y+1;
    const manager=world.tickingAreaManager;
    if(!manager) throw new Error('This Minecraft version does not expose the stable TickingAreaManager API required by this pack. Update Minecraft for Windows.');
    const options={dimension:dim(),from:{x,y,z},to:{x:x+15,y,z:z+15}};
    if(manager.hasTickingArea(AREA)) manager.removeTickingArea(AREA);
    if(!manager.hasCapacity(options)) throw new Error(`World Builder ticking-area capacity is unavailable (${manager.chunkCount}/${manager.maxChunkCount} chunks already in use by this pack).`);
    try {
      await manager.createTickingArea(AREA,options);
      activeArea=true;
    } catch(e) {
      activeArea=false;
      throw new Error(`Could not load chunk ${cx},${cz} with the Script API ticking-area manager: ${errorText(e)}`);
    }
    this.assertBuildAllowed();
    // Native creation resolves only after its chunks are loaded; still verify both corners before touching terrain.
    try {
      if(!dim().getBlock({x,y,z})||!dim().getBlock({x:x+15,y,z:z+15})) throw new Error('loaded area returned no corner block');
    } catch(e) {
      throw new Error(`Chunk ${cx},${cz} was reported loaded but could not be read: ${errorText(e)}`);
    }
  },
  async unloadChunk() {
    const manager=world.tickingAreaManager;
    if(!manager) { activeArea=false; return; }
    try {
      if(manager.hasTickingArea(AREA)) manager.removeTickingArea(AREA);
      activeArea=false;
    } catch(e) {
      throw new Error(`Could not remove World Builder's temporary ticking area ${AREA}: ${errorText(e)}`);
    }
  },
  readBlock(position) { const b=blockAt(position); return {id:b.typeId,states:b.permutation.getAllStates()}; },
  isAir(spec) { return AIR_IDS.has(spec.id); },
  matches(actual,expected) {
    const resolved=resolveBlock(expected);
    if(actual.id!==resolved.type.id) return false;
    return Object.entries(resolved.getAllStates()).every(([key,value])=>actual.states[key]===value);
  },
  groundAllowed(spec) { return ['minecraft:grass_block','minecraft:grass','minecraft:dirt'].includes(spec.id); },
  writeBlock(position,spec) { blockAt(position).setPermutation(resolveBlock(spec)); },
  fillChest(chest,anchor) {
    const container=chestContainer(chest,anchor);
    const items=chest.items.map(makeItem); // Prepare all items before clearing this chest.
    container.clearAll();
    items.forEach((item,slot)=>container.setItem(slot,item));
  },
  verifyChest(chest,anchor) {
    const container=chestContainer(chest,anchor);
    for(let slot=0;slot<container.size;slot++) {
      const actual=container.getItem(slot),spec=chest.items[slot];
      if(!spec) { if(actual) throw new Error(`Unexpected item in ${chest.id}, slot ${slot+1}.`); continue; }
      const expected=makeItem(spec);
      if(!actual||actual.typeId!==expected.typeId||actual.amount!==spec.count) throw new Error(`Wrong item or count in ${chest.id}, slot ${slot+1}.`);
      const signature=item=>(item.getComponent('minecraft:enchantable')?.getEnchantments()??[]).map(e=>`${e.type.id}:${e.level}`).sort().join(',');
      if(signature(actual)!==signature(expected)) throw new Error(`Wrong enchantments in ${chest.id}, slot ${slot+1}.`);
    }
  },
  yieldTick:tick,
  report(message) {
    console.warn(`[MWB ${PLAN.id}] ${message}`);
    try { host?.onScreenDisplay.setActionBar(message); } catch { /* Content log is still written. */ }
    if(message.startsWith('READY')||message.startsWith('STOPPED')||message.startsWith('All ')||message.startsWith('Verification')) say(message);
  }
};
const engine=new BuildEngine(PLAN,adapter);
function matchingReady() {
  const j=getJournal();
  if(!j||j.phase!=='ready'||j.planHash!==PLAN.planHash) throw new Error('A matching READY build is required.');
  return j;
}
function command(value) { const result=dim().runCommand(value); if(result.successCount<1) throw new Error(`Minecraft rejected: ${value}`); }
function quietPause() {
  command('gamerule pvp false'); command('gamerule tntexplodes false');
  const r=getRound(); r.phase='lobby'; setRound(r);
  for(const p of world.getAllPlayers()) if(r.participants.some(a=>a.name===p.name)) p.setGameMode(GameMode.Adventure);
}
function clearPlayer(player) {
  const inventory=player.getComponent('minecraft:inventory')?.container;
  if(!inventory) throw new Error(`Cannot access ${player.name}'s inventory.`);
  inventory.clearAll();
  const equip=player.getComponent('minecraft:equippable');
  if(equip) for(const slot of [EquipmentSlot.Head,EquipmentSlot.Chest,EquipmentSlot.Legs,EquipmentSlot.Feet,EquipmentSlot.Offhand]) equip.setEquipment(slot,undefined);
  player.getComponent('minecraft:health')?.resetToMaxValue();
  player.runCommand('effect @s clear');
  player.runCommand('effect @s saturation 1 10 true');
}
async function positionPlayers(players,journal,clear,token) {
  const selected=players.length===2?[PLAN.spawns[0],PLAN.spawns[2]]:PLAN.spawns;
  const participants=[];
  const checkToken=()=>{if(token!==roundToken)throw new Error('Round setup cancelled by the host.');};
  // Check every spawn before clearing the first inventory. Recheck at each teleport.
  for(let i=0;i<players.length;i++){
    checkToken(); const spawn=selected[i];
    await adapter.loadChunk(Math.floor(spawn.position.x/16),Math.floor(spawn.position.z/16),journal.anchor);
    checkToken(); const target=absolute(spawn.position,journal.anchor);
    if(!AIR_IDS.has(blockAt(target).typeId)||!AIR_IDS.has(blockAt({...target,y:target.y+1}).typeId)||AIR_IDS.has(blockAt({...target,y:target.y-1}).typeId)) throw new Error(`Spawn ${spawn.id} is damaged or blocked. No player inventories were cleared. Restore a clean world backup.`);
  }
  for(let i=0;i<players.length;i++) {
    checkToken();
    const player=players[i],spawn=selected[i];
    await adapter.loadChunk(Math.floor(spawn.position.x/16),Math.floor(spawn.position.z/16),journal.anchor);
    checkToken(); const target=absolute(spawn.position,journal.anchor);
    if(!AIR_IDS.has(blockAt(target).typeId)||!AIR_IDS.has(blockAt({...target,y:target.y+1}).typeId)||AIR_IDS.has(blockAt({...target,y:target.y-1}).typeId)) throw new Error(`Spawn ${spawn.id} is damaged or blocked. Restore a clean world backup.`);
    if(clear) clearPlayer(player);
    player.setSpawnPoint({dimension:dim(),...target});
    player.teleport({x:target.x+0.5,y:target.y,z:target.z+0.5},{dimension:dim(),rotation:{x:0,y:spawn.rotation}});
    player.setGameMode(GameMode.Adventure);
    participants.push({name:player.name,base:spawn.id});
    player.sendMessage(`[World Builder] ${spawn.name}. Your equipment is in the keep's chest.`);
    await tick();
  }
  return participants;
}
async function resetRound(start) {
  const journal=matchingReady();
  const players=world.getAllPlayers().slice().sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
  if(players.length<1||players.length>4) throw new Error('This release supports one to four players, including the host.');
  const token=++roundToken;
  quietPause();
  for(const rule of ['keepinventory true','domobspawning false','dodaylightcycle false','doweathercycle false']) command(`gamerule ${rule}`);
  command('time set day'); command('weather clear');
  await engine.refill();
  const participants=await positionPlayers(players,journal,true,token);
  const r={planHash:PLAN.planHash,phase:start?'countdown':'lobby',participants}; setRound(r);
  await adapter.unloadChunk();
  if(!start) { broadcast('Players reset; PvP and TNT are paused. Geometry was NOT restored.'); return; }
  for(let n=10;n>=1;n--) {
    if(token!==roundToken) return;
    const now=world.getAllPlayers();
    if(now.length!==players.length||players.some(p=>!now.some(q=>q.id===p.id))) throw new Error('Player list changed during countdown. Start again when everybody is ready.');
    for(const player of players) player.onScreenDisplay.setTitle(String(n),{subtitle:'Collect your kit. Battle starts soon.',stayDuration:15,fadeInDuration:0,fadeOutDuration:0});
    await tick(20);
  }
  if(token!==roundToken) return;
  for(const player of players) player.setGameMode(GameMode.Survival);
  command('gamerule tntexplodes true'); command('gamerule pvp true');
  r.phase='running'; setRound(r); broadcast('Battle started. Respawning and keep-inventory are enabled.');
}
async function runTask(player,label,fn,solo=false) {
  ensureAdmin(player);
  if(taskBusy) throw new Error('Another host task is running. Use Cancel or wait for its result.');
  taskBusy=true; host=player; exclusiveBuild=solo; lastSafetyTick=-1; taskStarted=system.currentTick;
  try { await fn(); }
  catch(e) {
    if(label==='start'||label==='reset') { try { quietPause(); } catch(pauseError) { say(`Pause also failed: ${errorText(pauseError)}`); } }
    throw e;
  } finally {
    try { await adapter.unloadChunk(); } finally { taskBusy=false; exclusiveBuild=false; }
  }
}
async function showForm(form,player) {
  for(let attempt=0;attempt<8;attempt++) {
    const result=await form.show(player);
    if(!result.canceled||result.cancelationReason!=='UserBusy') return result;
    await tick(5);
  }
  throw new Error(`Close other menus/chat and try /scriptevent ${PREFIX}menu open again.`);
}
async function confirm(player,title,body) {
  const response=await showForm(new MessageFormData().title(title).body(body).button1('Cancel').button2('Continue'),player);
  return !response.canceled&&response.selection===1;
}
function status(player) {
  const j=getJournal();
  say(`${PLAN.name}\nBuild ${PLAN.planHash.slice(0,12)}\nState: ${j?.phase??'not built'}\nBlocks: ${PLAN.stats.solidBlocks}; checked cells: ${PLAN.stats.cells}\n${j?.error??''}\nMatch: ${getRound().phase}`,player);
}
async function menu(player) {
  ensureAdmin(player);
  const response=await showForm(new ActionFormData().title('World Builder').body(`${PLAN.name}\nBuild ${PLAN.planHash.slice(0,12)}\nUse a disposable flat world. Terrain reset means restoring a world backup.`)
    .button('Build arena').button('Resume interrupted build').button('Verify geometry + chests').button('Start match · clear inventories')
    .button('Pause match').button('Refill chests · replace contents').button('Reset players + chests · no terrain reset').button('Cancel active task').button('Build information'),player);
  if(response.canceled||response.selection===undefined) return;
  const actions=['build','resume','verify','start','stop','refill','reset','cancel','status'];
  const action=actions[response.selection];
  const text={build:'This will place the previewed arena above the original grass. Only you may be connected, in Creative mode. Stand on grass, not flying. Existing non-air blocks will stop the build. No existing world is safe to use without a backup.',resume:'Continue only this exact interrupted build at its recorded anchor. No automatic rollback is available. Unexpected blocks will stop recovery.',start:'Clear every connected player\'s inventory and worn equipment, refill all starting chests, assign bases, and start a 10-second countdown. One to four players only.',refill:'Replace every item in the managed starting chests. Missing or damaged chests will not be rebuilt.',reset:'Clear all connected players\' inventories and worn equipment, return them to bases, and replace chest contents. TNT damage and player-built terrain are NOT undone.'};
  if(text[action]&&!await confirm(player,action.toUpperCase(),text[action])) return;
  await dispatch(player,action,['build','resume'].includes(action)?PLAN.planHash.slice(0,12):'CONFIRM');
}
async function dispatch(player,action,payload='') {
  ensureAdmin(player);
  if(action==='menu') return menu(player);
  if(action==='status') return status(player);
  if(action==='cancel') { ++roundToken; engine.cancel(); if(getRound().phase==='countdown')quietPause(); say('Cancellation requested. The current bounded batch will stop; nothing restarts automatically.',player); return; }
  if(action==='stop') { ++roundToken; engine.cancel(); quietPause(); broadcast('Paused: PvP and TNT are off.'); return; }
  if(['start','refill','reset'].includes(action)&&payload!=='CONFIRM') throw new Error('This command replaces inventory data. Use the menu or append CONFIRM.');
  if(['build','resume'].includes(action)&&payload!==PLAN.planHash.slice(0,12)) throw new Error(`Preview/build confirmation mismatch. Expected ${PLAN.planHash.slice(0,12)}.`);
  if(action==='build'||action==='resume') {
    const anchor=action==='resume'?getJournal()?.anchor:{x:Math.floor(player.location.x/16)*16,y:Math.floor(player.location.y)-1,z:Math.floor(player.location.z/16)*16};
    if(!anchor) throw new Error('No interrupted build to resume.');
    return runTask(player,action,()=>engine.build(anchor,action==='resume'),true);
  }
  if(action==='verify'||action==='refill') {
    if(getRound().phase!=='lobby') throw new Error('Pause the match before verification or refill.');
    return runTask(player,action,()=>action==='verify'?engine.verify():engine.refill());
  }
  if(action==='start'||action==='reset') return runTask(player,action,()=>resetRound(action==='start'));
  throw new Error(`Unknown action ${action}. Open /scriptevent ${PREFIX}menu open.`);
}
system.afterEvents.scriptEventReceive.subscribe(event=>{
  if(!event.id.startsWith(PREFIX)||event.message.length>128) return;
  const player=event.sourceEntity;
  // Block and console-originated calls do not inherit the host's authorization.
  if(event.sourceBlock||player?.typeId!=='minecraft:player') return;
  system.run(()=>{ dispatch(player,event.id.slice(PREFIX.length),event.message.trim()).catch(e=>say(`ERROR: ${errorText(e)}`,player)); });
});
world.afterEvents.worldLoad.subscribe(()=>{
  system.run(()=>{
    try {
      // Only remove this pack's Script API ticking area. It cannot touch command areas or another pack's areas.
      try { if(world.tickingAreaManager?.hasTickingArea(AREA)) world.tickingAreaManager.removeTickingArea(AREA); } catch { /* Usually there is no leftover area. */ }
      const journal=getJournal();
      console.warn(`[MWB ${PLAN.id}] Loaded ${PLAN.planHash}. State ${journal?.phase??'not built'}. No automatic generation.`);
      const round=getRound();
      if(round.phase!=='lobby') { ++roundToken; quietPause(); broadcast('World reopened in paused mode. The host must explicitly start the next match.'); }
      if(journal&&journal.phase!=='ready') console.warn(`[MWB ${PLAN.id}] Interrupted build requires explicit Resume; last state ${journal.phase}.`);
    } catch(e) { console.error(`[MWB ${PLAN.id}] Startup validation failed: ${errorText(e)}`); }
  });
});
world.afterEvents.playerSpawn.subscribe(event=>{
  if(!event.initialSpawn) return;
  system.run(()=>{
    try {
      const round=getRound();
      if(round.phase==='running'&&!round.participants.some(p=>p.name===event.player.name)) {
        event.player.setGameMode(GameMode.Spectator);
        event.player.sendMessage('[World Builder] Match in progress. Ask the host to pause and restart to include you.');
      }
      if(event.player.hasTag(ADMIN)) event.player.sendMessage(`[World Builder] Host menu: /scriptevent ${PREFIX}menu open`);
    } catch(e) { say(`Join check failed: ${errorText(e)}`,event.player); }
  });
});
