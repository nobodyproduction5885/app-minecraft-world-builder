import type { RuntimeSources } from '../../../packages/export/pack.js';
import {saveNativeFile} from './native-bridge.js';
declare global {interface Window {__MWB_EMBEDDED_RUNTIME__?:RuntimeSources}}
export async function saveFile(name:string,bytes:Uint8Array,mime='application/octet-stream'):Promise<boolean> {
  const native=await saveNativeFile(name,bytes);
  if(native!==undefined)return native; // A rejected native call never silently downloads instead.
  const url=URL.createObjectURL(new Blob([bytes],{type:mime}));const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);return true;
}
export async function saveText(name:string,text:string):Promise<boolean>{return saveFile(name,new TextEncoder().encode(text),'application/json');}
export async function copyText(text:string):Promise<void>{
  try{await navigator.clipboard.writeText(text);return;}catch{const element=document.createElement('textarea');element.value=text;element.style.position='fixed';element.style.opacity='0';document.body.append(element);element.select();const ok=document.execCommand('copy');element.remove();if(!ok)throw new Error('Clipboard access was denied. Select and copy the displayed command manually.');}
}
let runtime:Promise<RuntimeSources>|undefined;
export function loadRuntime():Promise<RuntimeSources>{
  if(window.__MWB_EMBEDDED_RUNTIME__)return Promise.resolve(window.__MWB_EMBEDDED_RUNTIME__);
  if(!runtime)runtime=Promise.all(['main','engine','types','encounters','wave-engine'].map(async name=>{const response=await fetch(new URL(`runtime/${name}.js`,document.baseURI));if(!response.ok)throw new Error(`Runtime asset missing: ${name}. Start the packaged application, not an isolated HTML file.`);return await response.text();})).then(([main,engine,types,encounters,waveEngine])=>({main:main!,engine:engine!,types:types!,encounters:encounters!,waveEngine:waveEngine!})).catch(e=>{runtime=undefined;throw e;});
  return runtime;
}
