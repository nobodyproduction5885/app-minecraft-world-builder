import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {buildStandalone} from '../../scripts/standalone.mjs';

async function fixture(main,run){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'mwb-standalone-'));
  try{
    const files={
      'dist/apps/web/src/main.js':main,
      'dist/apps/web/src/compile-worker.js':'export const worker=true;',
      'dist/apps/web/src/value.js':'export const value="bundled-value";',
      'dist/apps/web/src/forward.js':'export {value} from "./value.js";',
      'dist/packages/runtime/engine.js':'export const engine=true;',
      'dist/packages/core/types.js':'export {};',
      'packages/runtime/bedrock-main.js':'// Bedrock runtime',
      'packages/runtime/encounters.js':'// Encounter runtime',
      'packages/runtime/war-wave-engine.js':'// Wave runtime',
      'apps/web/public/styles.css':'body { color: white; }',
      'apps/web/public/mark.svg':'<svg xmlns="http://www.w3.org/2000/svg"/>'
    };
    for(const [name,content] of Object.entries(files)){
      const target=path.join(root,name);
      await fs.mkdir(path.dirname(target),{recursive:true});
      await fs.writeFile(target,content);
    }
    await run(root);
  }finally{await fs.rm(root,{recursive:true,force:true});}
}

test('standalone follows module declarations without treating generated import text as dependencies',async()=>{
  await fixture([
    'import {value} from "./forward.js";',
    '// import "./missing-comment.js";',
    'const generated = `import "./encounters.js";\\n${value}`;',
    'const description = "from \'not-a-module\'";',
    'globalThis.fixture={generated,description};'
  ].join('\n'),async root=>{
    await buildStandalone(root);
    const html=await fs.readFile(path.join(root,'World Builder.html'),'utf8');
    assert.match(html,/bundled-value/);
    assert.match(html,/encounters\.js/);
    assert.match(html,/not-a-module/);
  });
});

test('standalone still refuses actual external module imports',async()=>{
  await fixture('import "external-package";',async root=>{
    await assert.rejects(buildStandalone(root),/External browser import is not allowed: external-package/);
    await assert.rejects(fs.stat(path.join(root,'World Builder.html')),{code:'ENOENT'});
  });
});
