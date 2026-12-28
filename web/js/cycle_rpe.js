'use strict';
// ---------- 经期记录 ----------
let calY=null, calM=null, cycleCache=null, cycPickSel=null;

function drawRing(ring, today){
  const C = today.cycle_length || 31;
  const cx=115, cy=115, r=88;
  let segs='';
  (ring||[]).forEach(seg=>{
    const startPct = (seg.start-1)/C*100;
    const lenPct = (seg.end-seg.start+1)/C*100;
    segs += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${seg.color}" stroke-width="22"
      pathLength="100" stroke-dasharray="${lenPct} ${100-lenPct}" stroke-dashoffset="${-startPct}"
      transform="rotate(-90 ${cx} ${cy})"></circle>`;
  });
  let marker='';
  if(today.cycle_day){
    const ang = ((today.cycle_day-0.5)/C)*360 - 90;
    const rad = ang*Math.PI/180;
    const mx = cx + r*Math.cos(rad), my = cy + r*Math.sin(rad);
    marker = `<circle cx="${mx.toFixed(1)}" cy="${my.toFixed(1)}" r="7" fill="var(--glow)" stroke="var(--ink)" stroke-width="3"></circle>`;
  }
  const big = today.cycle_day ? today.cycle_day : '—';
  $('#ringWrap').innerHTML = `<svg viewBox="0 0 230 230" aria-label="周期环">${segs}${marker}</svg>
    <div class="ring-center"><div class="d">周期第</div><div class="big">${esc(big)}</div><div class="ph">${esc(today.phase_name||'无记录')}</div><div class="d">/ ${esc(C)} 天</div></div>`;
}

function renderCycle(){
  const d = cycleCache; if(!d) return;
  const t = d.today || {};
  if(t.phase_name && t.phase_name!=='无记录'){
    $('#cycToday').innerHTML = `当前：<span style="color:${(d.phase_meta[t.phase]||{}).color||'var(--ink)'}">${esc(t.phase_name)}</span> · 周期第 ${esc(t.cycle_day)}/${esc(t.cycle_length)} 天<br>起始 ${esc(t.cycle_start)} · 预测下次月经 ${esc(t.next_period)}`;
  } else {
    $('#cycToday').textContent = '当前：无经期记录';
  }
  const st = d.stats||{};
  $('#cycStats').textContent = st.count ? `时长：周期 ${esc(d.settings.cycle_length)} 天 · 经期 ${esc(d.settings.period_length)} 天（已记录 ${st.count} 次）` : '暂无经期记录';
  // 最近一年统计（帮助调整周期/经期参数）
  const sy = d.stats_year || {};
  if(sy.period_count){
    const sg = sy.suggest||{}, cur = sy.current||{};
    const diffC = sg.cycle_length!=null ? (cur.cycle_length - sg.cycle_length) : null;
    const diffP = sg.period_length!=null ? (cur.period_length - sg.period_length) : null;
    const cmp = [];
    if(diffC) cmp.push(`周期${diffC>0?'偏长':'偏短'} ${Math.abs(diffC)} 天`);
    if(diffP) cmp.push(`经期${diffP>0?'偏长':'偏短'} ${Math.abs(diffP)} 天`);
    $('#cycYear').innerHTML = `<div class="yr-title">最近一年统计 <span class="hint">${esc(sy.window.from)} ~ ${esc(sy.window.to)}</span></div>
      <div class="yr-grid">
        <div class="yr-kpi"><div class="k">经期次数</div><div class="v">${sy.period_count}<small> 次</small></div></div>
        <div class="yr-kpi"><div class="k">完整周期</div><div class="v">${sy.cycle_count}<small> 个</small></div></div>
        <div class="yr-kpi"><div class="k">周期长度（均值）</div><div class="v">${esc(sy.cycle_avg??'—')}<small> 天</small></div><div class="s">${sy.cycle_min}–${sy.cycle_max} 天 · 中位 ${esc(sy.cycle_median??'—')}</div></div>
        <div class="yr-kpi"><div class="k">经期时长（均值）</div><div class="v">${esc(sy.period_avg??'—')}<small> 天</small></div><div class="s">${sy.period_min}–${sy.period_max} 天 · 中位 ${esc(sy.period_median??'—')}</div></div>
      </div>
      <div class="yr-suggest">参考设置：周期 <b>${esc(sg.cycle_length??'—')}</b> 天 · 经期 <b>${esc(sg.period_length??'—')}</b> 天
        　<button class="ghost" id="applyAvg" style="padding:3px 10px">按均值填入参数</button>
        <span class="hint">${cmp.length?`（当前设定 ${cur.cycle_length}/${cur.period_length}，与均值相比：${cmp.join('、')}）`:'（当前设定与均值一致）'}</span></div>`;

    $('#cycTableWrap').innerHTML = `<h3 style="font-size:14px;margin:0 0 6px">最近一年周期明细</h3><table>
      <tr><th>经期开始</th><th>经期结束</th><th>经期时长</th><th>周期长度（距下次月经）</th></tr>` +
      (sy.rows||[]).map(r=>`<tr><td>${esc(r.start)}</td><td>${esc(r.end)}</td><td>${r.period_length} 天</td><td>${r.cycle_length?r.cycle_length+' 天':'—（最近一次）'}</td></tr>`).join('') +
      `</table><div class="hint" style="margin-top:6px">周期长度＝本次月经开始日到下次月经开始日的天数。上方「按均值填入参数」只填入输入框，需点「保存设置」才生效。</div>`;
    const btn = $('#applyAvg');
    if(btn) btn.onclick = ()=>{
      $('#cycLen').value = sg.cycle_length; $('#perLen').value = sg.period_length;
      msg('已按最近一年均值填入参数，点「保存设置」生效');
    };
  } else {
    $('#cycYear').innerHTML = '<div class="hint">最近一年暂无经期记录</div>';
    $('#cycTableWrap').innerHTML = '';
  }
  $('#cycLen').value = d.settings.cycle_length;
  $('#perLen').value = d.settings.period_length;
  renderCyclePredict(d.prediction, d.settings, t);
  renderCycleLast(d.last_period);
  // legend
  $('#cycLegend').innerHTML = Object.keys(d.phase_meta).map(k=>`<span><i style="background:${d.phase_meta[k].color}"></i>${esc(d.phase_meta[k].name)}</span>`).join('');
  drawRing(d.ring, t);
  renderMonth(d.month);
}

function fmtDayCN(iso){
  const m = String(iso||'').match(/(\d{4})-(\d{2})-(\d{2})/);
  if(!m) return esc(iso||'');
  const dt = new Date(+m[1], +m[2]-1, +m[3]);
  return `${+m[2]}/${+m[3]} 周${'日一二三四五六'[dt.getDay()]}`;
}
function renderCyclePredict(pred, settings, t){
  const box = $('#cycPredict'); if(!box) return;
  if(!pred || !pred.has_start){
    box.innerHTML = '<h4>本次经期预测</h4><div class="hint">尚未标记经期第一天。点上方「指定为经期第一天」后，将按设定经期长度实时生成该次经期的预测日子。</div>';
    return;
  }
  const today = localISO(new Date());
  const chips = (pred.days||[]).map(iso=>`<span class="cm-day${iso===today?' today':''}${iso<today?' past':''}" title="${esc(fmtDayCN(iso))}">${esc(iso.slice(5))}</span>`).join('');
  const title = pred.state==='current' ? '本次经期预测（开始日已按实际标记）' : '下次经期预测（尚未标记实际开始）';
  box.innerHTML = `<h4>${title}</h4>
    <div>预测经期：<b>${esc(pred.start)} ~ ${esc(pred.end)}</b> · 共 <b>${esc(pred.count)}</b> 天（设定经期 ${esc(settings.period_length)} 天，周期 ${esc(settings.cycle_length)} 天）</div>
    <div class="cm-days">${chips}</div>
    <div class="hint" style="margin-top:8px">${esc(pred.note||'')}${pred.day_of_cycle?` · 今天为本次经期第 ${esc(pred.day_of_cycle)} 天`:''} · 预计下次月经 ${esc(pred.next_period)}</div>`;
}
function renderCycleLast(last){
  const box = $('#cycLast'); if(!box) return;
  if(!last || !last.has_last){
    box.innerHTML = '<h4>上个经期实际时长</h4><div class="hint">' + esc((last&&last.message)||'暂无已确认的上个经期') + '</div>';
    return;
  }
  const gap = last.cycle_length!=null ? ` · 距本次开始间隔 <b>${esc(last.cycle_length)}</b> 天（实际周期）` : '';
  box.innerHTML = `<h4>上个经期实际时长</h4>
    <div><b>${esc(last.start)} ~ ${esc(last.end)}</b> · 实际持续 <b>${esc(last.duration)}</b> 天${gap}</div>
    <div class="hint" style="margin-top:8px">仅统计已确认结束日的经期；${last.unconfirmed_between?'中间存在结束日未确认的预测经期，不计入实际时长。':'标记新的经期开始日或「本次经期最后一天」后自动结算。'}</div>`;
}

function renderMonth(m){
  if(!m) return;
  calY = m.year; calM = m.month;
  $('#calTitle').textContent = `${m.year} 年 ${m.month} 月`;
  $('#calHead').innerHTML = ['周','周一','周二','周三','周四','周五','周六','周日'].map(h=>`<div>${h}</div>`).join('');
  const meta = (cycleCache && cycleCache.phase_meta) || {};
  const byDate = {};
  (m.days||[]).forEach(day=>{ if(day.date) byDate[day.date] = day; });
  const today = localISO(new Date());
  const weeks = buildMonthWeeks(m.year, m.month);
  $('#calGrid').innerHTML = weeks.map(w=>{
    const cells = w.days.map(dd=>{
      const d = byDate[dd.date];
      const cls = ['hcal-day','plain'];
      if(!dd.in_month) cls.push('out');
      if(dd.date === today) cls.push('today');
      if(dd.in_month) cls.push('pickable');
      if(dd.date === cycPickSel) cls.push('picked');
      let tip = dd.date, bar = '';
      if(d && dd.in_month){
        const color = d.phase ? (meta[d.phase]||{}).color : null;
        const rec = d.recorded_period || d.recorded_ovulation;
        const tag = d.recorded_period ? '（已记录）' : (d.predicted_period ? '（预测经期）' : (rec ? '（已记录）' : '（预测）'));
        if(d.phase_name) tip += ` · ${d.phase_name}${tag}`;
        if(color) bar = `<span class="hbar" style="background:${color};opacity:${rec?1:.4}"></span>`;
      }
      return `<div class="${cls.join(' ')}"${dd.in_month?` data-pick="${dd.date}"`:''} title="${esc(tip)}"><span>${dd.day}</span>${bar}</div>`;
    }).join('');
    return `<div class="hcal-row"><span class="hcal-week static"><span class="hw-y">${w.week_year}年</span><span class="hw-n">第${w.week}周</span></span>${cells}</div>`;
  }).join('');
  $('#calGrid').querySelectorAll('[data-pick]').forEach(el=>{
    el.onclick = ()=>selectCycDate(el.dataset.pick);
  });
}

async function loadCycle(y, mo){
  if(y===undefined || mo===undefined){
    // keep current month if set, else today
    if(calY && calM){ y=calY; mo=calM; }
    else { y=undefined; mo=undefined; }
  }
  const q = (y && mo) ? `?year=${y}&month=${mo}` : '';
  const d = await api('/api/cycle'+q);
  cycleCache = d;
  if(!calY || !calM){ calY = d.month.year; calM = d.month.month; }
  if(!cycPickSel) cycPickSel = localISO(new Date());
  $('#cycPick').value = cycPickSel;
  renderCycle();
  // also list periods
  const ps = d.periods||[];
  $('#cycPeriods').innerHTML = ps.length
    ? '已记录经期：' + ps.map(p=>`${p.start} ~ ${p.end}${p.tentative?'<span style="color:var(--danger)">（预测结束）</span>':''} <button class="ghost" style="padding:1px 7px;font-size:11px" data-del="${p.start}">删</button>`).join('　')
    : '暂无经期记录';
  document.querySelectorAll('[data-del]').forEach(b=>b.onclick = async ()=>{
    if(!confirm('删除该条经期记录？')) return;
    await api('/api/cycle/periods', {method:'POST', body:JSON.stringify({action:'delete', start:b.dataset.del})});
    msg('已删除'); loadCycle(calY, calM);
  });
}

function selectCycDate(iso){
  if(!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return;
  cycPickSel = iso;
  $('#cycPick').value = iso;
  $('#cycPickHint').textContent = `已选 ${iso}（${fmtDayCN(iso)}）：点「指定为经期第一天」标记实际开始，或点「指定为本次经期最后一天」结算实际时长。`;
  if(cycleCache && cycleCache.month) renderMonth(cycleCache.month);
}

async function markCyclePeriod(action){
  const iso = $('#cycPick').value || cycPickSel || localISO(new Date());
  if(!/^\d{4}-\d{2}-\d{2}$/.test(iso)){ msg('请先选择有效日期', false); return; }
  const btn = action==='mark_start' ? $('#markStart') : $('#markEnd');
  btn.disabled = true;
  try{
    const r = await api('/api/cycle/periods', {method:'POST', body:JSON.stringify({[action==='mark_start'?'start':'end']:iso, action})});
    if(!r.ok){ msg('标记失败：'+(r.error||'未知错误'), false); return; }
    cycPickSel = iso;
    msg((r.notes||[]).join('；') || '已更新经期记录');
    await loadCycle(calY, calM);
    refreshStatus();
  }catch(e){ msg('标记失败：'+e, false); }
  finally{ btn.disabled = false; }
}
$('#cycPick').onchange = ()=>selectCycDate($('#cycPick').value);
$('#markStart').onclick = ()=>markCyclePeriod('mark_start');
$('#markEnd').onclick = ()=>markCyclePeriod('mark_end');

$('#calPrev').onclick = ()=>{
  if(!calY) return;
  let m = calM-1, y = calY; if(m<1){m=12; y--;}
  loadCycle(y,m);
};
$('#calNext').onclick = ()=>{
  if(!calY) return;
  let m = calM+1, y = calY; if(m>12){m=1; y++;}
  loadCycle(y,m);
};
$('#calToday').onclick = ()=>{ const d=new Date(); loadCycle(d.getFullYear(), d.getMonth()+1); };
$('#saveCycSettings').onclick = async ()=>{
  const C = parseInt($('#cycLen').value)||31;
  const P = parseInt($('#perLen').value)||7;
  const r = await api('/api/cycle/settings', {method:'POST', body:JSON.stringify({cycle_length:C, period_length:P})});
  if(r.ok){ msg('周期设置已保存'); loadCycle(calY, calM); refreshStatus(); }
  else msg('保存失败：'+r.error, false);
};

// ---------- RPE ----------
let rpeEditOld = null;
function localISO(d){ const p=n=>String(n).padStart(2,'0'); return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`; }
function addDaysISO(iso, n){ const [y,m,d]=iso.split('-').map(Number); return localISO(new Date(y, m-1, d+n)); }

async function loadRpe(){
  const r = await api('/api/rpe');
  const arr = r.rpe||[];
  $('#rpeList').innerHTML = arr.length ? `<table><tr><th>日期</th><th>活动</th><th>RPE</th><th>备注</th><th>操作</th></tr>`+
    arr.map(x=>`<tr><td>${esc(x.date)}</td><td>${esc(x.activity||'')}</td><td><b>${esc(x.rpe)}</b></td><td>${esc(x.note||'')}</td><td><button class="ghost mini" data-rpe-edit="${esc(x.date)}">编辑</button> <button class="warn mini" data-rpe-del="${esc(x.date)}">删除</button></td></tr>`).join('')+`</table>`
    : '<p class="hint">暂无 RPE 反馈。录入后将在下次生成/重排时回流到计划。</p>';
  const byDate = {};
  arr.forEach(x => { byDate[x.date] = x; });
  document.querySelectorAll('[data-rpe-edit]').forEach(b => b.onclick = () => editRpe(byDate[b.dataset.rpeEdit]));
  document.querySelectorAll('[data-rpe-del]').forEach(b => b.onclick = () => delRpe(b.dataset.rpeDel));
  // 周总结里写的酸痛/不适描述：自动同步展示在 RPE 反馈页，并随计划生成上下文一起参考
  const soreBox = $('#rpeSoreList');
  if(soreBox){
    const rs = r.review_sore || [];
    soreBox.innerHTML = rs.length
      ? `<table><tr><th>日期</th><th>来源</th><th>周总结中的酸痛/不适描述</th></tr>` +
        rs.map(x=>`<tr><td>${esc(x.date||'—')}</td><td><span class="rc-tag">周总结同步</span></td><td>${esc(x.sore_text||'')}</td></tr>`).join('') + `</table>`
      : '<p class="hint">周总结中暂未出现酸痛/不适描述。在周总结里写到「酸、痛、紧、胀、抽筋、拉伤、不适」等会自动同步到这里，并在下次生成/重排计划时作为个人状态参考。</p>';
  }
}

function editRpe(item){
  if(!item) return;
  rpeEditOld = item.date;
  $('#rpeDate').value = item.date;
  $('#rpeAct').value = item.activity || '';
  $('#rpeVal').value = item.rpe;
  $('#rpeNote').value = item.note || '';
  $('#rpeEditingText').textContent = `正在编辑 ${item.date} 的记录：改完点「更新」`;
  $('#rpeEditing').hidden = false;
  $('#rpeAdd').textContent = '更新';
  $('#rpeForm').scrollIntoView({behavior:'smooth', block:'start'});
}

function cancelRpeEdit(keepDate){
  rpeEditOld = null;
  $('#rpeEditing').hidden = true;
  $('#rpeAdd').textContent = '保存';
  $('#rpeAct').value = '';
  $('#rpeVal').value = 5;
  $('#rpeNote').value = '';
  if(!keepDate) $('#rpeDate').value = localISO(new Date());
}

// RPE 变化后：按复选框决定是否把现有常规/目标计划按最新反馈重排（从明天起，若改的是旧记录则从今天起）
async function afterRpeChange(changedDate, savedText){
  const auto = $('#rpeAutoRegen') && $('#rpeAutoRegen').checked;
  const st = await api('/api/status');
  if(!auto){
    msg(savedText + '（未勾选自动重排，现有计划未改）');
    return;
  }
  if(!st.plan_exists && !st.goal_exists){
    msg(savedText + '；当前没有已生成的计划，无需重排。');
    return;
  }
  const today = localISO(new Date());
  const start_date = (changedDate && changedDate >= today) ? addDaysISO(today, 1) : today;
  const fails = [];
  if(st.plan_exists){
    msg(savedText + `。正在按最新 RPE 重排常规计划（从 ${start_date} 起 7 天，约 1–2 分钟）…`, true, true);
    const pr = await api('/api/plan');
    const dpw = (pr.plan && pr.plan.days_per_week) || 4;
    const g = await api('/api/plan/generate', {method:'POST', body:JSON.stringify({days_per_week: dpw, start_date})});
    if(!g.ok) fails.push('常规计划：' + g.error);
  }
  if(st.goal_exists){
    if(st.plan_exists) msg('常规计划已更新，正在重排目标计划（约 1–2 分钟）…', true, true);
    else msg(savedText + '。正在按最新 RPE 重排目标计划（约 1–2 分钟）…', true, true);
    const gr = await api('/api/goal');
    const gp = gr.plan || {};
    const wst = gr.week_state || {};
    if(!gp.goal){
      fails.push('目标计划：缺少目标原文，无法自动重排');
    } else if(wst.in_range && wst.week_key){
      // 保持长期目标计划的分阶段结构：只按最新反馈重排当前这一周，不重置整份多周计划
      const g = await api('/api/goal/week/generate', {method:'POST', body:JSON.stringify({week: wst.week_key, force: true})});
      if(!g.ok) fails.push('目标计划：' + g.error);
    } else {
      fails.push('目标计划：本周不在计划范围内，未重排');
    }
  }
  await Promise.all([loadRegular(), loadGoal(), refreshStatus(), loadRpe()]);
  if(fails.length) msg(savedText + '，但重排有失败：' + fails.join('；'), false);
  else msg(savedText + '，并按最新反馈重排了现有计划。');
}

async function delRpe(day){
  if(!confirm(`删除 ${day} 的 RPE 记录？（删除后也会按剩余反馈重排现有计划）`)) return;
  msg('删除中…', true, true);
  const r = await api('/api/rpe/delete', {method:'POST', body:JSON.stringify({date: day})});
  if(!r.ok){ msg('删除失败：'+r.error, false); return; }
  if(rpeEditOld === day) cancelRpeEdit();
  await loadRpe();
  await afterRpeChange(day, 'RPE 已删除');
}

$('#rpeDate').value = localISO(new Date());
$('#rpeCancelEdit').onclick = () => cancelRpeEdit();
$('#rpeAdd').onclick = async () => {
  const entry = {date:$('#rpeDate').value, activity:$('#rpeAct').value, rpe:parseInt($('#rpeVal').value), note:$('#rpeNote').value};
  if(!entry.date){ msg('请填日期', false); return; }
  if(!(entry.rpe >= 1 && entry.rpe <= 10)){ msg('RPE 需为 1–10', false); return; }
  const old_date = rpeEditOld;
  msg('保存中…', true, true);
  $('#rpeAdd').disabled = true;
  try{
    const r = await api('/api/rpe', {method:'POST', body:JSON.stringify({entry, old_date})});
    if(!r.ok){ msg('失败：'+r.error, false); return; }
    const savedText = old_date ? `RPE 已更新（${old_date} → ${entry.date}）` : 'RPE 已保存';
    cancelRpeEdit();
    await loadRpe();
    await afterRpeChange(entry.date, savedText);
  }catch(e){ msg('请求失败：'+e, false); }
  finally{ $('#rpeAdd').disabled = false; }
};
