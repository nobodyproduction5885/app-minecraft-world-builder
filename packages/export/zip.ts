/** Minimal ZIP STORE writer. No dependency, compression bomb, executable unpacking, or path traversal. */
export type ArchiveFiles = Record<string,string|Uint8Array>;
const encoder=new TextEncoder();
const crcTable=new Uint32Array(256);
for(let n=0;n<256;n++) { let c=n; for(let k=0;k<8;k++) c=(c&1)?0xedb88320^(c>>>1):c>>>1; crcTable[n]=c>>>0; }
export function crc32(data:Uint8Array):number { let c=0xffffffff; for(const byte of data) c=crcTable[(c^byte)&255]!^(c>>>8); return (c^0xffffffff)>>>0; }
const concat=(arrays:Uint8Array[]):Uint8Array=>{ const output=new Uint8Array(arrays.reduce((n,a)=>n+a.length,0)); let at=0; for(const a of arrays){output.set(a,at);at+=a.length;}return output; };
export function zipStore(files:ArchiveFiles):Uint8Array {
  const names=Object.keys(files).sort();
  if(names.length>128) throw new Error('Archive entry limit exceeded.');
  const local:Uint8Array[]=[],central:Uint8Array[]=[];
  let offset=0,centralSize=0;
  for(const name of names) {
    if(!/^[a-zA-Z0-9_.\-/]+$/.test(name)||name.startsWith('/')||name.split('/').some(p=>p==='..'||p==='.'||!p)||name.length>180) throw new Error(`Unsafe archive path: ${name}`);
    const value=files[name]!,data=typeof value==='string'?encoder.encode(value):value;
    if(data.length>8388608||offset+data.length>16777216) throw new Error('Archive size limit exceeded.');
    const path=encoder.encode(name),crc=crc32(data);
    const lh=new Uint8Array(30+path.length),lv=new DataView(lh.buffer);
    lv.setUint32(0,0x04034b50,true);lv.setUint16(4,20,true);lv.setUint16(6,0x0800,true);
    lv.setUint16(12,23853,true); // Deterministic DOS date: 2026-09-13.
    lv.setUint32(14,crc,true);lv.setUint32(18,data.length,true);lv.setUint32(22,data.length,true);lv.setUint16(26,path.length,true);lh.set(path,30);
    local.push(lh,data);
    const ch=new Uint8Array(46+path.length),cv=new DataView(ch.buffer);
    cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x0800,true);cv.setUint16(14,23853,true);
    cv.setUint32(16,crc,true);cv.setUint32(20,data.length,true);cv.setUint32(24,data.length,true);cv.setUint16(28,path.length,true);cv.setUint32(42,offset,true);ch.set(path,46);
    central.push(ch);centralSize+=ch.length;offset+=lh.length+data.length;
  }
  const end=new Uint8Array(22),ev=new DataView(end.buffer);
  ev.setUint32(0,0x06054b50,true);ev.setUint16(8,names.length,true);ev.setUint16(10,names.length,true);ev.setUint32(12,centralSize,true);ev.setUint32(16,offset,true);
  return concat([...local,...central,end]);
}
/** Read only bounded STORE archives created by this app. Never extracts to a filesystem. */
export function readZipStore(bytes:Uint8Array):Record<string,Uint8Array> {
  if(bytes.length>16777216||bytes.length<22)throw new Error('Invalid archive size.');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),decoder=new TextDecoder('utf-8',{fatal:true});
  const out:Record<string,Uint8Array>=Object.create(null) as Record<string,Uint8Array>;
  const entries:{name:string;offset:number;crc:number;size:number}[]=[];
  let at=0;
  while(at+4<=bytes.length&&view.getUint32(at,true)===0x04034b50){
    if(entries.length>=128||at+30>bytes.length)throw new Error('Archive entry budget exceeded or truncated header.');
    const flags=view.getUint16(at+6,true),method=view.getUint16(at+8,true),crc=view.getUint32(at+14,true),size=view.getUint32(at+18,true),raw=view.getUint32(at+22,true),nameSize=view.getUint16(at+26,true),extra=view.getUint16(at+28,true);
    if(method!==0||(flags&9)!==0||size!==raw||size>8388608)throw new Error('Only bounded, unencrypted ZIP STORE entries are supported by this verifier.');
    const start=at+30+nameSize+extra,end=start+size;
    if(end>bytes.length||nameSize<1||nameSize>180)throw new Error('Archive bounds invalid.');
    const name=decoder.decode(bytes.subarray(at+30,at+30+nameSize));
    if(!/^[a-zA-Z0-9_.\-/]+$/.test(name)||name.startsWith('/')||name.split('/').some(p=>!p||p==='.'||p==='..')||Object.hasOwn(out,name))throw new Error('Unsafe or duplicate archive entry.');
    const data=bytes.slice(start,end);if(crc32(data)!==crc)throw new Error(`CRC mismatch for ${name}.`);
    out[name]=data;entries.push({name,offset:at,crc,size});at=end;
  }
  const centralOffset=at;
  for(const entry of entries){
    if(at+46>bytes.length||view.getUint32(at,true)!==0x02014b50)throw new Error('Central directory missing.');
    const n=view.getUint16(at+28,true),extra=view.getUint16(at+30,true),comment=view.getUint16(at+32,true);
    const end=at+46+n+extra+comment;if(end>bytes.length)throw new Error('Truncated central directory.');
    if(decoder.decode(bytes.subarray(at+46,at+46+n))!==entry.name||view.getUint32(at+16,true)!==entry.crc||view.getUint32(at+20,true)!==entry.size||view.getUint32(at+42,true)!==entry.offset)throw new Error('Central/local archive mismatch.');
    at=end;
  }
  if(at+22!==bytes.length||view.getUint32(at,true)!==0x06054b50||view.getUint16(at+8,true)!==entries.length||view.getUint16(at+10,true)!==entries.length||view.getUint32(at+12,true)!==at-centralOffset||view.getUint32(at+16,true)!==centralOffset)throw new Error('Invalid archive end record.');
  return out;
}
