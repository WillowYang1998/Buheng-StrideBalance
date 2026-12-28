'use strict';
// ---------- 通用：渲染 7 天课表 ----------
// 队训名称精简：队伍内训（…）→ 内训（…）
function shortTeamName(name){
  return String(name||'队伍训练').replace(/^队伍/,'');
}
// 后台规则话术不展示到前台；只保留与当天训练/休息相关的判定理由
function cleanReason(txt){
  let t = String(txt||'').trim();
  if(!t) return '';
  // 旧数据里的后台话术（固定活动/不计数/不计入等）一律不展示，避免出现与"队训日照常排课"矛盾的说法
  if(/固定活动|不计入本周计划训练天数|不计入每周\s*N\s*天|不计数|不占训练次数|不占用日期/.test(t)){
    return '';
  }
  // 队训话术去括号套括号：周X有队训（队伍内训（跑步能力/室内核心））→ 周X有队训（内训，跑步能力/室内核心）
  t = t.replace(/(周[一二三四五六日]有队训（)队伍(内训|外训)（([^）]+)））/g, '$1$2，$3）');
  return t;
}
// 计划页「项目」分类 → 主题变量 --plan-<key>
const PLAN_FOCUS_KEYS = [['恢复','recovery'],['有氧','aerobic'],['质量','quality'],['爬升','climb'],['耐力','endurance'],['力量','strength'],['休息','rest']];
function planKeyOf(d, focusText, isRace, isRest){
  if(isRace) return 'race';
  if(isRest) return 'rest';
  const raw = String(((d && d.focus) || '') + ' ' + (focusText || ''));
  for(const [kw, key] of PLAN_FOCUS_KEYS){ if(raw.includes(kw)) return key; }
  return 'other';
}
function renderDays(days, opts={}){
  const editable = !!opts.editable;
  const todayIso = localISO(new Date());
  return (days||[]).map(d=>{
    // 已过日期：不排训练（历史页只看已保存的计划记录，不按今天重判）
    const isPast = !!d.past || (!opts.history && d.date && d.date < todayIso);
    if(isPast){
      const wd = d.weekday ? ` ${esc(d.weekday)}` : '';
      return `<div class="day past">
        <h3><span>${esc(d.date)}${wd} · Day ${esc(d.day)}</span><span class="badge-set"><span class="badge rest">已过</span></span></h3>
        <div class="rationale">已过日期，不再安排训练</div>
      </div>`;
    }
    const hasStr = !!(d.strength && d.strength.length);
    let track = d.track||'无';
    if(track==='无' && hasStr) track = '力量';
    const bcls = track==='路跑'?'road':track==='越野'?'trail':track==='力量'?'strbadge':'rest';
    const s = d.session;
    const isRace = !!d.race;
    const isRest = !s && !hasStr && !isRace;
    // 没有计划训练的日子，焦点徽标统一显示"休息"（不显示队伍内训等后台说明）
    const focusText = isRace ? '比赛' : (isRest ? '休息' : (String(d.focus||'').replace(/（[^）]*不计数[^）]*）/g,'').trim() || '训练'));
    let sess = isRace ? '' : (hasStr ? '<div class="rationale">力量训练日（不安排跑步）</div>' : '<div class="rationale">休息日</div>');
    if(s){
      const segs = (s.segments||[]).map(g=>{
        const reps = parseInt(g.reps||0);
        if(reps > 1){
          const work = g.phase === 'strides' ? `${reps}×${esc(g.min)}min 快跑` : `${reps}×${esc(g.min)}min`;
          const rest = g.rest_min!=null ? ` ｜ 组间 ${esc(g.rest_min)}min ${esc(g.rest_pace||'')}` : '';
          const ph = g.phase === 'strides' ? '加速跑' : '间歇';
          return `<div class="seg int"><span class="ph">${ph}</span><span class="dt"><b>${work}</b> @ ${esc(g.pace||'—')} · ${esc(g.hr||'—')}${rest}</span><span class="note">${esc(g.note||'')}</span></div>`;
        }
        return `<div class="seg"><span class="ph">${esc(g.phase)}</span><span class="dt">${esc(g.min)}min · ${esc(g.pace||'—')} · ${esc(g.hr||'—')}</span><span class="note">${esc(g.note||'')}</span></div>`;
      }).join('');
      let eg = s.elevation, el = s.descent;
      if(eg && typeof eg==='object'){ el = (el??eg.loss_m??eg.loss??null); eg = (eg.gain_m??eg.gain??null); }
      const ep = [];
      if(eg!=null && Number(eg)>0) ep.push(`爬升 ${Math.round(eg)}m`);
      if(el!=null && Number(el)>0) ep.push(`下降 ${Math.round(el)}m`);
      const elev = ep.length ? ' · ' + ep.join(' · ') : '';
      sess = `<div class="focus">${esc(s.title||'')} · 合计 ${esc(s.total_min)}min${elev}</div>${segs}`;
    }
    let str = '';
    if(hasStr){
      str = `<div class="str"><b>力量训练</b> <small>${d.strength.length} 个动作</small>` + d.strength.map(e=>`<div class="ex">· ${esc(e.name)} <small>[${esc(e.equip)}] ${esc(e.sets)} — ${esc(e.cue)}</small></div>`).join('') + `</div>`;
    }
    const ctrl = editable && s ? `<div class="ctrl"><label>可用时长 <input type="number" min="0" value="${esc(s.total_min)}" data-date="${esc(d.date)}" class="avail"></label>分钟 <label><input type="checkbox" data-date="${esc(d.date)}" class="skip"> 跳过改休息</label></div>` : '';
    const wd = d.weekday ? ` ${esc(d.weekday)}` : '';
    const teamBadge = d.external ? `<span class="badge proj fx-team">队训</span>` : '';
    const teamNote = d.external ? `<div class="rationale">${esc(shortTeamName(d.external_name||d.focus||''))}</div>` : '';
    const raceDayTxt = (isRace && d.race_day_total && d.race_day_total > 1) ? `（多日赛 第 ${d.race_day_index||1}/${d.race_day_total} 个比赛日）` : '';
    const raceNote = isRace ? `<div class="rationale"><b>比赛${raceDayTxt}：</b>${esc(d.race_event||'')}${d.race_location?` · ${esc(d.race_location)}`:''}</div>` : '';
    const reason = cleanReason(d.rationale);
    const reasonLine = reason ? `<div class="rationale">理由：${esc(reason)}</div>` : '';
    const projKey = planKeyOf(d, focusText, isRace, isRest);
    return `<div class="day ${isRest?'rest':''}">
      <h3><span>${esc(d.date)}${wd} · Day ${esc(d.day)}</span><span class="badge-set"><span class="badge track ${bcls}">${esc(track)}</span><span class="badge proj fx-${projKey}">${esc(focusText)}</span>${teamBadge}</span></h3>
      ${sess}${str}
      ${raceNote}
      ${teamNote}
      ${reasonLine}
      ${ctrl}
    </div>`;
  }).join('');
}

