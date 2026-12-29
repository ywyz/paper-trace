// Review edits are annotations. The panel has no access to lesson controls.
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const panel=$('trialPanel'),list=$('trialRows'),picker=$('trialSelect'),round=$('trialRound');
  const {steps,programs,advances,comparisons}=CraneTrial.labels;
  const sources={demo:'合成样片',file:'本地视频',camera:'摄像头'};
  const withdrawn={back:'已撤销',orient:'已重新定位',retry:'已重试'};
  let handlers,choices=[],lastRound,selected,views=[];

  function init(callbacks){
    handlers=callbacks;
    picker.onchange=()=>handlers.select(choices[picker.selectedIndex].id);
    round.onchange=()=>{
      if(round.validity.valid)handlers.meta('round',round.valueAsNumber);
      else round.value=lastRound;
    };
    $('trialPaper').onchange=e=>handlers.meta('paper',e.target.value);
    $('trialScenario').onchange=e=>handlers.meta('scenario',e.target.value);
    $('trialJSON').onclick=()=>handlers.exportJSON();
    $('trialCSV').onclick=()=>handlers.exportCSV();
  }
  function label(el,text){
    if(el.textContent!==text)el.textContent=text;
  }
  function select(el,value){
    if(el.value!==String(value))el.value=value;
  }
  function makeRow(row){
    const tr=$('trialRow').content.firstElementChild.cloneNode(true);
    const [name,program,advance]=tr.cells;
    tr.dataset.row=row.id;
    tr.dataset.step=row.step;
    const fields=tr.querySelectorAll('select');
    for(const el of fields){
      const field=el.dataset.field;
      el.setAttribute('aria-label',steps[row.step]+' 第 '+row.attempt+' 次 '+el.parentElement.dataset.title);
      el.onchange=()=>handlers.rate(row.id,field,el.value);
    }
    name.firstElementChild.textContent=steps[row.step];
    const verdict=tr.querySelector('.trialComparison');
    return {
      tr,id:row.id,
      update(r){
        const key=[r.active,r.withdrawnBy,r.program,r.reason,r.advance,r.actual,r.issue,r.comparison].join('|');
        if(key===this.key)return;
        this.key=key;
        tr.dataset.active=String(r.active);
        tr.dataset.comparison=r.comparison;
        label(name.lastElementChild,'第 '+r.attempt+' 次'+(r.active?'':' · '+(withdrawn[r.withdrawnBy]||'已撤销')));
        label(program.firstElementChild,programs[r.program]);
        label(program.lastElementChild,['waiting','unreached'].includes(r.program)?'':r.reason);
        label(advance,advances[r.advance]);
        for(const el of fields)select(el,r[el.dataset.field]);
        label(verdict,r.actual==='unrated'&&r.comparison==='unknown'?'待核对':comparisons[r.comparison]);
      }
    };
  }
  function show(model){
    panel.hidden=!model;
    if(!model)return;
    const {trial,live}=model;
    if(choices.length!==model.choices.length||model.choices.some((c,i)=>
      c.id!==choices[i].id||c.label!==choices[i].label)){
      choices=model.choices.map(({id,label})=>({id,label}));
      picker.replaceChildren(...choices.map(c=>new Option(c.label,c.id)));
    }
    select(picker,trial.id);
    lastRound=trial.round;
    // A frame arriving between two keystrokes must not reset the number field.
    if(selected!==trial.id||document.activeElement!==round)select(round,trial.round);
    select($('trialPaper'),trial.paper);
    select($('trialScenario'),trial.scenario);
    label($('trialSource'),[sources[trial.input],trial.browser==='Other'?'其他浏览器':trial.browser,
      live?'当前记录':'已结束'].join(' · '));
    const rows=trial.rows;
    label($('trialCount'),'已填 '+rows.filter(r=>r.actual!=='unrated').length+' / '+rows.length+' 条');
    // Keep the same controls while the camera runs so open menus keep focus.
    if(selected!==trial.id||views.length!==rows.length||rows.some((r,i)=>views[i].id!==r.id)){
      selected=trial.id;
      views=rows.map(makeRow);
      list.replaceChildren(...views.map(v=>v.tr));
    }
    rows.forEach((row,i)=>views[i].update(row));
  }
  window.CraneReview={init,show};
})();
