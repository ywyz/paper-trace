'use strict';

// Project a sheet into RGBA pixels with a mild perspective warp. Work in
// physical long/short coordinates and transpose them for the upright sheet.
// No product template, pose, silhouette or mask is passed to the tracker.
const assert = require('node:assert/strict');
const {FoldTracker} = require('../fold.js');
const W=480, H=270, L=180, S=120;
const desk = new Uint8ClampedArray(W*H*4);
for (let p=0;p<desk.length;p+=4) desk.set([42,57,74,255],p);
const finger=[215,151,123,255];

function pixels(portrait,shape,scale,i) {
  const data=desk.slice();
  const flat=shape==='flat';
  const color=portrait?[235,233,226,255]:[238,145,181,255];
  const angle=(portrait?-1:1)*(flat?0:8+.9*Math.sin(i/5))*Math.PI/180;
  const c=Math.cos(angle)/scale, s=Math.sin(angle)/scale;
  const cx=240+2*Math.sin(i/4);
  const tx=flat?0:.04, ty=flat?0:-.045;
  const gripX=S*(.62+.03*Math.sin(i/4));
  for(let row=0;row<H;row++) for(let col=0;col<W;col++){
    const dx=col+.5-cx, dy=row+.5-135;
    const a=c*dx+s*dy, b=c*dy-s*dx;
    const u=portrait?b:a, v=portrait?a:b;
    const d=1-tx*u/L-ty*v/S;
    const x=L/2+u/d, y=S/2+v/d;
    if (x<0||y<0||x>=L||y>=S) continue;
    const p=(row*W+col)*4;
    if(!flat){
      let limit=S-y;
      if(shape==='short')limit*=.83;
      if(shape==='steep')limit*=1.18;
      if(shape==='bowed')limit+=.145*S*Math.sin(Math.PI*y/S);
      if(shape==='terrace')limit=Math.round(5*limit/S)*S/5;
      if(shape==='no-strip'&&x>S)continue;
      if(shape==='notch'&&x>S+.08*S&&y<.27*S)continue;
      if(x<limit)continue;
      // Remove part of the diagonal, the opposite corner or both edges.
      const near=(a,b,r)=>(x-a)**2+(y-b)**2<(r*S)**2;
      if((shape==='thumb'&&near(S,0,.28))||
         (shape==='tail'&&near(L,S,.30))||
         (shape==='center'&&near(S,S*.55,.15))||
         (shape==='grip'&&(near(gripX,S,.16)||near(L,S*.6,.16)))){
        data.set(finger,p);
        continue;
      }
    }
    data.set(color,p);
  }
  return data;
}

const positives=['clean','thumb','tail','grip'];
const negatives=['short','steep','bowed','terrace','no-strip','notch','center'];
let total=0, passed=0, frames=0, recognized=0, falseMatches=0;
for(const portrait of [false,true])for(const shape of [...positives,...negatives]){
  const valid=positives.includes(shape);
  for(const scale of valid?[.84,1.16]:[1]){
    const tr=new FoldTracker('diag');
    const initial=pixels(portrait,'flat',1,0);
    const label=[portrait?'portrait':'landscape',shape,scale+'x'].join(' / ');
    total++;
    try{
      let i=0;
      const next=data=>{frames++;return tr.update(data,W,H,50*i++);};
      assert(tr.pick(initial,W,H,W/2,H/2),'initial colour');
      assert.equal(next(initial).state,'ready');
      const held=Array.from({length:30},()=>next(pixels(portrait,shape,scale,i)));
      const reopened=next(initial);
      const matches=held.filter(r=>r.state==='matched').length;
      if(valid){
        if(matches)recognized++;
        assert(!held.slice(0,14).some(r=>r.state==='matched'),'early success');
        assert(held.slice(-4).every(r=>r.state==='matched'),'unstable fold '+matches+'/30 matched');
      }else{
        if(matches)falseMatches++;
        assert.equal(matches,0,'false success');
      }
      assert.equal(reopened.state,'ready','reopen without re-picking');
      passed++;
      console.log('PASS',label);
    }catch(e){process.exitCode=1;console.error('FAIL',label,e.message);}
  }
}
console.log('Trapezoid pixel tests:',passed+'/'+total,'| frames',frames,
  '| recognized',recognized+'/'+(4*positives.length),'| false matches',falseMatches+'/'+(2*negatives.length));
