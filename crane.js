// 00–04. Only observed shapes and motion can advance the lesson automatically.
// The renderer and the demo clock never supply a target or a step number here.
(function(root){
  'use strict';
  const {SquareVision}=typeof module==='object'?require('./crane-vision.js'):root.CraneVision;
  // Corner identity is assigned once at calibration: T R B L in clockwise order.
  const lesson=[
    {from:null,to:'square',axis:null},
    {from:'square',to:'triangle',axis:[0,2],retained:1},
    {from:'triangle',to:'square',axis:[0,2],retained:1},
    {from:'square',to:'triangle',axis:[3,1],retained:2},
    {from:'triangle',to:'square',axis:[3,1],retained:2}
  ];
  const fits=(v,shape,step)=>v.shape===shape&&(shape!=='triangle'||v.retained===step.retained);
  function closePose(a,b){
    const size=Math.hypot(a[2][0]-a[0][0],a[2][1]-a[0][1]);
    return b.every(([x,y],i)=>Math.hypot(x-a[i][0],y-a[i][1])<size*.12);
  }
  class CraneTracker {
    constructor(){
      this.kind='crane';
      this.vision=new SquareVision();
      this.restart();
    }
    get color(){return this.vision.color;}
    get mask(){return this.vision.mask;}
    get region(){return this.vision.region;}
    get step(){return Math.min(this.history.length,lesson.length-1);}
    get complete(){return this.history.length===lesson.length;}
    get axis(){return lesson[this.step].axis;}
    restart(){
      this.history=[];
      this.events=[];
      this.eventCount=0;
      this.start=null;
      this.reset();
    }
    // A new observation cannot inherit a previous attempt's motion or votes.
    reset(){
      this.vision.reset();
      this.last=null;
      this.lastResult=null;
      this.interrupt();
    }
    interrupt(){
      this.samples=[];
      this.missingSince=null;
      this.origin=false;
      this.motion=null;
    }
    log(action,source,step=this.step){
      const entry={action,step,source,ms:Math.round((this.last??0)-(this.start??0))};
      this.events.push(entry);
      if(this.events.length>500)this.events.shift();
      this.eventCount++;
      return entry;
    }
    orient(){
      if(this.history.length)this.log('orient','user');
      // Reacquire a *flat* sheet. A triangle cannot establish a new T by itself.
      // For the second pair the teacher aligns the first crease vertically.
      this.history.length=this.step>=3?3:this.step>=1?1:0;
      this.reset();
    }
    pick(rgba,w,h,x,y){
      if(this.color)this.orient();
      return this.vision.pick(rgba,w,h,x,y);
    }
    back(){
      if(!this.history.length)return false;
      this.history.pop();
      this.log('back','user');
      this.interrupt();
      return true;
    }
    confirm(){
      if(!this.color||this.complete)return false;
      this.advance('teacher',null);
      return true;
    }
    advance(source,v){
      const event=this.log('pass',source);
      if(v){
        event.shape=v.shape;
        event.retained=v.retained??null;
        event.frames=this.samples.length;
        event.spanMs=Math.round(this.last-this.samples[0].time);
        event.motionFrames=this.motion?.count??0;
        if(this.motion?.contact!=null)event.pressMs=Math.round(this.last-this.motion.contact);
      }
      this.history.push(event);
      this.interrupt();
      // A teacher can confirm an invisible result, but it cannot seed tracking.
      this.origin=!!v&&!this.complete;
    }
    // Distinct samples of a *moving* flap on the expected side. A jump directly
    // between a square and a triangle, however stable, is insufficient.
    observeMotion(v,step,now){
      if(!this.origin||v.retained!==step.retained||!Number.isFinite(v.progress)){
        this.motion=null;
        return;
      }
      const p=step.to==='triangle'?v.progress:1-v.progress;
      const m=this.motion;
      if(!m||p<m.peak-.17||now-m.time>400){
        this.motion={start:p,peak:p,first:now,time:now,count:1,seen:false};
        return;
      }
      m.time=now;
      m.contact=null;
      m.count++;
      m.peak=Math.max(p,m.peak);
      if(m.count>=2&&now-m.first>=30&&m.peak-m.start>=.12)m.seen=true;
    }
    settle(v,now,key){
      const prev=this.samples.at(-1);
      if(prev&&(prev.key!==key||now-prev.time>180||!closePose(prev.corners,v.corners)))this.samples=[];
      this.samples.push({time:now,corners:v.corners,key});
      while(now-this.samples[0].time>880)this.samples.shift();
      // The flap can look triangular as early as the hinge crossing. Allow
      // time to press it down, independently of the fresh, continuous votes
      // required after any broken contour or capture jitter.
      let press=1;
      if(key==='end'&&v.shape==='triangle'){
        this.motion.contact??=now;
        press=(now-this.motion.contact)/1050;
      }
      return Math.min(1,press,this.samples.length/7,(now-this.samples[0].time)/670);
    }
    // Re-evaluate controls immediately, never count an extra frame on click.
    current(){
      if(!this.lastResult)return null;
      return this.describe(this.lastResult,this.last,false);
    }
    update(rgba,w,h,now,preview=false){
      if(this.last!==null&&now<=this.last)return this.current();
      this.start??=now;
      if(this.last!==null&&now-this.last>400)this.interrupt();
      this.last=now;
      const v=this.vision.update(rgba,w,h,now,preview);
      this.lastResult=v;
      return this.describe(v,now,true);
    }
    describe(v,now,count){
      const step=lesson[this.step];
      const stable=!v.ambiguous&&!v.estimated&&!!v.corners&&(v.shape==='triangle'||v.shape==='square');
      if(count&&(stable||v.shape==='partial'))this.missingSince=null;
      const result=(state,reason,guide=false,progress=0)=>({
        ...v,ok:stable,detail:v.reason,state,reason,guide,progress,motion:v.progress??null
      });
      if(this.complete)return result('matched','两次对角折和展开都完成啦！',false,1);
      if(v.ambiguous){
        if(count)this.interrupt();
        return result('uncertain','方向不清楚了，先展开，再点“重新定位”。');
      }
      if(!stable){
        if(count)this.samples=[];
        if(v.shape==='partial'&&v.reason==='transition'){
          if(count)this.observeMotion(v,step,now);
          return result('folding',v.retained===step.retained?'慢慢来，让我看看纸边。':'先把纸放平，让我看看。');
        }
        // A transient broken contour resets the end pose window. Expire the
        // observed motion on sustained loss. Time the run of invalid contours
        // independently of capture jitter and the earlier moving flap.
        if(count){
          this.missingSince??=now;
          if(!v.area||v.reason==='edges'||now-this.missingSince>110)this.interrupt();
        }
        return result('uncertain','让我看看完整的纸，手指往边上挪一挪。');
      }
      if(this.step&&fits(v,step.from,step)){
        if(count){
          this.origin=true;
          this.motion=null;
          this.samples=[];
        }
        return result('ready','找到纸啦，跟着箭头慢慢来。',true);
      }
      if(!fits(v,step.to,step)){
        if(count){
          this.origin=false;
          this.motion=null;
        }
        const p=count?this.settle(v,now,'wrong-'+v.retained):0;
        if(p<1)return result('checking','等纸停一停，再看看。');
        const otherAxis=step.axis?.includes(v.retained);
        return result('mismatch',!this.step?'先把纸打开，摆成菱形。':
          otherAxis?'先打开，换另外两个尖尖试一试。':'先打开，看看箭头从哪个尖尖出发。');
      }
      if(this.step&&(!this.origin||!this.motion?.seen)){
        if(count)this.samples=[];
        return result('uncertain',step.to==='triangle'?'没看清怎么折的，打开再试，或请老师确认。':
          '没看清怎么打开的，沿刚才的折线合上再试，或请老师确认。');
      }
      const progress=count?this.settle(v,now,'end'):0;
      if(progress<1)return result('checking',this.step?'轻轻压平，停一停。':'四个尖尖都看见啦，稳一稳。',false,progress);
      this.advance('auto',v);
      return this.complete?result('matched','两次对角折和展开都完成啦！',false,1):
        result('ready','好啦，看看下一个箭头。',true);
    }
  }
  if(typeof module==='object')module.exports={CraneTracker};
  else root.CraneLesson={CraneTracker};
})(typeof window==='object'?window:globalThis);