// ---------- 周总结卡片（第 8 格） ----------
const reviewDrafts = {};
const reviewTimers = {};
function weekKey(days, prefix){
  const ds = (days||[]).map(d=>d.date).filter(Boolean).sort();
  const base = ds.length ? new Date(ds[0]+'T00:00:00') : new Date();
  const offset = (base.getDay()+6)%7;
  base.setDate(base.getDate()-offset);
  const s = `${base.getFullYear()}-${String(base.getMonth()+1).padStart(2,'0')}-${String(base.getDate()).padStart(2,'0')}`;
  return prefix + ':' + s;
}
function isQualityDay(d){
  const s = d && d.session;
  if(!s) return false;
  return (s.segments||[]).some(g => (parseInt(g.reps||0)>1) || ['interval','strides','threshold','vo2','tempo','hill','fartlek'].includes(g.phase));
}
function briefPlan(days){
  const active = (days||[]).filter(d=>d.session || (d.strength&&d.strength.length));
  if(!active.length) return '本周全休';
  const parts = active.map(d=>{
    const date = (d.date||'').slice(5).replace('-','/');
    let title = d.session ? (d.session.title||d.focus||'训练') : '力量';
    title = String(title).replace(/[（(].*$/,'').trim().slice(0,16);
    return `${date} ${title}`;
  });
  return `${active.length} 个训练日：${parts.join('、')}｜其余休息`;
}
function weekSummaryHtml(plan, days, key){
  const list = days||[];
  const train = list.filter(d=>d.session || (d.strength&&d.strength.length));
  const mins = train.reduce((n,d)=>n+(parseInt((d.session&&d.session.total_min)||0)||0),0);
  const quality = list.filter(isQualityDay).length;
  const road = list.filter(d=>d.track==='路跑').length, trail = list.filter(d=>d.track==='越野').length;
  const bits = [];
  bits.push(`<b>本周要点</b>：${esc(briefPlan(days))}`);
  if(plan.goal) bits.push(`<b>目标</b>：${esc(plan.goal)}${plan.goal_date?`（${esc(plan.goal_date)}）`:''}${plan.total_weeks?` · 共 ${esc(plan.total_weeks)} 周`:''}`);
  if(plan.pace_basis) bits.push(`<b>配速基准</b>：easy ${esc(plan.pace_basis.easy||'—')} · tempo ${esc(plan.pace_basis.tempo||'—')}`);
  if(!bits.length) bits.push('（本周计划暂无说明）');
  return `<div class="day week-summary">
    <h3><span>周总结</span><span class="badge focus">${esc((list[0]&&list[0].date)||'')} 起</span></h3>
    <div class="ws-stats"><span class="badge road">训练 ${train.length} 天</span><span class="badge focus">合计 ${mins} 分钟</span><span class="badge trail">质量课 ${quality} 次</span><span class="badge rest">路跑 ${road} · 越野 ${trail}</span></div>
    <div class="ws-body">${bits.join('<br>')}</div>
    <div class="ws-list" id="wsl_${esc(key).replace(/[^a-zA-Z0-9:_-]/g,'_')}"></div>
    <div class="ws-new">
      <label class="ws-date-label">日期 <input type="date" class="ws-date" value="${localISO(new Date())}"></label>
      <textarea id="ws_${esc(key).replace(/[^a-zA-Z0-9:_-]/g,'_')}" placeholder="评价本周训练或本次训练：哪里顺、哪里累、疼痛/疲劳、下次要调整什么…"></textarea>
    </div>
    <div class="ws-foot"><span class="ws-state">填写后自动保存</span><button class="ghost mini ws-save">保存评价</button></div>
  </div>`;
}
function fmtReviewDate(d){
  const s = String(d||'');
  const m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if(!m) return s;
  // 非今年时带上年份，跨年回看不会分不清是哪一年
  return m[1] === String(new Date().getFullYear()) ? `${m[2]}/${m[3]}` : `${m[1]}/${m[2]}/${m[3]}`;
}
function renderReviewList(box, items, key){
  const list = box.querySelector('.ws-list');
  if(!list) return;
  if(!items || !items.length){ list.innerHTML = ''; return; }
  list.innerHTML = '<div class="ws-list-title">已保存评价</div>' + items.map((it,i)=>{
    const date = fmtReviewDate(it.date);
    const editing = reviewDrafts['edit:'+key] === i;
    if(editing){
      return `<div class="ws-item ws-edit"><input type="date" class="we-date" value="${esc(it.date||'')}"><input type="text" class="we-text" value="${esc(it.text||'')}"><button class="mini we-ok">保存</button><button class="mini ghost we-cancel">取消</button></div>`;
    }
    return `<div class="ws-item"><span class="ws-item-date">${esc(date)}：</span><span class="ws-item-text">${esc(it.text||'')}</span><span class="ws-item-ops"><button class="mini ghost we-edit" data-i="${i}">改</button><button class="mini ghost we-del" data-i="${i}">删</button></span></div>`;
  }).join('');
}
async function loadReview(hostSel, key){
  const box = $(hostSel+' .week-summary');
  if(!box) return;
  const r = await api('/api/review?key='+encodeURIComponent(key));
  renderReviewList(box, r.items||[], key);
}
function bindReview(hostSel, key){
  const box = $(hostSel+' .week-summary');
  if(!box) return;
  const ta = box.querySelector('textarea'), dateEl = box.querySelector('.ws-date');
  const st = box.querySelector('.ws-state'), btn = box.querySelector('.ws-save');
  const add = async () => {
    const text = ta.value.trim();
    if(!text){ st.textContent = '请先填写评价内容'; return; }
    const date = dateEl ? dateEl.value : '';
    const r = await api('/api/review', {method:'POST', body:JSON.stringify({key, action:'add', text, date})});
    if(r.ok){ ta.value=''; st.textContent = '已保存 '+r.updated_at.slice(0,16).replace('T',' '); renderReviewList(box, r.items||[], key); }
    else st.textContent = '保存失败，请重试';
  };
  btn.onclick = () => { clearTimeout(reviewTimers[key]); add(); };
  ta.oninput = () => { reviewDrafts[key] = ta.value; };
  // 列表内：删除 / 编辑 / 保存编辑 / 取消
  box.querySelector('.ws-list').onclick = async (e) => {
    const t = e.target;
    if(t.classList.contains('we-del')){
      const i = parseInt(t.dataset.i);
      const r = await api('/api/review', {method:'POST', body:JSON.stringify({key, action:'delete', index:i})});
      if(r.ok) renderReviewList(box, r.items||[], key);
    } else if(t.classList.contains('we-edit')){
      reviewDrafts['edit:'+key] = parseInt(t.dataset.i);
      const r = await api('/api/review?key='+encodeURIComponent(key));
      renderReviewList(box, r.items||[], key);
    } else if(t.classList.contains('we-cancel')){
      delete reviewDrafts['edit:'+key];
      const r = await api('/api/review?key='+encodeURIComponent(key));
      renderReviewList(box, r.items||[], key);
    } else if(t.classList.contains('we-ok')){
      const row = t.closest('.ws-edit');
      const i = reviewDrafts['edit:'+key];
      const date = row.querySelector('.we-date').value;
      const text = row.querySelector('.we-text').value.trim();
      const r = await api('/api/review', {method:'POST', body:JSON.stringify({key, action:'update', index:i, text, date})});
      delete reviewDrafts['edit:'+key];
      if(r.ok) renderReviewList(box, r.items||[], key);
    }
  };
}
function mountDays(hostSel, plan, prefix, editable){
  const days = plan.days||[];
  const key = weekKey(days, prefix);
  $(hostSel).innerHTML = renderDays(days, {editable}) + weekSummaryHtml(plan, days, key);
  bindReview(hostSel, key);
  loadReview(hostSel, key);
}

function isoWeekInfo(dateStr){
  // 返回 {year, week}，按 ISO 周（周一为一周起点）
  const m = String(dateStr||'').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if(!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2]-1, +m[3]));
  const wd = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - wd); // 移到该周周四
  const y0 = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((d - y0) / 86400000) + 1) / 7);
  return {year: d.getUTCFullYear(), week};
}
function fmtWds(arr){
  const cn=['周一','周二','周三','周四','周五','周六','周日'];
  return (arr||[]).map(w=>cn[Number(w)]).filter(Boolean).join('、');
}
let planWeekSaved = null;   // 当前计划所在周在后台已保存的档案 {week_key, saved_at} 或 null
function fmtDateTime(iso){ return String(iso||'').slice(0,16).replace('T',' '); }
function weekText(wi){
  if(!wi) return '—';
  return `${wi.week_year} 年第 ${wi.week_no} 周（${wi.week_start} ~ ${wi.week_end}）`;
}
function weekMetaOfPlan(plan){
  if(!plan) return null;
  const dates = (plan.days||[]).map(d=>d && d.date).filter(Boolean).sort();
  if(!dates.length) return null;
  const a = dates[0], b = dates[dates.length-1];
  const wi = isoWeekInfo(a);
  const start = mondayOfISO(a);
  return {
    week_key: plan.week_key || (wi ? `${wi.year}-W${String(wi.week).padStart(2,'0')}` : ''),
    week_year: plan.week_year || (wi ? wi.year : ''),
    week_no: plan.week_no || (wi ? wi.week : ''),
    week_start: plan.week_start || start,
    week_end: plan.week_end || addDaysISO(start, 6),
    first: a, last: b
  };
}
function planMetaHtml(plan){
  const def = '<span class="pm-label">默认计划</span>：每周 4 天、无跳过、无固定活动。';
  if(!plan) return def;
  const dpw = plan.days_per_week || 4;
  const wr = plan.weekday_rules || {};
  const skip = fmtWds(wr.skip||[]);
  // 固定活动：按分组列出星期
  const fixedGroups = (wr.fixed||[]).map(g=>Array.isArray(g)?{group:'outer',name:'队伍训练',weekdays:g}:g);
  const fixedBits = fixedGroups.map(g=>{
    const wds = fmtWds(g.weekdays||[]);
    // 去掉括号说明，并去掉"队伍"前缀：队伍内训 → 内训、队伍外训 → 外训
    const nm = (g.name||'').replace(/（.*?）/g,'').trim().replace(/^队伍/,'');
    return wds ? `${nm} ${wds}` : '';
  }).filter(Boolean);
  const fixed = fixedBits.join('、');
  // 周标识统一用「周年 + ISO 周次 + 周一/周日日期」（跨年周次不混淆）
  const wm = weekMetaOfPlan(plan);
  const yw = wm ? weekText(wm) : '—';
  const skipTxt = skip ? `跳过${skip}` : '无跳过';
  const fixedTxt = fixed || '无';
  let savedTxt;
  if(plan.saved_at) savedTxt = `已保存于 ${fmtDateTime(plan.saved_at)}`;
  else if(planWeekSaved && wm && planWeekSaved.week_key === wm.week_key)
    savedTxt = `已保存版本 ${fmtDateTime(planWeekSaved.saved_at)}（当前计划已更新，尚未保存）`;
  else savedTxt = '尚未保存';
  const loadedTxt = plan.loaded_from
    ? `<br><span class="pm-label">计划来源</span>：加载自 ${esc(weekText(plan.loaded_from))}${plan.loaded_at?`（加载于 ${esc(fmtDateTime(plan.loaded_at))}）`:''}，课表已对齐到本周。`
    : '';
  return def + `<br><span class="pm-label">现有计划</span>：每周 ${dpw} 天，${esc(skipTxt)}，固定活动（${esc(fixedTxt)}），${esc(yw)}。`
    + `<br><span class="pm-label">本周留档</span>：${esc(savedTxt)}。` + loadedTxt;
}

