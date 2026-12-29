'use strict';

// node tests/crane-trial.cjs — simulated judgments only, no media or devices.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Trial,csv}=require('../crane-trial.js');

const create=opts=>new Trial({input:'camera',browser:'Chrome',round:1,paper:'unknown',scenario:'normal',...opts});
const active=t=>t.snapshot().rows.filter(r=>r.active).sort((a,b)=>a.step-b.step);
const row=(t,step)=>active(t).find(r=>r.step===step);
const mark=(t,step,value)=>t.rate(row(t,step).id,'actual',value);
function auto(t,step){
  const ms=step*3000;
  t.observe(step,{state:'checking',reason:'轻轻压平，停一停。'},ms);
  t.pass(step,'auto',ms+1100);
}

test('five separate steps, no implied operator verdict from automatic progress',()=>{
  const t=create();
  for(let i=0;i<5;i++)auto(t,i);
  t.finish();
  assert.deepEqual(active(t).map(r=>r.step),[0,1,2,3,4]);
  assert(active(t).every(r=>r.program==='auto'&&r.advance==='auto'&&r.actual==='unrated'));
  assert(active(t).every(r=>r.comparison!=='match'));
  const before=t.snapshot();
  ['correct','incorrect','notDone','unsure','correct'].forEach((value,i)=>mark(t,i,value));
  assert.deepEqual(active(t).map(r=>r.comparison),['match','falsePass','falsePass','unknown','match']);
  assert.deepEqual(t.snapshot().summary,{match:2,falsePass:2,miss:0,reject:0,pending:0,unknown:1,unreached:0});
  assert(before.rows.every(r=>r.actual==='unrated'),'prior export changed during a later edit');
  before.rows[0].actual='incorrect';
  assert.equal(row(t,0).actual,'correct','exported objects must not be live records');
  mark(t,1,'correct');
  assert.equal(row(t,1).comparison,'match');
  assert.equal(t.snapshot().rows.length,5,'a rating correction is not a new attempt');
});

test('operator ratings do not advance a step, teacher passes retain the recorded judgment',()=>{
  const t=create();
  auto(t,0);
  t.observe(1,{state:'uncertain',reason:'让我看看完整的纸。'},3000);
  mark(t,1,'correct');
  assert.equal(row(t,1).advance,'none');
  assert.equal(row(t,1).program,'uncertain');
  assert.equal(row(t,1).comparison,'pending');
  t.pass(1,'teacher',4000);
  const confirmed=row(t,1);
  assert.equal(confirmed.advance,'teacher');
  assert.equal(confirmed.program,'uncertain');
  assert.equal(confirmed.decisionMs,3000);
  assert.equal(confirmed.endedMs,4000);
  assert.equal(confirmed.actual,'correct');
  assert.equal(confirmed.comparison,'miss');
  t.observe(2,{state:'mismatch',reason:'先打开，换另外两个尖尖试一试。'},6000);
  t.pass(2,'teacher',7000);
  t.finish();
  mark(t,2,'incorrect');
  assert.equal(row(t,2).program,'mismatch');
  assert.equal(row(t,2).comparison,'reject');
  assert.equal(row(t,2).advance,'teacher');
  assert.equal(row(t,4).comparison,'unreached');
});

test('stop, then fill in the physical result on an unfinished lesson',()=>{
  const t=create();
  auto(t,0);
  t.observe(1,{state:'folding',reason:'慢慢来。'},3000);
  t.finish();
  mark(t,1,'correct');
  const id=row(t,1).id;
  t.rate(id,'issue','occlusion');
  assert.equal(row(t,1).comparison,'miss');
  assert.equal(row(t,1).issue,'occlusion');
  assert.equal(row(t,1).advance,'none');
  assert(active(t).slice(2).every(r=>r.program==='unreached'&&r.comparison==='unreached'));
  mark(t,1,'unsure');
  assert.equal(row(t,1).comparison,'unknown');
  mark(t,1,'unrated');
  assert.notEqual(row(t,1).comparison,'miss');
});

