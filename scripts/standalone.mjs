import fs from 'node:fs/promises';import path from 'node:path';import{createRequire}from'node:module';import{spawnSync}from'node:child_process';
/** Deterministic, dependency-free runtime bundle; TypeScript is only a build tool. */
export async function buildStandalone(root){
  const require=createRequire(import.meta.url);let ts;try{ts=require('typescript');}catch{const r=spawnSync(process.platform==='win32'?'npm.cmd':'npm',['root','-g'],{encoding:'utf8',shell:process.platform==='win32'});if(r.status!==0)throw new Error('Cannot locate the TypeScript build dependency. Run npm install.');ts=require(path.join(r.stdout.trim(),'typescript'));}
  const modules=new Map();
  async function visit(id){if(modules.has(id))return;const text=await fs.readFile(path.join(root,'dist',id),'utf8');modules.set(id,text);
    // Only module declarations are dependencies. Exported pack source may itself
    // contain import text inside strings, templates or comments.
    const source=ts.createSourceFile(id,text,ts.ScriptTarget.ES2022,true,ts.ScriptKind.JS);
    for(const statement of source.statements){
      if(!(ts.isImportDeclaration(statement)||ts.isExportDeclaration(statement)))continue;
      const module=statement.moduleSpecifier;
      if(!module||!ts.isStringLiteral(module))continue;
      const spec=module.text;
      if(!spec.startsWith('.'))throw new Error(`External browser import is not allowed: ${spec}`);
      await visit(path.posix.normalize(path.posix.join(path.posix.dirname(id),spec)));
    }
  }
  await visit('apps/web/src/main.js');await visit('apps/web/src/compile-worker.js');
  function bundle(entry,asyncEntry=false){
    const bodies=[];
    for(const [id,source]of [...modules].sort(([a],[b])=>a.localeCompare(b))){
      const code=ts.transpileModule(source.replaceAll('import.meta.url',JSON.stringify('https://standalone.invalid/'+id)),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,sourceMap:false}}).outputText;
      bodies.push(`${JSON.stringify(id)}:${id==='apps/web/src/main.js'?'async ':''}function(require,module,exports){\n${code}\n}`);
    }
    return `(function(){'use strict';const modules={${bodies.join(',\n')}};const cache=Object.create(null);function resolve(base,spec){if(!spec.startsWith('.'))throw Error('No external imports');const a=base.split('/');a.pop();for(const s of spec.split('/')){if(s==='..')a.pop();else if(s!=='.')a.push(s);}return a.join('/');}function load(id){if(cache[id])return cache[id].exports;const fn=modules[id];if(!fn)throw Error('Missing module '+id);const m={exports:{}};cache[id]=m;fn(s=>load(resolve(id,s)),m,m.exports);return m.exports;}const entry=${JSON.stringify(entry)};${asyncEntry?`const m={exports:{}};modules[entry](s=>load(resolve(entry,s)),m,m.exports).catch(e=>{console.error(e);document.getElementById('app').textContent='World Builder could not start: '+e.message;});`:`load(entry);`}})();`;
  }
  const runtime={main:await fs.readFile(path.join(root,'packages/runtime/bedrock-main.js'),'utf8'),engine:await fs.readFile(path.join(root,'dist/packages/runtime/engine.js'),'utf8'),types:await fs.readFile(path.join(root,'dist/packages/core/types.js'),'utf8'),encounters:await fs.readFile(path.join(root,'packages/runtime/encounters.js'),'utf8'),waveEngine:await fs.readFile(path.join(root,'packages/runtime/war-wave-engine.js'),'utf8')};
  const worker=bundle('apps/web/src/compile-worker.js');const app=bundle('apps/web/src/main.js',true);
  const css=await fs.readFile(path.join(root,'apps/web/public/styles.css'),'utf8');
  const icon='data:image/svg+xml;base64,'+Buffer.from(await fs.readFile(path.join(root,'apps/web/public/mark.svg'))).toString('base64');
  const code=`window.__MWB_EMBEDDED_RUNTIME__=${JSON.stringify(runtime)};window.__MWB_WORKER_SOURCE__=${JSON.stringify(worker)};window.__MWB_ICON__=${JSON.stringify(icon)};\n${app}`;
  // page.set_content on Windows can reinterpret raw UTF-8 bytes as Latin-1.
  // Keep the standalone document ASCII-only; JavaScript decodes these escapes
  // back to the exact Unicode strings used by the module app and pack exporter.
  const asciiCode=code.replace(/[^\x00-\x7F]/g,c=>`\\u${c.codePointAt(0).toString(16).padStart(4,'0')}`);
  const html=`<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="dark"><title>World Builder · Four Base War</title><link rel="icon" href="${icon}"><style>${css.replaceAll('</style','<\\/style')}</style></head><body><div id="app" aria-label="Minecraft World Builder"></div><noscript>This app requires JavaScript enabled in your browser.</noscript><script>${asciiCode.replaceAll('</script','<\\/script')}</script></body></html>`;
  await fs.writeFile(path.join(root,'World Builder.html'),html);
  console.log('Standalone World Builder.html created; no Node.js installation is needed for the visual editor.');
}
