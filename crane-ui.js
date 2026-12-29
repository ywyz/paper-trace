// The cue, teacher controls and drawing all use the same lesson snapshot.
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const steps=Array.from($('craneSteps').children);
  const diamond='M48 5 91 48 48 91 5 48Z';
  const vertical='M48 5V91',horizontal='M5 48H91';
  // Geometry is indexed by physical T,R,B,L. On opening, only the upper
  // triangle travels back; the retained corner stays in place underneath.
  const cues=[
    {title:'00 · 准备',say:'把方纸摆成小钻石。',shape:diamond},
    {title:'01 · 第一次对角折',say:'让这两个尖尖碰一碰。',shape:'M48 5 91 48 48 91Z',
      line:vertical,from:3,to:1,axis:[0,2]},
    {title:'02 · 展开',say:'捏住上面一层，打开。',shape:diamond,
      line:vertical,from:1,to:3,axis:[0,2],open:true},
    {title:'03 · 第二次对角折',say:'换两个尖尖，碰一碰。',shape:'M5 48 91 48 48 91Z',
      line:horizontal,from:0,to:2,axis:[3,1]},
    {title:'04 · 展开',say:'打开，找找交叉点。',shape:diamond,
      line:horizontal,from:2,to:0,axis:[3,1],open:true}
  ];
  const finish={title:'两次折叠已完成',say:'摸摸两条线在哪里碰头。',shape:diamond,line:vertical+horizontal};
  const status={pick:'等待取色',invalid:'请重新取色',pending:'正在载入',delay:'画面停滞',
    ready:'跟着箭头折',grip:'露出纸边',folding:'慢慢来',checking:'停一停',uncertain:'再看一看',
    matched:'本课完成',mismatch:'试试另一边',stopped:'已关闭'};
  const messages={pick:'展开方纸，尖角朝上，点击纸心取色。',pending:'正在等待画面…',
    invalid:'请把方纸展开成菱形，露出四个尖，再点纸心。',delay:'画面停住了，等一等。'};
  let active=false,lastView='',spoken='',currentSpeech='';
  function speechOff(){
    window.speechSynthesis?.cancel();
    spoken='';currentSpeech='';
  }
  function speak(text){
    const synth=window.speechSynthesis;
    const voice=synth?.getVoices().find(v=>v.localService&&/^zh[-_]/i.test(v.lang));
    if(!voice){
      $('speak').checked=false;
      $('message').textContent='没有可用的本机中文语音。可以跟着图形和箭头折。';
      $('alert').hidden=false;
      return;
    }
    synth.cancel();
    const line=new SpeechSynthesisUtterance(text);
    line.voice=voice;line.lang=voice.lang;line.rate=.91;
    synth.speak(line);
  }
  $('speak').addEventListener('change',()=>{
    if(!active)return;
    if(!$('speak').checked){speechOff();return;}
    speak(currentSpeech||$('craneInstruction').textContent);
  });
  function setActive(on){
    if(active)speechOff();
    active=on;lastView='';
    document.body.classList.toggle('craneLesson',on);
    for(const key of ['craneOptions','craneGuide','craneHelp'])$(key).hidden=!on;
    $('craneCue').hidden=true;
    $('scenario').hidden=on;
  }
  function show(tr,r,source){
    if(!active)return;
    const stopped=source==='stopped',step=tr.step,done=tr.complete;
    const state=stopped?'stopped':r?.state||r?.reason||'pick';
    const cue=done?finish:cues[step];
    const progress=done?1:r?.progress||0;
    $('craneProgress').value=progress;
    const key=[state,step,done,source,r?.reason,r?.shape,r?.detail,tr.color,tr.history.at(-1)?.source].join('|');
    if(key===lastView)return;
    lastView=key;
    $('craneOptions').dataset.step=String(step);
    $('craneOptions').dataset.complete=String(done);
    const busy=stopped||state==='pending';
    const valid=!!tr.color&&!busy;
    $('cranePrev').disabled=busy||!tr.history.length;
    $('craneConfirm').disabled=!valid||done;
    $('craneRestart').disabled=busy;
    $('craneOrient').disabled=!valid;
    $('overlay').style.cursor=valid?'default':'crosshair';
    for(let i=0;i<steps.length;i++){
      steps[i].classList.toggle('done',i<tr.history.length);
      if(i===step&&!done)steps[i].setAttribute('aria-current','step');
      else steps[i].removeAttribute('aria-current');
      const via=tr.history[i]?.source;
      steps[i].title=via==='teacher'?'老师已确认':via==='auto'?'已观察到纸形变化':'';
    }
    $('craneGoalLabel').textContent=cue.title;
    if($('craneInstruction').textContent!==cue.say)$('craneInstruction').textContent=cue.say;
    $('craneShape').setAttribute('d',cue.shape);
    $('craneShape').setAttribute('fill',valid?'rgb('+tr.color.join(',')+')':'#f6c4d5');
    $('craneAxis').setAttribute('d',cue.line||'');
    $('craneGoal').setAttribute('aria-label',done?'两条对角线相交的示意图':
      step===1?'右半边的三角形':step===3?'下半边的三角形':'展开的方纸');
    const shape={square:'方纸',triangle:'三角形',partial:'折叠中'}[r?.shape];
    const seen=tr.history.filter(h=>h.source==='teacher').length;
    $('craneObservation').textContent=done?'5 步已确认 · 教师确认 '+seen+' 步':
      !valid?'等待纸面':state==='checking'?'正在核对纸形…':
        shape?'当前画面 · '+shape:'等待清晰画面';
    $('lastVerdict').hidden=true;
    $('craneCue').hidden=busy;
    $('craneCue').textContent=done?'一起找找交叉点':cue.title;
    if(stopped)return;
    const ready=state==='ready';
    const label=ready&&cue.open?'打开上层':status[state]||'等待纸面';
    const message=messages[state]||r?.reason||'把纸朝向镜头。';
    $('status').dataset.mode=state;
    $('status').className=ready||state==='matched'?'ok':'';
    $('status').textContent=label;
    $('prompt').hidden=ready||done||state==='checking'||state==='folding';
    $('prompt').textContent=message;
    const tip=done?'请老师检查两条折痕是否在纸心相交。':ready?
      cue.open?'捏住橙点处的上层，向星星打开，下面一层不动。':'把橙点送到星星，沿蓝色虚线压平。':
      source==='demo'&&!step&&state==='checking'?'按播放键，看看两个尖尖怎样碰到一起。':message;
    if($('tip').textContent!==tip)$('tip').textContent=tip;
    if(busy||state==='delay'){speechOff();return;}
    currentSpeech=state==='mismatch'||r?.ambiguous?message:cue.say;
    const speechKey=[source,step,done,state==='mismatch'||r?.ambiguous?message:''].join('|');
    if($('speak').checked&&speechKey!==spoken&&(ready||done||!step||state==='mismatch'||r?.ambiguous)){
      spoken=speechKey;speak(currentSpeech);
    }
  }
  function render(c,k,mapPoint,tr,r,outline,time){
    if(!r||r.ambiguous||r.estimated||!r.ok)return;
    c.save();
    c.lineCap='round';c.lineJoin='round';
    function path(points,close=false){
      c.beginPath();for(const p of points)c.lineTo(...p);
      if(close)c.closePath();
    }
    function stroke(color,width,dash=[]){
      c.strokeStyle=color;c.lineWidth=width*k;c.setLineDash(dash.map(x=>x*k));c.stroke();
    }
    function dot(p,radius,fill,edge){
      c.beginPath();c.arc(...p,k*radius,0,Math.PI*2);c.fillStyle=fill;c.fill();
      stroke(edge,1.8);
    }
    // Outline the observed paper. In particular the fourth, reconstructed
    // corner of a triangle is only an opening target, never a measured edge.
    if(outline&&r.outline?.length){
      path(r.outline.map(mapPoint),true);stroke('#092d2e77',3);stroke('#ffffffdb',1.5,[4,5]);
    }
    if(!r.guide||!r.corners||!tr.step||tr.complete){c.restore();return;}
    const cue=cues[tr.step],points=r.corners.map(mapPoint);
    const [a,b]=cue.axis.map(i=>points[i]),p=points[cue.from],q=points[cue.to];
    const dx=q[0]-p[0],dy=q[1]-p[1],len=Math.hypot(dx,dy);
    if(len<45*k){c.restore();return;}
    // Overlay the target half, including the space to open into. Its
    // edges share the physical hinge, independent of camera rotation.
    path([a,q,b],true);
    c.fillStyle=cue.open?'#d6fff143':'#ffffff47';c.fill();
    stroke('#eafff6',2.4,[7,6]);
    path([a,b]);stroke('#ffffffdf',5);stroke('#205b9f',2.8,[7,6]);
    for(const hinge of [a,b])dot(hinge,3.3,'#205b9f','#fff');
    const mid=[(p[0]+q[0])/2+.21*dy,(p[1]+q[1])/2-.21*dx];
    const at=t=>p.map((v,i)=>(1-t)**2*v+2*t*(1-t)*mid[i]+t*t*q[i]);
    const end=1-Math.min(.27,18*k/len);
    const tip=at(end),tail=at(end-.05);
    const angle=Math.atan2(tip[1]-tail[1],tip[0]-tail[0]);
    c.beginPath();c.moveTo(...p);
    c.quadraticCurveTo(p[0]+end*(mid[0]-p[0]),p[1]+end*(mid[1]-p[1]),...tip);
    for(const sign of [-1,1]){
      c.moveTo(...tip);c.lineTo(tip[0]-11*k*Math.cos(angle+sign*.54),tip[1]-11*k*Math.sin(angle+sign*.54));
    }
    stroke('#fffffff0',6);stroke('#0d524c',3);
    dot(at(.1+(end-.2)*(time%1.8)/1.8),4,'#fff','#0d524c');
    dot(p,8,'#ed6326','#fff');
    c.beginPath();
    for(let i=0;i<10;i++){
      const theta=i*Math.PI/5-Math.PI/2,rad=(i%2?6.4:14)*k;
      c.lineTo(q[0]+rad*Math.cos(theta),q[1]+rad*Math.sin(theta));
    }
    c.closePath();c.fillStyle='#f97324';c.fill();stroke('#fff',2.4);
    c.restore();
  }
  window.CraneUI={setActive,show,render,speechOff};
})();