test('undo after completion keeps the old attempt distinct from a new attempt',()=>{
  const t=create();
  for(let i=0;i<5;i++)auto(t,i);
  mark(t,4,'incorrect');
  const old=row(t,4);
  t.rewind(4,'back',15000);
  const retry=row(t,4);
  assert.equal(retry.attempt,old.attempt+1);
  assert.notEqual(retry.id,old.id);
  assert.equal(retry.actual,'unrated');
  assert.equal(retry.advance,'none');
  assert.equal(active(t).length,5);
  t.observe(4,{state:'checking',reason:'轻轻压平。'},16000);
  t.pass(4,'auto',17000);
  mark(t,4,'correct');
  t.finish();
  t.rate(old.id,'issue','early');
  const archived=t.snapshot().rows.find(r=>r.id===old.id);
  assert.equal(archived.active,false);
  assert.equal(archived.withdrawnBy,'back');
  assert.equal(archived.actual,'incorrect');
  assert.equal(archived.issue,'early');
  assert.equal(archived.comparison,'falsePass');
  assert.equal(row(t,4).issue,'none');
  assert.equal(row(t,4).comparison,'match');
});

test('reorienting the second diagonal keeps the first three observations',()=>{
  const t=create();
  for(let i=0;i<4;i++)auto(t,i);
  t.observe(4,{state:'uncertain',reason:'方向不清楚了。'},12000);
  mark(t,3,'incorrect');
  const first=active(t).slice(0,3);
  t.rewind(3,'orient',13000);
  assert.deepEqual(active(t).slice(0,3),first);
  assert.equal(row(t,3).actual,'unrated');
  assert.equal(row(t,3).advance,'none');
  assert.equal(row(t,4).program,'unreached');
  const all=t.snapshot().rows;
  assert.deepEqual(all.filter(r=>!r.active).map(r=>r.step).sort(),[3,4]);
  assert(all.filter(r=>!r.active).every(r=>r.withdrawnBy==='orient'));
  assert.equal(new Set(all.map(r=>r.id)).size,all.length);
});

test('repeated events cannot count one action twice',()=>{
  const t=create();
  auto(t,0);
  const first=row(t,0);
  t.pass(0,'auto',1100);
  t.pass(0,'teacher',1150);
  assert.deepEqual(row(t,0),first);
  assert.equal(t.snapshot().rows.length,5);
  assert.equal(row(t,1).advance,'none');
});

test('a stable mismatch followed by a fresh start is a retry, not a second step',()=>{
  const t=create({scenario:'axis'});
  auto(t,0);
  t.observe(1,{state:'mismatch',reason:'换另外两个尖尖。'},3000);
  mark(t,1,'notDone');
  const old=row(t,1);
  assert.equal(old.comparison,'reject');
  t.observe(1,{state:'mismatch',reason:'换另外两个尖尖。'},3500);
  assert.equal(row(t,1).id,old.id);
  t.observe(1,{state:'ready',reason:'找到纸啦。'},3600);
  assert.equal(row(t,1).attempt,old.attempt+1);
  assert.equal(row(t,1).actual,'unrated');
  t.pass(1,'auto',5500);
  mark(t,1,'correct');
  assert.equal(t.snapshot().summary.match,1);
  assert.equal(t.snapshot().summary.reject,0,'withdrawn attempts must not inflate the active counts');
  assert.equal(t.snapshot().rows.find(r=>r.id===old.id).comparison,'reject');
  assert.equal(t.snapshot().rows.find(r=>r.id===old.id).withdrawnBy,'retry');
});

test('end-of-file preview computes a final comparison without stopping the live trial',()=>{
  const t=create({input:'file'});
  mark(t,0,'correct');
  const preview=t.snapshot(true);
  assert.equal(preview.finished,true);
  assert.equal(preview.complete,false);
  assert.equal(preview.summary.miss,1);
  assert.equal(t.snapshot().summary.pending,1);
  auto(t,0);
  t.observe(1,{state:'uncertain',reason:'方向不清楚了。'},1610.4);
  t.observe(1,{state:'ready',reason:'找到纸啦。'},2200);
  t.finish(3400);
  assert.equal(t.snapshot().summary.match,1);
  assert.equal(row(t,1).enteredMs,1100);
  assert.equal(row(t,1).endedMs,3400);
  assert.equal(row(t,1).uncertainSeen,true);
  assert.equal(preview.summary.miss,1);
});