function renderRegular(plan){
  if(!plan){ $('#days').innerHTML='<p class="hint">尚无计划，点"生成本周计划"。</p>'; $('#cycle').innerHTML=''; return; }
  $('#planmeta').innerHTML = planMetaHtml(plan);
  if(plan.days_per_week && $('#dpw')) $('#dpw').value = plan.days_per_week;
  const wr = plan.weekday_rules || {};
  document.querySelectorAll('.wd-skip').forEach(cb=>{ cb.checked = (wr.skip||[]).map(Number).includes(Number(cb.value)); });
  // 兼容旧数据结构：fixed 可能是分组数组或纯数字数组；统一摊平成一组星期
  const fixedDays = [];
  (wr.fixed||[]).forEach(g=>{
    const wds = Array.isArray(g) ? g : (g && g.weekdays) || [];
    wds.forEach(w=>{ const n=Number(w); if(!fixedDays.includes(n)) fixedDays.push(n); });
  });
  document.querySelectorAll('.wd-fixed').forEach(cb=>{ cb.checked = fixedDays.includes(Number(cb.value)); });
  if($('#adjustNote')) $('#adjustNote').value = plan.adjust_note || '';
  // pace_basis.easy/tempo 已自带 /km，前端不再重复拼 /km
  const paceLine = plan.pace_basis
    ? ` <span class="hint" style="margin-left:8px">（配速基准：easy ${esc(plan.pace_basis.easy||'—')} · tempo ${esc(plan.pace_basis.tempo||'—')}）</span>` : '';
  $('#cycle').innerHTML = `<div class="cycle"><b>本周思路</b>${paceLine}<br>${esc(plan.cycle_summary||'—')}</div>`;
  mountDays('#days', plan, 'regular', true);
}

