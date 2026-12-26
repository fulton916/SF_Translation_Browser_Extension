import {createRequire} from 'module';import http from 'http';import fs from 'fs';import path from 'path';
const {chromium}=createRequire(import.meta.url)('playwright');
const W=path.resolve('.'),ROOT=path.resolve('../..');
const srv=http.createServer((q,r)=>{const u=q.url.split('?')[0];const f=u.startsWith('/src/')?ROOT+u:W+u;const mt={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.woff2':'font/woff2'}[path.extname(f)];fs.readFile(f,(e,b)=>{if(e){r.writeHead(404);return r.end()}r.writeHead(200,{'content-type':mt||''});r.end(b)})}).listen(0);
const url=`http://localhost:${srv.address().port}/index.html`;
const b=await chromium.launch();
const page=async()=>{const p=await b.newPage({viewport:{width:1920,height:1080}});p.on('pageerror',e=>console.log('ERR',e.message));p.on('console',m=>console.log('LOG',m.text()));await p.goto(url);const P=await p.evaluate(()=>setup());return [p,P]};
const args=process.argv.slice(2);
if(args[0]==='full'){const N=660,n=4;fs.rmSync('frames',{recursive:true,force:true});fs.mkdirSync('frames');
 await Promise.all([...Array(n).keys()].map(async k=>{const [p]=await page();for(let i=k;i<N;i+=n){await p.evaluate(t=>seek(t),i/30);await p.screenshot({path:`frames/${String(i).padStart(4,'0')}.png`})}}));
}else{const [p,P]=await page();console.log(JSON.stringify(P));fs.mkdirSync('stills',{recursive:true});let i=0;for(const t of args){await p.evaluate(t=>seek(t),+t);await p.screenshot({path:`stills/${String(i++).padStart(2,'0')}.png`})}}
await b.close();srv.close();
