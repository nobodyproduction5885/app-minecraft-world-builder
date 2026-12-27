export type V3=[number,number,number];
export const subtract=(a:V3,b:V3):V3=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
export const dot=(a:V3,b:V3)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export const cross=(a:V3,b:V3):V3=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export const normalize=(v:V3):V3=>{const d=Math.hypot(...v)||1;return [v[0]/d,v[1]/d,v[2]/d];};
export function lookAt(eye:V3,target:V3):Float32Array {
  const z=normalize(subtract(eye,target)),x=normalize(cross([0,1,0],z)),y=cross(z,x);
  return new Float32Array([x[0],y[0],z[0],0,x[1],y[1],z[1],0,x[2],y[2],z[2],0,-dot(x,eye),-dot(y,eye),-dot(z,eye),1]);
}
export function ortho(left:number,right:number,bottom:number,top:number,near:number,far:number):Float32Array {
  return new Float32Array([2/(right-left),0,0,0,0,2/(top-bottom),0,0,0,0,-2/(far-near),0,-(right+left)/(right-left),-(top+bottom)/(top-bottom),-(far+near)/(far-near),1]);
}
export function multiply(a:Float32Array,b:Float32Array):Float32Array {
  const out=new Float32Array(16);
  for(let c=0;c<4;c++)for(let r=0;r<4;r++){let n=0;for(let k=0;k<4;k++)n+=a[k*4+r]!*b[c*4+k]!;out[c*4+r]=n;}
  return out;
}
export function transform(m:Float32Array,p:V3):V3 {
  const w=m[3]!*p[0]+m[7]!*p[1]+m[11]!*p[2]+m[15]!;
  return [(m[0]!*p[0]+m[4]!*p[1]+m[8]!*p[2]+m[12]!)/w,(m[1]!*p[0]+m[5]!*p[1]+m[9]!*p[2]+m[13]!)/w,(m[2]!*p[0]+m[6]!*p[1]+m[10]!*p[2]+m[14]!)/w];
}
export function inverse(a:Float32Array):Float32Array {
  // Gauss-Jordan with partial pivoting. Used for picking, not the render hot path.
  const m=Array.from({length:4},(_,r)=>[...Array.from({length:4},(_,c)=>a[c*4+r]!),...Array.from({length:4},(_,c)=>r===c?1:0)]);
  for(let col=0;col<4;col++) {
    let pivot=col;for(let r=col+1;r<4;r++)if(Math.abs(m[r]![col]!)>Math.abs(m[pivot]![col]!))pivot=r;
    if(Math.abs(m[pivot]![col]!)<1e-12)throw new Error('Singular camera matrix.');
    [m[col],m[pivot]]=[m[pivot]!,m[col]!];
    const d=m[col]![col]!;for(let c=0;c<8;c++)m[col]![c]=m[col]![c]!/d;
    for(let r=0;r<4;r++)if(r!==col){const f=m[r]![col]!;for(let c=0;c<8;c++)m[r]![c]=m[r]![c]!-f*m[col]![c]!;}
  }
  return new Float32Array(Array.from({length:16},(_,i)=>m[i%4]![4+Math.floor(i/4)]!));
}
export function rayBox(origin:V3,direction:V3,min:V3,max:V3):number|undefined {
  let near=-Infinity,far=Infinity;
  for(let i=0;i<3;i++) {
    if(Math.abs(direction[i]!)<1e-8) { if(origin[i]!<min[i]!||origin[i]!>max[i]!)return undefined; continue; }
    let a=(min[i]!-origin[i]!)/direction[i]!,b=(max[i]!-origin[i]!)/direction[i]!;
    if(a>b)[a,b]=[b,a];near=Math.max(near,a);far=Math.min(far,b);if(near>far)return undefined;
  }
  return far<0?undefined:Math.max(near,0);
}
