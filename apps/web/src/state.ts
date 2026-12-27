import { validateManifest } from '../../../packages/core/schema.js';
import type { WorldManifest } from '../../../packages/core/types.js';
export class ManifestStore {
  private value:WorldManifest;
  private past:WorldManifest[]=[];
  private future:WorldManifest[]=[];
  constructor(initial:unknown){this.value=validateManifest(initial);}
  get manifest():WorldManifest{return structuredClone(this.value);}
  get canUndo():boolean{return this.past.length>0;}
  get canRedo():boolean{return this.future.length>0;}
  replace(value:unknown):void{const next=validateManifest(value);this.past.push(this.value);if(this.past.length>80)this.past.shift();this.future=[];this.value=next;}
  edit(change:(draft:WorldManifest)=>void):void{const next=this.manifest;change(next);this.replace(next);}
  undo():void{const prev=this.past.pop();if(prev){this.future.push(this.value);this.value=prev;}}
  redo():void{const next=this.future.pop();if(next){this.past.push(this.value);this.value=next;}}
}
export {setField} from '../../../packages/core/edit.js';
