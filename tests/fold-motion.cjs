'use strict';

// Synthetic 480×270 frames. No pose data or grip masks are given to the tracker.
const assert = require('node:assert/strict');
const {frame} = require('./stress.cjs');
const {FoldTracker,template} = require('../fold.js');
const {project} = require('../tracker.js');
const pink = [238,145,181], pale = [179,183,181];
const W=480, H=270, rad=Math.PI/180;

// One moving grip hides a thin strip of the sheet. The opposite thumb slides
// up and down. Exchange hands repeatedly, changing distance throughout.
function grasp(pixels,pose,i) {
  const c=Math.cos(pose.angle*rad),s=Math.sin(pose.angle*rad);
  const side=Math.floor(i/18)%2 ? -1 : 1;
  const depth=.125+.025*Math.cos(i/6),shift=.13*Math.sin(i/5);
  for(let y=0;y<H;y++) for(let x=0;x<W;x++) {
    const dx=x+.5-pose.x,dy=y+.5-pose.y;
    const a=(dx*c+dy*s)/pose.width,b=(dy*c-dx*s)/pose.height;
    const u=side*(pose.width>pose.height?a:b), v=pose.width>pose.height?b:a;
    if(Math.abs(u)>.64||Math.abs(v)>.57)continue;
    if(u<-.5+depth+.012*Math.sin(6*v+i/5)||u>.26&&Math.abs(v-shift)<.2) {
      pixels.set([215,151,123,255],4*(y*W+x));
    }
  }
}

function compare({corners},tr,result,pose) {
  const guide=template(tr.kind,tr.base.w,tr.base.h);
  const projected=[...guide.crease,guide.start,guide.end].map(uv=>project(result.corners,...uv));
  // Expected endpoints in sheet coordinates, with the direction preserved.
  const s=pose.height/pose.width;
  const expected=tr.kind==='lr'?[[.5,0],[.5,1],[0,.52],[1,.52]]:
    tr.kind==='tb'?[[0,.5],[1,.5],[.49,0],[.49,1]]:[[s,0],[0,1],[0,0],[s,1]];
  const truth=expected.map(([u,v])=>corners[0].map((a,j)=>
    a+u*(corners[1][j]-a)+v*(corners[3][j]-a)));
  const error=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1])/Math.min(pose.width,pose.height);
  return [Math.max(...corners.map((p,j)=>error(p,result.corners[j]))),
    Math.max(error(truth[0],projected[0]),error(truth[1],projected[1])),
    Math.max(error(truth[2],projected[2]),error(truth[3],projected[3]))];
}

function trial(kind,mode) {
  const tr=new FoldTracker(kind);
  const portrait=kind==='tb',sign=portrait?-1:1;
  const [w,h]=portrait?[112,154]:[154,112];
  const moving=mode==='grips',turn=mode==='gap',reverse=mode==='reverse';
  const count=moving?121:turn?73:reverse?71:70;
  let visible=0,guided=0,wrong=0,estimated=0,scaleChanges=0;
  const peaks=[0,0,0];
  for(let i=0;i<count;i++){
    let hidden=false,angle=0,z=1;
    if(moving){
      angle=3*i;
      z=1+.19*Math.sin(i/18);
    }else if(turn){
      hidden=i>6&&i<19;
      angle=5*i;
      z=1+(portrait ? .24 : -.22)*Math.max(0,Math.min(1,(i-6)/13));
    }else if(reverse){
      // Change direction, then rotate another 102 degrees between visible frames.
      hidden=i>11&&i<28;
      angle=i<=5?6*i:60-6*i;
    }else if(i>=8&&i<65){
      // No prior turn. A smaller rotated sheet appears right where it vanished.
      hidden=i<28;
      angle=90;z=.8;
    }
    const pose={x:240+(moving?22*Math.sin(i/13):0),y:135+(moving?8*Math.sin(i/9):0),
      width:w*z,height:h*z,angle:angle*sign,color:moving&&!portrait?pink:pale,hidden};
    const rendered=frame(pose);
    const held=moving&&i>3&&i<117;
    if(held)grasp(rendered.rgba,pose,i);
    if(!i)assert(tr.pick(rendered.rgba,W,H,240,135));
    const scale=tr.base?.scale;
    const result=tr.update(rendered.rgba,W,H,i*50);
    if(held&&tr.base.scale!==scale)scaleChanges++;
    if(result.state==='matched'||result.state==='mismatch')wrong++;
    if(hidden||mode==='ambiguous'&&i>=28&&i<65) {
      assert.equal(result.corners,null,'guide during loss or ambiguous return');
      continue;
    }
    visible++;
    if(result.corners){
      guided++;
      if(result.state==='grip')estimated++;
      compare(rendered,tr,result,pose).forEach((e,j)=>peaks[j]=Math.max(peaks[j],e));
    }
  }
  console.log(kind,mode,count+' frames | guided '+guided+'/'+visible,'estimated',estimated,
    'wrong verdicts',wrong,'estimated scale updates',scaleChanges,'max corner/crease/arrow %',peaks.map(x=>(100*x).toFixed(2)).join('/'));
  assert.equal(wrong,0,'unfolded sheet graded');
  assert.equal(guided,visible,'dropped a supported guide');
  assert.equal(scaleChanges,0,'estimated pose changed unfolded reference');
  if(moving)assert.equal(estimated,113,'missing strip not marked as estimate');
  assert(peaks.every(e=>e<.075),'wrong guide position or orientation');
}
for(const mode of ['grips','gap','reverse','ambiguous']) for(const kind of (mode==='grips'?['lr','tb','diag']:['lr','tb'])) {
  try { trial(kind,mode); }
  catch(e) { process.exitCode=1;console.error('FAIL',kind,mode,e.message); }
}

// Centre the half-fold after a sustained grip or a turn that stops abruptly.
// There was no tracking gap. Neither cue should overrule a visible fold.
for(const mode of ['grip','turn']){
  const tr=new FoldTracker('lr');
  for(let i=0;i<45;i++){
    const folded=i>=18;
    const angle=mode==='turn'?Math.min(i,17)*6:0;
    const {rgba}=frame({x:240,y:135,width:folded?77*1.12:154,
      height:folded?112*1.12:112,angle,color:pale});
    if(mode==='grip'&&i>0&&!folded){
      for(let y=100;y<170;y++)for(let x=160;x<213;x++)
        rgba.set([215,151,123,255],(y*W+x)*4);
    }
    if(!i)assert(tr.pick(rgba,W,H,240,135));
    const result=tr.update(rgba,W,H,i*50);
    if(!folded)assert.equal(result.state,i&&mode==='grip'?'grip':'ready');
    if(i>=40)assert.equal(result.state,'matched','missed fold after '+mode);
  }
  console.log('PASS centred fold after',mode,'45 frames');
}
