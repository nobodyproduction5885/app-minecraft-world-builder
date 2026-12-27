import type { Enchantment, ItemSpec, Loadout } from './types.js';
/** Each returned item occupies exactly one chest slot. Zero quantities are omitted. */
export function makeLoadout(s: Loadout, capacity=27): ItemSpec[] {
  const items: ItemSpec[] = [];
  const ench = (...pairs: [string, number][]): Enchantment[] => pairs.filter(([,n]) => n > 0).map(([id,level]) => ({ id,level }));
  for (const armor of ['helmet', 'chestplate', 'leggings', 'boots']) {
    const e = ench(['protection', s.protection], ['unbreaking', s.unbreaking]);
    if (armor === 'boots' && s.featherFalling > 0) e.push({ id: 'feather_falling', level: s.featherFalling });
    items.push({ id: `minecraft:${s.tier}_${armor}`, count: 1, enchantments: e });
  }
  items.push({ id: `minecraft:${s.tier}_sword`, count: 1, enchantments: ench(['sharpness', s.sharpness], ['unbreaking', s.unbreaking]) });
  items.push({ id: 'minecraft:bow', count: 1, enchantments: ench(['power', s.power], ['unbreaking', s.unbreaking], ['infinity', s.infinity ? 1 : 0]) });
  items.push({ id: 'minecraft:shield', count: 1, enchantments: ench(['unbreaking', s.unbreaking]) });
  for (const tool of ['pickaxe', 'axe']) items.push({ id: `minecraft:${s.tier}_${tool}`, count: 1, enchantments: ench(['unbreaking', s.unbreaking]) });
  items.push({ id: 'minecraft:flint_and_steel', count: 1, enchantments: [] });
  items.push({ id: 'minecraft:water_bucket', count: 1, enchantments: [] });
  for (const [id,count] of [
    ['cooked_beef',s.food], ['arrow',s.arrows], ['golden_apple',s.goldenApples], ['tnt',s.tnt],
    ['cobblestone',s.cobblestone], ['stone_bricks',s.stoneBricks], ['oak_planks',s.planks]
  ] as [string,number][]) {
    for (let left = count; left > 0; left -= 64) items.push({ id: `minecraft:${id}`, count: Math.min(left,64), enchantments: [] });
  }
  if (!Number.isSafeInteger(capacity) || ![27,54].includes(capacity)) throw new Error('Starting chest capacity must be 27 or 54 slots.');
  if (items.length > capacity) throw new Error(`Loadout requires ${items.length} slots; this starter chest has ${capacity}. Reduce resources.`);
  return items;
}
