import { HARD_LIMITS } from './defaults.js';
import { makeLoadout } from './loadout.js';
import { ValidationError, type Diagnostic, type WorldManifest } from './types.js';
export const BUILTINS = ['fort','tower','wall','bunker','supply-cache','cover'] as const;
const ID = /^[a-z][a-z0-9-]{0,39}$/;

function inspectJson(value: unknown): void {
  const queue: { value: unknown; depth: number }[] = [{ value, depth: 0 }];
  const seen = new WeakSet<object>();
  let nodes = 0;
  while (queue.length) {
    const entry = queue.pop()!;
    if (++nodes > HARD_LIMITS.objectNodes || entry.depth > HARD_LIMITS.jsonDepth) {
      throw new ValidationError([{ path: '$', message: 'JSON node/depth budget exceeded.' }]);
    }
    const v = entry.value;
    if (v === null || ['string','boolean','number'].includes(typeof v)) {
      if (typeof v === 'number' && !Number.isFinite(v)) throw new ValidationError([{ path:'$', message:'Non-finite numbers are not allowed.' }]);
      if (typeof v === 'string' && v.length > HARD_LIMITS.manifestBytes) throw new ValidationError([{ path:'$', message:'Text exceeds the manifest budget.' }]);
      continue;
    }
    if (typeof v !== 'object') throw new ValidationError([{ path:'$', message:'Only plain JSON data is allowed.' }]);
    if (seen.has(v)) throw new ValidationError([{ path:'$', message:'Cyclic or shared object references are not JSON data.' }]);
    seen.add(v);
    if (!Array.isArray(v) && ![Object.prototype, null].includes(Object.getPrototypeOf(v))) throw new ValidationError([{ path:'$', message:'Only plain JSON objects are allowed.' }]);
    const descriptors = Object.getOwnPropertyDescriptors(v);
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (Array.isArray(v) && key === 'length') continue;
      if (['__proto__','constructor','prototype'].includes(key) || descriptor.get || descriptor.set) {
        throw new ValidationError([{ path:'$', message:'Unsafe property name or accessor rejected.' }]);
      }
      queue.push({ value: descriptor.value, depth: entry.depth + 1 });
    }
  }
}

