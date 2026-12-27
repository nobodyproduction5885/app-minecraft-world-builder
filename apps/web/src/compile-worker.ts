import { compile } from '../../../packages/core/compiler.js';
import { ValidationError,messageOf } from '../../../packages/core/types.js';
const ctx=globalThis as unknown as {onmessage:((event:MessageEvent)=>void)|null;postMessage:(message:unknown)=>void};
ctx.onmessage=event=>{
  const {id,manifest}=event.data as {id:number;manifest:unknown};
  try { ctx.postMessage({id,plan:compile(manifest)}); }
  catch(error) { ctx.postMessage({id,error:messageOf(error),diagnostics:error instanceof ValidationError?error.diagnostics:[]}); }
};
