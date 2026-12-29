'use strict';
// node tests/crane-browser.cjs paper-trace.html  (CHANNEL=chrome or msedge)
// Use a real video element and a generated, mirrored Y4M camera input.
// Neither input contains lesson IDs, corner coordinates or user imagery.
const assert=require('node:assert/strict');
const {mkdtempSync,readFileSync,rmSync}=require('node:fs');
const {join,resolve}=require('node:path');
const {tmpdir}=require('node:os');
const {pathToFileURL}=require('node:url');
const {spawnSync}=require('node:child_process');
const {chromium}=require('playwright');
const {draw}=require('./crane.cjs');
const dir=mkdtempSync(join(tmpdir(),'crane-camera-'));
const camera=join(dir,'mirror.y4m'),file=join(dir,'paper.mp4');
const target=pathToFileURL(resolve(__dirname,'..',process.argv[2]||'index.html')).href;
const engine=process.env.CHANNEL||'chrome';

function fixture(){
  const fps=30,duration=18,bytes=480*270*4;
  const input=Buffer.allocUnsafe(bytes*fps*duration);
  const turn=t=>Math.max(0,Math.min(1,t/1.5));
  for(let i=0;i<fps*duration;i++){
    const t=i/fps,second=t>=9,start=second?10:3.5;
    const fold=turn(t-start)-turn(t-start-3.4);
    const {rgba}=draw([242,224,171],{x:255+9*Math.sin(t),angle:9*Math.sin(.8*t),
      r:94+4*Math.sin(.9*t),keep:second?2:1,fold});
    input.set(rgba,i*bytes);
  }
  const ff=spawnSync('ffmpeg',['-v','error','-f','rawvideo','-s','480x270','-pix_fmt','rgba',
    '-r',String(fps),'-i','pipe:0','-vf','hflip,scale=1280:720,format=yuv420p','-threads','2',
    '-f','yuv4mpegpipe',camera,'-vf','format=yuv420p','-threads','2','-c:v','libx264',
    '-preset','veryfast','-crf','21',file],{input});
  if(ff.error)throw ff.error;
  assert.equal(ff.status,0,ff.stderr.toString());
}

