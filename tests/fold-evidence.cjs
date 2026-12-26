'use strict';

// One calibration per trial. FoldTracker receives only the rendered pixels and
// the simulated clock. Geometry, movement and defects stay in the fixture.
const assert=require('node:assert/strict');
const {frame}=require('./stress.cjs');
const {FoldTracker}=require('../fold.js');
const W=480,H=270,dt=1000/30;
const colors={pink:[238,145,181],cream:[242,232,201]};

function pixels(kind,color,shape,i=0){
  const lr=kind==='lr';
  const flat=shape==='flat', axis=shape==='axis', hidden=shape==='lost'||shape==='blank';
  const z=flat?1:(lr?1.12:.87)*(1+.035*Math.sin(i/11));
  const fraction=({third:2/3,offset:.605,near:.57})[shape]??.5;
  const shortened=lr!==axis;
  const width=(flat||!shortened?192:192*fraction)*z;
  const height=(flat||shortened?128:128*fraction)*z;
  const x=flat?240:240+(192*z-width)/2+31*Math.sin(i/17);
  const y=flat?135:135+(128*z-height)/2+8*Math.sin(i/11);
  const angle=flat?0:8*Math.sin(i/13)+.7*Math.sin(2*i);
  const {rgba}=frame({x,y,width,height,angle,hidden,color,clutter:shape!=='blank',
    tiltX:flat?0:.021*Math.sin(i/9),tiltY:flat?0:.023*Math.cos(i/8)});
  if(!['grip','center','covered'].includes(shape))return rgba;

  // Two fingertips change sides. The negative control covers the *interior*
  // while leaving a perfectly rectangular hull. Only the first is gradeable.
  const c=Math.cos(angle*Math.PI/180),s=Math.sin(angle*Math.PI/180);
  for(let row=0;row<H;row++)for(let col=0;col<W;col++){
    const u=((col+.5-x)*c+(row+.5-y)*s)/width;
    const v=((row+.5-y)*c-(col+.5-x)*s)/height;
    const a=lr?u:v,b=lr?v:u;
    const grip=Math.abs(a)>.345&&Math.abs(a)<.64&&Math.abs(b-Math.sign(a)*.19*Math.cos(i/7))<.115;
    const center=Math.abs(a)<.115&&Math.abs(b)<.155;
    const covered=a> -1.45&&a<-.5&&Math.abs(b)<.46;
    if(shape==='grip'?grip:shape==='center'?center:covered)rgba.set([215,151,123,255],4*(row*W+col));
  }
  return rgba;
}

function trial(kind,color){
  const tr=new FoldTracker(kind);
  let now=0;
  const flat=pixels(kind,color,'flat');
  assert(tr.pick(flat,W,H,W/2,H/2));
  assert.equal(tr.update(flat,W,H,now).state,'ready');
  return (shape,i=0,ms=dt)=>tr.update(pixels(kind,color,shape,i),W,H,now+=ms);
}

const tests=[];
function test(name,fn){tests.push([name,fn]);}
for(const [paper,color] of Object.entries(colors))for(const kind of ['lr','tb']){
  const label=paper+' '+kind;
  for(const mode of ['motion','grip','glitch','dropout','third','axis','offset']){
    test(label+' '+mode,()=>{
      const step=trial(kind,color);
      const correct=['motion','glitch','grip','dropout'].includes(mode);
      const sequence=Array.from({length:56},(_,i)=>{
        const gap=(mode==='glitch'||mode==='dropout')&&i%13===5;
        const shape=gap?(mode==='glitch'?'lost':'blank'):mode==='glitch'&&i%13===6?'near':mode;
        const r=step(shape,i);
        if(gap||shape==='near'||i<20)assert.notEqual(r.state,'matched','inherited or early success at '+i);
        return r;
      });
      const first=sequence.findIndex(r=>r.state==='matched');
      const count=state=>sequence.filter(r=>r.state===state).length;
      console.log(label,mode,'matched',count('matched'),'mismatch',count('mismatch'),'uncertain',count('uncertain'));
      if(correct){
        assert(!sequence.some(r=>r.state==='mismatch'),'false correction');
        assert(first>=0&&first<=39,'no match in 1.3 s');
        assert(sequence.slice(-12).filter(r=>r.state==='matched').length>=8,'unsteady verdict');
      }else{
        assert.equal(first,-1,'accepted incorrect fold');
        const correction=sequence.filter(r=>r.state==='mismatch'&&r.reason===mode);
        assert(correction.length>=12,'insufficient '+mode+' feedback');
      }
      assert.equal(step('flat').state,'ready','unfold');
      return correct?'first match '+Math.round(first*dt)+' ms':'correction';
    });
  }
}