test('closed rounds accept only whitelisted annotations and stay isolated',()=>{
  const t=create({deviceId:'private-id',filename:'private-name.mp4'});
  t.observe(0,{state:'ready',reason:'找到纸啦。',image:'private-image',rgba:[45,55,90]},200);
  t.finish();
  const id=row(t,0).id;
  t.meta('paper','pink');
  t.meta('round',8);
  t.meta('scenario','loss');
  t.rate(id,'actual','correct');
  const saved=t.snapshot();
  assert.equal(saved.round,8);
  assert.equal(saved.paper,'pink');
  assert.equal(saved.scenario,'loss');
  t.observe(0,{state:'mismatch',reason:'不一样。'},600);
  t.pass(0,'auto',2000);
  t.rewind(0,'orient',2100);
  t.meta('deviceId','private-id');
  t.meta('browser','private-browser');
  t.meta('scenario','private-note');
  t.rate(id,'actual','private-note');
  t.rate(id,'filename','private-name.mp4');
  t.rate(id,'program','auto');
  t.rate('unknown-row','actual','incorrect');
  assert.deepEqual(t.snapshot(),saved);
  const other=create();
  assert.notEqual(other.snapshot().id,saved.id);
  assert.equal(row(other,0).actual,'unrated');
  for(const data of [JSON.stringify(saved),csv([saved])]){
    assert.doesNotMatch(data,/private-|deviceId|filename|rgba|data:image/i);
  }
});

test('CSV preserves round and attempt identities with separate program, operator and teacher columns',()=>{
  const t=create({paper:'pink'});
  auto(t,0);
  mark(t,0,'incorrect');
  const old=row(t,0);
  t.rewind(0,'back',1500);
  t.observe(0,{state:'uncertain',reason:'需要核对。'},2000);
  t.pass(0,'teacher',2100);
  t.finish();
  mark(t,0,'correct');
  t.rate(old.id,'issue','early');
  const other=create({browser:'Edge',paper:'cream',round:2});
  auto(other,0);
  other.finish();
  const trials=[t.snapshot(),other.snapshot()];
  const text=csv(trials);
  assert(text.startsWith('\uFEFF'),'Excel UTF-8 BOM');
  const [header,...records]=text.slice(1).trimEnd().split(/\r?\n/).map(line=>
    line.split(',').map(x=>x.replace(/^"|"$/g,'')));
  const fields=['trialId','round','browser','input','paper','scenario','rowId','step',
    'attempt','active','program','advance','actual','issue','comparison'];
  for(const key of fields)assert(header.includes(key),'CSV field '+key);
  const exported=records.map(r=>{
    assert.equal(r.length,header.length);
    return Object.fromEntries(header.map((name,i)=>[name,r[i]]));
  });
  assert.equal(exported.length,trials.reduce((n,t)=>n+t.rows.length,0));
  for(const trial of trials)for(const r of trial.rows){
    const hits=exported.filter(item=>item.trialId===trial.id&&item.rowId===r.id);
    assert.equal(hits.length,1,'one CSV record per round + attempt');
    const expected={...trial,...r,trialId:trial.id,rowId:r.id};
    for(const key of fields)assert.equal(hits[0][key],String(expected[key]),key);
  }
});

test('CSV escapes embedded punctuation and stores formula-like values as text',()=>{
  const snapshot=create().snapshot();
  snapshot.rows[0].reason='第一行,"纸角"\n第二行';
  snapshot.rows[1].reason='=1+2';
  const output=csv([snapshot]);
  assert(output.includes(',"第一行,""纸角""\n第二行",'));
  assert(output.includes(",'=1+2,"));
});
