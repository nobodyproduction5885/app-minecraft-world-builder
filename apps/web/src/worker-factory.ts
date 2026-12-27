declare global {interface Window {__MWB_WORKER_SOURCE__?:string;__MWB_ICON__?:string}}
let blobUrl:string|undefined;
/** The standalone HTML and module app use identical compiled worker logic. */
export function createCompilerWorker():Worker {
  if(window.__MWB_WORKER_SOURCE__){blobUrl??=URL.createObjectURL(new Blob([window.__MWB_WORKER_SOURCE__],{type:'text/javascript'}));return new Worker(blobUrl);}
  return new Worker(new URL('./compile-worker.js',import.meta.url),{type:'module'});
}
export function disposeWorkerSource():void{if(blobUrl){URL.revokeObjectURL(blobUrl);blobUrl=undefined;}}
