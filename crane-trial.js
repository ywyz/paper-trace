// Independent observations for a single 00–04 exercise. The lesson never
// reads this object. An operator rating must not change what the camera saw.
(function(root){
  'use strict';
  const fields={
    paper:['unknown','pink','cream','other'],
    scenario:['normal','tracking','axis','reverse','partial','cover','loss','hover','fast','still','other'],
    actual:['unrated','correct','incorrect','notDone','unsure'],
    issue:['none','drift','hidden','occlusion','early','late','lost','other']
  };
  const labels={
    steps:['00 摆好方纸','01 第一次对折','02 第一次打开','03 第二次对折','04 第二次打开'],
    programs:{auto:'自动通过',mismatch:'提示调整',uncertain:'无法判断',waiting:'等待判断',unreached:'尚未到达'},
    advances:{auto:'程序推进',teacher:'教师确认',none:'未推进'},
    actual:{unrated:'待记录',correct:'正确完成',incorrect:'操作有误',notDone:'没有操作',unsure:'无法确认'},
    issue:{none:'无',drift:'箭头偏移',hidden:'引导消失',occlusion:'手部遮挡',early:'过早推进',late:'反应慢',lost:'失去定位',other:'其他'},
    comparisons:{match:'相符',falsePass:'误推进',miss:'漏识别',reject:'明确拒绝',pending:'待判定',unknown:'无法比较',unreached:'尚未到达'}
  };
  const comparisonKeys=Object.keys(labels.comparisons);
  const when=ms=>Number.isFinite(ms)?Math.max(0,Math.round(ms)):0;

  function compare(row,closed){
    if(row.program==='unreached')return 'unreached';
    if(row.actual==='unrated'||row.actual==='unsure')return 'unknown';
    const correct=row.actual==='correct';
    if(row.program==='auto')return correct?'match':'falsePass';
    if(!correct&&row.program==='mismatch')return 'reject';
    if(!closed&&row.active&&row.advance==='none')return 'pending';
    return correct?'miss':'unknown';
  }

  function blank(step,attempt=1){
    return {id:'s'+step+'a'+attempt,step,attempt,active:true,program:'unreached',advance:'none',
      actual:'unrated',issue:'none',reason:'尚未进入',enteredMs:null,decisionMs:null,
      endedMs:null,withdrawnBy:null,uncertainSeen:false,mismatchSeen:false};
  }

  class Trial {
    constructor({input,browser,round,paper,scenario}={}){
      this.id=globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
      this.startedAt=new Date().toISOString();
      this.input=['camera','file','demo'].includes(input)?input:'demo';
      this.browser=['Chrome','Edge'].includes(browser)?browser:'Other';
      this.round=1;this.paper='unknown';this.scenario='normal';
      this.meta('round',round);this.meta('paper',paper);this.meta('scenario',scenario);
      this.rows=Array.from({length:5},(_,i)=>blank(i));
      this.current=0;
      this.finished=false;
      this.enter(0);
    }
    meta(field,value){
      if(field==='round'){
        const n=Number(value);
        if(!Number.isInteger(n)||n<1||n>99)return false;
        this.round=n;
      }else{
        if(!['paper','scenario'].includes(field)||!fields[field].includes(value))return false;
        this[field]=value;
      }
      return true;
    }
    rate(rowId,field,value){
      if(!['actual','issue'].includes(field)||!fields[field].includes(value))return false;
      const row=this.rows.find(r=>r.id===rowId);
      if(!row)return false;
      row[field]=value;
      return true;
    }
    enter(ms){
      if(this.current<5)Object.assign(this.rows[this.current],{
        program:'waiting',reason:'等待动作或核对',enteredMs:when(ms)
      });
    }
    observe(step,result,ms){
      if(this.finished||step!==this.current||step>=5)return false;
      const row=this.rows[step];
      const state=result.state;
      // A sustained mismatch followed by a return to the starting shape is a
      // retry. Keep the rejected attempt even if the next one succeeds.
      if(row.program==='mismatch'){
        if(state==='ready')return this.rewind(step,'retry',ms);
        return false;
      }
      const program=state==='mismatch'?'mismatch':state==='uncertain'?'uncertain':'waiting';
      const reason=program==='waiting'?'等待动作或核对':
        (result.reason||(program==='mismatch'?'方向或纸形不符':'证据不足，暂缓判断'));
      if(row.program===program&&row.reason===reason)return false;
      row.program=program;
      row.reason=reason;
      row.decisionMs=program==='waiting'?null:when(ms);
      if(program==='mismatch')row.mismatchSeen=true;
      if(program==='uncertain')row.uncertainSeen=true;
      return true;
    }
    pass(step,source,ms){
      if(this.finished||step!==this.current||step>=5||!['auto','teacher'].includes(source))return false;
      const row=this.rows[step];
      if(source==='auto'){
        row.program='auto';
        row.reason=step===0?'已定位方纸':'已核对过程和纸形';
        row.decisionMs=when(ms);
      }
      // A teacher advances the lesson without overwriting the program verdict.
      row.advance=source;
      row.endedMs=when(ms);
      this.current++;
      this.enter(ms);
      return true;
    }
    rewind(step,action,ms){
      if(this.finished||!Number.isInteger(step)||step<0||step>this.current||step>=5||
          !['back','orient','retry'].includes(action))return false;
      for(let i=step;i<5;i++){
        const old=this.rows[i];
        if(old.program==='unreached'&&old.actual==='unrated'&&old.issue==='none')continue;
        old.active=false;
        old.withdrawnBy=action;
        old.endedMs??=when(ms);
        this.rows.push(old);
        this.rows[i]=blank(i,old.attempt+1);
      }
      this.current=step;
      this.enter(ms);
      return true;
    }
    finish(ms){
      if(this.finished)return;
      this.finished=true;
      if(this.current<5&&Number.isFinite(ms))this.rows[this.current].endedMs=when(ms);
    }
    snapshot(ended=false){
      const finished=this.finished||ended||this.current===5;
      const summary=Object.fromEntries(comparisonKeys.map(k=>[k,0]));
      const rows=this.rows.map(row=>{
        const comparison=compare(row,finished);
        if(row.active)summary[comparison]++;
        return {...row,comparison};
      });
      return {version:'crane-trial-v1',id:this.id,startedAt:this.startedAt,
        input:this.input,browser:this.browser,round:this.round,paper:this.paper,scenario:this.scenario,
        finished,complete:this.current===5,rows,summary};
    }
  }

  // Whitelist scalars. Never include camera objects, traces, filenames or
  // arbitrary labels. The BOM lets Windows spreadsheet tools detect UTF-8.
  function csv(trials){
    const header=['trialId','round','browser','input','paper','scenario','startedAt','finished','complete',
      'rowId','step','attempt','active','program','advance','actual','issue','comparison','reason',
      'enteredMs','decisionMs','endedMs','withdrawnBy','uncertainSeen','mismatchSeen',
      'mirrored','width','height','fps','p95AlgorithmMs','步骤名称','程序判断','进度来源','实际操作','问题','核对结果'];
    const cell=value=>{
      let s=String(value??'');
      if(/^\s*[=+@-]/.test(s))s="'"+s;
      return /[",\n\r]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;
    };
    const lines=[header.join(',')];
    for(const t of trials)for(const r of t.rows){
      lines.push([t.id,t.round,t.browser,t.input,t.paper,t.scenario,t.startedAt,t.finished,t.complete,
        r.id,r.step,r.attempt,r.active,r.program,r.advance,r.actual,r.issue,r.comparison,r.reason,
        r.enteredMs,r.decisionMs,r.endedMs,r.withdrawnBy,r.uncertainSeen,r.mismatchSeen,
        t.mirrored,t.width,t.height,t.fps,t.p95AlgorithmMs,labels.steps[r.step],labels.programs[r.program],
        labels.advances[r.advance],labels.actual[r.actual],labels.issue[r.issue],labels.comparisons[r.comparison]].map(cell).join(','));
    }
    return '\uFEFF'+lines.join('\r\n')+'\r\n';
  }
  const api={Trial,csv,labels};
  if(typeof module==='object')module.exports=api;
  else root.CraneTrial=api;
})(typeof window==='object'?window:globalThis);
