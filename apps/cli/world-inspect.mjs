/** Read-only bounded ZIP inspection. Only pack metadata is decompressed, never LevelDB/player data. */
import {createHash} from 'node:crypto';
import {inflateRawSync} from 'node:zlib';
import {crc32} from '../../dist/packages/export/zip.js';

const LIMIT_WORLD=64*1024*1024, LIMIT_PACK=16*1024*1024;
const MAX_ENTRIES=4096, MAX_EXPANDED=128*1024*1024, MAX_METADATA=131072;
const decoder=new TextDecoder('utf-8',{fatal:true});
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const key=(kind,uuid,version)=>kind+'/'+uuid+'/'+version.join('.');
const validVersion=v=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isSafeInteger(n)&&n>=0&&n<=65535);
const validUuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

function checkedName(name){
  if(!name||name.length>240||name.includes('\0')||name.includes('\\')||
     name.startsWith('/')||name.includes(':'))throw new Error('Unsafe ZIP entry path.');
  const pieces=name.replace(/\/$/,'').split('/');
  if(pieces.length>12||pieces.some(x=>!x||x==='.'||x==='..'))
    throw new Error('Unsafe ZIP path depth or components.');
}

function scanZip(bytes,maxBytes){
  if(!(bytes instanceof Uint8Array)||bytes.length<22||bytes.length>maxBytes)
    throw new Error('Archive exceeds its compressed-byte budget or is not a ZIP.');
  const b=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let end=-1;
  for(let i=b.length-22;i>=Math.max(0,b.length-22-65535);i--){
    if(b.readUInt32LE(i)===0x06054b50&&i+22+b.readUInt16LE(i+20)===b.length){end=i;break;}
  }
  if(end<0)throw new Error('ZIP end-of-central-directory record missing or trailing data found.');
  const count=b.readUInt16LE(end+10),size=b.readUInt32LE(end+12),offset=b.readUInt32LE(end+16);
  if(b.readUInt16LE(end+4)!==0||b.readUInt16LE(end+6)!==0||
     b.readUInt16LE(end+8)!==count||count>MAX_ENTRIES||count===65535||
     offset===0xffffffff||size===0xffffffff||offset+size!==end)
    throw new Error('ZIP64, multi-disk, corrupt or oversized ZIP central directory is unsupported.');
  const entries=new Map(),names=new Set();
  let cursor=offset,expanded=0;
  for(let n=0;n<count;n++){
    if(cursor+46>offset+size||b.readUInt32LE(cursor)!==0x02014b50)
      throw new Error('Corrupt or truncated ZIP central entry.');
    const flags=b.readUInt16LE(cursor+8),method=b.readUInt16LE(cursor+10);
    const crc=b.readUInt32LE(cursor+16),compressed=b.readUInt32LE(cursor+20);
    const uncompressed=b.readUInt32LE(cursor+24);
    const nameLength=b.readUInt16LE(cursor+28),extraLength=b.readUInt16LE(cursor+30),commentLength=b.readUInt16LE(cursor+32);
    const localOffset=b.readUInt32LE(cursor+42);
    const next=cursor+46+nameLength+extraLength+commentLength;
    if(next>offset+size||nameLength<1||nameLength>240||
       b.readUInt16LE(cursor+34)!==0||flags&1||flags&~0x0808||
       ![0,8].includes(method)||compressed>maxBytes||
       uncompressed>MAX_EXPANDED||uncompressed>(compressed*500+4096))
      throw new Error('Unsafe ZIP flags, compression method, ratio, or entry budget.');
    const name=decoder.decode(b.subarray(cursor+46,cursor+46+nameLength));
    checkedName(name);
    if(names.has(name.toLowerCase()))throw new Error('Duplicate ZIP entry (including case variants).');
    names.add(name.toLowerCase());
    if(method===0&&compressed!==uncompressed)throw new Error('Invalid ZIP STORE sizes.');
    expanded+=uncompressed;
    if(expanded>MAX_EXPANDED)throw new Error('ZIP total declared expanded bytes exceed the inspection budget.');
    // Reject ZIP64 extra data rather than silently interpreting truncated 32-bit sizes.
    let extra=cursor+46+nameLength,extraEnd=extra+extraLength;
    while(extra<extraEnd){
      if(extra+4>extraEnd)throw new Error('Malformed ZIP extra field.');
      const id=b.readUInt16LE(extra),len=b.readUInt16LE(extra+2);
      if(id===1||extra+4+len>extraEnd)throw new Error('ZIP64 or invalid ZIP extra field is unsupported.');
      extra+=4+len;
    }
    if(localOffset+30>offset||b.readUInt32LE(localOffset)!==0x04034b50)
      throw new Error('Invalid ZIP local header offset.');
    const localFlags=b.readUInt16LE(localOffset+6),localMethod=b.readUInt16LE(localOffset+8);
    const localNameLength=b.readUInt16LE(localOffset+26),localExtraLength=b.readUInt16LE(localOffset+28);
    const localNameStart=localOffset+30,dataStart=localNameStart+localNameLength+localExtraLength;
    if(localFlags!==flags||localMethod!==method||dataStart>offset||dataStart+compressed>offset||
       localNameLength!==nameLength||
       decoder.decode(b.subarray(localNameStart,localNameStart+localNameLength))!==name)
      throw new Error('ZIP central/local entry mismatch or data outside archive.');
    if((flags&0x0008)===0&&
       (b.readUInt32LE(localOffset+14)!==crc||
        b.readUInt32LE(localOffset+18)!==compressed||
        b.readUInt32LE(localOffset+22)!==uncompressed))
      throw new Error('ZIP local CRC or size differs from central metadata.');
    entries.set(name,{name,compressed,uncompressed,crc,method,flags,dataStart,localOffset});
    cursor=next;
  }
  if(cursor!==offset+size)throw new Error('ZIP central entry count/size mismatch.');
  // Do not let a local payload consume another entry's header.
  const ordered=[...entries.values()].sort((a,b)=>a.localOffset-b.localOffset);
  for(let i=0;i<ordered.length;i++){
    const current=ordered[i],next=ordered[i+1]?.localOffset??offset;
    if(current.dataStart+current.compressed>next)throw new Error('Overlapping ZIP local payloads.');
    if(current.flags&0x0008){
      const end=current.dataStart+current.compressed;
      const matches=at=>at+12<=next&&b.readUInt32LE(at)===current.crc&&
        b.readUInt32LE(at+4)===current.compressed&&b.readUInt32LE(at+8)===current.uncompressed;
      // ZIP data descriptors may omit the signature. Bound them before the next
      // local header/central directory and require agreement with its metadata.
      const signed=end+16<=next&&b.readUInt32LE(end)===0x08074b50&&matches(end+4);
      if(!signed&&!matches(end))throw new Error('Missing or mismatched ZIP data descriptor.');
    }
  }
  let decoded=0;
  function metadata(name){
    const entry=entries.get(name);
    if(!entry)return undefined;
    if(entry.uncompressed>MAX_METADATA)throw new Error('Metadata entry exceeds 128 KiB.');
    const raw=b.subarray(entry.dataStart,entry.dataStart+entry.compressed);
    let result;
    try{
      result=entry.method===0?raw:inflateRawSync(raw,{maxOutputLength:entry.uncompressed+1});
    }catch{throw new Error('Invalid or oversized ZIP metadata deflate payload.');}
    if(result.length!==entry.uncompressed||crc32(result)!==entry.crc)
      throw new Error('ZIP metadata CRC/size mismatch.');
    decoded++;
    return decoder.decode(result);
  }
  return {entries,metadata,summary:{sha256:sha(bytes),bytes:bytes.length,entries:entries.size,
      declaredExpandedBytes:expanded,metadataEntriesVerified:()=>decoded}};
}
function jsonMeta(archive,name){
  const text=archive.metadata(name);
  if(text===undefined)return undefined;
  try{return JSON.parse(text);}catch{throw new Error('Malformed ZIP pack metadata JSON: '+name);}
}
function packMeta(value,context){
  const h=value?.header;
  if(!validUuid(h?.uuid)||!validVersion(h.version))
    throw new Error('Invalid pack UUID/version in '+context);
  return {uuid:h.uuid.toLowerCase(),version:h.version};
}
function refsFrom(archive,kind){
  const filename=kind==='behavior'?'world_behavior_packs.json':'world_resource_packs.json';
  const data=jsonMeta(archive,filename);
  if(data===undefined)return {present:false,refs:[]};
  if(!Array.isArray(data)||data.length>128)throw new Error('Pack reference list is malformed or oversized: '+filename);
  const seen=new Set();
  return {present:true,refs:data.map((row,i)=>{
    if(!validUuid(row?.pack_id)||!validVersion(row.version))throw new Error('Invalid world pack reference in '+filename+' at '+i);
    const result={kind,uuid:row.pack_id.toLowerCase(),version:row.version};
    const id=key(result.kind,result.uuid,result.version);
    if(seen.has(id))throw new Error('Duplicate world pack reference in '+filename);
    seen.add(id);return result;
  })};
}
function embeddedManifests(archive){
  const manifestPaths=[...archive.entries.keys()].filter(name=>
    /^(behavior_packs|resource_packs)\/[^/]+\/manifest\.json$/.test(name)).sort();
  if(manifestPaths.length>128)throw new Error('Too many embedded pack manifests.');
  return manifestPaths.map(path=>{
    const kind=path.startsWith('behavior_packs/')?'behavior':'resource';
    const manifest=jsonMeta(archive,path);
    const parsed=packMeta(manifest,path);
    const prefix=path.slice(0,-'manifest.json'.length);
    const modules=manifest?.modules;
    if(modules!==undefined&&(!Array.isArray(modules)||modules.length>32||
       modules.some(m=>!m||typeof m!=='object')))
      throw new Error('Malformed embedded pack module metadata: '+path);
    const scripts=(modules??[]).filter(m=>m.type==='script');
    return {kind,...parsed,path,
      // Never report an undeclared script as present. Content/authenticity is not verified.
      scriptsDeclaredAndPresent:scripts.length>0&&scripts.every(m=>
        typeof m.entry==='string'&&
        /^[a-zA-Z0-9_.\-/]+$/.test(m.entry)&&!m.entry.split('/').some(p=>!p||p==='.'||p==='..')&&
        archive.entries.has(prefix+m.entry))};
  });
}
/** Do not read or parse player/LevelDB data, even when it is inside the ZIP. */
export function inspectWorldArchive(worldBytes,companionBytes){
  const world=scanZip(worldBytes,LIMIT_WORLD);
  const behavior=refsFrom(world,'behavior'),resource=refsFrom(world,'resource');
  const embedded=embeddedManifests(world);
  const references=[...behavior.refs,...resource.refs].sort((a,b)=>
    key(a.kind,a.uuid,a.version).localeCompare(key(b.kind,b.uuid,b.version)));
  let companion;
  if(companionBytes!==undefined){
    const pack=scanZip(companionBytes,LIMIT_PACK);
    const meta=packMeta(jsonMeta(pack,'manifest.json'),'companion manifest.json');
    const report=jsonMeta(pack,'build-report.json');
    companion={sha256:pack.summary.sha256,bytes:pack.summary.bytes,uuid:meta.uuid,
      version:meta.version,
      ...(typeof report?.planHash==='string'&&/^[a-f0-9]{64}$/.test(report.planHash)
        ?{claimedPlanHash:report.planHash}:{}),
      matchingReferences:references.filter(r=>r.uuid===meta.uuid&&r.version.join('.')===meta.version.join('.')).map(r=>r.kind),
      metadataEntriesVerified:pack.summary.metadataEntriesVerified()};
  }
  const resolved=references.map(r=>{
    const found=embedded.find(m=>key(m.kind,m.uuid,m.version)===key(r.kind,r.uuid,r.version));
    const companionMatch=companion?.uuid===r.uuid&&companion.version.join('.')===r.version.join('.');
    return {...r,embeddedManifestPath:found?.path??null,embeddedScriptEntriesPresent:found?.scriptsDeclaredAndPresent??false,
      matchingCompanionSupplied:!!companionMatch,
      status:found?'embedded-manifest':companionMatch?'external-companion-match':'external-or-missing'};
  });
  return {ok:true,scope:'read-only-world-archive-metadata',archive:{sha256:world.summary.sha256,
    bytes:world.summary.bytes,entries:world.summary.entries,
    declaredExpandedBytes:world.summary.declaredExpandedBytes,
    metadataEntriesVerified:world.summary.metadataEntriesVerified()},
    referenceFiles:{behavior:behavior.present,resource:resource.present},
    referencedPacks:resolved,
    embeddedPackManifests:embedded,
    ...(companion?{companion}:{}),
    worldRestoredInMinecraft:false,
    limitations:[
      'SHA-256 describes the supplied archive bytes; it does not prove Minecraft restore or script authenticity.',
      'Only reference JSON and pack manifest metadata were decompressed and CRC-checked; player/database file payloads were not inspected.',
      'An embedded manifest or matching companion UUID/version does not prove all pack resources are complete.',
      'The exact original companion MCPACK is still required when the world export references an external behavior pack.'
    ]};
}
