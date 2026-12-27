import { validateManifest } from './schema.js';
import { ValidationError, type WorldManifest } from './types.js';

/** Copy data to a NEW project ID. The original and its revision are unchanged. */
export function copyWorldAsNew(source:unknown,id:string,name:string):WorldManifest {
  const original=validateManifest(source);
  if(typeof id!=='string'||id===original.id)
    throw new ValidationError([{path:'id',message:'A copied world requires a distinct new project ID.'}]);
  const next=structuredClone(original);
  next.id=id;
  next.name=name;
  // New deterministic pack UUID follows from the different project ID.
  // Revision and all authoring choices remain exactly as copied.
  return validateManifest(next);
}
