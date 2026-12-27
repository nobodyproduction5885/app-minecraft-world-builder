/** Pure finite war-zone wave controller. The Bedrock API lives in encounters.js. */
export class WarWaveEngine {
  constructor(plan,adapter) {
    if (!plan?.encounters?.stations?.length) throw new Error('War-zone plan missing.');
    this.plan=plan;
    this.config=plan.encounters;
    if(!Number.isSafeInteger(this.config.maxCycles)||this.config.maxCycles<1||this.config.maxCycles>128)
      throw new Error('Invalid finite war-zone wave budget.');
    this.adapter=adapter;
    this.ownerTag='mwb_war_'+plan.planHash.slice(0,16);
    this.halted=false;
  }
  fresh() { return {version:1,planHash:this.plan.planHash,status:'paused',created:0,cycles:0,nextTick:0,entries:[],error:''}; }
  state() {
    const s=this.adapter.readState()??this.fresh(),c=this.config;
    if (!s||s.version!==1||s.planHash!==this.plan.planHash||
        !['paused','active','failed'].includes(s.status)||
        !Number.isSafeInteger(s.created)||s.created<0||s.created>c.totalCreated||
        !Number.isSafeInteger(s.cycles)||s.cycles<0||s.cycles>c.maxCycles||
        !Number.isSafeInteger(s.nextTick)||s.nextTick<0||
        typeof s.error!=='string'||s.error.length>500||
        !Array.isArray(s.entries)||s.entries.length>c.totalCreated||
        s.entries.length>s.created||
        new Set(s.entries.map(x=>x?.id)).size!==s.entries.length||
        s.entries.some(x=>!x||typeof x.id!=='string'||x.id.length<1||x.id.length>160||
          !['north','east','south','west'].includes(x.base))) {
      throw new Error('Encounter state is corrupt or belongs to another plan; no further waves are permitted.');
    }
    return s;
  }
  save(s) { this.adapter.writeState(s); }
  ready() {
    const j=this.adapter.readBuild();
    if(!j||j.phase!=='ready'||j.planHash!==this.plan.planHash||
      !j.anchor||!['x','y','z'].every(k=>Number.isSafeInteger(j.anchor[k]))) {
      throw new Error('A READY build with this exact plan and anchor is required.');
    }
    return j.anchor;
  }
  status() { return this.state(); }
  stationStatus() {
    const anchor=this.ready();
    return this.config.stations.map(station=>({
      id:station.id,coreIntact:this.adapter.coreIntact(station,anchor)
    }));
  }
  start(now) {
    if(this.halted) throw new Error('War-zone controller halted after an error; reload and inspect before proceeding.');
    if(!Number.isSafeInteger(now)||now<0)throw new Error('Invalid wave clock.');
    this.ready();
    if(!this.adapter.isMatchRunning()) throw new Error('Start the normal arena match before enabling enemy waves.');
    if(this.adapter.isPeaceful()) throw new Error('Set Minecraft difficulty to Easy, Normal, or Hard explicitly before enabling waves.');
    const s=this.state();
    if(s.status==='active')throw new Error('War-zone waves are already active.');
    if(s.status==='failed')throw new Error('Encounter failure must be resolved or the test world restored before restarting.');
    if(s.created>=this.config.totalCreated)throw new Error('Finite encounter spawn budget has already been exhausted.');
    if(s.cycles>=this.config.maxCycles)throw new Error('Finite encounter wave budget has already been exhausted.');
    s.status='active';s.error='';s.nextTick=now+this.config.intervalTicks;
    this.save(s);
    return s;
  }
  pause() {
    const s=this.state();
    if(s.status==='active'){s.status='paused';this.save(s);}
    return s;
  }
  reload() {
    // A newly loaded world NEVER auto-resumes spawning.
    return this.pause();
  }
  failed(reason) {
    this.halted=true;
    const s=this.state();
    s.status='failed';s.error=String(reason).slice(0,500);
    this.save(s);
    return s;
  }
  died(id) {
    const s=this.state();
    const n=s.entries.length;
    s.entries=s.entries.filter(e=>e.id!==id);
    if(s.entries.length!==n)this.save(s);
  }
  tick(now) {
    if(this.halted)return 0;
    const s=this.state(),c=this.config;
    if(s.status!=='active')return 0;
    // A paused round/difficulty change stops new waves at the next short poll,
    // not only at the next 400-tick spawn window.
    if(!this.adapter.isMatchRunning()||this.adapter.isPeaceful()){
      s.status='paused';s.error='Match stopped or difficulty became Peaceful; waves paused.';
      this.save(s);return 0;
    }
    if(now<s.nextTick)return 0;
    if(s.created>=c.totalCreated||s.cycles>=c.maxCycles){
      s.status='paused';
      s.error=s.created>=c.totalCreated?'Finite world spawn budget exhausted. Restore a clean world backup for a new siege.':
        'Finite wave-attempt budget exhausted. Restore a clean world backup for a new siege.';
      this.save(s);
      return 0;
    }
    const anchor=this.ready();
    // Persist the next interval *before* effects, preventing crash-triggered bursts.
    s.cycles++;
    s.nextTick=now+c.intervalTicks;
    this.save(s);
    let made=0;
    const byBase=Object.create(null);
    for(const station of c.stations){
      if(s.created>=c.totalCreated||s.entries.length>=c.liveGlobal)break;
      byBase[station.base]??=0;
      if(byBase[station.base]>=c.perWave)continue;
      if(s.entries.filter(x=>x.base===station.base).length>=c.livePerBase)continue;
      if(c.perWave===1 && station.id.endsWith(s.cycles%2?'right':'left'))continue;
      if(!this.adapter.hasNearbyPlayer(station,anchor))continue;
      if(!this.adapter.coreIntact(station,anchor))continue;
      const pad=station.pads.find(p=>this.adapter.padSafe(p,anchor));
      if(!pad)continue;
      // Lifetime budget is reserved and persisted BEFORE spawning any entity.
      s.created++;
      this.save(s);
      let id;
      try {
        const type=s.created%2?'minecraft:husk':'minecraft:pillager';
        id=this.adapter.spawnMob(type,pad,anchor,this.ownerTag);
        if(typeof id!=='string'||!id)throw new Error('Spawner did not return an entity identity.');
      }catch(e){
        this.failed('Spawn/tag partial-effect failure: '+String(e));
        throw e;
      }
      s.entries.push({id,base:station.base});
      try {this.save(s);}
      catch(e){
        this.halted=true;
        try{this.adapter.removeOwned(id,this.ownerTag);}catch{/* Never broaden ownership. */}
        throw new Error('Spawn succeeded but durable ownership checkpoint failed; controller halted: '+String(e));
      }
      byBase[station.base]++;
      made++;
    }
    if(s.created>=c.totalCreated||s.cycles>=c.maxCycles){
      s.status='paused';
      s.error=s.created>=c.totalCreated?'Finite world spawn budget exhausted. Restore a clean world backup for a new siege.':
        'Finite wave-attempt budget exhausted. Restore a clean world backup for a new siege.';
      this.save(s);
    }
    return made;
  }
  stopAndClear() {
    // Every removal is tied to an ID we recorded *and* an exact plan ownership tag.
    const s=this.state();
    if(s.status==='active'){s.status='paused';this.save(s);}
    const unresolved=[];
    const remaining=[];
    let removed=0;
    for(const entry of s.entries) {
      let result='unresolved';
      try{result=this.adapter.removeOwned(entry.id,this.ownerTag);}catch{/* Preserve uncertain state. */}
      if(result==='removed')removed++;
      else{remaining.push(entry);unresolved.push(entry.id);}
    }
    s.entries=remaining;
    if(unresolved.length){
      s.status='failed';
      s.error=unresolved.length+' owned entity identities could not be proved loaded and removed; restore the clean world for full rollback.';
    } else if(s.status==='failed') {
      // Preserve an earlier partial-effect failure even if known entities were removed.
      s.error=s.error||'Earlier encounter failure requires review.';
    } else s.error='';
    this.save(s);
    return {removed,unresolved:unresolved.length,status:s.status};
  }
}
