import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {defaultManifest} from '../dist/packages/core/defaults.js';
import {defaultManifest as browserDefault} from '../web/dist/packages/core/defaults.js';
import {compile} from '../dist/packages/core/compiler.js';
import {exportPack} from '../dist/packages/export/pack.js';
import {exportPack as browserExport} from '../web/dist/packages/export/pack.js';

const root = new URL('../', import.meta.url);
const read = relative => fs.readFile(new URL(relative, root), 'utf8');
const canonical = JSON.parse(await read('worlds/four-base-war/world.manifest.json'));
const runtime = {
  main: await read('packages/runtime/bedrock-main.js'),
  engine: await read('dist/packages/runtime/engine.js'),
  types: await read('dist/packages/core/types.js')
};

test('fresh shared template equals the supplied Four Base War manifest', () => {
  assert.deepEqual(defaultManifest(), canonical,
    'The fresh editor/CLI template drifted from the supplied map. Update the shared default, then rebuild.');
});

test('fresh browser and CLI templates compile to the canonical map hash', () => {
  const expected = compile(canonical).planHash;
  assert.equal(compile(defaultManifest()).planHash, expected);
  assert.equal(compile(browserDefault()).planHash, expected);
});

test('fresh browser export is byte-identical to the canonical CLI map export', async () => {
  const webRuntime = {
    main: await read('web/runtime/main.js'),
    engine: await read('web/runtime/engine.js'),
    types: await read('web/runtime/types.js')
  };
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  assert.equal(digest(browserExport(browserDefault(), webRuntime).bytes),
    digest(exportPack(canonical, runtime).bytes));
});

test('compiled browser assets match the CLI/core distribution recursively', async () => {
  const directory = new URL('dist/', root);
  async function check(dir, relative = '') {
    for (const entry of await fs.readdir(dir, {withFileTypes: true})) {
      const name = relative + entry.name;
      if (entry.isDirectory()) await check(new URL(entry.name + '/', dir), name + '/');
      else if (entry.isFile()) assert.deepEqual(
        await fs.readFile(new URL(name, directory)),
        await fs.readFile(new URL('web/dist/' + name, root)),
        `Browser distribution is stale: ${name}`);
    }
  }
  await check(directory);
});

test('fresh template copies cannot mutate later defaults or the canonical fixture', () => {
  const untouched = defaultManifest();
  const edited = defaultManifest();
  edited.revision += 1;
  edited.loadout.tnt = 0;
  edited.placements.push({id: 'private-tower', prefab: 'tower', x: 40, y: 0, z: 40, rotation: 0});
  assert.deepEqual(defaultManifest(), untouched);
  assert.equal(canonical.placements.length, 0);
});
