'use strict';
// ---------- 目标训练 ----------
// 长期目标计划：按周查阅（上一周/下一周/回到本周）+ 显示 ISO 周与 Cycle/阶段位置 + 保存为当周计划
let goalData = null;   // {plan, week_state, body_score, ...}
function goalSavedInfo(st){ return st && st.saved_at ? `已保存为当周计划于 ${fmtDateTime(st.saved_at)}` : ''; }
function goalBodyScoreText(bs){
  if(bs && bs.available && bs.latest){
    const l = bs.latest;
    return `当前身体状态评分 ${esc(l.score)}/100（${esc(l.label)}，${esc(l.date)}；近 ${esc(bs.count)} 天均值 ${esc(bs.avg)}）· 生成时自动参考`;
  }
  return '当前身体状态评分：暂无近 7 天身体日汇总数据（可在「身体基础」页同步身体状态）';
}
function renderGoalStartControls(plan){
  const sc = $('#goalStartCycle'), sw = $('#goalStartWeek'); if(!sc || !sw) return;
  const ov = (plan && plan.overview) || [];
  const prevSel = sc.value;
  sc.innerHTML = `<option value="">从头开始（Cycle 1 第 1 周）</option>` + ov.map(c=>{
    const a = c.start_week||1, b = c.end_week||a;
    return `<option value="${esc(c.cycle)}">从 Cycle ${esc(c.cycle)}${c.phase?` · ${esc(c.phase)}`:''} 重新衔接（原第 ${esc(a)}-${esc(b)} 周）</option>`;
  }).join('');
  sc.value = ov.some(c=>String(c.cycle)===prevSel) ? prevSel : '';
  const fillWeeks = () => {
    const c = ov.find(x=>String(x.cycle)===sc.value);
    if(!c){ sw.innerHTML='<option value="1">第 1 周</option>'; sw.disabled = true; return; }
    const cw = Math.max(1, (c.end_week||1)-(c.start_week||1)+1);
    sw.innerHTML = Array.from({length:cw}, (_,i)=>`<option value="${i+1}">该 Cycle 第 ${i+1} 周（共 ${cw} 周）</option>`).join('');
    sw.disabled = false;
  };
  sc.onchange = fillWeeks;
  fillWeeks();
}
function renderGoalTarget(plan, target){
  const host = $('#goalTarget'); if(!host) return;
  if(!plan || !target || !target.parsed){ host.innerHTML=''; return; }
  const p = target.parsed||{}, a = target.assess||{};
  const bits=[];
  if(p.distance_name) bits.push(`${p.distance_name} ${p.distance_km} km`);
  if(p.time_str) bits.push(`目标成绩 ${p.time_str}`);
  if(p.pace_str) bits.push(`目标配速 ${p.pace_str}/km`);
  if(p.date) bits.push(`目标日期 ${p.date}${target.weeks?`（共 ${target.weeks} 周）`:''}`);
  if(!bits.length){ host.innerHTML=''; return; }
  let tail='';
  if(a.has_pace){
    const d = Number(a.delta_vs_threshold||0);
    const rel = d>0 ? `比当前阈值锚点快 ${Math.abs(d).toFixed(1).replace(/\.0$/,'')} s/km`
              : (d<0 ? `比当前阈值锚点慢 ${Math.abs(d).toFixed(1)} s/km` : '与当前阈值锚点持平');
    const cls = a.level_key==='aggressive'?'bad':(a.level_key==='hard'?'warn':(a.level_key==='challenging'?'mid':'ok'));
    let extra='';
    if(a.level_key==='aggressive' && a.suggested_time) extra = `；按当前锚点建议现实目标约 ${a.suggested_time}（${a.suggested_pace}/km）`;
    tail = ` · ${esc(rel)} · <span class="gt-lv ${cls}">${esc(a.level_label||'')}</span>${extra?esc(extra):''}`;
  }
  host.innerHTML = `<div class="gt-line"><b>目标解析</b>：${esc(bits.join(' · '))}${tail}</div>`;
}
function renderGoal(plan, st, bodyScore, target){
  if($('#clearGoal')) $('#clearGoal').disabled = !plan;
  if($('#goalBodyScore')) $('#goalBodyScore').innerHTML = goalBodyScoreText(bodyScore);
  renderGoalStartControls(plan);
  if(!plan){
    $('#goalMeta').textContent='';
    $('#goalOverview').innerHTML=''; $('#goalCycle').innerHTML='';
    renderGoalTarget(null, null);
    if($('#goalWeekBar')) $('#goalWeekBar').innerHTML='';
    $('#goalDays').innerHTML='<p class="hint">尚未生成目标训练计划：填目标与日期后点上方按钮。</p>';
    return;
  }
  let meta = `生成于 ${plan.generated_at||'—'} · 总周数 ${plan.total_weeks||'—'} 周 · 每周 ${plan.days_per_week||'—'} 天`;
  if(plan.resume){
    meta += ` · 断档续接：自原 Cycle ${esc(plan.resume.from_cycle)} 第 ${esc(plan.resume.from_week_in_cycle)} 周起（原计划共 ${esc(plan.resume.orig_total_weeks)} 周，断档约 ${esc(plan.resume.break_weeks)} 周 → 本次剩余 ${esc(plan.total_weeks)} 周）`;
  }
  $('#goalMeta').textContent = meta;
  if(plan.days_per_week && $('#goalDpw')) $('#goalDpw').value = plan.days_per_week;
  if(plan.goal && !$('#goalText').value) $('#goalText').value = plan.goal;
  if(plan.goal_date && !$('#goalDate').value) $('#goalDate').value = plan.goal_date;
  const ov = plan.overview||[];
  $('#goalOverview').innerHTML = `<h3 style="margin:4px 0 10px;font-size:15px">计划总览（按 Cycle 分阶段）</h3><div class="overview-list">` +
    (ov.length ? ov.map(c=>{
      const cur = st && st.in_range && String(c.cycle)===String(st.cycle);
      return `<div class="ov-card${cur?' cur':''}">
        <div class="ovh">Cycle ${esc(c.cycle)} · ${esc(c.phase||'')}${cur?' <span class="rc-tag" style="background:var(--tint-brand);color:var(--brand)">当前查看</span>':''}</div>
        <div class="ovw">${esc(c.weeks||'')}${c.days_per_week?` · 每周 ${esc(c.days_per_week)} 天`:''}</div>
        <p>${esc(c.focus||'')}</p>
        ${c.key?`<p><b>关键：</b>${esc(c.key)}</p>`:''}
      </div>`;
    }).join('') : '<p class="hint">（无总览数据）</p>') + `</div>`;
  const inR = st && st.in_range;
  const wLine = inR ? ` · ${st.week_year} 年第 ${st.week_no} 周（${st.week_start} ~ ${st.week_end}）· Cycle ${st.cycle}${st.cycle_phase?`（${st.cycle_phase}）`:''} · 该 Cycle 第 ${st.week_in_cycle}/${st.cycle_week_total} 周 · 计划第 ${st.abs_week}/${st.total_weeks} 周` : '';
  const wp = (st && st.weekly) || {};
  const themeTxt = inR ? (wp.focus || st.cycle_summary || plan.cycle_summary || '—') : (plan.cycle_summary || '—');
  $('#goalCycle').innerHTML = `<div class="cycle"><b>目标：</b>${esc(plan.goal||'—')}${plan.goal_date?`　<span class="hint">目标日期 ${esc(plan.goal_date)}</span>`:''}${wLine?`<br><b>本周位置</b>：${esc(wLine.replace(/^ · /,''))}`:''}<br><b>本周思路</b>：${esc(themeTxt)}${inR && wp.key?`<br><b>本周关键课</b>：${esc(wp.key)}`:''}</div>`;
  renderGoalTarget(plan, target || (goalData && goalData.target));
  renderGoalWeek(plan, st);
}
function renderGoalWeek(plan, st){
  const bar = $('#goalWeekBar'), host = $('#goalDays');
  if(!bar || !host) return;
  if(!st){ bar.innerHTML=''; host.innerHTML=''; return; }
  const wkLabel = `${st.week_year} 年第 ${st.week_no} 周（${st.week_start} ~ ${st.week_end}）`;
  let badges = '', actions = '', body = '';
  if(st.in_range){
    badges = `<span class="gwb-badge">Cycle ${esc(st.cycle)}${st.cycle_phase?` · ${esc(st.cycle_phase)}`:''}</span>`
      + `<span class="gwb-sub">该 Cycle 第 ${esc(st.week_in_cycle)}/${esc(st.cycle_week_total)} 周</span>`
      + `<span class="gwb-sub">计划第 ${esc(st.abs_week)}/${esc(st.total_weeks)} 周</span>`
      + (st.saved_at ? `<span class="gwb-saved">已保存 ${esc(fmtDateTime(st.saved_at))}</span>` : '');
    actions = `<button class="ghost mini" id="goalPrevWeek" ${st.abs_week<=1?'disabled':''}>‹ 上一周</button>
      <button class="ghost mini" id="goalNextWeek" ${st.abs_week>=st.total_weeks?'disabled':''}>下一周 ›</button>
      <button class="ghost mini" id="goalBackThisWeek">回到本周</button>
      <button class="mini" id="goalSaveWeekBtn" ${st.has_detail?'':'disabled'} title="${st.has_detail?'把当前查看的这一周保存为该年份周次的当周计划（历史计划可查）':'该周详细课表尚未生成，请先生成'}">保存为当周计划</button>`;
    if(st.has_detail){
      const days = st.days || [];
      const key = weekKey(days, 'goal');
      const planForView = Object.assign({}, plan, {days});
      host.innerHTML = renderDays(days, {editable:false, history:true}) + weekSummaryHtml(planForView, days, key);
      bindReview('#goalDays', key);
      loadReview('#goalDays', key);
    } else {
      const w = st.weekly || {};
      host.innerHTML = `<div class="goal-week-empty">
        <div class="gwe-title">${esc(wkLabel)} · Cycle ${esc(st.cycle)} · ${esc(st.cycle_phase)} · 该 Cycle 第 ${esc(st.week_in_cycle)}/${esc(st.cycle_week_total)} 周</div>
        <div class="gwe-row"><b>本周主题</b>：${esc(w.focus||'—')}</div>
        ${w.key?`<div class="gwe-row"><b>本周关键课</b>：${esc(w.key)}</div>`:''}
        <div class="gwe-row"><b>本周可训练天数</b>：${esc(st.days_per_week)} 天</div>
        <div class="gwe-hint">该周详细课表尚未生成。点下方按钮由 AI 按所在 Cycle/阶段、上一周课表、最新身体状态评分、近 28 天 RPE 与周总结酸痛、经期阶段生成（约 1–2 分钟）；生成后可逐日查看，并「保存为当周计划」写入历史计划。</div>
        <button id="goalGenWeekBtn">生成本周详细课表（AI，约 1–2 分钟）</button>
      </div>`;
    }
  } else {
    const jumpTxt = st.before_plan ? '查看计划第 1 周' : '查看计划最后一周';
    actions = `<button class="ghost mini" id="goalJumpPlanWeek">${jumpTxt}</button><button class="ghost mini" id="goalBackThisWeek">回到本周</button>`;
    body = `<div class="goal-week-empty"><div class="gwe-title">${esc(wkLabel)} 不在目标计划范围内</div>
      <div class="gwe-row">当前目标计划共 <b>${esc(st.total_weeks)}</b> 周，起始周一 <b>${esc(st.start_monday)}</b>（第 1 周）。</div>
      <div class="gwe-hint">可用「${jumpTxt}」进入计划范围，或用上方「上一周 / 下一周」翻阅。</div></div>`;
    host.innerHTML = body;
  }
  bar.innerHTML = `<div class="gwb-left"><div class="gwb-title">${esc(wkLabel)}</div><div class="gwb-meta">${badges}</div></div><div class="gwb-actions">${actions}</div>`;
  bindGoalWeekHandlers(st);
}
async function genGoalWeek(st){
  const btn = $('#goalGenWeekBtn');
  if(btn){ btn.disabled = true; btn.textContent = '生成中…（约 1–2 分钟，请勿关闭页面）'; }
  msg(`正在生成 ${st.week_year} 年第 ${st.week_no} 周（Cycle ${st.cycle} 第 ${st.week_in_cycle}/${st.cycle_week_total} 周）详细课表，约需 1–2 分钟…`, true, true);
  try{
    const r = await api('/api/goal/week/generate', {method:'POST', body:JSON.stringify({week:st.week_key})});
    if(r.ok){
      await loadGoal(st.week_start);
      msg(`已生成 ${st.week_year} 年第 ${st.week_no} 周详细课表（Cycle ${st.cycle} · ${st.cycle_phase}）`);
    } else {
      msg('生成失败：'+(r.error||'未知错误'), false);
      if(btn){ btn.disabled = false; btn.textContent = '生成本周详细课表（AI，约 1–2 分钟）'; }
    }
  }catch(e){ msg('请求失败：'+e, false); if(btn){ btn.disabled = false; btn.textContent = '生成本周详细课表（AI，约 1–2 分钟）'; } }
}
async function saveGoalWeek(st){
  if(!st.has_detail){ msg('该周详细课表尚未生成，请先生成本周课表', false); return; }
  if(st.saved_at){
    if(!confirm(`${st.week_year} 年第 ${st.week_no} 周计划已于 ${fmtDateTime(st.saved_at)} 保存过，是否覆盖？`)) return;
  }
  const btn = $('#goalSaveWeekBtn');
  if(btn){ btn.disabled = true; btn.textContent = '保存中…'; }
  try{
    const r = await api('/api/goal/save_week', {method:'POST', body:JSON.stringify({week:st.week_key})});
    if(r.ok){
      await loadGoal(st.week_start);
      msg(`已把 ${r.week_year} 年第 ${r.week_no} 周保存为当周计划（${r.week_start} ~ ${r.week_end}），可在「历史计划」查看`);
    } else { msg('保存失败：'+(r.error||''), false); if(btn){ btn.disabled = false; btn.textContent = '保存为当周计划'; } }
  }catch(e){ msg('保存失败：'+e, false); if(btn){ btn.disabled = false; btn.textContent = '保存为当周计划'; } }
}
function bindGoalWeekHandlers(st){
  const prev = $('#goalPrevWeek'); if(prev) prev.onclick = () => loadGoal(addDaysISO(st.week_start, -7));
  const next = $('#goalNextWeek'); if(next) next.onclick = () => loadGoal(addDaysISO(st.week_start, 7));
  const back = $('#goalBackThisWeek'); if(back) back.onclick = () => loadGoal();
  const jump = $('#goalJumpPlanWeek');
  if(jump) jump.onclick = () => loadGoal(st.before_plan ? st.start_monday : addDaysISO(st.start_monday, (Math.max(1, st.total_weeks) - 1) * 7));
  const sv = $('#goalSaveWeekBtn'); if(sv) sv.onclick = () => saveGoalWeek(st);
  const gn = $('#goalGenWeekBtn'); if(gn) gn.onclick = () => genGoalWeek(st);
}
let goalVer = null;
async function loadGoal(weekMon){
  const q = weekMon ? ('?week=' + encodeURIComponent(weekMon)) : '';
  const r = await api('/api/goal' + q);
  goalVer = r.version ?? null;
  goalData = r;
  renderGoal(r.plan, r.week_state, r.body_score, r.target);
}
$('#clearGoal').onclick = async () => {
  if(!confirm('删除当前目标训练计划？删除后此页恢复空白，不影响常规训练计划（已保存为当周计划的历史档案不会被删除）。')) return;
  const r = await api('/api/goal/clear', {method:'POST', body:'{}'});
  if(r.ok){
    $('#goalText').value = ''; $('#goalDate').value = '';
    goalVer = r.version ?? 0;
    renderGoal(null, null, null);
    refreshStatus();
    msg('目标训练计划已删除，可重新填写目标后再生成');
  } else msg('删除失败：'+r.error, false);
};
$('#genGoal').onclick = async () => {
  const goal = $('#goalText').value.trim();
  if(!goal){ msg('请填写训练目标', false); return; }
  const dpw = parseInt($('#goalDpw').value)||4;
  const startCycle = $('#goalStartCycle') ? $('#goalStartCycle').value : '';
  const startWeek = startCycle && $('#goalStartWeek') ? ($('#goalStartWeek').value || '1') : '';
  const payload = {goal, goal_date:$('#goalDate').value, days_per_week:dpw};
  if(startCycle){
    if(!confirm(`将从原计划的 Cycle ${startCycle} 第 ${startWeek} 周重新衔接：以本周一为起点重新生成剩余周数并替换当前目标计划（已保存为当周计划的历史档案不受影响）。确定？`)) return;
    payload.start_cycle = parseInt(startCycle);
    payload.start_week = parseInt(startWeek) || 1;
  }
  msg('生成中，调用 LLM 约需 1-2 分钟，请勿关闭页面…', true, true);
  $('#genGoal').disabled = true;
  try{
    const r = await api('/api/goal/generate', {method:'POST', body:JSON.stringify(payload)});
    if(r.ok){
      await loadGoal();
      const rsv = r.plan && r.plan.resume;
      msg(`目标训练计划已生成（总 ${r.plan ? r.plan.total_weeks : '—'} 周${rsv ? `，断档续接自原 Cycle ${rsv.from_cycle} 第 ${rsv.from_week_in_cycle} 周` : ''}）`);
    }
    else msg('生成失败：'+r.error, false);
  }catch(e){ msg('请求失败：'+e, false); }
  finally{ $('#genGoal').disabled=false; }
};

