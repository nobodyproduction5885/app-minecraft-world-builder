/** Data only. Manifests never contain executable JavaScript or raw Minecraft commands. */
export type Rotation = 0 | 90 | 180 | 270;
export type Vec3 = { x: number; y: number; z: number };
export type PrefabId = 'fort' | 'tower' | 'wall' | 'bunker' | 'supply-cache' | 'cover';
export type Theme = 'stone' | 'sandstone';
export interface Placement {
  id: string;
  prefab: string;
  x: number;
  y: number;
  z: number;
  rotation: Rotation;
}
export interface BlueprintPart {
  prefab: string;
  x: number;
  y: number;
  z: number;
  rotation: Rotation;
  repeat: { count: number; dx: number; dy: number; dz: number };
}
export interface Blueprint { id: string; parts: BlueprintPart[] }
export interface Loadout {
  tier: 'diamond' | 'netherite';
  protection: number;
  sharpness: number;
  power: number;
  unbreaking: number;
  featherFalling: number;
  infinity: boolean;
  food: number;
  arrows: number;
  goldenApples: number;
  tnt: number;
  cobblestone: number;
  stoneBricks: number;
  planks: number;
}
export interface Safety {
  maxCells: number;
  maxOperations: number;
  maxInstances: number;
  maxReferenceDepth: number;
  maxRepeatCount: number;
  maxChunks: number;
  cellsPerTick: number;
  allowDestructiveOverwrite: false;
}
export interface WorldManifest {
  schemaVersion: '1.0';
  revision: number;
  id: string;
  name: string;
  layoutSeed: number;
  terrain: 'flat';
  bounds: { halfSize: number; maxY: number };
  layout: {
    radius: number; theme: Theme; roads: boolean; center: boolean; cover: boolean;
    /** Omitted by revision-2 manifests, which retain one 27-slot starter chest. */
    starterStorage?: 'single' | 'double';
    /** Omitted by revision-2 manifests, which retain the open entrance. */
    frontGate?: 'open' | 'oak-fence-gate';
  };
  loadout: Loadout;
  safety: Safety;
  placements: Placement[];
  blueprints: Blueprint[];
  actors: [];
  scenes: [];
  /** Optional 1.0.4+ war-zone preset. Absent means no encounter structures or waves. */
  encounters?: { mode: 'off' | 'light' | 'siege' };
}
export interface Enchantment { id: string; level: number }
export interface ItemSpec { id: string; count: number; enchantments: Enchantment[] }
export interface BlockSpec { id: string; states: Record<string, string | number | boolean> }
export interface ChunkPlan {
  x: number;
  z: number;
  /** Flat groups of four: relative x, relative y, relative z, palette index. */
  cells: number[];
}
export interface ContainerPlan {
  id: string;
  /** The primary chest position; retained for revision-2 plan compatibility. */
  position: Vec3;
  items: ItemSpec[];
  /** Present only for a real multi-block container. */
  positions?: Vec3[];
  /** Present only when the logical inventory is not a 27-slot single chest. */
  capacity?: 54;
}
export interface EncounterStation {
  id: string;
  base: string;
  position: Vec3;
  core: Vec3;
  pads: Vec3[];
}
export interface EncounterPlan {
  mode: 'light' | 'siege';
  intervalTicks: number;
  perWave: number;
  livePerBase: number;
  liveGlobal: number;
  totalCreated: number;
  /** Finite attempt budget, including waves with no nearby players. */
  maxCycles: number;
  stations: EncounterStation[];
}
export interface SpawnPlan { id: string; name: string; position: Vec3; rotation: Rotation; color: string }
export interface InstancePlan {
  id: string; prefab: string; position: Vec3; rotation: Rotation;
  min: Vec3; max: Vec3; color: string;
}
export interface BuildStats {
  cells: number;
  solidBlocks: number;
  airChecks: number;
  operations: number;
  chunks: number;
  instances: number;
  containers: number;
  inventorySlots: number;
  volume: number;
}
export interface BuildPlan {
  version: '1.0';
  compilerVersion: '1.0.0';
  id: string;
  name: string;
  manifestHash: string;
  planHash: string;
  palette: BlockSpec[];
  chunks: ChunkPlan[];
  containers: ContainerPlan[];
  spawns: SpawnPlan[];
  instances: InstancePlan[];
  bounds: WorldManifest['bounds'];
  safety: Safety;
  stats: BuildStats;
  warnings: string[];
  /** Omitted completely from 1.0.2/1.0.3 plans to preserve hashes. */
  encounters?: EncounterPlan;
}
export interface Diagnostic { path: string; message: string }
export class ValidationError extends Error {
  readonly diagnostics: Diagnostic[];
  constructor(diagnostics: Diagnostic[]) {
    super(diagnostics.map(d => `${d.path}: ${d.message}`).join('\n'));
    this.name = 'ValidationError';
    this.diagnostics = diagnostics;
  }
}
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
