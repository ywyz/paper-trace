// Single-colour square and diagonal folds. No lesson state or rendering here.
(function (root) {
  'use strict';
  const FoldMask=typeof module!=='undefined' && module.exports
    ? require('./fold-mask.js').FoldMask : root.FoldMask;

  const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  const midpoint=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2];
  const turn=a=>Math.atan2(Math.sin(a),Math.cos(a));
  const rotate=(p,i)=>p.slice(i).concat(p.slice(0,i));
  function area(p){
    let sum=0;
    for(let i=1;i<p.length-1;i++)sum+=cross(p[0],p[i],p[i+1]);
    return sum/2;
  }

  // Check the real mask along a hull edge. Sample across the boundary, fit
  // the normal offset as a function of distance along the edge. An inferred
  // line through a gap is not evidence that the paper was folded there.
  function fitEdge(mask,a,b,size){
    const {w,h,support}=mask;
    const len=distance(a,b),ux=(b[0]-a[0])/len,uy=(b[1]-a[1])/len;
    const radius=Math.max(3,Math.round(size*.043));
    let n=0,sx=0,sy=0,sxx=0,sxy=0,syy=0;
    for(let k=0;k<17;k++){
      const d=len*(k-8)/20;
      const x=(a[0]+b[0])/2+d*ux,y=(a[1]+b[1])/2+d*uy;
      let seen=false,hit=0;
      for(let j=-radius;j<=radius;j++){
        const col=Math.floor(x-j*uy),row=Math.floor(y+j*ux);
        if(col<0||row<0||col>=w||row>=h)continue;
        if(!support[row*w+col]){seen=true;hit=0;continue;}
        if(!seen||++hit<2)continue;
        const offset=j-1.5;
        n++;sx+=d;sy+=offset;sxx+=d*d;sxy+=d*offset;syy+=offset*offset;
        break;
      }
    }
    if(n<14)return null;
    const slope=(n*sxy-sx*sy)/(n*sxx-sx*sx);
    const shift=(sy-slope*sx)/n;
    if(Math.abs(slope)>.12||(syy-slope*sxy-shift*sy)/n>Math.max(1.5,size*size*.00016))return null;
    return {x:(a[0]+b[0])/2-uy*shift,y:(a[1]+b[1])/2+ux*shift,
      dx:ux-uy*slope,dy:uy+ux*slope};
  }
  function vertices(mask,region){
    const {poly}=region,size=Math.sqrt(region.area);
    // The 11 px opening on pale paper can truncate even a clean corner.
    // Recover it from two long, independently measured adjacent sides.
    const lines=[];
    for(let i=0;i<poly.length;i++){
      const a=poly[i],b=poly[(i+1)%poly.length];
      if(distance(a,b)<Math.max(mask.pale?14:6,size*.23))continue;
      const line=fitEdge(mask,a,b,size);
      if(!line)return null;
      lines.push(line);
    }
    if(lines.length<3||lines.length>4)return null;
    const p=[];
    for(let i=0;i<lines.length;i++){
      const a=lines[(i+lines.length-1)%lines.length],b=lines[i];
      const den=a.dx*b.dy-a.dy*b.dx;
      if(den<.09)return null;
      const d=((b.x-a.x)*b.dy-(b.y-a.y)*b.dx)/den;
      p.push([a.x+d*a.dx,a.y+d*a.dy]);
    }
    const fill=region.area/area(p);
    if(fill<.965-(mask.pale?Math.min(.05,185/region.area):0)||fill>1.04)return null;
    return p;
  }

  // For a diamond, a partial fold is a kite: three corners on the fixed
  // triangle and a fourth tip sweeping towards its hypotenuse. Keep the
  // virtual opposite corner separate from the *observed* moving point.
  function classify(p){
    if(p.length===4){
      const lengths=p.map((v,i)=>distance(v,p[(i+1)%4]));
      const d1=distance(p[0],p[2]),d2=distance(p[1],p[3]);
      if(Math.min(...lengths)>.865*Math.max(...lengths)&&
          Math.abs(Math.log(d1/d2))<.145&&
          distance(midpoint(p[0],p[2]),midpoint(p[1],p[3]))<.066*(d1+d2)/2)
        return {shape:'square',corners:p,retained:null,moving:null};
    }
    for(let i=0;i<p.length;i++){
      const [a,f,c,m]=rotate(p,i);
      const x=c[0]-a[0],y=c[1]-a[1],d2=x*x+y*y;
      const height=2*cross(a,f,c)/d2;
      const offset=v=>2*((v[0]-a[0])*x+(v[1]-a[1])*y)/d2-1;
      if(Math.abs(height-1)>.15||Math.abs(offset(f))>.15)continue;
      if(m){
        const extent=2*cross(a,c,m)/d2;
        if(extent<=0||extent>.96||Math.abs(offset(m))>.19)continue;
      }
      const opposite=[a[0]+c[0]-f[0],a[1]+c[1]-f[1]];
      return {shape:m?'partial':'triangle',corners:[a,f,c,opposite],retained:1,moving:m||null};
    }
    return null;
  }
  function pose(p){
    const h=p[1][0]-p[3][0]+p[2][1]-p[0][1];
    const v=p[1][1]-p[3][1]-p[2][0]+p[0][0];
    return {center:midpoint(midpoint(p[0],p[2]),midpoint(p[1],p[3])),
      theta:Math.atan2(v,h),size:Math.sqrt(area(p))};
  }
  // Resolve a cyclic assignment once per observation. The top of the screen
  // is meaningful at setup only. A triangle's right angle is the retained
  // physical tip, which may be any of the four, even on a wrong-axis fold.
  function orient(fit,prior){
    const p=fit.corners;
    let i=0;
    if(prior){
      const delta=turn(pose(p).theta-prior.theta);
      i=(4-Math.round(delta/(Math.PI/2)))%4;
    }else{
      for(let j=1;j<4;j++)if(p[j][1]<p[i][1])i=j;
    }
    fit.corners=rotate(p,i);
    if(fit.retained!==null)fit.retained=(fit.retained+4-i)%4;
    return pose(fit.corners);
  }

  function perimeter(rgba,mask,corners){
    const {w,h}=mask,swatches=[];
    for(let i=0;i<4;i++){
      const a=corners[i],b=corners[(i+1)%4];
      const dx=b[0]-a[0],dy=b[1]-a[1];
      for(let k=1;k<=6;k++){
        const x=Math.floor(a[0]+k*dx/7+.075*dy),y=Math.floor(a[1]+k*dy/7-.075*dx);
        if(x<0||x>=w||y<0||y>=h||mask.support[y*w+x])continue;
        const j=4*(y*w+x);
        swatches.push([rgba[j],rgba[j+1],rgba[j+2]]);
      }
    }
    return swatches;
  }
  // The hull alone swallows holes in the centre of a sheet. Reuse the
  // square check, but sample the fixed triangle in barycentric coordinates.
  function clearInterior(mask,{corners:p,retained:i}){
    if(i===null)return mask.clearMiddle(p);
    const a=p[(i+3)%4],b=p[(i+1)%4],f=p[i];
    let missing=0;
    for(let u=3;u<=10;u++)for(let v=3;v<=13-u;v++){
      const x=Math.floor((a[0]*u+b[0]*v+f[0]*(16-u-v))/16);
      const y=Math.floor((a[1]*u+b[1]*v+f[1]*(16-u-v))/16);
      if(!mask.support[y*mask.w+x]&&++missing>2)return false;
    }
    return true;
  }

  // Masking half the sheet with a palm can create a *perfect* triangle.
  // Probe both sides of the fold and the newly exposed triangular region.
  function exposed(rgba,mask,fit,swatches){
    const {corners:p,retained:i,moving}=fit;
    const a=p[(i+3)%4],b=p[(i+1)%4],q=p[(i+2)%4],f=p[i];
    let foreign=0,seen=0,missing=0,extra=0;
    for(let k=1;k<=11;k++){
      const x=a[0]+k*(b[0]-a[0])/12,y=a[1]+k*(b[1]-a[1])/12;
      const col=Math.floor(x+.05*(f[0]-x)),row=Math.floor(y+.05*(f[1]-y));
      if(!mask.support[row*mask.w+col])missing++;
      // During a fold, check only the strip between the retreating
      // boundary and the predicted unfolded edge, not the moving flap.
      const s=1-Math.abs(k-6)/6;
      const endX=x+s*(q[0]-(a[0]+b[0])/2),endY=y+s*(q[1]-(a[1]+b[1])/2);
      const startX=moving?x+s*(moving[0]-(a[0]+b[0])/2):x;
      const startY=moving?y+s*(moving[1]-(a[1]+b[1])/2):y;
      for(const t of [.12,.28,.50,.72]){
        const u=Math.floor(startX+t*(endX-startX)),v=Math.floor(startY+t*(endY-startY));
        if(u<0||v<0||u>=mask.w||v>=mask.h)continue;
        const index=v*mask.w+u,j=4*index;
        seen++;
        if(!moving&&mask.support[index])extra++;
        if(!swatches.some(s=>{
          const r=rgba[j]-s[0],g=rgba[j+1]-s[1],b=rgba[j+2]-s[2];
          const hi=Math.max(r,g,b),lo=Math.min(r,g,b);
          return hi-lo<36&&hi<65&&lo>-65;
        }))foreign++;
      }
    }
    return seen>=24&&missing<=2&&extra<=2&&swatches.length>=8&&foreign<=seen*.32;
  }

  class SquareVision {
    constructor(){
      this.mask=new FoldMask();
      this.reset();
    }
    get color(){return this.mask.color;}
    reset(){
      this.mask.reset();
      this.region=null;this.last=null;
      this.ambiguous=false;this.swatches=[];
    }
    pick(rgba,w,h,x,y){
      this.reset();
      if(!this.mask.pick(rgba,w,h,x,y))return false;
      const result=this.update(rgba,w,h,null);
      if(result.shape==='square')return true;
      this.reset();
      this.mask.failure=result.reason;
      return false;
    }
    update(rgba,w,h,now,preview=false){
      const {mask,last}=this;
      const gap=now===null||last?.time==null?0:now-last.time;
      if(gap<0||gap>400)this.ambiguous=true;
      const region=this.region=mask.find(rgba,w,h,preview);
      const unknown=reason=>({shape:'unknown',reason,corners:null,retained:null,
        outline:region?.poly||null,estimated:false,ambiguous:this.ambiguous,
        area:region?.area||0,fraction:null,progress:null,moving:null});
      if(!this.color)return unknown('pick');
      if(!region){
        // A completely invisible sheet could come back a quarter-turn away.
        // A small notch or a fragmented mask still allows a brief recovery.
        if(last&&mask.support){
          let visible=0;
          for(const value of mask.support)if(value&&++visible>mask.initialArea*.02)break;
          if(visible<=mask.initialArea*.02)this.ambiguous=true;
        }
        return unknown('lost');
      }
      if(this.ambiguous)return unknown('orientation');
      if(region.clipped)return unknown('edges');
      if(region.area<.018*w*h)return unknown('small');
      const points=vertices(mask,region);
      if(!points)return unknown('occluded');
      const fit=classify(points);
      if(!fit||!last&&fit.shape!=='square')return unknown('flat');
      const next=orient(fit,last),{corners:p,shape}=fit;
      if(!last){
        if(next.size<.26*h)return unknown('small');
        if(Math.min(p[1][1],p[3][1])-p[0][1]<next.size*.18)return unknown('diamond');
      }else if(Math.abs(turn(next.theta-last.theta))>.53||
          distance(next.center,last.center)>last.size*.65||
          Math.abs(Math.log(next.size/last.size))>.38){
        this.ambiguous=true;
        return unknown('orientation');
      }
      if(!clearInterior(mask,fit))return unknown('occluded');
      if(shape!=='square'&&!exposed(rgba,mask,fit,this.swatches))return unknown('occluded');
      if(!last)this.swatches=perimeter(rgba,mask,p);
      this.last={...next,time:now};
      const fraction=region.area/(next.size*next.size);
      const estimated=shape==='partial';
      return {...fit,reason:estimated?'transition':shape,estimated,ambiguous:false,
        outline:region.poly,area:region.area,fraction,progress:Math.min(1,Math.max(0,2*(1-fraction)))};
    }
  }

  if(typeof module!=='undefined'&&module.exports)module.exports={SquareVision};
  else root.CraneVision={SquareVision};
})(typeof window!=='undefined'?window:globalThis);