// ---------- 导出佳明 FIT 课程 ----------
function renderFitOut(box, d){
  const files=(d.files||[]).filter(f=>!f.error);
  const items=files.map(f=>`<li><b>${esc(f.plan)}</b> ${esc(f.date)} ${esc(f.weekday||'')} · ${esc(f.title)} <span class="hint">${esc(f.kind)} · ${esc(f.steps)} 个步骤 · 约 ${esc(f.duration_min)} 分钟</span></li>`).join('');
  const errs=(d.errors||[]).length ? `<div class="hint" style="color:var(--danger)">${esc(d.errors.map(e=>e.date+' '+e.title+'：'+e.error).join('；'))}</div>` : '';
  const warns=(d.warnings||[]).length ? `<div class="hint" style="color:var(--warn)">${esc(d.warnings.join('；'))}</div>` : '';
  box.innerHTML = `<div class="fit-head"><b>已生成 ${esc(d.count)} 个佳明课程（.fit）</b><a class="dlbtn" href="/api/garmin/download" download>下载 ZIP</a><span class="hint">已保存到 ${esc(d.dir)}</span></div>`
    + `<ol class="fit-list">${items||'<li>没有可导出的训练日</li>'}</ol>${errs}${warns}`
    + `<div class="hint">解压后把 .fit 复制到手表 <code>GARMIN/NewFiles</code>（没有该文件夹就新建一个；也可放 <code>GARMIN/Workouts</code>），拔掉数据线后到手表「训练 → 我的训练 / 训练课程」里选择。课程只导入手表本地，不会写进 Garmin Connect 日历；重新导出会覆盖之前导出的文件。</div>`;
  box.style.display='block';
}
async function exportGarmin(boxId, btn, plans){
  btn.disabled=true;
  try{
    const payload = Array.isArray(plans) ? JSON.stringify({plans}) : '{}';
    const r=await fetch('/api/garmin/export',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:payload});
    const d=await r.json();
    if(!d.ok){ msg('导出失败：'+(d.error||'未知错误'), false); return; }
    renderFitOut($('#'+boxId), d);
    msg(`已导出 ${d.count} 个佳明课程，可下载 ZIP 或到导出文件夹拷到手表`);
  }catch(e){ msg('导出失败：'+e, false); }
  finally{ btn.disabled=false; }
}
// 常规页只导出常规训练，目标页只导出目标训练：ZIP 内不会出现另一个计划的内容
$('#exportFit').onclick = () => exportGarmin('fitOutRegular', $('#exportFit'), ['regular']);
$('#exportFitGoal').onclick = () => exportGarmin('fitOutGoal', $('#exportFitGoal'), ['goal']);
