const {boot}=require('./lib');const fs=require('fs');
const [,,root,label]=process.argv;
(async()=>{
  const out={};
  const run=async()=>{
  const A=await boot(root);const {page,browser}=A;
  page.on('dialog',d=>d.accept());
  const cdp=await A.ctx.newCDPSession(page);await cdp.send('Performance.enable');await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
  await page.evaluate(()=>{window.__lt=[];new PerformanceObserver(l=>l.getEntries().forEach(e=>window.__lt.push(e.duration))).observe({type:'longtask'});});
  const metr=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
  const measure=async(name,fn)=>{
    await page.waitForTimeout(800);await page.evaluate(()=>{window.__lt.length=0;window.__fr=[];let p=performance.now();window.__run=1;const f=t=>{window.__fr.push(t-p);p=t;if(window.__run)requestAnimationFrame(f)};requestAnimationFrame(f)});
    const a=await metr();await browser.startTracing(page,{path:`${__dirname}/trace-${label}-${name}.json`,categories:['devtools.timeline','blink.user_timing','toplevel']});
    await fn();await page.waitForTimeout(500);
    await browser.stopTracing();const b=await metr();
    const r=await page.evaluate(()=>{window.__run=0;const f=window.__fr.slice(1).sort((a,b)=>a-b);return {lt:window.__lt.length,ltMs:window.__lt.reduce((s,x)=>s+x,0),p95:f[Math.floor(f.length*.95)]||0,slow:f.filter(x=>x>34).length}});
    out[name]={layout:b.LayoutCount-a.LayoutCount,style:b.RecalcStyleCount-a.RecalcStyleCount,layoutMs:+((b.LayoutDuration-a.LayoutDuration)*1000).toFixed(1),styleMs:+((b.RecalcStyleDuration-a.RecalcStyleDuration)*1000).toFixed(1),scriptMs:+((b.ScriptDuration-a.ScriptDuration)*1000).toFixed(0),longTasks:r.lt,longMs:Math.round(r.ltMs),frameP95:+r.p95.toFixed(1),slowFrames:r.slow};
  };
  await page.click('#bnav button[data-p="lib"]');await page.click('#hViewSeg button[data-v="cover"]');await page.waitForTimeout(800);
  await measure('kaydirma',async()=>{for(let i=0;i<60;i++){await page.evaluate(i=>{document.querySelector('#hShelf').scrollLeft=i*180},i);await page.waitForTimeout(30);}});
  await measure('pencere',async()=>{for(let i=0;i<6;i++){await page.click('#btnLibAdd');await page.waitForTimeout(350);await page.click('#mAddBook .mClose');await page.waitForTimeout(350);}});
  await measure('detay',async()=>{for(let i=0;i<4;i++){await page.evaluate(()=>document.querySelector('.shelf-b').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true})));await page.waitForTimeout(450);await page.click('#mBookAct .mClose');await page.waitForTimeout(350);}});
  await measure('yenidenCizim',async()=>{for(let i=0;i<5;i++){await page.evaluate(()=>renderHome());await page.waitForTimeout(250);}});
  await measure('silme',async()=>{for(let i=0;i<3;i++){await page.click('.shelf-b .cv-act.del');await page.waitForTimeout(700);}});
  await A.close();};
  await run();
  fs.writeFileSync(`${__dirname}/perf-${label}.json`,JSON.stringify(out,null,1));console.table(out);
})();
