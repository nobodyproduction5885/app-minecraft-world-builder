import type { BlockSpec, Rotation, Theme, Vec3 } from './types.js';
export interface Box { min: Vec3; max: Vec3; block: BlockSpec }
export interface Geometry { boxes: Box[]; min: Vec3; max: Vec3; chest?: Vec3; chests?: Vec3[] }
export function rotate(p: Vec3, rotation: Rotation): Vec3 {
  switch (rotation) {
    case 0: return { ...p };
    case 90: return { x:-p.z,y:p.y,z:p.x };
    case 180: return { x:-p.x,y:p.y,z:-p.z };
    case 270: return { x:p.z,y:p.y,z:-p.x };
  }
}
export function translated(p: Vec3, offset: Vec3, rotation: Rotation): Vec3 {
  const r=rotate(p,rotation); return {x:r.x+offset.x,y:r.y+offset.y,z:r.z+offset.z};
}
export function rotateBlock(block: BlockSpec, rotation: Rotation): BlockSpec {
  const states = { ...block.states };
  // Bedrock horizontal facing: north=2, south=3, west=4, east=5.
  const cycle = [3,4,2,5];
  if (typeof states.facing_direction === 'number' && cycle.includes(states.facing_direction)) {
    states.facing_direction = cycle[(cycle.indexOf(states.facing_direction) + rotation/90) % 4]!;
  }
  if (typeof states.direction === 'number' && Number.isInteger(states.direction) && states.direction >= 0 && states.direction <= 3) {
    states.direction = (states.direction + rotation / 90) % 4;
  }
  return { id:block.id, states };
}
export const block = (id: string, states: BlockSpec['states'] = {}): BlockSpec => ({ id:id.startsWith('minecraft:') ? id : `minecraft:${id}`, states });
const AIR=block('air');

