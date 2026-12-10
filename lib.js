const http=require('http'),fs=require('fs'),path=require('path');
const {chromium}=require('playwright');
const EXE='/root/.cache/ms-playwright/chromium_headless_shell-1254/chrome-headless-shell-linux64/chrome-headless-shell';
const TYPES={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
function serve(root){return new Promise(res=>{const s=http.createServer((q,r)=>{let p=decodeURIComponent(q.url.split('?')[0]);if(p.endsWith('/'))p+='index.html';const f=path.join(root,p);fs.readFile(f,(e,d)=>{if(e){r.writeHead(404);return r.end();}r.writeHead(200,{'content-type':TYPES[path.extname(f)]||'application/octet-stream'});r.end(d);});});s.listen(0,'127.0.0.1',()=>res(s));});}
async function boot(root,opts={}){
  const srv=await serve(root);const url=`http://127.0.0.1:${srv.address().port}/`;
  const browser=await chromium.launch({executablePath:EXE});
  const ctx=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:opts.reducedMotion||'no-preference',recordVideo:opts.video?{dir:opts.video,size:{width:390,height:844}}:undefined});
  const page=await ctx.newPage();const errors=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  await page.goto(url);await page.waitForTimeout(600);
  await page.evaluate(async(o)=>{
    const cover=async(i)=>{const c=document.createElement('canvas');c.width=300;c.height=440;const g=c.getContext('2d');g.fillStyle=`hsl(${i*37%360} 50% 40%)`;g.fillRect(0,0,300,440);g.fillStyle='#fff';g.font='40px serif';g.fillText('Kitap '+i,30,120);return new Promise(r=>c.toBlob(r,'image/jpeg',.8));};
    for(let i=1;i<=o.n;i++)await DB.put('books',{id:'b'+i,title:'Deneme Kitabı '+i,author:'Yazar '+(i%9),added:Date.now()-i*1e6,last:i<30?Date.now()-i*1e5:0,pct:i%4===0?0:(i%90)/100,readSec:i*90,readPages:i*3,pages:300,series:i%3===0?'Seri '+(i%5):'',seriesIndex:i%3===0?(i%7)+1:'',originLang:i%5===0?'en':'',originTitle:i%5===0?'Orig':'',cover:await cover(i)});
    for(let d=0;d<10;d++){const x=new Date();x.setDate(x.getDate()-d);const k=`${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`;await DB.put('stats',{day:k,sec:600+d*120,pages:10+d,books:{b1:600},bookPages:{b1:10},bookSpans:{}});}
    if(o.theme){const p=JSON.parse(localStorage.getItem('varak.prefs')||'{}');p.theme=o.theme;localStorage.setItem('varak.prefs',JSON.stringify(p));}
  },{n:opts.n??120,theme:opts.theme});
  await page.reload();await page.waitForTimeout(1500);
  return {browser,ctx,page,srv,url,errors,close:async()=>{await ctx.close();await browser.close();srv.close();}};
}
module.exports={boot};
