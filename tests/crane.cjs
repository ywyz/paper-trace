'use strict';

// node tests/crane.cjs — no browser, canvas or video files. Only RGBA pixels
// and a simulated clock reach the tracker. Keep physical corner IDs in the test.
const assert = require('node:assert/strict');
const {CraneTracker} = require('../crane.js');

const W=480, H=270, dt=50, hold=36, move=30;
const colors={pink:[238,145,181],cream:[242,232,201],pale:[243,235,214]};
const desk=[46,53,66], skin=[215,151,123];
const [T,R,B,L]=[0,1,2,3];
const tips=[[0,-1],[1,0],[0,1],[-1,0]];

// Orthographic view of two rigid triangles. In sheet coordinates the hinge
// stays put, the moving tip turns through 180°, and its projection crosses the
// hinge halfway. The moving flap then overlays part of the stationary one.
function draw(color,{x=240,y=135,r=94,angle=0,keep=R,fold=0,cover,rectangle=false,tilt=1}={}){
  const rgba=new Uint8ClampedArray(W*H*4);
  const a=angle*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
  const corners=tips.map(([u,v])=>[x+r*(u*c-v*s),y+tilt*r*(u*s+v*c)]);
  const bend=Math.cos(Math.PI*fold);
  const flap=color.map(k=>Math.round(k*(1-.1*Math.sin(Math.PI*fold))));
  for(let j=0,k=0;j<H;j++)for(let i=0;i<W;i++,k+=4){
    const dx=i+.5-x,dy=(j+.5-y)/tilt;
    const u=(dx*c+dy*s)/r,v=(dy*c-dx*s)/r;
    const along=Math.abs(keep===L||keep===R?v:u);
    const across=u*tips[keep][0]+v*tips[keep][1];
    const under=across>=0&&across+along<=1;
    const over=along<=1&&across*bend<=0&&Math.abs(across)<=Math.abs(bend)*(1-along);
    let rgb=over?flap:under?color:desk;
    if(rectangle)rgb=Math.abs(u)<.88&&Math.abs(v)<.52?color:desk;
    if(cover==='half'&&u<0&&u>-1.12&&Math.abs(v)<1.1)rgb=skin;
    if(cover==='all')rgb=desk;
    rgba[k]=rgb[0]; rgba[k+1]=rgb[1]; rgba[k+2]=rgb[2]; rgba[k+3]=255;
  }
  return {rgba,corners};
}

module.exports={draw};

let frames=0,passed=0,tests=0;
function test(name,run){
  tests++;
  const before=frames;
  try{
    const detail=run();
    passed++;
    console.log('PASS',name,frames-before+' frames',detail||'');
  }catch(e){
    process.exitCode=1;
    console.error('FAIL',name,'frame '+(frames-before),e.stack);
  }
}

// Position 5 denotes completion of 04, never a fifth teaching step.
function scene(color){
  const tr=new CraneTracker();
  let time=0,last;
  const position=()=>tr.complete?5:tr.step;
  function pick(pose={}){
    return tr.pick(draw(color,pose).rgba,W,H,pose.x??240,pose.y??135);
  }
  function frame(pose,ms=dt){
    const {rgba,corners}=draw(color,pose);
    frames++;
    last=tr.update(rgba,W,H,time+=ms);
    return {result:last,corners};
  }
  function expect(step,label){
    assert.equal(position(),step,label+' at '+time+' ms, '+[last?.shape,last?.state,last?.reason].join('/'));
  }
  function stay(pose,step,count=hold){
    for(let i=0;i<count;i++){
      frame(pose);
      expect(step,'unexpected progress');
    }
    return last;
  }
  function start(){
    assert(pick(),'pick square');
    for(let i=0;i<hold;i++){
      frame({});
      assert(position()<=1,'advanced beyond 01 on an unchanging square');
    }
    expect(1,'locate square');
    assert.equal(last.shape,'square');
  }
  // Inspect every transition, including the sustained endpoint. A single
  // overshoot counts as a failure even if the tracker later withdraws it.
  function turn(keep,open,to,pose={}){
    const from=position();
    let changed=false;
    for(let i=1;i<=move+hold;i++){
      const t=Math.min(1,i/move);
      frame({...pose,keep,fold:open?1-t:t});
      if(position()!==from)changed=true;
      expect(changed?to:from,'wrong transition');
      if(changed)assert(i>=move,'advanced before the 1.5 s fold or opening finished');
    }
    expect(to,'action did not finish');
    assert.equal(last.shape,open?'square':'triangle');
    if(!open)assert.equal(last.retained,keep,'wrong physical right-angle vertex');
    if(from===to&&!open)assert.equal(last.state,'mismatch','no correction after a wrong fold');
  }
  return {tr,pick,frame,expect,stay,start,turn};
}

