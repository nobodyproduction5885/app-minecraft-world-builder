import type {WorldManifest} from './types.js';
/** Shared data mutation primitive. Only an existing path may be changed; never eval or prototype traversal. */
export function setField(manifest:WorldManifest,path:string,value:unknown):void {
  if(!/^[a-zA-Z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)*$/.test(path)||path.split('.').some(p=>['__proto__','constructor','prototype'].includes(p)))throw new Error('Invalid field path.');
  const keys=path.split('.');let object=manifest as unknown as Record<string,unknown>;
  for(const key of keys.slice(0,-1)){if(!Object.hasOwn(object,key))throw new Error('Field path does not exist.');const next=object[key];if(next===null||typeof next!=='object')throw new Error('Field path does not exist.');object=next as Record<string,unknown>;}
  const key=keys.at(-1)!;
  // These are the only backward-compatible additions. An imported revision-2 manifest
  // remains byte-for-byte unchanged until the user deliberately changes one control.
  const optionalLayoutField=keys.length===2&&keys[0]==='layout'&&['starterStorage','frontGate'].includes(key);
  if(!Object.hasOwn(object,key)&&!optionalLayoutField)throw new Error('Field does not exist.');object[key]=value;
}
