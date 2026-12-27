import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
const TYPES={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.json':'application/json; charset=utf-8','.png':'image/png','.map':'application/json; charset=utf-8'};
export async function startServer(root,{port=3186,open=false,manifest=null}={}){
  if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Port must be an integer between 1024 and 65535.');
  const webRoot=await fs.realpath(path.join(root,'web'));
  const server=http.createServer(async(req,res)=>{
    const headers={
      'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'none'"
    };
    try{
      if(![`127.0.0.1:${port}`,`localhost:${port}`].includes(req.headers.host??'')){res.writeHead(403,headers);res.end('Unrecognized Host header.');return;}
      if(!['GET','HEAD'].includes(req.method??'')){res.writeHead(405,{...headers,Allow:'GET, HEAD'});res.end('Read-only local server.');return;}
      const url=new URL(req.url??'/','http://127.0.0.1');let relative=decodeURIComponent(url.pathname);
      if(relative.includes('\\')||relative.includes('\0')||relative.split('/').includes('..'))throw new Error('Unsafe path.');
      if(relative==='/initial.json'){
        const data=Buffer.from(JSON.stringify(manifest?{manifest,explicit:true}:{explicit:false}));res.writeHead(200,{...headers,'Content-Type':TYPES['.json'],'Content-Length':data.length});res.end(req.method==='HEAD'?undefined:data);return;
      }
      if(relative==='/')relative='/index.html';
      const file=path.resolve(webRoot,'.'+relative),real=await fs.realpath(file);
      if(!real.startsWith(webRoot+path.sep)||!TYPES[path.extname(real)])throw new Error('Path outside the public application.');
      const stat=await fs.stat(real);if(!stat.isFile()||stat.size>16777216)throw new Error('Not a supported static file.');
      const content=await fs.readFile(real);res.writeHead(200,{...headers,'Content-Type':TYPES[path.extname(real)],'Content-Length':content.length});res.end(req.method==='HEAD'?undefined:content);
    }catch{res.writeHead(404,headers);res.end('Not found.');}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  const url=`http://127.0.0.1:${port}/`;
  if(open){
    let child;
    if(process.platform==='win32')child=spawn('rundll32.exe',['url.dll,FileProtocolHandler',url],{stdio:'ignore',windowsHide:true});
    else if(process.platform==='darwin')child=spawn('open',[url],{stdio:'ignore'});
    else child=spawn('xdg-open',[url],{stdio:'ignore'});
    child.on('error',()=>console.error(`Automatic browser opening failed. Open ${url} manually.`));child.unref();
  }
  return {server,url};
}