export function validateManifest(input: unknown): WorldManifest {
  inspectJson(input);
  if (new TextEncoder().encode(JSON.stringify(input)).length > HARD_LIMITS.manifestBytes) {
    throw new ValidationError([{ path:'$', message:'Manifest exceeds 128 KiB.' }]);
  }
  const errors: Diagnostic[] = [];
  const bad = (path: string, message: string) => { if (errors.length < 40) errors.push({ path, message }); };
  const obj = (v: unknown, path: string, keys: string[], optional: string[]=[]): Record<string, unknown> => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) { bad(path, 'Expected an object.'); return {}; }
    const o = v as Record<string, unknown>;
    for (const key of keys) if (!optional.includes(key) && !Object.hasOwn(o,key)) bad(`${path}.${key}`,'Required property is missing.');
    for (const key of Object.keys(o)) if (!keys.includes(key)) bad(`${path}.${key}`,'Unknown property; likely a typo or unsupported feature.');
    return o;
  };
  const integer = (v: unknown, path: string, min: number, max: number) => {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max) bad(path,`Expected an integer from ${min} to ${max}.`);
  };
  const choice = (v: unknown, path: string, values: readonly unknown[]) => { if (!values.includes(v)) bad(path,`Expected one of ${values.join(', ')}.`); };
  const bool = (v: unknown, path: string) => choice(v,path,[true,false]);
  const id = (v: unknown, path: string) => { if (typeof v !== 'string' || !ID.test(v)) bad(path,'Use 1–40 lowercase letters, digits or hyphens; begin with a letter.'); };
  const list = (v: unknown, path: string, max: number): unknown[] => { if (!Array.isArray(v)) { bad(path,'Expected an array.'); return []; } if (v.length > max) bad(path,`At most ${max} entries are allowed.`); return v.slice(0,max); };
  const m = obj(input,'$', ['schemaVersion','revision','id','name','layoutSeed','terrain','bounds','layout','loadout','safety','placements','blueprints','actors','scenes','encounters'],['encounters']);
  choice(m.schemaVersion,'schemaVersion',['1.0']); integer(m.revision,'revision',1,65535); id(m.id,'id');
  if (typeof m.name !== 'string' || !m.name.trim() || m.name.length > 64 || /[\x00-\x1f\x7f§]/.test(m.name)) bad('name','Use 1–64 visible characters.');
  integer(m.layoutSeed,'layoutSeed',0,2147483647);
  choice(m.terrain,'terrain',['flat']);
  const bounds = obj(m.bounds,'bounds',['halfSize','maxY']);
  integer(bounds.halfSize,'bounds.halfSize',64,HARD_LIMITS.halfSize);
  integer(bounds.maxY,'bounds.maxY',16,HARD_LIMITS.maxY);
  const layout = obj(m.layout,'layout',['radius','theme','roads','center','cover','starterStorage','frontGate'],['starterStorage','frontGate']);
  integer(layout.radius,'layout.radius',48,200); choice(layout.theme,'layout.theme',['stone','sandstone']);
  for (const key of ['roads','center','cover']) bool(layout[key],`layout.${key}`);
  if (Object.hasOwn(layout,'starterStorage')) choice(layout.starterStorage,'layout.starterStorage',['single','double']);
  if (Object.hasOwn(layout,'frontGate')) choice(layout.frontGate,'layout.frontGate',['open','oak-fence-gate']);
  if (typeof bounds.halfSize === 'number' && typeof layout.radius === 'number' && layout.radius + 17 > bounds.halfSize) bad('layout.radius','The forts extend beyond the build boundary. Reduce the radius or enlarge the boundary.');
  const gear = obj(m.loadout,'loadout',['tier','protection','sharpness','power','unbreaking','featherFalling','infinity','food','arrows','goldenApples','tnt','cobblestone','stoneBricks','planks']);
  choice(gear.tier,'loadout.tier',['diamond','netherite']); bool(gear.infinity,'loadout.infinity');
  for (const [key,max] of [['protection',4],['sharpness',5],['power',5],['unbreaking',3],['featherFalling',4],['food',256],['arrows',256],['goldenApples',64],['tnt',64],['cobblestone',512],['stoneBricks',512],['planks',512]] as const) integer(gear[key],`loadout.${key}`,0,max);
  if (gear.infinity === true && gear.arrows === 0) bad('loadout.arrows','Infinity still requires at least one arrow.');
  const safetyKeys = ['maxCells','maxOperations','maxInstances','maxReferenceDepth','maxRepeatCount','maxChunks','cellsPerTick','allowDestructiveOverwrite'];
  const safety = obj(m.safety,'safety',safetyKeys);
  for (const key of safetyKeys.slice(0,-1) as (keyof typeof HARD_LIMITS)[]) integer(safety[key],`safety.${key}`,1,HARD_LIMITS[key]);
  choice(safety.allowDestructiveOverwrite,'safety.allowDestructiveOverwrite',[false]);
  if (Object.hasOwn(m,'encounters')) {
    const encounters=obj(m.encounters,'encounters',['mode']);
    choice(encounters.mode,'encounters.mode',['off','light','siege']);
    if(encounters.mode!=='off'&&typeof m.revision==='number'&&m.revision<4) bad('revision','Enabled war-zone encounters require a separate pack revision of 4 or later.');
  }
  if (Array.isArray(m.actors) && m.actors.length) bad('actors','NPC execution is reserved for a later version; non-empty actors cannot be exported.'); else list(m.actors,'actors',0);
  if (Array.isArray(m.scenes) && m.scenes.length) bad('scenes','Scene execution is reserved for a later version; non-empty scenes cannot be exported.'); else list(m.scenes,'scenes',0);
  const placements = list(m.placements,'placements',HARD_LIMITS.placements);
  const blueprints = list(m.blueprints,'blueprints',HARD_LIMITS.blueprints);
  const placementIds = new Set<string>();
  const refs: { ref: unknown; path: string }[] = [];
  const coordinates = (o: Record<string,unknown>, path: string) => {
    for (const k of ['x','z']) integer(o[k],`${path}.${k}`,-256,256);
    integer(o.y,`${path}.y`,0,32); choice(o.rotation,`${path}.rotation`,[0,90,180,270]);
  };
  placements.forEach((v,i) => {
    const path = `placements[${i}]`;
    const o = obj(v,path,['id','prefab','x','y','z','rotation']);
    id(o.id,`${path}.id`); coordinates(o,path); refs.push({ ref:o.prefab, path:`${path}.prefab` });
    if (typeof o.id === 'string') { if (placementIds.has(o.id) || ['north','east','south','west','center','cover-1','cover-2','cover-3','cover-4'].includes(o.id)) bad(`${path}.id`,'Duplicate or reserved placement ID.'); placementIds.add(o.id); }
  });
  const custom = new Map<string, { parts: { ref: string; count: number }[] }>();
  blueprints.forEach((v,i) => {
    const path = `blueprints[${i}]`, o = obj(v,path,['id','parts']); id(o.id,`${path}.id`);
    if (typeof o.id === 'string' && (!o.id.startsWith('custom-') || custom.has(o.id))) bad(`${path}.id`,'Custom IDs must begin with custom- and be unique.');
    const parts: { ref: string; count: number }[] = [];
    if (Array.isArray(o.parts) && o.parts.length === 0) bad(`${path}.parts`,'A blueprint must contain at least one part.');
    list(o.parts,`${path}.parts`,HARD_LIMITS.parts).forEach((part,j) => {
      const pth=`${path}.parts[${j}]`, p=obj(part,pth,['prefab','x','y','z','rotation','repeat']); coordinates(p,pth);
      refs.push({ ref:p.prefab, path:`${pth}.prefab` });
      const r=obj(p.repeat,`${pth}.repeat`,['count','dx','dy','dz']);
      integer(r.count,`${pth}.repeat.count`,1,typeof safety.maxRepeatCount === 'number' ? Math.min(safety.maxRepeatCount,64) : 64);
      for (const k of ['dx','dy','dz']) integer(r[k],`${pth}.repeat.${k}`,-128,128);
      if (typeof p.prefab === 'string' && typeof r.count === 'number') parts.push({ ref:p.prefab, count:r.count });
    });
    if (typeof o.id === 'string') custom.set(o.id,{parts});
  });
  for (const r of refs) if (typeof r.ref !== 'string' || (!BUILTINS.includes(r.ref as typeof BUILTINS[number]) && !custom.has(r.ref))) bad(r.path,'Unknown prefab reference.');
  const depths = new Map<string,number>();
  const visiting = new Set<string>();
  const visit = (key: string, depth: number): number => {
    if (visiting.has(key)) { bad('blueprints',`Recursive reference cycle at ${key}.`); return 99; }
    if (depth > 8) { bad('blueprints','Reference nesting exceeds the hard depth limit.'); return 99; }
    if (!custom.has(key)) return 0;
    if (depths.has(key)) return depths.get(key)!;
    visiting.add(key);
    const result = 1 + Math.max(0,...custom.get(key)!.parts.map(p => visit(p.ref,depth+1)));
    visiting.delete(key); depths.set(key,result); return result;
  };
  for (const key of custom.keys()) {
    const depth = visit(key,0);
    if (typeof safety.maxReferenceDepth === 'number' && depth > safety.maxReferenceDepth) bad('blueprints',`${key} exceeds maxReferenceDepth.`);
  }
  if (!errors.length) {
    const capacity = layout.starterStorage === 'double' ? 54 : 27;
    try { makeLoadout((input as WorldManifest).loadout, capacity); } catch (e) { bad('loadout',e instanceof Error ? e.message : String(e)); }
  }
  if (errors.length) throw new ValidationError(errors);
  return JSON.parse(JSON.stringify(input)) as WorldManifest;
}
export function parseManifest(text: string): WorldManifest {
  if (new TextEncoder().encode(text).length > HARD_LIMITS.manifestBytes) throw new ValidationError([{path:'$',message:'Manifest exceeds 128 KiB.'}]);
  let value: unknown;
  try { value = JSON.parse(text); } catch (error) { throw new ValidationError([{path:'$',message:`Invalid JSON: ${error instanceof Error ? error.message : String(error)}`}]); }
  return validateManifest(value);
}