/** Solid geometry is compiled once; rendering and Minecraft use the resulting same cells. */
export function prefabGeometry(prefab: string, theme: Theme, accent='minecraft:white_wool', options?: { starterStorage?: 'single'|'double'; frontGate?: 'open'|'oak-fence-gate' }): Geometry {
  const boxes: Box[] = [];
  const stone=block(theme==='stone' ? 'stone_bricks' : 'sandstone');
  const base=block(theme==='stone' ? 'cobblestone' : 'smooth_sandstone');
  const wood=block('oak_planks');
  const add=(a:number,b:number,c:number,d:number,e:number,f:number,material:BlockSpec) => boxes.push({min:{x:a,y:b,z:c},max:{x:d,y:e,z:f},block:material});
  const shell=(x1:number,z1:number,x2:number,z2:number,y1:number,y2:number,material:BlockSpec) => {
    add(x1,y1,z1,x2,y2,z1,material); add(x1,y1,z2,x2,y2,z2,material);
    add(x1,y1,z1,x1,y2,z2,material); add(x2,y1,z1,x2,y2,z2,material);
  };
  let min: Vec3={x:0,y:1,z:0},max: Vec3={x:0,y:1,z:0},chest:Vec3|undefined,chests:Vec3[]|undefined;
  switch (prefab) {
    case 'fort': {
      min={x:-16,y:1,z:-16}; max={x:16,y:13,z:16};
      add(-16,1,-16,16,13,16,AIR);
      add(-16,1,-16,16,1,16,base);
      add(-16,2,-16,-14,6,16,stone); add(14,2,-16,16,6,16,stone);
      add(-16,2,-16,16,6,-14,stone); add(-16,2,14,16,6,16,stone);
      for (let p=-16;p<=16;p+=2) {
        add(p,7,-16,p,7,-16,stone); add(p,7,16,p,7,16,stone);
        add(-16,7,p,-16,7,p,stone); add(16,7,p,16,7,p,stone);
      }
      // Mirrored tower shells, with broad platforms at wall height and open interiors.
      for (const x of [-16,10]) for (const z of [-16,10]) {
        shell(x,z,x+6,z+6,2,9,stone);
        add(x,6,z,x+6,6,z+6,wood);
        for (const xx of [x,x+2,x+4,x+6]) { add(xx,10,z,xx,10,z,stone); add(xx,10,z+6,xx,10,z+6,stone); }
        for (const zz of [z,z+2,z+4,z+6]) { add(x,10,zz,x,10,zz,stone); add(x+6,10,zz,x+6,10,zz,stone); }
        // Wall-walk access at height 7 and protected ground entry.
        const innerX=x<0 ? x+6 : x;
        add(innerX,2,z+2,innerX,4,z+4,AIR);
        add(innerX,7,z+2,innerX,8,z+4,AIR);
      }
      // Front gate and rear escape route are genuinely passable, not visual decals.
      add(-2,2,14,2,5,16,AIR); add(-1,2,-16,1,4,-14,AIR);
      add(-3,6,14,3,6,16,wood);
      if (options?.frontGate==='oak-fence-gate') {
        // Five independently interactable vanilla gates close the full entrance.
        const gate=block('fence_gate',{direction:0,in_wall_bit:false,open_bit:false});
        for (const x of [-2,-1,0,1,2]) add(x,2,16,x,2,16,gate);
      }
      // Central keep and roof; three-wide external steps make roof access walkable.
      add(-5,1,-9,5,1,-1,wood); shell(-5,-9,5,-1,2,5,stone);
      add(-5,6,-9,5,6,-1,wood); add(-1,2,-1,1,4,-1,AIR);
      for (let i=0;i<5;i++) add(6,2,4-i,8,2+i,4-i,stone);
      add(5,6,-1,8,6,0,wood);
      // A second staircase reaches the outside wall walk.
      for (let i=0;i<5;i++) add(-9-i,2,7,-9-i,2+i,9,stone);
      add(-14,6,7,-13,6,9,stone);
      add(-3,2,-5,-3,2,-5,block('chest',{facing_direction:3})); chest={x:-3,y:2,z:-5};
      if (options?.starterStorage==='double') { add(-2,2,-5,-2,2,-5,block('chest',{facing_direction:3})); chests=[chest,{x:-2,y:2,z:-5}]; }
      add(3,4,-8,3,4,-8,block('glowstone'));
      add(0,7,-7,0,11,-7,block('oak_log')); add(1,10,-7,4,12,-7,block(accent));
      // Ground-level team stripe and a lit, uncluttered spawn room entrance.
      add(-2,1,4,2,1,8,block(accent));
      break;
    }
    case 'war-station': {
      // Fixed symmetric spawner-themed outpost; actual enemy waves are scripted,
      // not uncontrolled native mob-spawner block entities.
      min={x:-2,y:1,z:-2}; max={x:2,y:5,z:2};
      add(-2,1,-2,2,5,2,AIR);
      add(-2,1,-2,2,1,2,base);
      for(const x of [-2,2]) for(const z of [-2,2]) add(x,2,z,x,4,z,block('iron_bars'));
      add(-2,5,-2,2,5,-2,stone); add(-2,5,2,2,5,2,stone);
      add(-2,5,-2,-2,5,2,stone); add(2,5,-2,2,5,2,stone);
      // Destroying this specific block disables its station.
      add(0,2,0,0,2,0,block('glowstone'));
      add(-1,2,-1,-1,2,-1,block('iron_bars'));
      add(1,2,-1,1,2,-1,block('iron_bars'));
      add(-1,2,1,-1,2,1,block('iron_bars'));
      add(1,2,1,1,2,1,block('iron_bars'));
      break;
    }
    case 'tower': {
      min={x:-4,y:1,z:-4}; max={x:4,y:12,z:4};
      add(-4,1,-4,4,12,4,AIR); add(-4,1,-4,4,1,4,base); shell(-4,-4,4,4,2,10,stone);
      add(-1,2,4,1,4,4,AIR); add(-4,8,-4,4,8,4,wood);
      for(let i=-4;i<=4;i+=2) { add(i,11,-4,i,11,-4,stone); add(i,11,4,i,11,4,stone); }
      add(2,9,0,2,12,0,block('oak_log')); add(3,11,0,4,12,0,block(accent));
      // Stair core and an opening through its platform.
      for(let i=0;i<7;i++) add(-2,2,-3+i,0,2+i,-3+i,stone);
      add(-2,8,-3,0,10,2,AIR);
      break;
    }
    case 'wall': {
      min={x:-6,y:1,z:-1}; max={x:6,y:6,z:1};
      add(-6,1,-1,6,6,1,AIR); add(-6,1,-1,6,5,1,stone);
      for(let i=-6;i<=6;i+=2) add(i,6,-1,i,6,1,stone);
      break;
    }
    case 'bunker': {
      min={x:-6,y:1,z:-5}; max={x:6,y:6,z:5};
      add(-6,1,-5,6,6,5,AIR); add(-6,1,-5,6,1,5,base); shell(-6,-5,6,5,2,4,stone);
      add(-6,5,-5,6,5,5,stone); add(-1,2,5,1,3,5,AIR);
      add(-4,3,-5,-2,3,-5,AIR); add(2,3,-5,4,3,-5,AIR);
      for(let i=0;i<4;i++) add(-5+i,2,2,-5+i,2+i,3,wood);
      add(-2,5,2,-1,5,3,AIR);
      break;
    }
    case 'supply-cache': {
      min={x:-2,y:1,z:-2}; max={x:2,y:4,z:2};
      add(-2,1,-2,2,4,2,AIR); add(-2,1,-2,2,1,2,wood);
      add(0,2,0,0,2,0,block('chest',{facing_direction:3})); chest={x:0,y:2,z:0};
      add(-2,2,-2,-2,4,-2,stone); add(2,2,-2,2,4,-2,stone); add(-2,4,-2,2,4,-2,block(accent));
      break;
    }
    case 'cover': {
      min={x:-3,y:1,z:-2}; max={x:3,y:3,z:2};
      add(-3,1,-2,3,3,2,AIR); add(-3,1,-2,3,1,2,base);
      add(-3,2,-2,3,3,-2,stone); add(-3,2,-1,-3,2,1,stone); add(3,2,-1,3,2,1,stone);
      break;
    }
    default: throw new Error(`Unknown built-in prefab: ${prefab}`);
  }
  return { boxes,min,max,...(chest ? {chest} : {}),...(chests ? {chests} : {}) };
}
