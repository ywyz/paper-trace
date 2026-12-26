'use strict';

// Synthetic RGBA only. The light, shadow and paper geometry below are private
// to the rasterizer. Simulated 30 Hz timestamps, never a physical camera.
const assert=require('node:assert/strict');
const {FoldTracker}=require('../fold.js');
const W=480,H=270,L=192,S=128;
const neutral=[218,215,211],skin=[215,151,123];
const desk=new Uint8ClampedArray(W*H*4);
for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const light=(((x/23)|0)^((y/31)|0))&1;
  desk.set(light?[113,122,143,255]:[42,55,73,255],(y*W+x)*4);
}

function render(kind,i,rgb=neutral,shadow='none'){
  const pixels=desk.slice();
  const dx=Math.round(3*Math.sin(i/7)),dy=Math.round(2*Math.cos(i/8));
  for(let v=0;v<S;v++)for(let u=0;u<L;u++){
    if(kind==='lr'&&u<L/2 || kind==='tb'&&v<S/2 || kind==='diag'&&u+v<S ||
       kind==='third'&&u<L/3)continue;
    const x=144+u+dx,y=71+v+dy,k=4*(y*W+x);
    const d=kind==='tb'?v-96+.08*(u-96):u-144+.13*(v-64);
    const band=shadow==='band'&&Math.abs(d+3*Math.sin(i/6))<6;
    const factor=band||shadow==='half'&&u<L/2 ? .71 : 1;
    const hand=shadow==='thumb'&&(u-96)**2+(v-64)**2<15**2;
    const light=3*Math.sin(u/21)+2*Math.cos(v/30);
    for(let c=0;c<3;c++)pixels[k+c]=hand?skin[c]:factor*(rgb[c]+light);
  }
  return pixels;
}

let passed=0,total=0,frames=0;
function run(kind,name,check){
  total++;
  const tr=new FoldTracker(kind);
  let i=0;
  const step=p=>tr.update(p,W,H,1000*i++/30);
  try {
    const flat=render('flat',0);
    assert(tr.pick(flat,W,H,240,135),'initial pick');
    assert.equal(step(flat).state,'ready');
    check(tr,step,flat);
    console.log('PASS',name,i,'frames');
    passed++;
  }catch(e){
    process.exitCode=1;
    console.error('FAIL',name,e.message);
  }
  frames+=i;
}

// The former centroid is hidden throughout rapid exposure and white-balance changes.
run('lr','moving thumb over light meter',(tr,step,flat)=>{
  let guides=0,positive=0;
  for(let i=0;i<60;i++){
    const t=(1+Math.sin(i*.22))*.5;
    const color=neutral.map((c,j)=>c-t*[62,54,46][j]);
    const r=step(render('flat',i,color,'thumb'));
    if(r.corners&&Math.abs(r.projectedPx/(L*S)-1)<.04)guides++;
    if(r.state==='matched')positive++;
  }
  console.log('Guided',guides+'/60, false matches',positive);
  assert.equal(step(flat).state,'ready');
  assert.equal(positive,0);
  assert.equal(guides,60);
  assert.equal(tr.reacquisitions,0);
});

for(const kind of ['lr','tb','diag','third']){
  run(kind==='third'?'lr':kind,kind+' / shifted exposure, cool cast and narrow moving shadow',
    (tr,step,flat)=>{
      const states=[];
      let accurate=0;
      for(let i=0;i<38;i++){
        const rgb=[162,167,172].map(q=>q+7*Math.sin(i/8));
        states.push(step(render(kind,i,rgb,'band')).state);
        const target=L*S*(kind==='third'||kind==='diag'?2/3:.5);
        if(Math.abs((tr.region?.area||0)/target-1)<.045)accurate++;
      }
      const reopened=step(flat);
      const hits=states.filter(s=>s==='matched').length;
      console.log(kind,'area within 4.5%',accurate+'/38, matched',hits,'final',states.at(-1));
      if(kind==='third')assert.equal(hits,0,'one third accepted');
      assert.equal(reopened.state,'ready','unfold without re-picking');
      assert(states.slice(-5).every(s=>s===(kind==='third'?'mismatch':'matched')),'no stable verdict');
      assert.equal(accurate,38,'partial component selected');
      assert.equal(tr.reacquisitions,0);
    });
}

// A broad shadow is not a crease. Reject the ambiguous silhouette or keep
// guiding an unfolded sheet. Never infer a half-fold from the brighter side.
run('lr','half the unfolded sheet in shade',(tr,step,flat)=>{
  const shaded=render('flat',0,neutral,'half');
  const states=Array.from({length:30},()=>step(shaded).state);
  const reopened=step(flat);
  console.log('Half-shadow: guided',states.filter(s=>s==='ready'||s==='grip').length+'/30, false matches',
    states.filter(s=>s==='matched').length);
  assert(!states.includes('matched'),'half-shadow became a fold');
  assert.equal(reopened.state,'ready');
});

for(const fill of [[143,141,137],skin]){
  run('lr','gap matching the mat or hand '+fill,(tr,step,flat)=>{
    const mat=new Uint8ClampedArray(W*H*4);
    const paint=[...fill,255];
    for(let k=0;k<mat.length;k+=4)mat.set(paint,k);
    const split=mat.slice();
    for(let y=73;y<201;y++)for(let x=144;x<336;x++){
      if(x>=234&&x<246)continue;
      const k=(y*W+x)*4;
      split.set(flat.subarray(k,k+4),k);
    }
    step(split);
    const filled=tr.mask.support[135*W+240];
    const states=Array.from({length:25},()=>step(mat).state);
    const meter=tr.mask.light,reopened=step(flat);
    assert.equal(filled,0,'gap filled without paper evidence');
    assert(states.every(s=>s==='uncertain'),'background promoted to paper');
    assert(Math.abs(meter-215)<8,'meter learned an unrelated surface');
    assert.equal(reopened.state,'ready','failed to restore after loss');
  });
}
run('lr','neutral paper and independent channel noise',(tr,step,flat)=>{
  let seed=14233;
  const noisy=frame=>{
    for(let k=0;k<frame.length;k+=4)for(let c=0;c<3;c++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      frame[k+c]+=((seed>>>16)%13)-6;
    }
    return frame;
  };
  const open=Array.from({length:30},(_,i)=>step(noisy(render('flat',i))).state);
  const held=Array.from({length:38},(_,i)=>step(noisy(render('lr',i))).state);
  const reopened=step(flat);
  const guides=open.filter(s=>s==='ready'||s==='grip').length;
  console.log('Noise: guided',guides+'/30, matched',held.filter(s=>s==='matched').length+'/38');
  assert(!open.includes('matched'),'noise mistaken for fold');
  assert.equal(guides,30);
  assert(held.slice(-5).every(s=>s==='matched'),'noise broke half-fold');
  assert.equal(reopened.state,'ready');
});

run('lr','two-pixel colour boundary',(tr,step,flat)=>{
  const split=flat.slice();
  for(let y=73;y<201;y++)for(let x=230;x<232;x++)
    split.set([207,215,219,255],4*(y*W+x));
  step(split);
  const gap=tr.mask.support[135*W+231];
  assert.equal(step(flat).state,'ready');
  assert.equal(gap,0,'colour boundary became a speckle');
});

console.log('Light and shadow:',passed+'/'+total,'| frames',frames);