function runSuite(){
  for(const [paper,color] of Object.entries(colors)){
    test(paper+' / full 00–04 and held results',()=>{
      const f=scene(color);
      f.start();
      f.turn(R,false,2);
      f.stay({fold:1},2);
      f.turn(R,true,3);
      f.stay({},3);
      f.turn(B,false,4);
      f.stay({keep:B,fold:1},4);
      f.turn(B,true,5);
      f.stay({},5);
      assert.equal(f.tr.complete,true);
      assert.deepEqual(f.tr.history.map(e=>e.step),[0,1,2,3,4]);
      assert.equal(f.tr.events.length,5,'same result was accepted twice');
      assert(f.tr.history.every(e=>e.source==='auto'&&e.frames>=7&&e.spanMs>=670&&e.spanMs<=880));
      assert(f.tr.history.filter(e=>e.shape==='triangle').every(e=>e.pressMs>=1050));
      assert(f.tr.history.slice(1).every(e=>e.motionFrames>=2),'accepted without motion');
      f.tr.back();
      f.expect(4,'back from completion');
    });

    test(paper+' / translate, zoom, turn in both directions',()=>{
      const f=scene(color);
      f.start();
      const errors=[];
      const n=241;
      for(let i=0;i<n;i++){
        const a=Math.min(i,240-i)*3;
        const pose={x:240+48*Math.sin(i/17),y:135+10*Math.sin(i/9),
          r:94*(1+.18*Math.sin(i/23)),angle:a};
        const {result,corners}=f.frame(pose);
        f.expect(1,'motion alone must not fold');
        if(!result.corners||result.ambiguous||!result.guide)continue;
        assert.equal(result.corners.length,4);
        const e=Math.max(...corners.map(([x,y],j)=>
          Math.hypot(x-result.corners[j][0],y-result.corners[j][1])))/(Math.SQRT2*pose.r);
        assert(e<.10,'jumped or swapped a corner at '+a+' degrees: '+e);
        errors.push(e);
      }
      const p95=errors.sort((a,b)=>a-b)[Math.ceil(errors.length*.95)-1];
      assert(errors.filter(e=>e<=.05).length>=.9*n,'low coverage: '+errors.length+'/'+n);
      assert(p95<=.05,'corner error P95 '+p95);
      return errors.length+'/'+n+' located, ordered corner P95 '+(p95*100).toFixed(2)+'% of side';
    });
  }

  test('mild foreshortening on a tilted sheet',()=>{
    const f=scene(colors.pink);
    const pose={tilt:.93,angle:-14};
    assert(f.pick(pose));
    for(let i=0;i<hold;i++)f.frame(pose);
    f.expect(1,'tilted square');
    f.turn(R,false,2,pose);
    f.turn(R,true,3,pose);
    f.turn(B,false,4,pose);
    f.turn(B,true,5,pose);
  });

  test('clipped paper must not seed a fold',()=>{
    const f=scene(colors.cream);
    f.start();
    const frame=f.frame({y:62}).result;
    assert(!frame.guide&&!frame.ok);
    f.stay({fold:1},1);
  });

  test('quarter turn between the two folds',()=>{
    const f=scene(colors.pink);
    f.start();
    f.turn(R,false,2);
    f.turn(R,true,3);
    // Material T now points right. The next target B is on screen left.
    for(let i=1;i<=30;i++){
      f.frame({angle:i*3});
      f.expect(3,'turning an open sheet');
    }
    f.stay({angle:90},3);
    f.turn(B,false,4,{angle:90});
    f.turn(B,true,5,{angle:90});
  });

  for(const [label,keep] of [['reverse',L],['other diagonal',B]]){
    test(label+' / first fold',()=>{
      const f=scene(colors.pink);
      f.start();
      f.turn(keep,false,1);
      f.turn(keep,true,1);
      f.turn(R,false,2);
    });
  }

  for(const [label,keep] of [['repeat the first crease',R],['reverse the second fold',T]]){
    test(label+' / second fold',()=>{
      const f=scene(colors.cream);
      f.start();
      f.turn(R,false,2);
      f.turn(R,true,3);
      f.turn(keep,false,3);
      f.turn(keep,true,3);
      f.turn(B,false,4);
    });
  }

  test('rectangle cannot start a square-paper lesson',()=>{
    const f=scene(colors.cream);
    const pose={rectangle:true};
    assert.equal(f.pick(pose),false,'rectangle accepted for calibration');
    f.start();
    f.stay(pose,1);
  });

  for(const [name,color] of Object.entries(colors)){
    test(name+' / triangle without a folding movement',()=>{
      const f=scene(color);
      f.start();
      assert.equal(f.stay({fold:1},1).state,'uncertain');
      f.stay({},1);
    });
    test(name+' / palm covering half an open square',()=>{
      const f=scene(color);
      f.start();
      const blocked=f.stay({cover:'half'},1);
      assert(!blocked.guide,'pointed through the occlusion');
      assert.equal(blocked.state,'uncertain');
      f.stay({},1);
    });
  }

  test('a moving flap followed by a covered half cannot pass',()=>{
    const f=scene(colors.cream);
    f.start();
    for(let i=1;i<=12;i++)f.frame({fold:i/move});
    const masked=f.stay({cover:'half'},1);
    assert.equal(masked.state,'uncertain');
    assert(!masked.guide);
  });

  test('partial fold, then undo',()=>{
    const f=scene(colors.pink);
    f.start();
    for(let i=0;i<=move;i++){
      f.frame({fold:.32*i/move});
      f.expect(1,'incomplete fold');
    }
    f.stay({fold:.32},1);
    f.stay({},1);
  });

  test('hidden quarter turn requires reorientation',()=>{
    const f=scene(colors.cream);
    f.start();
    f.turn(R,false,2);
    const lost=f.stay({cover:'all'},2);
    assert(!lost.corners&&!lost.guide,'kept orientation while hidden');
    const back=f.stay({angle:90},2);
    assert(back.ambiguous&&!back.guide,'guessed orientation from the same square outline');
    f.tr.orient();
    f.expect(1,'repeat the first diagonal on reorientation');
    assert(f.pick());
    f.stay({},1);
    f.turn(R,false,2);
  });

  test('teacher confirmation, back, reorientation and restart',()=>{
    const f=scene(colors.pink);
    f.start();
    f.tr.confirm(); f.expect(2,'teacher confirmed 01');
    assert.equal(f.tr.history.at(-1).source,'teacher');
    f.tr.back(); f.expect(1,'back to 01');
    f.stay({},1);
    for(const next of [2,3,4]){
      f.tr.confirm();
      f.expect(next,'teacher step');
    }
    f.tr.orient(); f.expect(3,'retain first diagonal on reorientation');
    assert(f.pick());
    f.stay({},3);
    f.tr.confirm(); f.expect(4,'teacher confirmed 03');
    f.tr.confirm(); f.expect(5,'teacher confirmed 04');
    assert.equal(f.tr.confirm(),false,'cannot pass 04 twice');
    f.tr.restart(); f.expect(0,'restart');
    assert.equal(f.tr.confirm(),false,'confirmation without calibration');
    assert.equal(f.tr.events.length,0);
    f.start();
  });

  test('no arming from a static unfolded endpoint',()=>{
    const f=scene(colors.pink);
    f.start();
    f.turn(R,false,2);
    assert.equal(f.stay({},2).state,'uncertain');
    f.stay({fold:1},2);
    f.turn(R,true,3);
  });

  test('duplicate timestamps do not accumulate setup evidence',()=>{
    const f=scene(colors.pink);
    assert(f.pick());
    for(let i=0;i<6;i++){
      f.frame({},150);
      f.frame({},0);
      f.expect(0,'six distinct observations are insufficient');
    }
    f.frame({},100);
    f.expect(1,'seven distinct observations');
  });

  test('one broken contour while checking restarts only the stability window',()=>{
    const f=scene(colors.pink);
    f.start();
    for(let i=1;i<=move;i++)f.frame({fold:i/move});
    f.expect(1,'still pressing');
    const missing=f.frame({cover:'half'}).result;
    assert.equal(missing.state,'uncertain');
    f.stay({fold:1},1,14);
    for(let i=0;i<6;i++)f.frame({fold:1});
    f.expect(2,'recover after a fresh stable window');
    const hit=f.tr.history.at(-1);
    assert(hit.pressMs>=1050&&hit.spanMs>=670);
  });

  test('stream gap before the endpoint invalidates motion',()=>{
    const f=scene(colors.pink);
    f.start();
    for(let i=1;i<=12;i++)f.frame({fold:i/move});
    f.frame({fold:1},550);
    const lost=f.stay({fold:1},1);
    assert(lost.ambiguous&&!lost.guide);
  });

  console.log('Crane synthetic pixel tests:',passed+'/'+tests,frames+' tracker updates');
}

if(require.main===module)runSuite();