// ---------- 常规训练 ----------
let planVer = null;
let regularPlan = null;
async function loadRegular(){
  const r = await api('/api/plan');
  planVer = r.version ?? null;
  regularPlan = r.plan || null;
  planWeekSaved = r.week_saved || null;
  renderRegular(r.plan);
  setPlanWeekFromPlan(r.plan);
  renderRegularCalendar();
  loadRaces();
}
// ---------- 生成第 N 周：第 N 周取自然周（ISO 周次），与页面月历「年 第 N 周」一致 ----------
function isoYearNow(){ const wi = isoWeekInfo(localISO(new Date())); return wi ? wi.year : new Date().getFullYear(); }
function isoWeeksInYear(y){ const wi = isoWeekInfo(`${y}-12-28`); return wi ? wi.week : 52; }
function isoWeekMonday(y, n){
  // ISO 第 1 周是含 1 月 4 日的那一周，其周一 = 1 月 4 日回退到周一
  const jan4 = new Date(Date.UTC(y, 0, 4));
  const wd = jan4.getUTCDay() || 7;
  const w1 = new Date(jan4.getTime() - (wd - 1) * 86400000);
  return new Date(w1.getTime() + (n - 1) * 7 * 86400000).toISOString().slice(0, 10);
}
let planPickMonday = null;   // 「第 N 周」输入框当前指向的周一（月历里用虚线框标出）
// 可选 ISO 周年：上一年（补录）到后三年（提前排课），并并入当前选中/计划所在年，保证跨年周可选
function planYearList(){
  const y0 = isoYearNow();
  const set = new Set([y0 - 1, y0, y0 + 1, y0 + 2, y0 + 3]);
  const yEl = $('#planYear');
  const cur = yEl ? parseInt(yEl.value, 10) : NaN;
  if(Number.isFinite(cur)) set.add(cur);
  const wm = regularPlan ? weekMetaOfPlan(regularPlan) : null;
  const py = wm ? Number(wm.week_year) : NaN;
  if(Number.isFinite(py) && py > 0) set.add(py);
  return [...set].sort((a, b) => a - b);
}
function fillPlanYearOptions(keep){
  const el = $('#planYear'); if(!el) return;
  const years = planYearList();
  const cur = parseInt(keep != null ? keep : el.value, 10);
  el.innerHTML = years.map(y => `<option value="${y}">${y}</option>`).join('');
  el.value = String(years.includes(cur) ? cur : isoYearNow());
}
function planWeekSel(){
  const el = $('#planWeek'); if(!el) return null;
  const yEl = $('#planYear');
  let y = yEl ? parseInt(yEl.value, 10) : NaN;
  if(!Number.isFinite(y)) y = isoYearNow();
  const max = isoWeeksInYear(y);
  let n = parseInt(el.value, 10);
  if(!Number.isFinite(n)){ const cw = isoWeekInfo(localISO(new Date())); n = (cw && cw.year === y) ? cw.week : 1; }
  n = Math.max(1, Math.min(max, n));
  const monday = isoWeekMonday(y, n);
  const wi = isoWeekInfo(monday);
  return { year: wi ? wi.year : y, week: wi ? wi.week : n, monday, end: addDaysISO(monday, 6) };
}
function syncPlanWeekUI(opts){
  opts = opts || {};
  const el = $('#planWeek'); if(!el) return;
  const yEl = $('#planYear');
  if(yEl){
    const y0 = parseInt(yEl.value, 10);
    if(!Number.isFinite(y0)){
      // 首次渲染：优先采用当前计划所在年，否则当前 ISO 年
      const wm0 = regularPlan ? weekMetaOfPlan(regularPlan) : null;
      const py0 = wm0 ? Number(wm0.week_year) : NaN;
      fillPlanYearOptions(Number.isFinite(py0) && py0 > 0 ? py0 : isoYearNow());
    } else {
      fillPlanYearOptions(y0);
    }
  }
  const selYear = yEl ? (parseInt(yEl.value, 10) || isoYearNow()) : isoYearNow();
  el.max = String(isoWeeksInYear(selYear));
  const sel = planWeekSel(); if(!sel) return;
  if(String(el.value) !== String(sel.week)) el.value = sel.week;
  planPickMonday = sel.monday;
  const today = localISO(new Date());
  const curWi = isoWeekInfo(today);
  const isCur = !!(curWi && sel.year === curWi.year && sel.week === curWi.week);
  const hint = $('#planWeekHint');
  if(hint){
    const tag = isCur ? '本周' : (sel.end < today ? '过去周' : '未来周');
    hint.textContent = `= ${sel.year} 年第 ${sel.week} 周（${sel.monday} ~ ${sel.end}）· ${tag}`;
  }
  const genBtn = $('#gen');
  if(genBtn) genBtn.textContent = isCur ? '生成本周计划'
    : (curWi && sel.year !== curWi.year ? `生成 ${sel.year} 年第 ${sel.week} 周计划` : `生成第 ${sel.week} 周计划`);
  const lb = $('#dpwLabelTxt'); if(lb) lb.textContent = isCur ? '本周' : '该周';
  if(opts.jumpCal){
    const d = parseISO(sel.monday);
    rcalY = d.getFullYear(); rcalM = d.getMonth() + 1;
  }
  renderRegularCalendar();
}
function setPlanWeekFromPlan(plan){
  const el = $('#planWeek'); if(!el) return;
  const wm = weekMetaOfPlan(plan);
  let y = isoYearNow(), n = null;
  if(wm && Number(wm.week_year) >= 1 && Number(wm.week_no) >= 1 && Number(wm.week_no) <= isoWeeksInYear(Number(wm.week_year))){
    y = Number(wm.week_year); n = Number(wm.week_no);
  }
  if(n == null){ const cw = isoWeekInfo(localISO(new Date())); y = isoYearNow(); n = cw && cw.year === y ? cw.week : 1; }
  fillPlanYearOptions(y);
  const yEl = $('#planYear'); if(yEl) yEl.value = String(y);
  el.value = String(n);
  syncPlanWeekUI({});
}
function collectPlanInput(includeDayChanges=true){
  const changes = [];
  if(includeDayChanges){
    document.querySelectorAll('.avail').forEach(inp=>{
      changes.push({date: inp.dataset.date, available_min: parseInt(inp.value)||0});
    });
    document.querySelectorAll('.skip:checked').forEach(cb=>{
      const ch = changes.find(x=>x.date===cb.dataset.date);
      if(ch) ch.skip=true; else changes.push({date:cb.dataset.date, skip:true});
    });
  }
  const skip_weekdays = [...document.querySelectorAll('.wd-skip:checked')].map(x=>Number(x.value));
  const fixed_weekdays = [...document.querySelectorAll('.wd-fixed:checked')].map(x=>Number(x.value));
  const wsel = planWeekSel();
  return {
    days_per_week: parseInt($('#dpw').value)||4,
    start_date: wsel ? wsel.monday : undefined,
    note: $('#adjustNote').value,
    skip_weekdays, fixed_weekdays, changes
  };
}
$('#gen').onclick = async () => {
  const payload = collectPlanInput();
  const sel = planWeekSel();
  const today = localISO(new Date());
  const curWi = isoWeekInfo(today);
  const isCur = !!(sel && curWi && sel.year === curWi.year && sel.week === curWi.week);
  const label = isCur ? '本周'
    : (sel && curWi && sel.year !== curWi.year ? ` ${sel.year} 年第 ${sel.week} 周` : `第 ${sel ? sel.week : ''} 周`);
  if(sel && sel.end < today){
    if(!confirm(`第 ${sel.week} 周（${sel.monday} ~ ${sel.end}）已经过去：生成后只有今天及以后的日子可排训练（已过日期自动跳过），可训练天数需落在剩余日期内。仍要生成？`)) return;
  }
  msg(`生成中：将按左侧全部设置生成${label}计划${sel ? `（${sel.monday} ~ ${sel.end}）` : ''}，调用 LLM 约需 1-2 分钟…`, true, true);
  $('#gen').disabled = true;
  try{
    const r = await api('/api/plan/generate', {method:'POST', body:JSON.stringify(payload)});
    if(r.ok){ await loadRegular(); msg(`${label}计划已按左侧设置生成${sel ? `（${sel.monday} ~ ${sel.end}）` : ''}`); }
    else msg('生成失败：'+r.error, false);
  }catch(e){ msg('请求失败：'+e, false); }
  finally{ $('#gen').disabled=false; }
};
if($('#planWeek')){
  $('#planWeek').addEventListener('input', ()=> syncPlanWeekUI({}));
  $('#planWeek').addEventListener('change', ()=> syncPlanWeekUI({jumpCal:true}));
}
if($('#planYear')){
  $('#planYear').addEventListener('change', ()=> syncPlanWeekUI({jumpCal:true}));
}
// ---------- 保存本周计划（写入周档案，供历史计划/回到计划按周调阅） ----------
$('#saveWeek').onclick = async () => {
  if(!regularPlan || !(regularPlan.days||[]).length){ msg('尚无本周计划，无法保存', false); return; }
  const wm = weekMetaOfPlan(regularPlan);
  if(planWeekSaved && wm && planWeekSaved.week_key === wm.week_key){
    if(!confirm(`${weekText(wm)} 计划已于 ${fmtDateTime(planWeekSaved.saved_at)} 保存过，是否用当前计划覆盖？`)) return;
  }
  $('#saveWeek').disabled = true;
  try{
    const r = await api('/api/plan/save', {method:'POST', body:'{}'});
    if(r.ok){
      planWeekSaved = {week_key: r.week_key, saved_at: r.saved_at};
      regularPlan = r.plan || regularPlan;
      $('#planmeta').innerHTML = planMetaHtml(regularPlan);
      msg(`已保存 ${r.week_year} 年第 ${r.week_no} 周计划（${r.week_start} ~ ${r.week_end}），可在「历史计划」或「回到计划」中按周调阅`);
    } else msg('保存失败：'+r.error, false);
  }catch(e){ msg('保存失败：'+e, false); }
  finally{ $('#saveWeek').disabled = false; }
};

