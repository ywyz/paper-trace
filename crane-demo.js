// A camera substitute. No step IDs, geometry or timing cues go to the tracker.
(() => {
  'use strict';
  const hold=2.8, move=1.8, duration=5*hold+4*move, radius=264;
  let mat;
  function desk(){
    if(mat)return mat;
    mat=document.createElement('canvas');
    mat.width=1280;mat.height=720;
    const c=mat.getContext('2d');
    const light=c.createRadialGradient(410,145,10,570,260,850);
    light.addColorStop(0,'#386367');light.addColorStop(1,'#1b343e');
    c.fillStyle=light;c.fillRect(0,0,1280,720);
    c.fillStyle='#ecffff24';
    for(let y=8;y<720;y+=32)for(let x=16;x<1280;x+=32)c.fillRect(x,y,2,2);
    return mat;
  }
  function fill(c,points,paint){
    c.beginPath();
    for(const p of points)c.lineTo(...p);
    c.closePath();
    c.fillStyle=paint;c.fill();
  }
  function phase(t,start){
    const u=Math.min(1,Math.max(0,(t-start)/move));
    return u*u*(3-2*u);
  }
  function draw(c,width,height,t,paper='pink'){
    c.save();c.scale(width/1280,height/720);
    c.drawImage(desk(),0,0);
    c.translate(640+28*Math.sin(.62*t),360+12*Math.sin(.78*t));
    c.rotate(.122*Math.sin(.51*t));
    const zoom=1+.04*Math.sin(.82*t);
    c.scale(zoom,zoom);
    const T=[0,-radius],R=[radius,0],B=[0,radius],L=[-radius,0];
    const cycle=hold+move;
    const second=t>=cycle*2;
    const local=second?t-cycle*2:t;
    const angle=Math.PI*(phase(local,hold)-phase(local,cycle+hold));
    const firstCrease=t>=cycle+hold,secondCrease=t>=cycle*3+hold;
    // The folded half rotates about TB or LR. Its signed distance to the
    // hinge is d*cos(angle) on the mat and d*sin(angle) above the mat.
    const tip=-radius*Math.cos(angle),lift=radius*Math.sin(angle);
    const a=second?L:T,b=second?R:B,fixed=second?B:R;
    const corner=second?[0,tip]:[tip,0];
    const flap=[a,corner,b];
    // Paint the union first so the two antialiased halves leave no gap
    // across the colour pick point when the sheet is completely flat.
    const base=tip<0?[a,corner,b,fixed]:[a,b,fixed];
    const cream=paper==='cream';
    const face=c.createLinearGradient(-190,-195,175,205);
    face.addColorStop(0,cream?'#faedc3':'#fbb2cd');
    face.addColorStop(.5,cream?'#f4e4b6':'#f6a4c5');
    face.addColorStop(1,cream?'#eddbab':'#e78eb3');
    c.save();c.translate(5,9);fill(c,base,'#10191f30');c.restore();
    fill(c,base,face);
    if(lift>.5){
      const shadow=second?[lift*.10,tip+lift*.16]:[tip+lift*.10,lift*.16];
      fill(c,[a,shadow,b],'rgba(35,34,41,'+(.16*lift/radius)+')');
    }
    if(angle>0){
      const shade=c.createLinearGradient(0,0,...(second?[0,tip||1]:[tip||1,0]));
      shade.addColorStop(0,cream?'#e5d0a0':'#de85aa');
      shade.addColorStop(1,cream?'#f8eabc':'#f9adca');
      fill(c,flap,tip>0?shade:face);
      if(lift>.5)fill(c,flap,'rgba(255,255,255,'+(.23*lift/radius)+')');
    }
    function crease(p,q){
      c.beginPath();c.moveTo(...p);c.lineTo(...q);
      c.lineWidth=2;c.strokeStyle='#7b51441c';c.stroke();
      c.save();c.translate(1.5,1.5);c.strokeStyle='#ffffff45';c.stroke();c.restore();
    }
    if(firstCrease)crease([0,second?Math.min(tip,0):-radius],B);
    if(secondCrease)crease(L,R);
    c.restore();
  }
  window.CraneDemo={duration,draw};
})();
