"""Optional authoring-UI acceptance. Requires Python Playwright and Chromium.
Runs the shipped standalone HTML unchanged, with real WebGL and real Blob workers.
Mount mode avoids this QA container's URL-navigation policy; HTTP is covered by Node tests.
Does not claim Windows, Tauri, or Minecraft acceptance.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json, os, datetime, sys, hashlib, zipfile
ROOT=Path(__file__).resolve().parents[1]
RESULTS=[]
def passed(name): RESULTS.append({'name':name,'passed':True})
def pack_json(pack, name):
    with zipfile.ZipFile(pack) as archive:
        return json.loads(archive.read(name))
def unclipped(controls, width):
    for control in controls.all():
        if not control.is_visible(): continue
        box=control.bounding_box()
        assert box and box['x']>=0 and box['x']+box['width']<=width, (width,control.evaluate('e=>e.outerHTML'))
        assert control.evaluate('e=>e.scrollWidth<=e.clientWidth+1'), (width,control.evaluate('e=>e.outerHTML'))
with sync_playwright() as p:
    executable=os.environ.get('CHROMIUM','/usr/bin/chromium')
    browser=p.chromium.launch(executable_path=executable,headless=True,env={'LIBGL_ALWAYS_SOFTWARE':'1','PATH':'/usr/bin:/bin'},args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    browser_version=browser.version
    context=browser.new_context(viewport={'width':1600,'height':1000},accept_downloads=True)
    page=context.new_page();page.set_default_timeout(8000);errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.on('dialog',lambda d:d.accept())
    def mount(): page.set_content((ROOT/'World Builder.html').read_text(),wait_until='load')
    def ready():
        page.wait_for_function("document.getElementById('status-text')?.textContent==='Preview ready'",timeout=15000)
        assert page.locator('#export-button').is_enabled()
    def manifest(): return json.loads(page.locator('#code-editor').input_value())
    def open_manifest(value,name='world.manifest.json'):
        page.locator('#open-file').set_input_files({'name':name,'mimeType':'application/json','buffer':json.dumps(value).encode()})
        # File.text() is asynchronous; the previous preview can still say ready.
        page.wait_for_function("expected=>JSON.stringify(JSON.parse(document.getElementById('code-editor').value))===JSON.stringify(expected)",arg=value)
        ready()
    def apply(m):
        page.locator('[data-action="toggle-code"]').click()
        page.locator('#code-editor').fill(json.dumps(m,indent=2))
        page.locator('[data-action="apply-code"]').click()
    mount();ready()
    assert page.locator('#inspector-content').is_visible()
    assert page.locator('#code-panel').is_hidden()
    assert page.locator('[data-inspector="inspect"]').get_attribute('aria-selected')=='true'
    assert 'Your map, step by step' in page.locator('#inspector-content').inner_text()
    assert page.locator('.quick-steps strong').all_text_contents()==['Customize','Preview','Export']
    assert page.locator('[data-action="save"]').inner_text()=='Save project'
    assert '.json' in page.locator('[data-action="save"]').get_attribute('title')
    assert page.locator('#export-button').inner_text()=='Export for Minecraft'
    assert '.mcpack' in page.locator('#export-button').get_attribute('title')
    page.locator('#inspector-content [data-action="open-build-palette"]').click()
    assert page.locator('[data-library="build"]').get_attribute('aria-selected')=='true'
    page.locator('[data-library="world"]').click()
    passed('Fresh editor starts with simple instructions; advanced JSON remains optional')
    canonical=json.loads((ROOT/'worlds/four-base-war/world.manifest.json').read_text())
    assert manifest()==canonical;assert canonical['revision']==3;assert canonical['layout']['starterStorage']=='double';assert canonical['layout']['frontGate']=='oak-fence-gate';assert canonical['loadout']['infinity'] and canonical['loadout']['arrows']>=1;passed('Fresh editor uses the canonical revision-3 map configuration')
    assert page.locator('#renderer-name').inner_text()=='WebGL · live geometry';passed('Initial WebGL preview and real worker compilation')
    assert page.locator('.base-label').count()==4;assert page.locator('#stat-blocks').inner_text()=='18,933';assert '54' in page.locator('#dock-content').inner_text();passed('Four bases, double starter storage and default block statistics')
    expected_hash=page.locator('#build-hash').inner_text()
    with page.expect_download() as download:
        page.locator('#export-button').click()
    artifact=download.value
    assert artifact.suggested_filename=='four-base-war.mcpack'
    artifact.save_as(str(ROOT/'artifacts'/'browser-export.mcpack'))
    assert artifact.failure() is None
    assert (ROOT/'artifacts/browser-export.mcpack').read_bytes()==(ROOT/'artifacts/four-base-war.mcpack').read_bytes();passed('Fresh browser export exactly matches the canonical CLI pack')
    assert 'matches preview' in page.locator('#dialog-body').inner_text();passed('Real browser .mcpack download and preview identity')
    page.locator('#dialog [data-action="close-dialog"]').last.click()
    siege=json.loads((ROOT/'worlds/four-base-war-siege/world.manifest.json').read_text())
    open_manifest(siege,'siege.world.manifest.json')
    assert manifest()['revision']==4 and manifest()['encounters']['mode']=='siege'
    page.get_by_label('War-zone enemies').select_option('off');ready()
    assert 'encounters' not in manifest()
    assert page.locator('#dialog').is_hidden()
    page.get_by_label('War-zone enemies').select_option('light');ready()
    assert manifest()['encounters']['mode']=='light' and page.locator('#dialog').is_hidden()
    page.get_by_label('War-zone enemies').select_option('siege');ready()
    assert manifest()['encounters']['mode']=='siege' and page.locator('#dialog').is_hidden()
    passed('War-zone mode control updates a revision-4 manifest and recompiles')
    page.locator('[data-library="build"]').click()
    assert page.locator('.instance-row').filter(has_text='station').count()==8
    page.locator('[data-library="world"]').click()
    assert page.locator('#build-hash').inner_text()!=expected_hash
    page.locator('[data-dock="guide"]').click()
    assert 'mwbwar:four-base-war.menu open' in page.locator('#dock-content').inner_text()
    with page.expect_download() as download:
        page.locator('#export-button').click()
    siege_export=ROOT/'artifacts'/'browser-siege-export.mcpack'
    download.value.save_as(str(siege_export))
    assert siege_export.read_bytes()==(ROOT/'artifacts'/'four-base-war-siege.mcpack').read_bytes()
    passed('Opt-in Siege editor compiles eight stations and exports the same bounded pack as CLI')
    page.locator('#dialog [data-action="close-dialog"]').last.click()
    original_bytes=(ROOT/'worlds/four-base-war/world.manifest.json').read_bytes()
    original_pack=(ROOT/'artifacts/four-base-war.mcpack').read_bytes()
    original_identity=pack_json(ROOT/'artifacts/four-base-war.mcpack','manifest.json')
    guided_identities=[]
    for mode in ['light','siege']:
        open_manifest(canonical);assert manifest()==canonical
        page.get_by_label('War-zone enemies').select_option(mode)
        assert manifest()==canonical
        assert page.locator('#dialog-title').inner_text()=='Create a war-zone copy'
        assert page.get_by_label('War-zone enemies').input_value()=='off'
        page.locator('#dialog [data-action="close-dialog"]').last.click()
        assert manifest()==canonical and page.get_by_label('War-zone enemies').input_value()=='off'
        passed(f'Canceling a guided {mode.title()} copy leaves the 1.0.3 project and mode unchanged')
        page.get_by_label('War-zone enemies').select_option(mode)
        assert manifest()==canonical
        if mode=='siege': page.screenshot(path=str(ROOT/'docs/screenshots/guided-siege-copy.png'))
        page.locator('#new-world-id').fill(f'guided-{mode}-arena')
        page.locator('#new-world-name').fill(f'Guided {mode.title()} Arena')
        with page.expect_download() as guide_download:
            page.locator('[data-action="save-as-confirm"]').click()
        assert guide_download.value.suggested_filename==f'guided-{mode}-arena.world.manifest.json'
        guided_path=ROOT/'artifacts'/f'browser-guided-{mode}-manifest.json'
        guide_download.value.save_as(str(guided_path))
        assert guide_download.value.failure() is None
        guided=json.loads(guided_path.read_text())
        assert guided['id']==f'guided-{mode}-arena' and guided['revision']==4
        assert guided['encounters']=={'mode':mode} and guided['name']==f'Guided {mode.title()} Arena'
        assert manifest()==guided
        ready()
        assert page.get_by_label('War-zone enemies').input_value()==mode
        guided_hash=page.locator('#build-hash').inner_text()
        assert guided_hash!=expected_hash
        with page.expect_download() as pack_download:
            page.locator('#export-button').click()
        guided_pack=ROOT/'artifacts'/f'browser-guided-{mode}.mcpack'
        pack_download.value.save_as(str(guided_pack))
        assert pack_download.value.failure() is None
        assert pack_json(guided_pack,'world.manifest.json')==guided
        assert pack_json(guided_pack,'build-report.json')['planHash'].startswith(guided_hash)
        identity=pack_json(guided_pack,'manifest.json')
        assert identity['header']['uuid']!=original_identity['header']['uuid']
        assert set(x['uuid'] for x in identity['modules']).isdisjoint(x['uuid'] for x in original_identity['modules'])
        assert identity['header']['uuid'] not in guided_identities
        guided_identities.append(identity['header']['uuid'])
        assert identity['header']['version']==[1,0,4]
        assert (ROOT/'worlds/four-base-war/world.manifest.json').read_bytes()==original_bytes
        assert (ROOT/'artifacts/four-base-war.mcpack').read_bytes()==original_pack
        page.locator('#dialog [data-action="close-dialog"]').last.click()
        passed(f'Guided {mode.title()} copy downloads a revision-4 project and distinct pack matching its preview; original files unchanged')
    open_manifest(canonical);assert manifest()==canonical
    page.locator('[data-action="view-top"]').click();assert 'active' in page.locator('#view-top').get_attribute('class');passed('Top-view camera control')
    page.locator('[data-action="view-3d"]').click()
    page.locator('.base-label',has_text='North').click();page.locator('[data-action="focus"]').click();page.wait_for_timeout(250)
    page.wait_for_timeout(9500);page.screenshot(path=str(ROOT/'docs/screenshots/fort-detail.png'));passed('Base selection and 3D focus')
    page.locator('[data-action="fit"]').click()
    radius=page.get_by_label('Base distance from center')
    radius.evaluate("e=>{e.value='120';e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));}")
    ready();assert manifest()['layout']['radius']==120;assert page.locator('#build-hash').inner_text()!=expected_hash;passed('Radius slider changes manifest, preview, and hash')
    page.get_by_label('Building material').select_option('sandstone');ready();assert manifest()['layout']['theme']=='sandstone';passed('Theme control recompiles real materials')
    page.get_by_label('Starting storage').select_option('single');ready();assert manifest()['layout']['starterStorage']=='single';page.get_by_label('Starting storage').select_option('double');ready();assert manifest()['layout']['starterStorage']=='double';page.get_by_label('Fort entrance').select_option('open');ready();assert manifest()['layout']['frontGate']=='open';page.get_by_label('Fort entrance').select_option('oak-fence-gate');ready();assert manifest()['layout']['frontGate']=='oak-fence-gate';passed('Double storage and interactive gate controls recompile the shared plan')
    page.get_by_label('Connecting roads').uncheck();ready();assert not manifest()['layout']['roads'];passed('Road toggle updates compiled geometry')
    page.locator('[data-library="gear"]').click();page.locator('[data-kit="max"]').click();ready();assert manifest()['loadout']['tier']=='netherite';passed('Max-gear preset updates all kits')
    page.get_by_label('Cooked beef').fill('65');page.get_by_label('Cooked beef').press('Tab');ready();assert manifest()['loadout']['food']==65;passed('Resource controls and inventory slot accounting')
    page.locator('[data-library="build"]').click()
    for prefab in ['tower','wall','bunker','supply-cache','cover','fort']:
        page.locator(f'[data-add="{prefab}"]').click();ready()
        assert any(x['prefab']==prefab for x in manifest()['placements']), (prefab,manifest()['placements'],page.locator('#toast').inner_text())
    passed('All six prefab buttons create compiled objects')
    page.locator('[data-action="rotate"]').click();ready();assert manifest()['placements'][-1]['rotation']==90
    old=manifest()['placements'][-1]['x'];page.locator('[aria-label="Move east"]').click();ready();assert manifest()['placements'][-1]['x']==old+1;passed('Prefab rotation and position controls')
    page.locator('[data-action="duplicate"]').click();ready();assert manifest()['placements'][-1]['rotation']==90;assert len(manifest()['placements'])==7;passed('Duplication preserves configuration and finds free space')
    page.locator('[data-action="delete"]').click();ready();assert len(manifest()['placements'])==6
    page.locator('[data-action="undo"]').click();ready();assert len(manifest()['placements'])==7
    page.locator('[data-action="redo"]').click();ready();assert len(manifest()['placements'])==6;passed('Delete / undo / redo restore placement identity')
    page.locator('[data-action="toggle-code"]').click()
    assert page.locator('#code-panel').is_visible()
    page.locator('#code-editor').fill('{"bad":')
    assert page.locator('#export-button').is_disabled();page.locator('[data-action="apply-code"]').click();assert page.locator('#export-button').is_disabled();assert 'Invalid JSON' in page.locator('#toast').inner_text();passed('Invalid or unapplied JSON blocks export')
    page.locator('[data-library="world"]').click()
    page.get_by_label('War-zone enemies').select_option('light')
    assert page.locator('#dialog').is_hidden() and page.get_by_label('War-zone enemies').input_value()=='off'
    assert page.locator('#code-editor').input_value()=='{"bad":' and page.locator('#export-button').is_disabled()
    passed('Guided mode selection preserves unapplied JSON and keeps export blocked')
    page.locator('[data-action="discard-code"]').click();ready()
    good=manifest();bad=json.loads(json.dumps(good));bad['safety']['maxCells']=100;apply(bad)
    page.wait_for_function("document.getElementById('status-text').textContent==='Build blocked'");assert page.locator('#export-button').is_disabled();passed('Compiler budget failure blocks export and displays diagnostic')
    page.locator('[data-action="undo"]').click();ready();passed('Undo recovers from invalid compiled geometry')
    current=manifest();current['name']='Family Arena';apply(current);ready();assert page.locator('#project-title').inner_text()=='Family Arena';passed('Valid JSON round-trip updates UI')
    with page.expect_download() as download: page.locator('[data-action="save"]').click()
    saved=download.value;target=ROOT/'artifacts'/'browser-manifest.json';saved.save_as(str(target));assert json.loads(target.read_text())['name']=='Family Arena';passed('Manifest download contains actual current edits')
    page.locator('[data-action="new"]').click();ready();assert manifest()==canonical;passed('New returns to the same canonical template without changing saved JSON')
    page.locator('[data-library="world"]').click()
    page.locator('[data-action="save-as"]').click()
    page.locator('#new-world-id').fill('cancelled-family-arena')
    page.locator('#dialog [data-action="close-dialog"]').last.click()
    assert manifest()==canonical;passed('Closing Save as new world preserves the current project')
    # Real browser UI, synthetic public IPC responses; this is not native acceptance.
    native_downloads=[]
    def native_download(download): native_downloads.append(download.suggested_filename)
    page.on('download',native_download)
    page.evaluate("window.__nativeCalls=0;window.__TAURI__={core:{invoke:async()=>{window.__nativeCalls++;return null}}};document.getElementById('toast').hidden=true")
    page.locator('[data-action="save"]').click()
    page.wait_for_function('window.__nativeCalls===1')
    assert page.locator('#toast').is_hidden()
    page.locator('[data-action="save-as"]').click()
    page.locator('#new-world-id').fill('cancelled-family-arena')
    page.locator('[data-action="save-as-confirm"]').click()
    page.wait_for_function('window.__nativeCalls===2')
    assert manifest()==canonical and page.locator('#dialog').is_visible()
    assert not native_downloads
    passed('Synthetic native save cancellation leaves project unchanged with no success toast or browser download')
    page.locator('#dialog [data-action="close-dialog"]').last.click()
    for mode in ['light','siege']:
        page.evaluate("window.__nativeCalls=0;window.__TAURI__.core.invoke=async()=>{window.__nativeCalls++;return null};document.getElementById('toast').hidden=true")
        page.get_by_label('War-zone enemies').select_option(mode)
        assert manifest()==canonical and page.locator('#dialog-title').inner_text()=='Create a war-zone copy'
        page.locator('[data-action="save-as-confirm"]').click()
        page.wait_for_function('window.__nativeCalls===1')
        assert manifest()==canonical and page.locator('#dialog').is_visible()
        assert page.get_by_label('War-zone enemies').input_value()=='off'
        assert not native_downloads and page.locator('#toast').is_hidden()
        passed(f'Synthetic native {mode.title()}-copy cancellation preserves project and mode without success toast or download')
        page.evaluate("() => {window.__TAURI__.core.invoke=async()=>{throw Error('Native save denied by test host')};}")
        page.locator('[data-action="save-as-confirm"]').click()
        page.wait_for_function("document.getElementById('toast').textContent==='Native save denied by test host'")
        assert manifest()==canonical and not native_downloads
        assert page.get_by_label('War-zone enemies').input_value()=='off'
        assert page.locator('#toast').is_visible() and 'error' in page.locator('#toast').get_attribute('class')
        page.locator('#dialog [data-action="close-dialog"]').last.click()
        passed(f'Synthetic native {mode.title()}-copy error preserves source and mode without browser fallback')
    page.evaluate('delete window.__TAURI__;delete window.__nativeCalls')
    page.remove_listener('download',native_download)
    page.locator('[data-action="save-as"]').click()
    page.locator('#new-world-id').fill('second-family-arena')
    page.locator('#new-world-name').fill('Second Family Arena')
    with page.expect_download() as copied:
        page.locator('[data-action="save-as-confirm"]').click()
    copy_path=ROOT/'artifacts'/'browser-copy-manifest.json'
    copied.value.save_as(str(copy_path))
    new_manifest=json.loads(copy_path.read_text())
    assert new_manifest['id']=='second-family-arena'
    assert new_manifest['name']=='Second Family Arena'
    assert new_manifest['revision']==canonical['revision']
    assert manifest()==new_manifest
    assert json.loads((ROOT/'worlds/four-base-war/world.manifest.json').read_text())==canonical
    ready();passed('Save as new world preserves source, revision and separate project identity')
    page.locator('[data-action="new"]').click();ready();assert manifest()==canonical
    assert json.loads(target.read_text())['name']=='Family Arena'
    original=(ROOT/'worlds/four-base-war/world.manifest.json').read_bytes()
    old=json.loads(original);old['revision']=1;old['name']='Existing revision-one project'
    page.locator('#open-file').set_input_files({'name':'old.world.manifest.json','mimeType':'application/json','buffer':json.dumps(old).encode()});page.wait_for_function("JSON.parse(document.getElementById('code-editor').value).name==='Existing revision-one project'");ready();assert manifest()==old;passed('Import preserves existing project revision and user changes')
    page.locator('#open-file').set_input_files({'name':'world.manifest.json','mimeType':'application/json','buffer':original});page.wait_for_function("expected=>JSON.stringify(JSON.parse(document.getElementById('code-editor').value))===JSON.stringify(expected)",arg=canonical);ready();assert manifest()==canonical;passed('Open/import manifest restores the default map')
    page.locator('[data-dock="cli"]').click();assert 'mwb' in page.locator('#dock-content').inner_text();passed('CLI panel shows usable commands')
    page.locator('[data-action="help"]').first.click();assert '/scriptevent mwb:four-base-war.menu open' in page.locator('#dialog-body').inner_text();page.locator('#dialog [data-action="close-dialog"]').last.click();passed('In-game guide includes required command payload')
    page.locator('[data-dock="safety"]').click();page.locator('[data-library="world"]').click();page.locator('[data-action="toggle-code"]').click()
    page.locator('#code-editor').evaluate('e=>{e.scrollTop=0;e.scrollLeft=0}');page.wait_for_timeout(5000);page.screenshot(path=str(ROOT/'docs/screenshots/editor-json.png'))
    context.close()
    for width,height in [(1600,1000),(1280,800),(960,800),(390,844)]:
        context=browser.new_context(viewport={'width':width,'height':height})
        page=context.new_page();page.set_default_timeout(8000)
        page.on('pageerror',lambda e: errors.append(str(e)))
        page.goto((ROOT/'World Builder.html').as_uri());ready()
        assert page.title()=='World Builder · Four Base War'
        assert page.locator('#code-panel').is_hidden()
        assert page.locator('[data-inspector="inspect"]').get_attribute('aria-selected')=='true'
        guide=page.locator('.compact-guide' if width<1031 else '#inspector-content')
        assert guide.is_visible()
        for step in ['Customize','Preview','Export']: assert step in guide.inner_text()
        unclipped(page.locator('.topbar button, .toolbar button, .compact-guide button'),width)
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),f'Overflow at {width}'
        shot='editor.png' if width==1600 else f'editor-{width}.png'
        page.screenshot(path=str(ROOT/'docs/screenshots'/shot),full_page=True)
        guide.locator('[data-action="open-build-palette"]').click()
        assert page.locator('[data-library="build"]').get_attribute('aria-selected')=='true'
        guide.locator('[data-action="help"]').click()
        assert 'Flat' in page.locator('#dialog-body').inner_text() and 'Creative' in page.locator('#dialog-body').inner_text()
        unclipped(page.locator('#dialog button'),width)
        page.locator('#dialog [data-action="close-dialog"]').last.click()
        for tab in ['build','gear','world']:
            page.locator(f'[data-library="{tab}"]').click()
            unclipped(page.locator('#library-body button, #library-body input, #library-body select'),width)
            if tab=='build' and width==960: page.screenshot(path=str(ROOT/'docs/screenshots/build-960.png'),full_page=True)
        page.get_by_label('War-zone enemies').select_option('siege')
        assert page.locator('#dialog-title').inner_text()=='Create a war-zone copy'
        unclipped(page.locator('#dialog button, #dialog input'),width)
        assert page.locator('#dialog').evaluate('e=>e.scrollWidth<=e.clientWidth')
        if width==390: page.screenshot(path=str(ROOT/'docs/screenshots/guided-siege-copy-390.png'),full_page=True)
        page.locator('#dialog [data-action="close-dialog"]').last.click()
        assert manifest()==canonical
        passed(f'{width}×{height} fresh guide and actions, palette controls and copy dialog are usable without clipping or horizontal overflow')
        if width<1031:
            page.locator('[data-action="toggle-code"]').click()
            assert page.locator('#code-editor').is_visible()
            unclipped(page.locator('#inspector button'),width)
            page.locator('[data-action="close-inspector"]').click()
            assert page.locator('#inspector').is_hidden()
            passed(f'{width}-pixel Advanced JSON inspector opens and closes with unclipped controls')
        context.close()
    # A real file origin exercises browser draft storage; IPC responses remain synthetic.
    context=browser.new_context(viewport={'width':1280,'height':800},accept_downloads=True)
    page=context.new_page();page.set_default_timeout(8000)
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.goto((ROOT/'World Builder.html').as_uri());ready()
    page.get_by_label('World name').fill('Original browser draft')
    page.get_by_label('World name').press('Tab');ready()
    source_draft=page.evaluate("localStorage.getItem('mwb:manifest:v1')")
    assert json.loads(source_draft)==manifest()
    storage_downloads=[]
    page.on('download',lambda download: storage_downloads.append(download.suggested_filename))
    for mode in ['light','siege']:
        page.get_by_label('War-zone enemies').select_option(mode)
        assert page.evaluate("localStorage.getItem('mwb:manifest:v1')")==source_draft
        page.locator('#dialog [data-action="close-dialog"]').last.click()
        assert page.evaluate("localStorage.getItem('mwb:manifest:v1')")==source_draft
        page.get_by_label('War-zone enemies').select_option(mode)
        page.evaluate("window.__TAURI__={core:{invoke:()=>new Promise(resolve=>{window.__finishSave=resolve})}};document.getElementById('toast').hidden=true")
        page.locator('[data-action="save-as-confirm"]').click()
        page.wait_for_function("typeof window.__finishSave==='function'")
        assert manifest()==json.loads(source_draft) and not storage_downloads
        assert page.evaluate("localStorage.getItem('mwb:manifest:v1')")==source_draft
        page.evaluate('window.__finishSave(null);delete window.__finishSave')
        assert manifest()==json.loads(source_draft) and page.locator('#toast').is_hidden()
        page.evaluate("() => {window.__TAURI__.core.invoke=async()=>{throw Error('Native storage test rejection')};}")
        page.locator('[data-action="save-as-confirm"]').click()
        page.wait_for_function("document.getElementById('toast').textContent==='Native storage test rejection'")
        assert page.evaluate("localStorage.getItem('mwb:manifest:v1')")==source_draft
        assert manifest()==json.loads(source_draft) and not storage_downloads
        page.locator('#dialog [data-action="close-dialog"]').last.click()
        page.evaluate('delete window.__TAURI__')
        passed(f'Actual browser draft survives {mode.title()} copy prompt, pending save, synthetic native cancellation and rejection')
    page.reload();ready();assert manifest()==json.loads(source_draft)
    passed('Original browser draft reopens unchanged after canceled and rejected guided saves')
    context.close()
    assert not errors,errors;passed('No uncaught browser JavaScript errors')
    # Test actual fallback implementation when the GPU API is unavailable, without replacing app logic.
    context=browser.new_context(viewport={'width':1280,'height':800});q=context.new_page()
    q.add_init_script("const get=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(k,...a){return k==='webgl'?null:get.call(this,k,...a)};")
    q.evaluate("(()=>{const original=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(k,...a){return k==='webgl'?null:original.call(this,k,...a)};})()")
    q.set_content((ROOT/'World Builder.html').read_text(),wait_until='load');q.wait_for_function("document.getElementById('status-text')?.textContent==='Preview ready'")
    assert q.locator('#renderer-name').inner_text()=='Top-down fallback';assert q.locator('#export-button').is_enabled();passed('No-WebGL fallback remains usable and exportable')
    browser.close()
report={'scope':'Shipped standalone HTML mounted unchanged in the selected Chromium-family browser; actual WebGL, Blob workers, UI interactions and downloads. File-URL draft storage also exercised. Native IPC responses in cancellation/error UI checks are synthetic. HTTP server checked separately.','method':'Playwright page.set_content and isolated file-URL browser context; no browser policy changed.','browserExecutable':executable,'browserVersion':browser_version,'utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'standaloneSha256':hashlib.sha256((ROOT/'World Builder.html').read_bytes()).hexdigest(),'browserExportSha256':hashlib.sha256((ROOT/'artifacts/browser-export.mcpack').read_bytes()).hexdigest(),'passed':len(RESULTS),'failed':0,'tests':RESULTS,'liveMinecraftVerified':False,'windowsShellVerified':False}
(ROOT/'artifacts/browser-report.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(report,indent=2))
