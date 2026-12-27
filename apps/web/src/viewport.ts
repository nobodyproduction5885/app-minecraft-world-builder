import type { BuildPlan, InstancePlan } from '../../../packages/core/types.js';
import { cellKey } from '../../../packages/core/compiler.js';
import { inverse,lookAt,multiply,normalize,ortho,rayBox,subtract,transform,type V3 } from './math.js';
const COLORS:Record<string,string>={air:'#000000',stone_bricks:'#98a9ae',cobblestone:'#6b7d85',stone:'#8b999c',smooth_stone:'#aab5b7',sandstone:'#d1bd8b',smooth_sandstone:'#ddc899',oak_planks:'#af8955',oak_log:'#725635',gravel:'#87928a',chest:'#c88b43',oak_fence_gate:'#8f6038',glowstone:'#eed78a',red_wool:'#d56461',blue_wool:'#658ed1',green_wool:'#6caf82',yellow_wool:'#e6bf63',white_wool:'#bec8c4'};
const rgb=(hex:string):V3=>[parseInt(hex.slice(1,3),16)/255,parseInt(hex.slice(3,5),16)/255,parseInt(hex.slice(5,7),16)/255];
export function colorFor(id:string):string { return COLORS[id.replace('minecraft:','')]??'#afc1bf'; }
const FACES:{delta:V3;shade:number;v:V3[]}[]=[
  {delta:[1,0,0],shade:0.82,v:[[1,0,0],[1,1,0],[1,1,1],[1,0,1]]},
  {delta:[-1,0,0],shade:0.64,v:[[0,0,1],[0,1,1],[0,1,0],[0,0,0]]},
  {delta:[0,1,0],shade:1,v:[[0,1,1],[1,1,1],[1,1,0],[0,1,0]]},
  {delta:[0,-1,0],shade:0.48,v:[[0,0,0],[1,0,0],[1,0,1],[0,0,1]]},
  {delta:[0,0,1],shade:0.72,v:[[1,0,1],[1,1,1],[0,1,1],[0,0,1]]},
  {delta:[0,0,-1],shade:0.9,v:[[0,0,0],[0,1,0],[1,1,0],[1,0,0]]}
];
class FloatBuilder {
  private data=new Float32Array(65536); length=0;
  push(...values:number[]):void {
    if(this.length+values.length>9000000)throw new Error('Preview vertex budget exceeded. Reduce the world complexity.');
    if(this.length+values.length>this.data.length){const next=new Float32Array(Math.min(9000000,this.data.length*2));next.set(this.data);this.data=next;}
    this.data.set(values,this.length);this.length+=values.length;
  }
  finish():Float32Array{return this.data.slice(0,this.length);}
}
export interface ViewportHooks { select:(id:string)=>void; rendered:(hash:string)=>void; error:(message:string)=>void }
export class Viewport {
  private gl:WebGLRenderingContext|null=null;
  private program:WebGLProgram|null=null;
  private mesh:WebGLBuffer|null=null;
  private lines:WebGLBuffer|null=null;
  private selection:WebGLBuffer|null=null;
  private meshCount=0;private lineCount=0;private selectionCount=0;
  private plan:BuildPlan|null=null;
  private selected='';private showGrid=true;
  private angle=Math.PI/4;private elevation=0.73;private span=290;private target:V3=[0,0,0];
  private vp=new Float32Array(16);
  private raf=0;private top=false;private fallback=false;private fitMode=true;
  private observer:ResizeObserver;
  private abort=new AbortController();
  private labels:HTMLElement[]=[];
  constructor(private canvas:HTMLCanvasElement,private overlay:HTMLElement,private hooks:ViewportHooks) {
    this.initGl();
    this.observer=new ResizeObserver(()=>{if(this.fitMode)this.span=this.fitSpan();this.request();});this.observer.observe(canvas);
    const {signal}=this.abort;
    let pointer:{x:number;y:number;startX:number;startY:number;pan:boolean;id:number}|null=null;
    canvas.addEventListener('contextmenu',e=>e.preventDefault(),{signal});
    canvas.addEventListener('pointerdown',e=>{if(e.button>2)return;pointer={x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,pan:e.button===2||e.shiftKey,id:e.pointerId};canvas.setPointerCapture(e.pointerId);},{signal});
    canvas.addEventListener('pointermove',e=>{
      if(!pointer)return;
      const dx=e.clientX-pointer.x,dy=e.clientY-pointer.y;pointer.x=e.clientX;pointer.y=e.clientY;
      if(dx||dy)this.fitMode=false;
      if(pointer.pan){const scale=this.span*2/Math.max(1,canvas.clientHeight);this.target[0]-=Math.cos(this.angle)*dx*scale-Math.sin(this.angle)*dy*scale;this.target[2]+=Math.sin(this.angle)*dx*scale+Math.cos(this.angle)*dy*scale;}
      else if(!this.top&&!this.fallback){this.angle-=dx*0.006;this.elevation=Math.min(1.5,Math.max(0.15,this.elevation+dy*0.006));}
      this.request();
    },{signal});
    canvas.addEventListener('pointerup',e=>{if(pointer&&Math.hypot(e.clientX-pointer.startX,e.clientY-pointer.startY)<5)this.pick(e.clientX,e.clientY);pointer=null;if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);},{signal});
    canvas.addEventListener('pointercancel',()=>{pointer=null;},{signal});
    canvas.addEventListener('wheel',e=>{e.preventDefault();this.fitMode=false;this.span=Math.max(8,Math.min(1500,this.span*Math.exp(e.deltaY*0.001)));this.request();},{signal,passive:false});
    canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();this.hooks.error('Graphics context lost. Save your manifest if possible, then reload the editor.');},{signal});
    canvas.addEventListener('webglcontextrestored',()=>{this.initGl();if(this.plan)this.setPlan(this.plan);},{signal});
  }
  private initGl():void {
    try {
      const gl=this.canvas.getContext('webgl',{antialias:true,alpha:true,preserveDrawingBuffer:true});
      if(!gl)throw new Error('WebGL unavailable');
      this.gl=gl;
      const compile=(kind:number,source:string):WebGLShader=>{const shader=gl.createShader(kind);if(!shader)throw new Error('Shader allocation failed.');gl.shaderSource(shader,source);gl.compileShader(shader);if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){const message=gl.getShaderInfoLog(shader);gl.deleteShader(shader);throw new Error(message??'Shader compilation failed.');}return shader;};
      const vs=compile(gl.VERTEX_SHADER,'attribute vec3 a_position; attribute vec3 a_color; uniform mat4 u_matrix; varying vec3 v_color; void main(){gl_Position=u_matrix*vec4(a_position,1.0);v_color=a_color;}');
      const fs=compile(gl.FRAGMENT_SHADER,'precision mediump float; varying vec3 v_color; void main(){gl_FragColor=vec4(v_color,1.0);}');
      const program=gl.createProgram();if(!program)throw new Error('Program allocation failed.');gl.attachShader(program,vs);gl.attachShader(program,fs);gl.linkProgram(program);gl.deleteShader(vs);gl.deleteShader(fs);
      if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(program)??'Link failed.');
      if(this.program)gl.deleteProgram(this.program);this.program=program;gl.enable(gl.DEPTH_TEST);this.fallback=false;
    } catch(error) { console.warn('World Builder: 3D renderer unavailable; using the top-down fallback.',error);this.fallback=true;this.gl=null;this.canvas.dataset.renderer='top-down-fallback'; }
  }
  setPlan(plan:BuildPlan):void {
    const first=!this.plan;this.plan=plan;
    if(first)this.fit();
    this.labels.forEach(e=>e.remove());this.labels=plan.spawns.map(s=>{const button=document.createElement('button');button.className='base-label';button.textContent=s.name.split(' · ')[0]!;button.style.setProperty('--team',s.color);button.title=`Select ${s.name}`;button.addEventListener('click',()=>this.hooks.select(s.id));this.overlay.append(button);return button;});
    if(!this.fallback)this.buildMesh(plan);
    this.select(this.selected);this.request();
  }
  select(id:string):void {
    this.selected=id;
    const instance=this.plan?.instances.find(i=>i.id===id);
    const gl=this.gl;
    if(gl&&instance) {
      const a=instance.min,b=instance.max,c=rgb('#b4f4ce'),v=new FloatBuilder();
      const corners:V3[]=[[a.x-.15,a.y-.15,a.z-.15],[b.x+1.15,a.y-.15,a.z-.15],[b.x+1.15,a.y-.15,b.z+1.15],[a.x-.15,a.y-.15,b.z+1.15],[a.x-.15,b.y+1.15,a.z-.15],[b.x+1.15,b.y+1.15,a.z-.15],[b.x+1.15,b.y+1.15,b.z+1.15],[a.x-.15,b.y+1.15,b.z+1.15]];
      for(const [x,y]of[[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]])v.push(...corners[x!]!,...c,...corners[y!]!,...c);
      if(this.selection)gl.deleteBuffer(this.selection);this.selection=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,this.selection);const array=v.finish();gl.bufferData(gl.ARRAY_BUFFER,array,gl.STATIC_DRAW);this.selectionCount=array.length/6;
    } else this.selectionCount=0;
    this.labels.forEach((e,i)=>e.classList.toggle('selected',this.plan?.spawns[i]?.id===id));this.request();
  }
  private fitSpan():number {const aspect=Math.max(1,this.canvas.clientWidth)/Math.max(1,this.canvas.clientHeight);return (this.plan?.bounds.halfSize??220)*1.31*Math.max(1,1.2/aspect);}
  fit():void {this.fitMode=true;this.target=[0,0,0];this.span=this.fitSpan();this.angle=Math.PI/4;this.elevation=0.73;this.request();}
  focus(id:string):void {const i=this.plan?.instances.find(i=>i.id===id);if(i){this.fitMode=false;this.target=[i.position.x,4,i.position.z];this.span=Math.max(28,(i.max.x-i.min.x)*1.1);this.request();}}
  view(top:boolean):void{this.top=top;this.angle=top?0:Math.PI/4;this.request();}
  grid(enabled:boolean):void{this.showGrid=enabled;this.request();}
  // Keep the label ASCII in the shipped script so page.set_content does not
  // reinterpret its UTF-8 bullet on Windows Playwright transport.
  get rendererName():string{return this.fallback?'Top-down fallback':'WebGL \u00b7 live geometry';}
  private buildMesh(plan:BuildPlan):void {
    const gl=this.gl!;const v=new FloatBuilder(),lines=new FloatBuilder(),map=new Map<number,number>();
    const cells:number[]=[];
    for(const chunk of plan.chunks)for(let i=0;i<chunk.cells.length;i+=4){const x=chunk.cells[i]!,y=chunk.cells[i+1]!,z=chunk.cells[i+2]!,p=chunk.cells[i+3]!;if(p){map.set(cellKey(x,y,z),p);cells.push(x,y,z,p);}}
    const colors=plan.palette.map(p=>rgb(colorFor(p.id)));
    for(let i=0;i<cells.length;i+=4){const x=cells[i]!,y=cells[i+1]!,z=cells[i+2]!,p=cells[i+3]!,color=colors[p]!;
      for(const face of FACES){const nx=x+face.delta[0],ny=y+face.delta[1],nz=z+face.delta[2];if(Math.abs(nx)<=256&&Math.abs(nz)<=256&&ny>=1&&ny<=48&&map.has(cellKey(nx,ny,nz)))continue;
        for(const j of[0,1,2,0,2,3]){const q=face.v[j]!;v.push(x+q[0],y+q[1],z+q[2],color[0]*face.shade,color[1]*face.shade,color[2]*face.shade);}
      }
    }
    const half=plan.bounds.halfSize;
    const tile=32;
    for(let x=-half;x<=half;x+=tile)for(let z=-half;z<=half;z+=tile){const x2=Math.min(half+1,x+tile),z2=Math.min(half+1,z+tile),c=rgb((Math.floor((x+half)/tile)+Math.floor((z+half)/tile))%2?'#354e44':'#385249');for(const p of[[x,0.995,z],[x2,0.995,z],[x2,0.995,z2],[x,0.995,z],[x2,0.995,z2],[x,0.995,z2]])v.push(...p,...c);}
    const gridColor=rgb('#425e52'),edge=rgb('#799486');
    for(let x=-Math.floor(half/16)*16;x<=half;x+=16){lines.push(x,1.008,-half,...gridColor,x,1.008,half+1,...gridColor);lines.push(-half,1.008,x,...gridColor,half+1,1.008,x,...gridColor);}
    for(const [a,b]of[[[-half,-half],[half+1,-half]],[[half+1,-half],[half+1,half+1]],[[half+1,half+1],[-half,half+1]],[[-half,half+1],[-half,-half]]])lines.push(a![0]!,1.02,a![1]!,...edge,b![0]!,1.02,b![1]!,...edge);
    if(this.mesh)gl.deleteBuffer(this.mesh);if(this.lines)gl.deleteBuffer(this.lines);
    this.mesh=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,this.mesh);const m=v.finish();gl.bufferData(gl.ARRAY_BUFFER,m,gl.STATIC_DRAW);this.meshCount=m.length/6;
    this.lines=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,this.lines);const l=lines.finish();gl.bufferData(gl.ARRAY_BUFFER,l,gl.STATIC_DRAW);this.lineCount=l.length/6;
  }
  private request():void{if(!this.raf)this.raf=requestAnimationFrame(()=>{this.raf=0;try{this.draw();}catch(e){this.hooks.error(e instanceof Error?e.message:String(e));}});}
  private draw():void {
    if(!this.plan)return;
    const w=Math.max(1,this.canvas.clientWidth),h=Math.max(1,this.canvas.clientHeight),dpr=Math.min(2,window.devicePixelRatio||1);
    if(this.canvas.width!==Math.round(w*dpr)||this.canvas.height!==Math.round(h*dpr)){this.canvas.width=Math.round(w*dpr);this.canvas.height=Math.round(h*dpr);}
    const aspect=w/h;
    const elevation=this.top?Math.PI/2-0.001:this.elevation;
    const eye:V3=[this.target[0]+Math.sin(this.angle)*Math.cos(elevation)*1000,this.target[1]+Math.sin(elevation)*1000,this.target[2]+Math.cos(this.angle)*Math.cos(elevation)*1000];
    this.vp=multiply(ortho(-this.span*aspect,this.span*aspect,-this.span,this.span,0.1,3000),lookAt(eye,this.target));
    if(this.fallback){this.drawFallback(w,h,dpr);return;}
    const gl=this.gl!,program=this.program!;gl.viewport(0,0,this.canvas.width,this.canvas.height);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.useProgram(program);gl.uniformMatrix4fv(gl.getUniformLocation(program,'u_matrix'),false,this.vp);
    const pos=gl.getAttribLocation(program,'a_position'),color=gl.getAttribLocation(program,'a_color');
    const draw=(buffer:WebGLBuffer|null,count:number,mode:number)=>{if(!buffer||!count)return;gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.enableVertexAttribArray(pos);gl.enableVertexAttribArray(color);gl.vertexAttribPointer(pos,3,gl.FLOAT,false,24,0);gl.vertexAttribPointer(color,3,gl.FLOAT,false,24,12);gl.drawArrays(mode,0,count);};
    draw(this.mesh,this.meshCount,gl.TRIANGLES);if(this.showGrid)draw(this.lines,this.lineCount,gl.LINES);draw(this.selection,this.selectionCount,gl.LINES);
    this.plan.spawns.forEach((s,i)=>{const p=transform(this.vp,[s.position.x,18,s.position.z]);const e=this.labels[i]!;e.style.left=`${(p[0]+1)*w/2}px`;e.style.top=`${(1-p[1])*h/2}px`;e.hidden=Math.abs(p[0])>1.1||Math.abs(p[1])>1.1;});
    this.canvas.dataset.renderer='webgl';this.canvas.dataset.planHash=this.plan.planHash;this.hooks.rendered(this.plan.planHash);
  }
  private drawFallback(w:number,h:number,dpr:number):void {
    // The fallback uses a second canvas because a WebGL canvas cannot become a 2D canvas.
    let canvas=this.overlay.querySelector<HTMLCanvasElement>('.fallback-canvas');
    if(!canvas){canvas=document.createElement('canvas');canvas.className='fallback-canvas';canvas.style.pointerEvents='none';this.overlay.prepend(canvas);}
    canvas.width=w*dpr;canvas.height=h*dpr;canvas.style.width=`${w}px`;canvas.style.height=`${h}px`;
    const ctx=canvas.getContext('2d');if(!ctx)return;
    ctx.scale(dpr,dpr);const scale=Math.min(w,h)/(this.span*2),cx=w/2-this.target[0]*scale,cz=h/2-this.target[2]*scale;
    const half=this.plan!.bounds.halfSize;ctx.fillStyle='#385249';ctx.fillRect(cx-half*scale,cz-half*scale,(half*2+1)*scale,(half*2+1)*scale);
    const top=new Map<string,number[]>();for(const c of this.plan!.chunks)for(let i=0;i<c.cells.length;i+=4){const [x,y,z,p]=c.cells.slice(i,i+4) as[number,number,number,number];if(!p)continue;const key=`${x},${z}`;if(!top.has(key)||top.get(key)![1]!<y)top.set(key,[x,y,z,p]);}
    for(const [x,,z,p]of top.values()){ctx.fillStyle=colorFor(this.plan!.palette[p!]!.id);ctx.fillRect(cx+x!*scale,cz+z!*scale,Math.max(1,scale),Math.max(1,scale));}
    this.plan!.spawns.forEach((s,i)=>{const e=this.labels[i]!;e.style.left=`${cx+s.position.x*scale}px`;e.style.top=`${cz+(s.position.z-24)*scale}px`;e.hidden=false;});
    this.hooks.rendered(this.plan!.planHash);
  }
  private pick(clientX:number,clientY:number):void {
    if(!this.plan)return;const rect=this.canvas.getBoundingClientRect();
    let hit:InstancePlan|undefined;
    if(this.fallback){const scale=Math.min(rect.width,rect.height)/(this.span*2),x=(clientX-rect.left-rect.width/2)/scale+this.target[0],z=(clientY-rect.top-rect.height/2)/scale+this.target[2];hit=this.plan.instances.find(i=>x>=i.min.x&&x<=i.max.x+1&&z>=i.min.z&&z<=i.max.z+1);}
    else{const x=(clientX-rect.left)/rect.width*2-1,y=1-(clientY-rect.top)/rect.height*2,inv=inverse(this.vp),origin=transform(inv,[x,y,-1]),direction=normalize(subtract(transform(inv,[x,y,1]),origin));let nearest=Infinity;for(const i of this.plan.instances){const d=rayBox(origin,direction,[i.min.x,i.min.y,i.min.z],[i.max.x+1,i.max.y+1,i.max.z+1]);if(d!==undefined&&d<nearest){nearest=d;hit=i;}}}
    if(hit)this.hooks.select(hit.id);
  }
  screenshot():string{return this.fallback?(this.overlay.querySelector<HTMLCanvasElement>('.fallback-canvas')?.toDataURL('image/png')??this.canvas.toDataURL('image/png')):this.canvas.toDataURL('image/png');}
  dispose():void{this.abort.abort();this.observer.disconnect();cancelAnimationFrame(this.raf);if(this.gl){for(const b of[this.mesh,this.lines,this.selection])if(b)this.gl.deleteBuffer(b);if(this.program)this.gl.deleteProgram(this.program);}this.labels.forEach(e=>e.remove());}
}