for(const mode of ['alternating','long loss','jump','center','covered','unfold','seek','dropped frames']){
  test('no stale verdict / '+mode,()=>{
    const step=trial('lr',colors.pink);
    const results=[];
    const push=(shape,i,ms)=>results.push(step(shape,i,ms));
    if(mode==='alternating'){
      for(let i=0;i<60;i++)push(i%3===2?'blank':'motion',i);
    }else if(mode==='center'||mode==='covered'){
      for(let i=0;i<38;i++)push(mode,i);
    }else{
      for(let i=0;i<17;i++)push('motion',0);
      if(mode==='jump'){
        for(let i=0;i<8;i++)push('motion',-20);
      }else{
        if(mode==='long loss')for(let i=0;i<6;i++)push('blank',0);
        if(mode==='unfold')push('flat',0);
        push('motion',0,mode==='seek'?-220:mode==='dropped frames'?280:dt);
        for(let i=0;i<7;i++)push('motion',0);
      }
    }
    assert(!results.some(r=>r.state==='matched'),'merged distinct bursts or accepted obstruction');
    if(mode==='center'||mode==='covered')assert(!results.some(r=>r.state==='mismatch'));
  });
}

// Mild cylindrical bow. The upper and lower edges move together. The sheet
// also changes exposure, shifts laterally and is held at two moving points.
for(const [paper,color] of [['pink',colors.pink],['pale',[223,220,214]]]){
  test(paper+' bent sheet with moving fingers',()=>{
    const tr=new FoldTracker('lr');
    let guided=0,worst=0;
    for(let i=0;i<90;i++){
      const x=240+24*Math.sin(i/18), y=135+6*Math.sin(i/12);
      const bend=5*Math.sin(i/11),light=1-.17*Math.abs(Math.sin(i/14));
      const {rgba}=frame({x,y,width:192,height:128,angle:0,color,hidden:true,clutter:true});
      for(let u=0;u<192;u++){
        const a=u/96-1,top=y-64+bend*(1-a*a);
        const thumb=i&&Math.abs(a)>.72+.065*Math.sin(i/6);
        const v0=64+Math.sign(a)*30*Math.cos(i/9);
        for(let v=0;v<128;v++){
          const k=4*(Math.floor(top+v)*W+Math.floor(x+u-96));
          if(thumb&&Math.abs(v-v0)<24)rgba.set([215,151,123,255],k);
          else for(let j=0;j<3;j++)rgba[k+j]=color[j]*(light-.06*a*a);
        }
      }
      if(!i)assert(tr.pick(rgba,W,H,x,y));
      const r=tr.update(rgba,W,H,i*dt);
      assert(!['matched','mismatch'].includes(r.state),'graded a bent sheet');
      if(r.corners){
        guided++;
        for(const [j,p] of r.corners.entries()){
          const tx=x+([-1,1,1,-1][j])*96,ty=y+(j<2?-64:64);
          worst=Math.max(worst,Math.hypot(tx-p[0],ty-p[1]));
        }
      }
    }
    assert(guided>=84&&worst<11,JSON.stringify({guided,worst}));
    return guided+'/90 guided, worst corner '+worst.toFixed(2)+' px';
  });
}
// A scheduler pause after a completed check is different from a visible
// interruption. A changed shape, jump, long pause or unconfirmed burst must
// build its own evidence. See also the "dropped frames" trial above.
for(const [mode,shape,i,ms] of [
  ['unchanged','motion',0,301],['jump','motion',-20,301],
  ['changed','third',0,301],['missing','blank',0,301],['expired','motion',0,450]
]){
  test('confirmed result after a pause / '+mode,()=>{
    const step=trial('lr',colors.pink);
    for(let j=0;j<30;j++)step('motion');
    assert.equal(step('motion').state,'matched');
    assert.equal(step(shape,i,ms).state==='matched',mode==='unchanged');
  });
}
let passed=0;
for(const [name,run] of tests){
  try{const detail=run();passed++;console.log('PASS',name,detail||'');}
  catch(e){console.error('FAIL',name,e.message);process.exitCode=1;}
}
console.log('Motion and evidence:',passed+'/'+tests.length);
