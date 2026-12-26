// A fold changes the outline. Estimate the original pose while the sheet is flat,
// suspend the guide during motion, and compare only a stable, visible silhouette.
(function(root){
  'use strict';
  const node=typeof module!=='undefined' && module.exports;
  const Mask=node?require('./fold-mask.js').FoldMask:root.FoldMask;
  const sq=x=>x*x;
  const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  const turn=a=>Math.atan2(Math.sin(a),Math.cos(a));
  const area=pts=>Math.abs(pts.reduce((s,[x,y],i)=>{
    const b=pts[(i+1)%pts.length];return s+x*b[1]-y*b[0];
  },0))*.5;
  const within=(value,target,ratio)=>Math.abs(value-target)<=target*ratio;
  function template(kind,w,h){
    if(kind==='lr')return {crease:[[.5,0],[.5,1]],target:[[.5,0],[1,0],[1,1],[.5,1]],
      start:[0,.52],end:[1,.52],fraction:.5};
    if(kind==='tb')return {crease:[[0,.5],[1,.5]],target:[[0,.5],[1,.5],[1,1],[0,1]],
      start:[.49,0],end:[.49,1],fraction:.5};
    // A 45-degree corner fold on a non-square sheet leaves a trapezoid.
    const side=Math.min(w,h),u=side/w,v=side/h;
    return {crease:[[u,0],[0,v]],target:[[u,0],[1,0],[1,1],[0,1],[0,v]],
      start:[0,0],end:[u,v],fraction:1-u*v/2};
  }
  function bounds(poly,prior,expectedRatio){
    // Test bases parallel to every hull edge. Retain corner identity through rotation.
    let best=null;
    for(let i=0;i<poly.length;i++){
      const a=poly[i],b=poly[(i+1)%poly.length];
      if(distance(a,b)<4)continue;
      const angle=Math.atan2(b[1]-a[1],b[0]-a[0]);
      const delta=angle-prior;
      const theta=angle-Math.round(delta/(Math.PI/2))*(Math.PI/2);
      const c=Math.cos(theta),s=Math.sin(theta);
      let l=Infinity,r=-Infinity,t=Infinity,d=-Infinity;
      for(const [x,y] of poly){
        const u=c*x+s*y,v=c*y-s*x;
        l=Math.min(l,u);r=Math.max(r,u);t=Math.min(t,v);d=Math.max(d,v);
      }
      const w=r-l,h=d-t;
      // A trapezoid can have a slightly smaller bounding box parallel to
      // the crease. Prefer the intact long edge when the two fits are close.
      const penalty=expectedRatio?Math.min(.17,.55*Math.abs(Math.log(w/h/expectedRatio))):0;
      const cost=w*h*(1+.055*Math.abs(theta-prior)+penalty);
      if(best&&cost>=best.cost)continue;
      const point=(u,v)=>[c*u-s*v,s*u+c*v];
      best={w,h,theta,cost,center:point((l+r)/2,(t+d)/2),
        corners:[point(l,t),point(r,t),point(r,d),point(l,d)],
        units:poly.map(([x,y])=>[(c*x+s*y-l)/w,(c*y-s*x-t)/h])};
    }
    return best;
  }
  // In short-side units the diagonal runs from (1,0) to (0,1) in either
  // orientation. Probe the segmented pixels, since the convex hull alone
  // turns bowed or stair-stepped edges into apparently straight lines.
  function diagonalEdge(mask,rect,u,v,comparison){
    const [a,b,,d]=rect.corners,portrait=u>v,ratio=1/Math.min(u,v);
    const at=(along,across)=>{
      const x=u*(portrait?across:along),y=v*(portrait?along:across);
      const col=Math.floor(a[0]+x*(b[0]-a[0])+y*(d[0]-a[0]));
      const row=Math.floor(a[1]+x*(b[1]-a[1])+y*(d[1]-a[1]));
      return col>=0&&col<mask.w&&row>=0&&row<mask.h&&mask.support[row*mask.w+col];
    };
    const edges=[];
    for(let i=2;i<=18;i++){
      const y=i/20;
      let run=0,gap=false;
      for(let j=-20;j<=21;j++){
        const x=1-y+j/80;
        if(x<=0||x>=ratio)continue;
        if(!at(x,y)){gap=true;run=0;continue;}
        // Midpoint of the transition preceding three paper samples.
        if(gap&&++run===3){edges.push([y,x-2.5/80]);break;}
      }
    }
    if(edges.length<13)return false;
    // Median slopes of well-separated pairs discount a fingertip at one end.
    const median=values=>values.sort((a,b)=>a-b)[values.length>>1];
    const slopes=[];
    for(const [y,x] of edges)for(const [t,s] of edges)
      if(t-y>=.35)slopes.push((s-x)/(t-y));
    const slope=median(slopes),start=median(edges.map(([y,x])=>x-y*slope));
    const end=start+slope;
    const inliers=edges.filter(([y,x])=>Math.abs(x-start-y*slope)<.028).length;
    Object.assign(comparison,{diagStart:start,diagEnd:end,diagInliers:inliers});
    // Opening the pale mask can round off the acute tip at the far end.
    if(inliers<13||Math.abs(slope+1)>.18||Math.abs(start-1)>.12||Math.abs(end)>.18)return false;
    // Require a visible outer lip beside the crease as well as a filled strip.
    let hits=0;
    for(const y of [.08,.24,.4,.6,.76,.92])for(const x of [.15,.4,.65,.86])
      if(at(1+(ratio-1)*x,y))hits++;
    comparison.stripHits=hits;
    return hits>=20&&(at(1+(ratio-1)*.65,.08)||at(1+(ratio-1)*.86,.08));
  }
  function trapezoidFit(poly,target,mask,rect,comparison){
    // In unit sheet coordinates, the desired shape is the box clipped by
    // one diagonal. Compare areas, allowing extra vertices along an edge.
    const u=target.crease[0][0],v=target.crease[1][1];
    const side=([x,y])=>x/u+y/v-1;
    const intersection=[];
    let p=poly.at(-1),a=side(p);
    for(const q of poly){
      const b=side(q);
      if((a<0)!==(b<0)){
        const t=a/(a-b);
        intersection.push([p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t]);
      }
      if(b>=0)intersection.push(q);
      p=q;a=b;
    }
    if(intersection.length<3)return false;
    const overlap=area(intersection);
    const union=area(poly)+target.fraction-overlap;
    if(comparison)comparison.diagIoU=overlap/union;
    if(overlap<.86*union)return false;
    const corners=[[u,0],[0,v],[1,1],u<v?[1,0]:[0,1]];
    const supported=corners.filter(p=>poly.some(q=>distance(q,p)<.17)).length;
    // A colour recovery probe has no retained mask. Keep its stricter
    // four-corner gate. Only verified edges can stand in for a missing corner.
    if(!mask)return supported===4;
    return supported>=3&&diagonalEdge(mask,rect,u,v,comparison)&&
      (supported===4||clearTrapezoid(mask,rect,target));
  }
  function clearTrapezoid(mask,rect,target){
    // Check the interior separately from the boundary where fingers grip.
    const [a,b,,d]=rect.corners;
    const u=target.crease[0][0],v=target.crease[1][1];
    let seen=0,all=0;
    for(let i=2;i<=14;i++)for(let j=2;j<=14;j++){
      const x=i/16,y=j/16;
      if(x/u+y/v<1.16)continue;
      // The junction of the crease and strip is checked by the edge probes.
      // Keep a local fingertip there out of the interior coverage estimate.
      const along=u<v?x/u:y/v,across=u<v?y:x;
      if(sq(along-1)+sq(across)<sq(.3))continue;
      const col=Math.floor(a[0]+x*(b[0]-a[0])+y*(d[0]-a[0]));
      const row=Math.floor(a[1]+x*(b[1]-a[1])+y*(d[1]-a[1]));
      if(col>=0&&col<mask.w&&row>=0&&row<mask.h)seen+=mask.support[row*mask.w+col];
      all++;
    }
    return seen>=.95*all;
  }
  function oriented(poly,rect){
    // For gently tilted flat sheets render the measured four corners, not the enclosing box.
    if(poly.length!==4)return rect.corners;
    const ordered=rect.corners.map(p=>poly.reduce((m,q)=>distance(p,q)<distance(p,m)?q:m));
    return new Set(ordered).size===4?ordered:rect.corners;
  }
  function mildPerspective(poly){
    if(poly.length!==4)return false;
    return poly.every((p,i)=>{
      const a=poly[(i+3)%4],b=poly[(i+1)%4];
      const dot=(a[0]-p[0])*(b[0]-p[0])+(a[1]-p[1])*(b[1]-p[1]);
      return Math.abs(dot)<.32*distance(a,p)*distance(b,p);
    });
  }
  // Recover a guide from the remaining edges of an otherwise full-size sheet.
  // Use the more complete axis to estimate scale. Never feed an estimate
  // back into the reference dimensions or into the fold verdict.
  function gripPose(rect,base,last,now,visible,compact,confirmed,previous){
    if(!last||now-last.time>(confirmed?1500:350)||now<last.time||compact<.65)return null;
    // A sustained grip can change distance. Compare consecutive estimated
    // scales locally but always bound them against the last measured sheet.
    const ref=now-last.time<=120&&last.scale?last.scale:base.scale;
    const w=base.w*ref,h=base.h*ref;
    const x=rect.w/w,y=rect.h/h;
    if(Math.min(x,y)<.74*Math.max(1,x,y)||Math.max(x,y)>1.15||Math.max(x,y)<(confirmed ? .75 : .84)||
        visible/(w*h)<.43||visible/(rect.w*rect.h)<.54||
        distance(last.center,rect.center)>Math.min(w,h)*.31)return null;
    const delta=turn(rect.theta-last.theta);
    if(Math.abs(delta)>.34)return null;
    const dt=previous&&last.time-previous.time;
    const step=dt>0&&dt<=120&&now-last.time<=120&&distance(previous.center,last.center)<.07*Math.min(w,h)?
      Math.min(1.25,(now-last.time)/dt):0;
    const predicted=last.center.map((v,i)=>v+(step?step*(v-previous.center[i]):0));
    const spin=step?step*turn(last.theta-previous.theta):0;
    const theta=last.theta+.72*delta+.28*spin,c=Math.cos(theta),s=Math.sin(theta);
    const scale=Math.max(confirmed ? .75 : .91,Math.min(1.09,Math.max(x,y)));
    if(!within(scale*ref,base.scale,.29))return null;
    // A hidden strip displaces the visible centre by half its width. Anchor
    // on the opposite edge only if the predicted centre and hull agree.
    const center=rect.center.slice();
    const axis=x<y?0:1,ux=axis===0?c:-s,uy=axis===0?s:c;
    const gap=(axis===0?w*(scale-x):h*(scale-y))/2;
    const offset=ux*(predicted[0]-center[0])+uy*(predicted[1]-center[1]);
    if(gap>.025*Math.min(w,h)&&Math.abs(offset)>.4*gap&&
        Math.abs(Math.abs(offset)-gap)<.07*Math.min(w,h)){
      const side=offset<0?1:0;
      const edge=rect.units.filter(p=>Math.abs(p[axis]-side)<.05).map(p=>p[1-axis]);
      if(Math.max(...edge)-Math.min(...edge)>.5){
        center[0]+=Math.sign(offset)*gap*ux;
        center[1]+=Math.sign(offset)*gap*uy;
      }
    }
    for(let i=0;i<2;i++)center[i]=predicted[i]*.32+center[i]*.68;
    const corners=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v])=>[
      center[0]+scale*(u*w*c-v*h*s)/2,center[1]+scale*(u*w*s+v*h*c)/2]);
    return {theta,center,corners,time:now,scale:scale*ref};
  }
  // Count paper-coloured pixels inside the projected full sheet, including
  // islands separated by fingers. The missing portion is not proof of a hand.
  function sheetView(state,corners,mask){
    const rows=32,cols=40;
    const [a,b,c,d]=corners;
    let seen=0;
    for(let j=0;j<rows;j++){
      const t=(j+.5)/rows;
      const x=a[0]+t*(d[0]-a[0]),y=a[1]+t*(d[1]-a[1]);
      const dx=(b[0]+t*(c[0]-b[0])-x)/cols,dy=(b[1]+t*(c[1]-b[1])-y)/cols;
      for(let i=.5;i<cols;i++){
        const u=Math.floor(x+i*dx),v=Math.floor(y+i*dy);
        if(u>=0&&u<mask.w&&v>=0&&v<mask.h)seen+=mask.support[v*mask.w+u];
      }
    }
    const fraction=seen/(cols*rows);
    return {state,ok:true,corners,fraction,projectedPx:Math.round(area(corners)),
      occlusionEstimate:1-fraction};
  }
  // A straight occluder can leave a perfect half rectangle. Compare the
  // revealed area with the surroundings sampled outside the full sheet.
  const rgbAt=(data,w,h,x,y)=>{
    if(x<0||x>=w||y<0||y>=h)return null;
    const k=(Math.floor(y)*w+Math.floor(x))*4;
    return [data[k],data[k+1],data[k+2]];
  };
  const deltaRGB=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
  function sampleMat(data,w,h,rect){
    const [a,b,,d]=rect.corners,samples=[];
    const at=(u,v)=>rgbAt(data,w,h,a[0]+u*(b[0]-a[0])+v*(d[0]-a[0]),a[1]+u*(b[1]-a[1])+v*(d[1]-a[1]));
    for(let i=1;i<16;i++){
      for(const t of [-.1,1.1]){
        samples.push(at(i/16,t),at(t,i/16));
      }
    }
    const valid=samples.filter(Boolean);
    if(valid.length<18)return null;
    const mid=[0,1,2].map(k=>valid.map(p=>p[k]).sort((a,b)=>a-b)[valid.length>>1]);
    if(valid.filter(p=>deltaRGB(p,mid)<55).length>valid.length*.7)return {uniform:mid};
    // Discard isolated colours near the fingers. On a patterned background
    // keep recurring colours, instead of disabling the occlusion check.
    const palette=valid.filter(p=>valid.filter(q=>deltaRGB(p,q)<42).length>=5);
    return palette.length?{palette}:null;
  }
  function foreignObject(data,w,h,rect,base,kind,comparison) {
    const [a,b,,d]=rect.corners;
    const at=(u,v)=>rgbAt(data,w,h,a[0]+u*(b[0]-a[0])+v*(d[0]-a[0]),a[1]+u*(b[1]-a[1])+v*(d[1]-a[1]));
    let total=0,foreign=0,paired=0,changed=0;
    function test(u,v,outside){
      const rgb=at(u,v);
      if(rgb){
        total++;
        if(base.mat){
          const {uniform,palette}=base.mat;
          if(uniform?deltaRGB(uniform,rgb)>105:!palette.some(p=>deltaRGB(p,rgb)<62))foreign++;
        }
        // A similar colour may occur elsewhere in the background. Compare
        // adjacent bands across the old outer edge, discounting shading.
        if(outside){
          const dr=rgb[0]-outside[0],dg=rgb[1]-outside[1],db=rgb[2]-outside[2];
          paired++;
          if(Math.max(dr,dg,db)-Math.min(dr,dg,db)>24)changed++;
        }
      }
    }
    const dx=rect.center[0]-base.center[0],dy=rect.center[1]-base.center[1];
    const sign=e=>dx*(e[0]-a[0])+dy*(e[1]-a[1])>0;
    for(let i=1;i<10;i++)for(let j=1;j<6;j++){
      if(kind==='diag'){
        const s=Math.min(rect.w,rect.h);
        test(s*(i/12)/rect.w,s*(1-i/12)*j/7/rect.h);
      }else if(kind==='lr'){
        const u=sign(b)?-j/8:1+j/8;
        test(u,i/10,at(u<0?-1.14:2.14,i/10));
      }else{
        const v=sign(d)?-j/8:1+j/8;
        test(i/10,v,at(i/10,v<0?-1.14:2.14));
      }
    }
    if(total&&base.mat)comparison.foreign=foreign/total;
    if(paired)comparison.localContrast=changed/paired;
    // Contrasting bands are ordinary on a multi-colour background.
    return total>10&&foreign/total>.38||!!base.mat?.uniform&&paired>=25&&changed/paired>.62;
  }
  // Give fingertip notches a separate route through the density check. A
  // convex hull alone would also fill a central hole or join unrelated edges.
  function supportedRim(mask,rect){
    const [a,b,,d]=rect.corners;
    const at=(u,v)=>{
      const x=Math.floor(a[0]+u*(b[0]-a[0])+v*(d[0]-a[0]));
      const y=Math.floor(a[1]+u*(b[1]-a[1])+v*(d[1]-a[1]));
      return x>=0&&x<mask.w&&y>=0&&y<mask.h?mask.support[y*mask.w+x]:0;
    };
    for(const margin of [.08,.92]){
      let row=0,col=0;
      for(let i=1;i<16;i++){
        row+=at(i/16,margin);
        col+=at(margin,i/16);
      }
      if(Math.min(row,col)<10)return false;
    }
    return true;
  }

  // With a visibly slanted crease the reflected flap protrudes at one end,
  // leaving the opposite corner exposed at the other. In the crease basis
  // both tips sit in from the outer edge, with a shorter edge between them.
  // This is a prompt to compare the corners, never evidence of a good fold.
  function skewedHalf(kind,rect,compact,rawW,rawH){
    if(kind==='diag'||rect.units.length<6||rect.units.length>9||compact<.74||compact>.95)return false;
    const lr=kind==='lr';
    const across=lr?rawW:rawH,along=lr?rawH:rawW;
    if(across<.36||across>.82||along<.8||along>1.6||across/along>.53)return false;
    const units=lr?rect.units:rect.units.map(([x,y])=>[y,x]);
    return [0,1].some(side=>{
      const points=units.map(([x,y])=>[Math.abs(x-side),y]);
      const crease=points.filter(([x])=>x<.035);
      const edge=points.filter(([x])=>x>.965);
      const top=points.find(([,y])=>y<.025);
      const bottom=points.find(([,y])=>y>.975);
      if(crease.length!==2||edge.length!==2||!top||!bottom)return false;
      const span=pair=>Math.abs(pair[0][1]-pair[1][1]);
      const centered=pair=>Math.abs(pair[0][1]+pair[1][1]-1)<.07;
      return centered(crease)&&centered(edge)&&span(crease)>.65&&span(crease)<.93&&
        span(edge)>.23&&span(edge)<span(crease)-.08&&
        top[0]>.55&&top[0]<.91&&Math.abs(top[0]-bottom[0])<.07;
    });
  }
  class FoldTracker {
    constructor(kind='lr'){this.kind=kind;this.reset();}
    reset(){
      this.mask=new Mask();this.color=null;this.base=null;this.theta=0;
      this.stable=null;this.lastTime=null;this.region=null;this.rect=null;this.guide=null;this.comparison=null;
      this.lostSince=null;this.nextProbe=0;this.probeIndex=0;this.reacquisitions=0;this.probing=false;
      this.motion=[];this.axisConflict=false;this.edgeRun=null;
    }
    pick(data,w,h,x,y){
      this.reset();
      if(!this.mask.pick(data,w,h,x,y))return false;
      this.color=this.mask.color;
      return true;
    }
    recoverPaper(data,w,h,now){
      const base=this.base;
      if(!base||!this.mask.pale||this.lostSince===null||now-this.lostSince<200||now<this.nextProbe)return;
      // Re-check a single likely paper point at a time. Exposure may have
      // shifted while a hand or a background patch held the previous lock.
      this.nextProbe=now+100;
      const c=Math.cos(this.theta),s=Math.sin(this.theta);
      const dx=this.kind==='tb'?0:base.w*base.scale*.25;
      const dy=this.kind==='lr'?0:base.h*base.scale*.25;
      const [cx,cy]=base.center;
      const points=[[w/2,h/2],[cx+dx*c-dy*s,cy+dx*s+dy*c],[cx,cy]];
      const [x,y]=points[this.probeIndex++%points.length];
      const candidate=new Mask();
      if(!candidate.pick(data,w,h,x,y)||!candidate.pale||candidate.last.clipped)return;
      const rgb=candidate.color.map((v,i)=>v-this.color[i]);
      if(Math.max(...rgb)-Math.min(...rgb)>26)return;
      const m=candidate.last,rect=bounds(m.poly,this.theta,this.kind==='diag'&&base.ratio);
      if(!rect||distance(rect.center,base.center)>Math.max(base.w,base.h)*base.scale*.83)return;
      const a=rect.w/(base.w*base.scale),b=rect.h/(base.h*base.scale);
      const full=within(a/b,1,.15)&&within(b,1,.32);
      const half=this.kind==='lr'?within(a/b,.5,.14)&&within(b,1,.33):
        this.kind==='tb'&&within(b/a,.5,.14)&&within(a,1,.33);
      const diag=full&&this.kind==='diag'&&m.area/area(m.poly)>=.92&&
        trapezoidFit(rect.units,template('diag',base.w,base.h));
      if(!diag&&(!(full||half)||m.area/(rect.w*rect.h)<.82))return;
      candidate.initialArea=this.mask.initialArea;
      this.mask=candidate;
      this.stable=null;this.probing=true;
    }
    confirmRecovery(){
      if(this.probing)this.reacquisitions++;
      this.probing=false;this.lostSince=null;
    }
    trackGuide(pose){
      this.guide=pose;
      this.motion=this.motion.filter(p=>pose.time>=p.time&&pose.time-p.time<=700).slice(-40);
      this.motion.push(pose);
    }
    continuingTurn(m,rect,now){
      // While a hand hides the corners the sheet can turn past the nearest
      // 90-degree basis. Only switch axes with recent motion in that direction
      // and both original edge lengths. Never complete a fold from this cue.
      const base=this.base,last=this.guide;
      if(!base||!last||this.axisConflict||this.stable||now-last.time<100||now-last.time>900||
          Math.abs(Math.log(base.ratio))<.2)return null;
      // Use recent motion so a reversal just before the loss takes precedence.
      const history=this.motion.filter(p=>last.time-p.time<=300),first=history[0];
      if(history.length<3||last.time-first.time<150)return null;
      const trend=turn(last.theta-first.theta);
      if(Math.abs(trend)<.15||Math.abs(Math.log(rect.h/rect.w/base.ratio))>.18||
          distance(last.center,rect.center)>Math.min(base.w,base.h)*base.scale*.65||
          m.area/(rect.w*rect.h)<.69)return null;
      for(let i=1;i<history.length;i++){
        const a=history[i-1],b=history[i];
        if(b.time-a.time>125||turn(b.theta-a.theta)*Math.sign(trend)<-.05)return null;
      }
      const alt=bounds(m.poly,last.theta+Math.sign(trend)*Math.PI/2,base.ratio);
      if(!alt)return null;
      const delta=turn(alt.theta-last.theta)*Math.sign(trend);
      const expected=Math.abs(trend)*(now-last.time)/(last.time-first.time);
      const scale=Math.sqrt(alt.w*alt.h/(base.w*base.h));
      if(delta<.68||delta>2.05||Math.abs(delta-expected)>.5||
          Math.abs(Math.log(alt.w/alt.h/base.ratio))>.115||!within(scale,base.scale,.29))return null;
      // Larger jumps need both an intact rectangle and a close speed prediction.
      if((delta>1.62||!within(scale,base.scale,.165))&&
          (Math.abs(delta-expected)>.32||m.area/(alt.w*alt.h)<.90||
           distance(last.center,alt.center)>.35*Math.min(base.w,base.h)*base.scale))return null;
      return alt;
    }
    // A miss consumes a vote. A confirmed cover, a full sheet or an
    // orientation conflict always invalidates the entire observation.
    miss(now){
      const s=this.stable;
      if(!s||now<=s.last.time||now-s.last.time>110||s.gaps>=2){
        this.stable=null;
        return false;
      }
      s.samples.push({time:now,hit:false});
      s.gaps++;
      return true;
    }
    settle(now,h,rect,status){
      const {reason}=status,match=reason==='match';
      const {width,height,fraction,factor}=this.comparison;
      const current={time:now,hit:true,center:rect.center,theta:rect.theta,width,height,fraction,factor};
      let s=this.stable;
      // A marginal overshoot may interrupt the mask for one or two frames.
      // Neither frame is entitled to the last successful verdict.
      if(s?.reason==='match'&&reason==='offset'&&Math.min(width,height)<.60&&this.miss(now))
        return {...status,state:'checking'};
      const last=s?.last;
      const dt=last?now-last.time:0;
      // A decoder may deliver no frames for a few hundred milliseconds.
      // Bridge this only for an already confirmed, nearly identical match.
      // Never bridge an observed miss, or join two unconfirmed sequences.
      const resumedMatch=dt>180&&dt<=350&&match&&s.confirmed&&!s.gaps&&
        distance(last.center,rect.center)<h*.025&&Math.abs(turn(rect.theta-last.theta))<.045&&
        Math.abs(Math.log(factor/last.factor))<.05&&Math.abs(fraction-last.fraction)<.025&&
        Math.abs(width-last.width)<.03&&Math.abs(height-last.height)<.03;
      // Compare motion locally. A long smooth translation or turn need not
      // stay within a fixed radius of the very first camera frame.
      if(!s||s.reason!==reason||dt<=0||(dt>180&&!resumedMatch)||
          distance(last.center,rect.center)>h*(.026+.00062*dt)||
          Math.abs(turn(rect.theta-last.theta))>.071+.0011*dt||
          Math.abs(Math.log(factor/last.factor))>.10+.00042*dt){
        s=null;
      }
      const samples=s?s.samples:[];
      while(samples.length&&(now-samples[0].time>880||!samples[0].hit))samples.shift();
      // The normalised silhouette must stay consistent across the window,
      // even if the paper moves. Never stitch together separate folds.
      if(samples.some(p=>p.hit&&(Math.abs(fraction-p.fraction)>.075||
          Math.abs(width-p.width)>.08||Math.abs(height-p.height)>.08)))samples.length=0;
      samples.push(current);
      const elapsed=now-samples[0].time;
      const hits=samples.reduce((n,p)=>n+Number(p.hit),0);
      const confirmed=elapsed>=670&&hits>=7&&hits>=samples.length*.8;
      this.stable={reason,samples,last:current,gaps:0,confirmed};
      if(confirmed)return {...status,state:match?'matched':'mismatch'};
      return {...status,state:elapsed<200?'folding':'checking'};
    }
    update(data,w,h,now,preview=false){
      const prior=this.base;
      const run=this.edgeRun;
      this.edgeRun=null;
      this.region=null;this.rect=null;this.comparison=null;
      const hide=(reason='blocked')=>{
        if(['missing','sparse','complex'].includes(reason))this.miss(now);
        else this.stable=null;
        if(prior)this.lostSince??=now;
        if(prior&&this.rect&&['sparse','complex'].includes(reason)){
          const r=this.rect,m=this.region;
          const compact=area(m.poly)/(r.w*r.h);
          // A bend can briefly split the mask. Rebuild an estimated guide
          // only after several nearby, nearly full-width edges agree.
          if(!this.axisConflict&&compact>.82&&m.area/(r.w*r.h)>.73&&
              Math.abs(Math.log(r.w/r.h/prior.ratio))<.17){
            const same=run&&now>run.time&&now-run.time<=120&&
              distance(run.center,r.center)<h*.044&&Math.abs(turn(r.theta-run.theta))<.09&&
              within(r.w,run.w,.08)&&within(r.h,run.h,.08);
            this.edgeRun={time:now,center:r.center,theta:r.theta,w:r.w,h:r.h,n:same?run.n+1:1};
          }
          const pose=!this.axisConflict&&gripPose(r,prior,this.guide,now,m.area,compact,
            this.edgeRun?.n>=3,this.motion.at(-2));
          if(pose&&pose.corners.every(([x,y])=>x>=0&&y>=0&&x<w&&y<h)){
            this.stable=null;
            this.trackGuide(pose);this.theta=pose.theta;
            return {...sheetView('grip',pose.corners,this.mask),reason:'grip'};
          }
        }
        return {state:prior?'uncertain':'search',ok:false,reason,corners:null};
      };
      if(!this.color)return hide('pick');
      if(this.lastTime!==null&&(now-this.lastTime>350||now<=this.lastTime))this.stable=null;
      this.lastTime=now;
      this.recoverPaper(data,w,h,now);
      const m=this.region=this.mask.find(data,w,h,preview);
      if(!m||m.poly.length<3)return hide('missing');
      if(m.clipped){
        // A tip can cross the frame while three intact edges continue to
        // turn. Keep the basis current but never draw or grade a cropped sheet.
        if(prior&&this.guide&&now-this.guide.time<900){
          const r=bounds(m.poly,this.theta);
          if(r&&Math.abs(turn(r.theta-this.theta))<.23&&
              Math.abs(Math.log(r.w/r.h/prior.ratio))<.16&&
              within(Math.sqrt(r.w*r.h/(prior.w*prior.h)),prior.scale,.18)&&
              m.area/(r.w*r.h)>.68&&area(m.poly)/(r.w*r.h)>.78)this.theta=r.theta;
        }
        return hide('edges');
      }
      let rect=this.rect=bounds(m.poly,this.theta,this.kind==='diag'&&prior?.ratio);
      if(!rect || Math.min(rect.w,rect.h)<h*.072)return hide('small');
      const resumed=this.continuingTurn(m,rect,now);
      if(resumed)rect=this.rect=resumed;
      const filled=area(m.poly),compact=filled/(rect.w*rect.h);
      const solid=m.area/filled;
      const [rw,rh]=[rect.w,rect.h];
      const ratio=rw/rh;
      const swing=Math.abs(turn(rect.theta-this.theta));
      const aspectError=prior?Math.abs(Math.log(ratio/prior.ratio)):Infinity;
      // Keep a direction estimate through rounded or partly covered corners.
      // Otherwise bounds() can switch axes once the sheet turns another 45°.
      // This never validates a folded shape or reveals a hidden guide.
      if(prior&&swing<.29&&aspectError<.18&&solid>.82&&compact>.76&&
          within(Math.sqrt(rw*rh/(prior.w*prior.h)),prior.scale,.25)){
        this.theta=rect.theta;
      }
      if(!Number.isFinite(solid)||solid<.79||solid>1.12)return hide('sparse');
      // Fingers can leave deep notches along both edges while all four
      // corners still support the same sheet. This exception can show a
      // guide for a whole sheet only. Never grade a fold using this evidence.
      const grip=compact>.865&&m.area/(rw*rh)>.78&&
        [[0,0],[1,0],[1,1],[0,1]].every(p=>rect.units.some(q=>distance(p,q)<.19))&&
        this.mask.clearMiddle(rect.corners);
      const tilted=compact>.835&&mildPerspective(m.poly);
      if(!prior){
        if((!grip&&((compact<.903&&!tilted)||solid<.935||m.poly.length>7))||Math.min(rw,rh)<h*.19||ratio<.32||ratio>3.12)
          return hide('flat');
        this.base={w:rw,h:rh,ratio,scale:1,center:rect.center,mat:sampleMat(data,w,h,rect)};
        this.theta=rect.theta;
        this.trackGuide({center:rect.center,theta:rect.theta,time:now});
        return sheetView('ready',oriented(m.poly,rect),this.mask);
      }
      if(swing>.68&&!resumed)return hide('rotation');
      const relativeWidth=rw/prior.w,relativeHeight=rh/prior.h;
      const zoom=Math.sqrt(relativeWidth*relativeHeight);
      // A notched edge plus a shortened axis can look almost squarely held.
      // Keep it out of the measured reference, even with four visible corners.
      if(solid<.95&&compact>.86&&aspectError>.07&&aspectError<.21)return hide('sparse');
      const reacquired=resumed||this.guide?.scale&&now-this.guide.time<=120&&
        within(zoom,this.guide.scale,.08)&&aspectError<.07&&compact>.91&&solid>.95;
      // A grip and mask cleanup can add extra short edges on an intact sheet.
      const rounded=compact>.835&&solid>.935&&m.poly.length<=12;
      const whole=(grip||solid>=.92&&(compact>.903||tilted||rounded)) && aspectError<.116 &&
        (within(zoom,prior.scale,.165)||reacquired) && zoom>.6 && zoom<1.65;
      if(whole){
        this.confirmRecovery();
        this.axisConflict=false;
        this.theta=rect.theta;this.stable=null;
        this.trackGuide({center:rect.center,theta:rect.theta,time:now});
        prior.scale=reacquired?zoom:prior.scale*.72+zoom*.28;prior.center=rect.center;
        return sheetView('ready',oriented(m.poly,rect),this.mask);
      }
      if(resumed)return hide('rotation');
      if(solid<.92)return hide('sparse');
      // The unshortened edge is a scale reference even if the child brings
      // the paper closer. Never modify the unfolded reference from a fold.
      const rawW=relativeWidth/prior.scale,rawH=relativeHeight/prior.scale;
      // A rotated rectangular sheet and a half fold can have identical
      // proportions. Remember a full-sized, swapped-axis observation across
      // later zoom changes until a trustworthy unfolded pose returns.
      // The first frame after a loss can already be smaller. A centred,
      // axis-swapped return offers no evidence for choosing a fold over a turn.
      const centeredReturn=this.lostSince!==null&&now-this.lostSince>=150&&this.guide&&now-this.guide.time>=150&&
        distance(rect.center,this.guide.center)<.18*Math.min(prior.w,prior.h)*prior.scale;
      if(Math.abs(Math.log(prior.ratio))>.2&&Math.abs(Math.log(ratio*prior.ratio))<.11&&
          (rawW*rawH>.96&&Math.max(rawW,rawH)>1.36||centeredReturn)&&compact>.86)this.axisConflict=true;
      if(this.axisConflict)return hide('orientation');
      const reference=this.kind==='lr'?rawH:this.kind==='tb'?rawW:1;
      const rescale=this.kind!=='diag'&&reference>=.74&&reference<=1.35&&
        (this.kind==='lr'?rawW:rawH)<reference*.84;
      const diagScale=this.kind==='diag'&&aspectError<.15&&
        Math.min(rawW,rawH)>=.74&&Math.max(rawW,rawH)<=1.35;
      // A fold along the other axis has a different intact scale reference.
      // Use it only to explain the error. The chosen task still controls success.
      const otherRef=this.kind==='lr'?rawW:rawH;
      const otherAxis=this.kind!=='diag'&&!rescale&&otherRef>=.74&&otherRef<=1.35&&
        within(reference/otherRef,.5,.11);
      const factor=rescale?reference:otherAxis?otherRef:diagScale?Math.sqrt(rawW*rawH):1;
      const width=rawW/factor,height=rawH/factor;
      const fullArea=prior.w*prior.h*sq(prior.scale*factor);
      const fraction=filled/fullArea;
      this.comparison={width,height,compact,solid,fraction,rawW,rawH,factor};
      if(skewedHalf(this.kind,rect,compact,rawW,rawH)&&this.mask.clearMiddle(rect.corners)){
        if(foreignObject(data,w,h,rect,prior,this.kind,this.comparison))return hide('covered');
        return this.settle(now,h,rect,{ok:true,corners:null,outline:m.poly,fraction:m.area/fullArea,reason:'skew'});
      }
      if(width>1.18||height>1.18||fraction<.29||fraction>1.08)return hide('distance');
      const target=template(this.kind,prior.w,prior.h);
      const boxCorners=[[0,0],[1,0],[1,1],[0,1]].every(p=>rect.units.some(q=>distance(p,q)<.16));
      const supportedBox=rescale&&compact>.875&&solid>=.957&&boxCorners;
      if(m.poly.length>(diagScale||supportedBox?10:7))return hide('complex');
      const diag=diagScale&&trapezoidFit(rect.units,target,this.mask,rect,this.comparison);
      const isBox=compact>.936||rescale&&compact>.905&&solid>.97||supportedBox;
      const halfCandidate=this.kind!=='diag'&&isBox&&(rescale||otherAxis);
      if(halfCandidate&&solid<.99&&!this.mask.clearMiddle(rect.corners))return hide('sparse');
      const rim=halfCandidate&&compact>.91&&solid<.957&&
        rect.units.length<=10&&boxCorners&&supportedRim(this.mask,rect);
      if(solid<.957&&!rim&&!(diag&&clearTrapezoid(this.mask,rect,target)))return hide('sparse');
      if(swing<.32)this.theta=rect.theta;
      const lr=isBox&&within(width,.5,.11)&&within(height,1,.095);
      const tb=isBox&&within(width,1,.095)&&within(height,.5,.11);
      // A small clipped corner can compound an already foreshortened edge.
      // Credit at most 2.5% of the sheet, only inside a dense half-size box.
      // The dimensions, upper area limit and hand check still apply.
      const halfBox=this.kind==='lr'?lr:this.kind==='tb'&&tb;
      const cornerLoss=halfBox&&compact>=.92&&solid>=.97&&fraction<.435?
        Math.min(.025,width*height-fraction):0;
      const match=(halfBox||this.kind==='diag'&&diag)&&within(fraction+cornerLoss,target.fraction,.13);
      const axis=lr&&this.kind!=='lr'||tb&&this.kind!=='tb';
      const observed=axis?(lr?'lr':'tb'):this.kind;
      if((match||axis||halfCandidate)&&foreignObject(data,w,h,rect,prior,observed,this.comparison))
        return hide('covered');
      if(match)this.confirmRecovery();
      else this.lostSince=null;
      let reason='shape';
      if(match)reason='match';
      else if(axis)reason='axis';
      else if(halfCandidate){
        const span=this.kind==='lr'?width:height;
        if(span>.555&&span<.635)reason='offset';
        else if(span>=.635)reason='third';
      }
      const status={ok:true,corners:null,outline:m.poly,fraction:m.area/fullArea,reason};
      // Stay in progress on arbitrary intermediate shapes. Only well-supported
      // evidence of a specific error should produce a correction.
      const comparable=this.kind==='diag'&&m.poly.length<=6&&compact>.48&&fraction>.4&&fraction<.9&&width>.75&&height>.75;
      if(reason==='shape'&&!comparable){
        this.stable=null;
        return {...status,state:'folding'};
      }
      return this.settle(now,h,rect,status);
    }
  }
  if(node)module.exports={FoldTracker,template};
  else root.FoldVision={FoldTracker,template};
})(typeof window!=='undefined'?window:globalThis);
