import test from 'node:test';
import assert from 'node:assert/strict';
import {openNativeManifest,saveNativeFile} from '../dist/apps/web/src/native-bridge.js';

// This checks the public IPC invocation contract with a synthetic host; it
// does NOT substitute for a packaged Tauri/WebView native acceptance run.
const original=globalThis.window;
function withHost(host,fn){
  globalThis.window=host;
  return Promise.resolve().then(fn).finally(()=>{globalThis.window=original;});
}
test('no native Tauri global means the browser path remains available',async()=>{
  await withHost({},async()=>{
    assert.equal(await openNativeManifest(),undefined);
    assert.equal(await saveNativeFile('test.mcpack',new Uint8Array([1,2])),undefined);
  });
});
test('public Tauri core bridge preserves arbitrary binary file contents',async()=>{
  const bytes=new Uint8Array([0,255,1,128,254,10,0,3]);
  const seen=[];
  await withHost({__TAURI__:{core:{invoke:async(command,args)=>{
    seen.push({command,args});return 'C:\\temp\\test.mcpack';
  }}}},async()=>{
    assert.equal(await saveNativeFile('test.mcpack',bytes),true);
  });
  assert.equal(seen.length,1);
  assert.equal(seen[0].command,'save_file');
  assert.deepEqual(Buffer.from(seen[0].args.dataB64,'base64'),Buffer.from(bytes));
  assert.equal(seen[0].args.bytes,undefined,'No numeric JSON byte arrays are sent.');
});
test('chunked base64 preserves bytes across a chunk boundary',async()=>{
  const bytes=new Uint8Array(50003).map((_,i)=>i%251);
  let data;
  await withHost({__TAURI__:{core:{invoke:async(_name,args)=>{data=args.dataB64;return 'saved.mcpack';}}}},async()=>{
    assert.equal(await saveNativeFile('saved.mcpack',bytes),true);
  });
  assert.deepEqual(Buffer.from(data,'base64'),Buffer.from(bytes));
});
test('native dialog cancellation does not report a successful save/open',async()=>{
  await withHost({__TAURI__:{core:{invoke:async()=>null}}},async()=>{
    assert.equal(await saveNativeFile('test.mcpack',new Uint8Array(10)),false);
    assert.equal(await openNativeManifest(),null);
  });
});
test('errors, malformed native responses and native-global misconfiguration never trigger browser fallback',async()=>{
  await withHost({__TAURI__:{core:{invoke:async()=>{throw Error('DENIED');}}}},async()=>{
    await assert.rejects(saveNativeFile('test.mcpack',new Uint8Array(2)),/DENIED/);
  });
  await withHost({__TAURI__:{core:{invoke:async()=>123}}},async()=>{
    await assert.rejects(saveNativeFile('test.mcpack',new Uint8Array(2)),/malformed/);
    await assert.rejects(openNativeManifest(),/malformed/);
  });
  await withHost({__TAURI__:{}},async()=>{
    await assert.rejects(saveNativeFile('test.mcpack',new Uint8Array(2)),/unavailable/);
  });
});
test('oversized and invalid native export requests fail before invocation',async()=>{
  let calls=0;
  await withHost({__TAURI__:{core:{invoke:async()=>{calls++;return 'saved';}}}},async()=>{
    await assert.rejects(saveNativeFile('../oops.mcpack',new Uint8Array(2)),/filename/);
    await assert.rejects(saveNativeFile('foo.json',new Uint8Array(131073)),/budget/);
    await assert.rejects(saveNativeFile('foo.mcpack',new Uint8Array(16777217)),/budget/);
  });
  assert.equal(calls,0);
});
