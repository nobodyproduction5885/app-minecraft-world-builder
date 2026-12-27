import type { WorldManifest } from './types.js';
export const HARD_LIMITS = Object.freeze({
  manifestBytes: 131072, objectNodes: 10000, jsonDepth: 32,
  maxCells: 250000, maxOperations: 1000000, maxInstances: 256,
  maxReferenceDepth: 8, maxRepeatCount: 64, maxChunks: 256,
  cellsPerTick: 256, halfSize: 256, maxY: 48,
  placements: 64, blueprints: 32, parts: 32
});
export function defaultManifest(): WorldManifest {
  return {
    schemaVersion: '1.0', revision: 3, id: 'four-base-war', name: 'Four Base War',
    layoutSeed: 20260913, terrain: 'flat', bounds: { halfSize: 220, maxY: 32 },
    layout: { radius: 160, theme: 'stone', roads: true, center: true, cover: true, starterStorage: 'double', frontGate: 'oak-fence-gate' },
    loadout: {
      tier: 'diamond', protection: 4, sharpness: 5, power: 5, unbreaking: 3,
      featherFalling: 4, infinity: true,
      food: 64, arrows: 64, goldenApples: 8, tnt: 16,
      cobblestone: 128, stoneBricks: 128, planks: 128
    },
    safety: {
      maxCells: 250000, maxOperations: 1000000, maxInstances: 128,
      maxReferenceDepth: 8, maxRepeatCount: 64, maxChunks: 192,
      cellsPerTick: 128, allowDestructiveOverwrite: false
    },
    placements: [], blueprints: [], actors: [], scenes: []
  };
}
export const TEAMS = [
  { id: 'north', name: 'North · Red', color: '#e8837e', wool: 'minecraft:red_wool', rotation: 0 as const },
  { id: 'east', name: 'East · Blue', color: '#7cb0ee', wool: 'minecraft:blue_wool', rotation: 90 as const },
  { id: 'south', name: 'South · Green', color: '#85cb93', wool: 'minecraft:green_wool', rotation: 180 as const },
  { id: 'west', name: 'West · Gold', color: '#e6c271', wool: 'minecraft:yellow_wool', rotation: 270 as const }
];
