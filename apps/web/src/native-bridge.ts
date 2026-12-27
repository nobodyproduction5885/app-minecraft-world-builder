/** Small public Tauri 2 bridge. Browser-only contributors never need Tauri packages. */
declare global {
  interface Window {
    __TAURI__?: {
      core?: {
        invoke: <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
      };
    };
  }
}

const MAX_MANIFEST=131072;
const MAX_PNG=8*1024*1024;
const MAX_PACK=16*1024*1024;
const BASE64_BLOCK=24*1024; // Must be divisible by three to concatenate btoa output.

function invokeNative(): (<T>(command:string,args?:Record<string,unknown>)=>Promise<T>)|undefined {
  const api=window.__TAURI__;
  if(!api)return undefined;
  if(typeof api.core?.invoke!=='function')throw new Error('Native Tauri core bridge is unavailable; no browser fallback was attempted.');
  return api.core.invoke.bind(api.core);
}

function typeAndLimit(name:string):number {
  if(name.length<6||name.length>120||!/^[a-z0-9][a-z0-9._-]*\.(json|mcpack|png)$/.test(name))
    throw new Error('Native save requires a simple .json, .mcpack, or .png filename (up to 120 characters).');
  const ext=name.slice(name.lastIndexOf('.')+1).toLowerCase();
  return ext==='json'?MAX_MANIFEST:ext==='png'?MAX_PNG:MAX_PACK;
}

function boundedBase64(bytes:Uint8Array):string {
  let encoded='';
  for(let start=0;start<bytes.length;start+=BASE64_BLOCK){
    const chunk=bytes.subarray(start,start+BASE64_BLOCK);
    const binary=Array.from(chunk,byte=>String.fromCharCode(byte)).join('');
    encoded+=btoa(binary);
  }
  return encoded;
}

/** undefined = browser mode, null = native user cancellation, string = native file text. */
export async function openNativeManifest():Promise<string|null|undefined> {
  const invoke=invokeNative();
  if(!invoke)return undefined;
  const result=await invoke<unknown>('open_manifest');
  if(result===null)return null;
  if(typeof result!=='string'||new TextEncoder().encode(result).length>MAX_MANIFEST)
    throw new Error('Native open returned malformed or oversized manifest data.');
  return result;
}

/** undefined = browser mode, false = native cancellation, true = native saved file. */
export async function saveNativeFile(name:string,bytes:Uint8Array):Promise<boolean|undefined> {
  const invoke=invokeNative();
  if(!invoke)return undefined;
  if(!(bytes instanceof Uint8Array)||bytes.byteLength>typeAndLimit(name))
    throw new Error('Native save payload exceeds its file-type budget.');
  const result=await invoke<unknown>('save_file',{name,dataB64:boundedBase64(bytes)});
  if(result===null)return false;
  if(typeof result!=='string'||!result||result.length>4096)
    throw new Error('Native save returned malformed completion data; inspect the selected destination.');
  return true;
}