// ---------- 回到计划：弹窗选择「加载默认计划」或「加载第 N 周计划」 ----------
function closePlanModal(){
  const mask = $('#planModal'); if(!mask) return;
  mask.classList.remove('open'); mask.setAttribute('aria-hidden','true');
}
function openPlanModal(){
  const mask = $('#planModal'); if(!mask) return;
  mask.classList.add('open'); mask.setAttribute('aria-hidden','false');
  $('#planModalBody').innerHTML = '<div class="hint">正在读取后台已保存的周计划…</div>';
  api('/api/plan/weeks').then(w=>{
    if(!w || w.error){ $('#planModalBody').innerHTML = '<div class="hint">读取失败：'+esc((w&&w.error)||'未知错误')+'</div>'; return; }
    renderPlanModal(w);
  }).catch(e=>{ $('#planModalBody').innerHTML = '<div class="hint">读取失败：'+esc(e)+'</div>'; });
}
function renderPlanModal(w){
  const curPlan = w.current_plan_week || null;
  const curWeek = w.current_week || null;
  const weeks = w.weeks || [];
  const defHtml = `<div class="plan-opt default">
    <div class="po-main">
      <div class="po-title">加载默认计划</div>
      <div class="po-sub">每周 4 天训练、无跳过、无固定活动；按当前数据重新生成，耗时约 1–2 分钟。</div>
    </div>
    <button class="ghost" id="pmLoadDefault">加载默认计划</button>
  </div>`;
  const weekHtml = weeks.length ? weeks.map(it=>{
    const sum = it.summary || {};
    const items = (sum.items||[]).filter(x=>x.train).map(x=>`${x.weekday||''} ${x.title||x.focus||'训练'}`).join(' · ');
    const isCurPlan = curPlan && it.week_key === curPlan.week_key;
    const isCurWeek = curWeek && it.week_key === curWeek.week_key;
    const tags = (isCurPlan ? ' <span class="rc-tag" style="background:var(--tint-brand);color:var(--brand)">当前计划所在周</span>' : '')
               + (isCurWeek && !isCurPlan ? ' <span class="rc-tag" style="background:var(--tint-info);color:var(--info)">本周</span>' : '');
    return `<div class="plan-opt">
      <div class="po-main">
        <div class="po-title">加载第 ${esc(it.week_no)} 周计划（${esc(it.week_year)} 年）${tags}</div>
        <div class="po-sub">${esc(it.week_start)} ~ ${esc(it.week_end)} · 保存于 ${esc(fmtDateTime(it.saved_at))} · 每周 ${esc(sum.days_per_week||'—')} 天</div>
        <div class="po-days">${esc(items || '（该周无训练安排）')}</div>
      </div>
      <button class="ghost" data-load-week="${esc(it.week_key)}">加载</button>
    </div>`;
  }).join('') : '<div class="hint">后台还没有保存的周计划：每周结束时在常规训练页点「保存本周计划」，即可在这里按周加载，也供「历史计划」按周调阅。</div>';
  const body = $('#planModalBody');
  body.innerHTML = defHtml
    + `<div class="hint" style="margin-top:4px">已保存的周计划（按周倒序；周次为 ISO 周，括号内为周年，跨年不混淆）</div>`
    + weekHtml
    + `<div class="hint">「加载第 N 周计划」会把该周课表按星期结构对齐到本周（${esc(curWeek ? weekText(curWeek) : '本周')}，周一～周日），今天之前的日子自动标为已过；原周留档不会被修改。</div>`;
  $('#pmLoadDefault').onclick = async () => {
    if(!confirm('加载默认计划：每周 4 天训练、无跳过、无固定活动；将按当前数据重新生成并替换当前计划，确定？')) return;
    const btn = $('#pmLoadDefault');
    btn.disabled = true; btn.textContent = '生成中…';
    msg('正在生成默认计划，约需 1-2 分钟…', true, true);
    try{
      const r = await api('/api/plan/load', {method:'POST', body:JSON.stringify({week_key:'default'})});
      if(r.ok){ closePlanModal(); await loadRegular(); msg('已加载默认计划（每周 4 天、无跳过/无固定活动）'); }
      else { btn.disabled = false; btn.textContent = '加载默认计划'; msg('生成失败：'+(r.error||''), false); }
    }catch(e){ btn.disabled = false; btn.textContent = '加载默认计划'; msg('请求失败：'+e, false); }
  };
  body.querySelectorAll('[data-load-week]').forEach(btn=>{
    btn.onclick = async () => {
      const key = btn.dataset.loadWeek;
      const it = weeks.find(x=>x.week_key === key);
      const title = it ? `${it.week_year} 年第 ${it.week_no} 周（${it.week_start} ~ ${it.week_end}）` : key;
      const target = curWeek ? weekText(curWeek) : '本周';
      if(!confirm(`加载 ${title} 的计划，会替换当前计划并把它对齐到 ${target}，确定？`)) return;
      btn.disabled = true; btn.textContent = '加载中…';
      try{
        const r = await api('/api/plan/load', {method:'POST', body:JSON.stringify({week_key:key})});
        if(r.ok){
          closePlanModal(); await loadRegular();
          msg(`已加载 ${title} 计划，并已对齐到 ${r.week ? weekText(r.week) : target}`);
        } else { btn.disabled = false; btn.textContent = '加载'; msg('加载失败：'+(r.error||''), false); }
      }catch(e){ btn.disabled = false; btn.textContent = '加载'; msg('加载失败：'+e, false); }
    };
  });
}
$('#backToPlan').onclick = openPlanModal;
$('#planModalClose').onclick = closePlanModal;
$('#planModal').onclick = (e)=>{ if(e.target === $('#planModal')) closePlanModal(); };
document.addEventListener('keydown', (e)=>{ if(e.key === 'Escape' && $('#planModal').classList.contains('open')) closePlanModal(); });