async function run(){
  fixture();
  const browser=await chromium.launch({channel:engine,headless:true,args:[
    '--disable-gpu','--disable-webgl','--disable-accelerated-2d-canvas','--disable-accelerated-video-decode',
    '--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-video-capture='+camera
  ]});
  const page=await browser.newPage({viewport:{width:1366,height:860}});
  page.setDefaultTimeout(7000);
  const errors=[],network=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(/^(https?|wss?):/i.test(r.url()))network.push(r.url());});
  const click=id=>page.click('#'+id);
  const hasStep=(n,done=false,timeout=7000)=>page.waitForSelector(
    '#craneOptions[data-step="'+n+'"][data-complete="'+done+'"]',{timeout});
  const mode=s=>page.waitForSelector('#status[data-mode="'+s+'"]');
  const overlay=()=>page.evaluate(()=>{
    const c=document.getElementById('overlay'),ctx=c.getContext('2d');
    const pixels=ctx.getImageData(0,0,c.width,c.height).data;
    let n=0;
    for(let i=3;i<pixels.length;i+=4)if(pixels[i])n++;
    return n;
  });
  async function report(button='save'){
    const [download]=await Promise.all([page.waitForEvent('download'),click(button)]);
    const raw=readFileSync(await download.path(),'utf8');
    assert(!/paper\.mp4|mirror\.y4m|data:(image|video)|"(deviceId|groupId|label|pixels|rgba|image|mask|preview)"\s*:/i.test(raw));
    return JSON.parse(raw);
  }
  const rate=(step,value,field='actual',active=true)=>page.selectOption(
    '#trialRows [data-active="'+active+'"][data-step="'+step+'"] select[data-field="'+field+'"]',value);
  async function reviewCSV(){
    const [download]=await Promise.all([page.waitForEvent('download'),click('trialCSV')]);
    assert(download.suggestedFilename().endsWith('.csv'));
    const raw=readFileSync(await download.path(),'utf8');
    assert(raw.startsWith('\uFEFF'));
    assert(!/paper\.mp4|mirror\.y4m|deviceId|groupId|data:(image|video)/i.test(raw));
    const [header,...lines]=raw.trim().split(/\r?\n/);
    const keys=header.split(',');
    return lines.map(line=>Object.fromEntries(line.split(',').map((v,i)=>[keys[i],v])));
  }
  async function verify(tag){
    const d=await report(),l=d.fold.lesson;
    assert.equal(d.fold.version,'crane-00-04');
    assert.equal(l.complete,true);
    assert.deepEqual(l.history.map(h=>[h.step,h.source]),[0,1,2,3,4].map(i=>[i,'auto']));
    assert.deepEqual(l.history.map(h=>h.retained),[null,1,null,2,null]);
    assert(l.history.slice(1).every(h=>h.motionFrames>=2&&h.frames>=7&&h.spanMs>=670));
    assert(l.history.filter(h=>h.shape==='triangle').every(h=>h.pressMs>=1050));
    assert.equal(l.events.length,5);
    assert.equal(d.trial.browser,engine==='msedge'?'Edge':'Chrome');
    assert(d.trial.complete&&d.trial.finished);
    assert.deepEqual(d.trial.rows.map(r=>[r.step,r.program,r.advance,r.actual]),
      [0,1,2,3,4].map(i=>[i,'auto','auto','unrated']));
    assert(d.diagnostics.samples.some(p=>p.crease?.length===2&&p.corners?.length===4));
    console.log(tag,JSON.stringify({passMs:l.history.map(h=>h.ms),frames:d.metrics.processed,
      fps:d.metrics.updatesPerSecond,p95Ms:d.metrics.p95AlgorithmMs,camera:d.diagnostics.camera}));
    return d;
  }
  try{
    console.log(engine,browser.version(),target);
    await page.goto(target);
    await click('craneMode');
    await hasStep(0);
    assert(await page.isHidden('#scenario')&&await page.isHidden('#foldOptions'));
    assert(await page.isEnabled('#craneConfirm'));
    await rate(0,'correct');await hasStep(0);
    await click('craneConfirm');await hasStep(1);
    const assisted=(await report('trialJSON')).trial;
    assert.equal(assisted.rows[0].advance,'teacher');
    assert.equal(assisted.rows[0].program,'waiting');
    assert.equal(assisted.rows[0].comparison,'miss');
    await click('cranePrev');await hasStep(0);
    const undo=(await report('trialJSON')).trial;
    assert.equal(undo.rows[0].attempt,2);
    assert.equal(undo.rows[0].actual,'unrated');
    assert(undo.rows.some(r=>!r.active&&r.actual==='correct'&&r.withdrawnBy==='back'));
    await click('craneRestart');await hasStep(0);
    await click('play');await hasStep(1);await mode('ready');
    assert(await overlay()>1000,'no guide on first diagonal');
    await hasStep(2);await mode('ready');
    assert(await overlay()>1000,'no guide for opening');
    await hasStep(3);await hasStep(4);await hasStep(4,true);
    await page.waitForSelector('#play[aria-label="重播"]');
    await verify('pink demo');
    await rate(4,'incorrect');await rate(4,'early','issue');
    await click('cranePrev');await hasStep(4);
    await click('craneConfirm');await hasStep(4,true);
    const edited=await report(),teacher=edited.fold.lesson;
    assert(edited.trial.rows.some(r=>!r.active&&r.step===4&&r.comparison==='falsePass'&&r.issue==='early'));
    assert.equal(edited.trial.rows[4].advance,'teacher');
    assert.equal(teacher.history[4].source,'teacher');
    assert.equal(teacher.events.at(-2).action,'back');
    await click('craneOrient');await hasStep(3);await mode('pick');
    assert.equal(await overlay(),0);
    await click('craneRestart');await hasStep(0);
    await page.click('[data-color="cream"]');
    await page.locator('#seek').evaluate(el=>{el.value=19;el.dispatchEvent(new Event('input'));});
    await hasStep(0);
    await click('play');await page.waitForSelector('#play[aria-label="重播"]');
    await hasStep(1); // A seek to the last square is not a completed lesson.
    assert.equal((await report()).fold.lesson.history.length,1);
    for(const width of [390,768,1280]){
      await page.setViewportSize({width,height:820});
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
      assert(overflow<=1,'horizontal overflow '+width+' +'+overflow);
    }
    await page.setInputFiles('#file',file);
    await mode('pick');
    await click('overlay');await click('play');
    await hasStep(4,true,23000);
    await page.waitForSelector('#play[aria-label="重播"]');
    await verify('cream MP4');
    await page.check('#autoPick');
    await page.click('#foldDebug summary');
    await click('camera');
    await hasStep(1);await mode('ready');
    assert(await page.isChecked('#mirror')&&await page.isHidden('#aim'));
    await hasStep(4,true,20000);
    const track=await page.evaluateHandle(()=>document.getElementById('media').srcObject.getVideoTracks()[0]);
    await click('stop');await mode('stopped');
    assert.equal(await track.evaluate(t=>t.readyState),'ended');
    assert.equal(await overlay(),0);
    const d=await verify('cream mirrored camera');
    assert(d.diagnostics.camera.mirrored&&d.diagnostics.autoPickByReason.picked===1);
    assert.equal(d.diagnostics.camera.width,1280);
    assert.equal(d.diagnostics.camera.height,720);
    assert.equal(d.trial.input,'camera');
    await page.fill('#trialRound','8');await page.locator('#trialRound').blur();
    await page.selectOption('#trialPaper','cream');
    await page.selectOption('#trialScenario','hover');
    for(const [step,value] of ['correct','incorrect','notDone','unsure','correct'].entries())await rate(step,value);
    await rate(1,'early','issue');
    const review=await report('trialJSON');
    assert.equal(review.trial.round,8);
    assert.equal(review.trial.paper,'cream');
    assert.equal(review.trial.scenario,'hover');
    assert.deepEqual(review.trial.rows.map(r=>r.comparison),['match','falsePass','falsePass','unknown','match']);
    assert.deepEqual(review.fold.lesson,d.fold.lesson);
    assert.deepEqual(review.trial,(await report()).trial);
    assert.deepEqual(review.trial,(await report('history')).at(-1).trial);
    assert.equal((await reviewCSV()).length,5,'current camera must not be exported twice');
    // Start and end a separate, incomplete run. Reopen the first for corrections.
    await click('camera');await hasStep(1);await click('stop');
    await rate(1,'correct');
    const partial=(await report()).trial;
    assert.notEqual(partial.id,d.trial.id);
    assert.equal(partial.rows[1].comparison,'miss');
    assert.equal(partial.rows[2].comparison,'unreached');
    assert.equal(partial.paper,'unknown');
    await page.selectOption('#trialSelect',d.trial.id);
    await rate(2,'correct');
    const revised=(await report('trialJSON')).trial;
    assert.equal(revised.summary.falsePass,1);
    assert.equal(revised.summary.match,3);
    const all=await report('history');
    assert.deepEqual(all.map(r=>r.trial),[revised,partial]);
    assert.deepEqual(all[0].fold.lesson,d.fold.lesson);
    const csv=await reviewCSV();
    assert.equal(csv.length,10);
    assert.equal(csv.find(r=>r.trialId===d.trial.id&&r.step==='2').comparison,'match');
    assert.equal(csv.find(r=>r.trialId===partial.id&&r.step==='1').comparison,'miss');
    console.log('Review PASS: post-stop ratings, undo, attempts, two distinct camera rounds, JSON and CSV.');
    await click('cutMode');assert(await page.isVisible('#cutGuide')&&await page.isHidden('#craneOptions'));
    assert(await page.isHidden('#trialPanel'));
    await click('foldMode');assert(await page.isVisible('#foldGuide')&&await page.isVisible('#scenario'));
    assert(await page.isHidden('#trialPanel'));
    await click('craneMode');await hasStep(0);
    assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
    console.log('PASS: 00–04, controls, seek isolation, narrow layout, camera release, reports, offline modes.');
  }catch(e){
    console.error(errors,await page.evaluate(()=>['time','status','message','sourceLabel','craneGoalLabel','tip','prompt','debugNumbers']
      .map(id=>document.getElementById(id)?.textContent)));
    if(await page.isEnabled('#save')){
      const failed=await report();
      console.error(failed.metrics,failed.diagnostics?.events.slice(-15));
    }
    throw e;
  }finally{
    await browser.close();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{
  if(resolve(dir).startsWith(resolve(tmpdir(),'crane-camera-')))rmSync(dir,{recursive:true,force:true});
});
