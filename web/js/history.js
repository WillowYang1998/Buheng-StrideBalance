'use strict';
// ---------- 比赛日历（常规训练顶部） + 历史计划 ----------
let raceCache = null;            // null=未加载；[]=无比赛
let raceEditId = null;           // 非空=正在修改该 id 的比赛
let rcalY = null, rcalM = null;
let histData = null;

function parseISO(s){ const [y,m,d]=String(s).slice(0,10).split('-').map(Number); return new Date(y, m-1, d); }
function daysBetweenISO(a, b){ return Math.round((parseISO(b) - parseISO(a)) / 86400000); }
function mondayOfISO(iso){ const d = parseISO(iso); const off = (d.getDay()+6)%7; d.setDate(d.getDate()-off); return localISO(d); }
function fmtMD(iso){ const m = String(iso||'').match(/^\d{4}-(\d{2})-(\d{2})/); return m ? `${m[1]}/${m[2]}` : String(iso||''); }

function buildMonthWeeks(year, month){
  const first = new Date(year, month-1, 1);
  const lead = (first.getDay()+6)%7;
  const gridStart = new Date(year, month-1, 1-lead);
  const daysInMonth = new Date(year, month, 0).getDate();
  const lastWd = (new Date(year, month-1, daysInMonth).getDay()+6)%7;
  const gridEnd = new Date(year, month-1, daysInMonth + (6-lastWd));
  const weeks = [];
  let cur = gridStart;
  while(cur <= gridEnd){
    const days = [];
    for(let i=0;i<7;i++){
      const dd = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate()+i);
      days.push({date: localISO(dd), day: dd.getDate(), in_month: dd.getMonth() === month-1});
    }
    const wi = isoWeekInfo(localISO(cur));
    weeks.push({monday: localISO(cur), week: wi.week, week_year: wi.year, days});
    cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate()+7);
  }
  return weeks;
}
// 周次按钮：上排周年、下排第 N 周，任何月历里都能一眼分清「26 年第 52 周」与别的年份
function weekBtnHtml(w){
  return `<button class="hcal-week" data-week="${w.monday}"><span class="hw-y">${w.week_year}年</span><span class="hw-n">第${w.week}周</span></button>`;
}
function raceEndOf(r){ return String((r && (r.end_date || r.date)) || '').slice(0,10); }
function raceSpanISO(r){
  const s = r && r.date ? String(r.date).slice(0,10) : '';
  if(!s) return [];
  let e = raceEndOf(r);
  if(!e || e < s) e = s;
  const out = [];
  let cur = s, guard = 0;
  while(cur <= e && guard < 90){ out.push(cur); const d = parseISO(cur); d.setDate(d.getDate()+1); cur = localISO(d); guard++; }
  return out;
}
function raceRangeLabel(r){
  const s = String((r&&r.date)||'').slice(0,10), e = raceEndOf(r);
  return (e && e !== s) ? `${s} ～ ${e}` : s;
}
function raceScheduleMap(r){
  // 返回 {iso: subs数组|null}，仅包含真正的比赛日；兼容旧记录（无 schedule 的多日赛按区间每天）
  const ds = raceSpanISO(r);
  if(!ds.length) return {};
  if(ds.length === 1){
    const sch0 = Array.isArray(r && r.schedule) ? r.schedule : [];
    const it0 = sch0.find(x=> x && String(x.date||'').slice(0,10) === ds[0]);
    const s0 = it0 ? normSubs(it0.subs||[]) : [];
    const one = {}; one[ds[0]] = s0.length ? s0 : null; return one;
  }
  const sch = Array.isArray(r && r.schedule) ? r.schedule : [];
  if(sch.length){
    const out = {};
    sch.forEach(it=>{
      if(!it || !it.date) return;
      const iso = String(it.date).slice(0,10);
      if(ds.indexOf(iso) < 0) return;
      const subs = normSubs(it.subs||[]);
      if(subs.length) out[iso] = subs;
    });
    if(Object.keys(out).length) return out;
  }
  const out = {};
  ds.forEach(iso=>{ out[iso] = null; });
  return out;
}
function raceEventSummary(r){
  // 展示用项目汇总：有逐日赛程时按日期顺序列出二级项目（同项多场写「短距离×2」），否则用 event
  const ev = String((r && r.event) || '').trim();
  if(!ev) return '—';
  if(!ev.startsWith('定向越野')) return ev;
  const map = raceScheduleMap(r);
  const active = Object.keys(map).sort();
  const order = [], total = {};
  active.forEach(iso=>{
    (map[iso] || []).forEach(x=>{
      if(!order.includes(x)) order.push(x);
      total[x] = (total[x]||0) + 1;
    });
  });
  if(!order.length) return ev;
  return '定向越野，' + order.map(x=> total[x] > 1 ? `${x}×${total[x]}` : x).join('、');
}
function raceDayEventText(r, subs){
  if(subs && subs.length) return '定向越野，' + fmtSubs(subs);
  return (r && r.event) || '比赛';
}
function raceByDate(){
  const m = {};
  (raceCache||[]).forEach(r=>{
    const map = raceScheduleMap(r);
    const active = Object.keys(map).sort();
    active.forEach((iso,i)=>{ m[iso] = {race:r, idx:i+1, total:active.length, subs:map[iso], span:[r.date, raceEndOf(r)]}; });
  });
  return m;
}
function renderRegularCalendar(){
  const host = $('#rcalGrid'); if(!host) return;
  if(!rcalY || !rcalM){ const d = new Date(); rcalY = d.getFullYear(); rcalM = d.getMonth()+1; }
  $('#rcalTitle').textContent = `${rcalY} 年 ${rcalM} 月`;
  $('#rcalHead').innerHTML = ['周','周一','周二','周三','周四','周五','周六','周日'].map(h=>`<div>${h}</div>`).join('');
  const weeks = buildMonthWeeks(rcalY, rcalM);
  const days = (regularPlan && regularPlan.days) || [];
  const planWeek = days.length ? mondayOfISO(days[0].date) : null;
  const rmap = raceByDate();
  const today = localISO(new Date());
  host.innerHTML = weeks.map(w=>{
    const cells = w.days.map(d=>{
      const hit = rmap[d.date];
      const race = hit ? hit.race : null;
      const cls = ['hcal-day'];
      if(!d.in_month) cls.push('out');
      if(d.date === today) cls.push('today');
      if(race) cls.push('raceday');
      let tip = d.date;
      if(race) tip += ` · 比赛：${raceDayEventText(race, hit.subs)}${race.location?' · '+race.location:''}${hit.total>1?` · 多日赛第 ${hit.idx}/${hit.total} 个比赛日`:''}`;
      return `<div class="${cls.join(' ')}" data-week="${w.monday}" title="${esc(tip)}"><span>${d.day}</span>${race?'<span class="hbar race"></span>':''}</div>`;
    }).join('');
    return `<div class="hcal-row${planWeek===w.monday?' planweek':''}${planPickMonday===w.monday?' pickweek':''}">${weekBtnHtml(w)}${cells}</div>`;
  }).join('');
}
function renderUpcomingRaces(){
  const host = $('#raceUpcoming'); if(!host) return;
  if(raceCache === null){ host.innerHTML = '<div class="hint">加载中…</div>'; return; }
  const today = localISO(new Date());
  const up = (raceCache||[]).filter(r=>raceEndOf(r) >= today).sort((a,b)=> a.date.localeCompare(b.date));
  if(!up.length){ host.innerHTML = '<div class="hint">暂无未来比赛。</div>'; return; }
  const WD = ['周日','周一','周二','周三','周四','周五','周六'];
  host.innerHTML = up.map(r=>{
    const end = raceEndOf(r) || r.date;
    const spanN = Math.max(1, daysBetweenISO(r.date, end) + 1);
    const map = raceScheduleMap(r);
    const active = Object.keys(map).sort();
    const n = active.length || 1;
    const multi = spanN > 1;
    let cd;
    if(today < r.date){
      cd = `倒数 ${daysBetweenISO(today, r.date)} 天`;
    } else if(multi){
      if(map[today]){
        const i = active.indexOf(today) + 1;
        cd = `进行中 · 第 ${i}/${n} 个比赛日` + (today === r.date ? '（今天开赛）' : '');
      } else {
        cd = '赛程期间 · 今日无比赛';
      }
    } else {
      cd = '今天 · 倒数 0 天';
    }
    const dayLines = [];
    if(multi){
      active.forEach(iso=>{
        const subs = map[iso];
        const wd = WD[parseISO(iso).getDay()];
        dayLines.push(`<div class="rc-day"><b>${fmtMD(iso)} ${wd}</b>${esc(subs && subs.length ? fmtSubs(subs) : (r.event||'比赛'))}</div>`);
      });
      if(active.length < spanN) dayLines.push(`<div class="rc-day muted">其余日期无比赛（照常排课）</div>`);
    }
    return `<div class="race-card">
      <div class="rc-top">
        <div class="rc-cd">${cd}</div>
        <span class="rc-ops"><button class="mini ghost" data-race-edit="${esc(r.id)}">改</button><button class="mini ghost" data-race-del="${esc(r.id)}">删</button></span>
      </div>
      <div class="rc-main"><b>${esc(raceRangeLabel(r))}</b>${multi?` <span class="rc-tag">多日赛 ${n} 天</span>`:''} · ${esc(r.location||'—')} · ${esc(raceEventSummary(r))}</div>
      ${dayLines.length?`<div class="rc-days">${dayLines.join('')}</div>`:''}
    </div>`;
  }).join('');
  bindRaceOps(host);
}
function refreshRaceViews(){
  renderUpcomingRaces(); renderRegularCalendar();
  if(histData){ histData.races = raceCache||[]; renderHistRaces(histData.races, histData.today); }
}
async function deleteRace(rid){
  if(!confirm('删除这场比赛？删除后请重新生成本周计划以恢复该日训练。')) return;
  const r = await api('/api/races', {method:'POST', body:JSON.stringify({action:'delete', id:rid})});
  if(r.ok){
    raceCache = r.races||[];
    if(raceEditId === rid) resetRaceForm();
    refreshRaceViews();
    raceMsg('比赛已删除');
  } else raceMsg('删除失败：'+(r.error||''), false);
}
function bindRaceOps(host){
  if(!host) return;
  host.querySelectorAll('[data-race-del]').forEach(b=> b.onclick = ()=> deleteRace(b.dataset.raceDel));
  host.querySelectorAll('[data-race-edit]').forEach(b=> b.onclick = ()=> startEditRace(b.dataset.raceEdit));
}
async function loadRaces(){
  try{
    const r = await api('/api/races');
    raceCache = r.races || [];
    renderUpcomingRaces();
    renderRegularCalendar();
  }catch(e){ /* 静默，下次重试 */ }
}
function openHistoryWeek(monday){
  document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active', x.dataset.p==='history'));
  document.querySelectorAll('.panel').forEach(x=>x.classList.remove('active'));
  const p = $('#p-history'); if(p) p.classList.add('active');
  curTab = 'history';
  loadHistory(monday);
}
$('#rcalPrev').onclick = ()=>{
  if(!rcalY){ const d=new Date(); rcalY=d.getFullYear(); rcalM=d.getMonth()+1; }
  let m = rcalM-1, y = rcalY; if(m<1){m=12; y--;}
  rcalY=y; rcalM=m; renderRegularCalendar();
};
$('#rcalNext').onclick = ()=>{
  if(!rcalY){ const d=new Date(); rcalY=d.getFullYear(); rcalM=d.getMonth()+1; }
  let m = rcalM+1, y = rcalY; if(m>12){m=1; y++;}
  rcalY=y; rcalM=m; renderRegularCalendar();
};
$('#rcalToday').onclick = ()=>{ const d=new Date(); rcalY=d.getFullYear(); rcalM=d.getMonth()+1; renderRegularCalendar(); };
$('#rcalGrid').onclick = (e)=>{
  const el = e.target.closest('[data-week]'); if(!el) return;
  openHistoryWeek(el.dataset.week);
};
// ---------- 比赛表单：日期/多日、地点/项目、定向越野二级项目（按日或单日） ----------
const WD_CN = ['周日','周一','周二','周三','周四','周五','周六'];
const RACE_SPORTS = ['定向越野','路跑','越野跑'];
const RACE_ORIENT_SUBS = ['长距离','中距离','短距离','百米','短距离接力','接力赛','室内定向','团队赛','积分赛','夜间定向'];
const MAX_SAME_SUB = 4;   // 同一天同一项目最多可设几场
let raceSubs = [];        // 单日：已选二级项目（同一项可重复 = 多场）
let raceDaySubs = {};     // 多日：{iso: [subs]}（空数组 = 当天无比赛；同一项可重复 = 多场）
function subCounts(list){
  // 按固定顺序汇总为 [{name, n}]
  const cnt = {};
  (list||[]).forEach(x=>{ if(RACE_ORIENT_SUBS.includes(x)) cnt[x] = (cnt[x]||0)+1; });
  return RACE_ORIENT_SUBS.filter(x=> cnt[x]).map(x=>({name:x, n:cnt[x]}));
}
function normSubs(list){
  // 规范化：固定顺序 + 保留重复次数
  const out = [];
  subCounts(list).forEach(it=>{ for(let i=0;i<it.n;i++) out.push(it.name); });
  return out;
}
function fmtSubs(list){
  // 展示文本：同项多场写作「短距离×2」
  return subCounts(list).map(it=> it.n > 1 ? `${it.name}×${it.n}` : it.name).join('、');
}
function subPopHtml(list, day){
  const cnt = {};
  (list||[]).forEach(x=>{ cnt[x] = (cnt[x]||0)+1; });
  const da = day ? ` data-day="${esc(day)}"` : '';
  return RACE_ORIENT_SUBS.map(x=>{
    const on = !!cnt[x];
    return `<div class="msel-item"><label class="msel-chk"><input type="checkbox" value="${esc(x)}"${da}${on?' checked':''}>${esc(x)}</label>`
      + `<span class="msel-cnt${on?'':' hidden'}"><button type="button" class="msel-dec" data-v="${esc(x)}"${da} title="减少一场">−</button><b>${cnt[x]||1}</b><button type="button" class="msel-inc" data-v="${esc(x)}"${da} title="再加一场">+</button></span></div>`;
  }).join('');
}
function orderedRaceSubs(){ return normSubs(raceSubs); }
function renderRaceSubPop(){
  const pop = $('#raceSubPop'); if(!pop) return;
  pop.innerHTML = subPopHtml(raceSubs, '');
  updateRaceSubText();
}
function updateRaceSubText(){
  const btn = $('#raceSubBtn'); if(!btn) return;
  const txt = fmtSubs(raceSubs);
  btn.textContent = txt || '请选择（可多选）';
  btn.classList.toggle('placeholder', !txt);
}
function setRaceSubs(list){
  raceSubs = normSubs(list||[]);
  renderRaceSubPop();
}
// 对某个子项做 +1 / -1 / 勾选 / 取消（返回新数组）
function toggleSub(list, name, checked){
  const cur = normSubs(list||[]);
  if(checked){
    if(!cur.includes(name)) cur.push(name);
  } else {
    return cur.filter(x=> x !== name);
  }
  return normSubs(cur);
}
function stepSub(list, name, delta){
  const cur = normSubs(list||[]);
  const n = cur.filter(x=> x === name).length;
  if(delta > 0){
    if(n >= MAX_SAME_SUB) return cur;
    cur.push(name);
  } else {
    let idx = cur.indexOf(name);
    if(idx >= 0) cur.splice(idx, 1);
  }
  return normSubs(cur);
}
function closeRacePops(){
  document.querySelectorAll('#raceForm .msel-pop').forEach(p=> p.classList.add('hidden'));
}
function multiRangeDates(){
  const s0 = ($('#raceDate')||{}).value || '';
  if(!s0) return [];
  let e0 = ($('#raceEnd')||{}).value || s0;
  if(e0 < s0) e0 = s0;
  return raceSpanISO({date:s0, end_date:e0});
}
function renderRaceDayList(){
  const host = $('#raceDayList'); if(!host) return;
  const ds = multiRangeDates();
  if(!ds.length){ host.innerHTML = '<div class="hint">请先选择开始与结束日期。</div>'; return; }
  host.innerHTML = ds.map(iso=>{
    const list = raceDaySubs[iso] || [];
    const txt = fmtSubs(list);
    const wd = WD_CN[parseISO(iso).getDay()];
    return `<div class="rd-row" data-day="${iso}">
      <span class="rd-date">${fmtMD(iso)} ${wd}</span>
      <div class="msel">
        <button type="button" class="msel-btn${txt?'':' placeholder'}" data-day-btn="${iso}">${txt?esc(txt):'无比赛（照常排课）'}</button>
        <div class="msel-pop hidden" data-day-pop="${iso}">${subPopHtml(list, iso)}</div>
      </div>
    </div>`;
  }).join('');
}
function refreshRaceProjectUI(){
  const sport = ($('#raceSport')||{}).value || '';
  const multi = !!($('#raceMulti')||{}).checked;
  const orient = sport === '定向越野';
  const showSingle = orient && !multi;
  const showMulti = orient && multi;
  const w1 = $('#raceSubWrap'), w2 = $('#raceMultiWrap'), w3 = $('#raceRoadWrap');
  if(w1) w1.classList.toggle('hidden', !showSingle);
  if(w2) w2.classList.toggle('hidden', !showMulti);
  if(w3) w3.classList.toggle('hidden', sport !== '路跑');
  if(!orient && raceSubs.length) setRaceSubs([]);
  if(showMulti) renderRaceDayList();
  else { const h = $('#raceDayList'); if(h) h.innerHTML = ''; }
  closeRacePops();
}
function syncRaceMultiUI(){
  const chk = $('#raceMulti'), dEl = $('#raceDate'), eEl = $('#raceEnd'), wrap = $('#raceEndWrap');
  if(!chk || !dEl || !eEl || !wrap) return;
  wrap.classList.toggle('hidden', !chk.checked);
  if(chk.checked){
    const dv = dEl.value;
    if(dv) eEl.min = dv;
    if(dv && (!eEl.value || eEl.value < dv)) eEl.value = dv;
  }
  refreshRaceProjectUI();
}
function parseRaceEvent(ev){
  const txt = String(ev||'').trim();
  if(!txt) return {sport:'', subs:[]};
  let sport = '';
  if(txt.startsWith('定向越野')) sport = '定向越野';
  else if(txt.startsWith('越野跑')) sport = '越野跑';
  else if(txt.startsWith('路跑')) sport = '路跑';
  else return {sport:'', subs:[]};
  if(sport === '路跑'){
    // 兼容「路跑」「路跑，10 km」「路跑 10km」「路跑 10 公里」等写法
    const m0 = txt.slice(sport.length).match(/([0-9]+(?:\.[0-9]+)?)\s*(?:km|公里)?/i);
    return {sport, subs:[], dist: m0 ? m0[1] : ''};
  }
  if(sport !== '定向越野') return {sport, subs:[]};
  const rest = txt.slice(sport.length).replace(/^[，,：:\s]+/, '');
  const tokens = rest.split(/[、，,；;\s]+/).map(x=> x.trim()).filter(Boolean);
  const out = [];
  const addTimes = (name, times)=>{
    const cur = out.filter(x=> x === name).length;
    const want = Math.min(MAX_SAME_SUB, Math.max(times, 1));
    for(let i=cur;i<want;i++) out.push(name);
  };
  tokens.forEach(tk=>{
    // 支持「短距离×2 / 短距离x2 / 短距离*2」写法
    const m = tk.match(/^(.+?)\s*[×xX*]\s*(\d+)$/);
    const base = m ? m[1].trim() : tk;
    const times = m ? parseInt(m[2], 10) : 1;
    // 归一：旧写法「室内」「室内短距离」→ 室内定向（+ 短距离）
    const parts = [];
    let t = base;
    if(t.includes('室内')){ parts.push('室内定向'); t = t.replace(/室内定向|室内/g, ''); }
    if(RACE_ORIENT_SUBS.includes(t)){ parts.push(t); }
    else if(t){
      RACE_ORIENT_SUBS.forEach(sub=>{
        if(parts.includes(sub)) return;
        if(sub === '短距离' && t.includes('短距离接力')) return;
        if(t.includes(sub)) parts.push(sub);
      });
    }
    parts.forEach(p=> addTimes(p, times));
  });
  return {sport, subs: normSubs(out)};
}
function buildRaceProject(date, end_date){
  const sport = ($('#raceSport')||{}).value || '';
  if(!sport) return null;
  const multi = end_date > date;
  if(sport === '路跑'){
    const raw = String(($('#raceRoadDist')||{}).value || '').trim();
    if(!raw) return {event: '路跑', schedule: []};
    const dist = Number(raw);
    if(!isFinite(dist) || dist <= 0) return {error:'路跑距离请填写大于 0 的数字（单位 km）'};
    if(dist > 1000) return {error:'路跑距离看起来过大（单位 km，最多 1000）'};
    return {event: `路跑，${+dist.toFixed(2)} km`, schedule: []};
  }
  if(sport !== '定向越野'){
    return {event: sport, schedule: []};
  }
  if(!multi){
    const subs = orderedRaceSubs();
    return {event: subs.length ? `定向越野，${subs.join('、')}` : '定向越野', schedule: [{date, subs}]};
  }
  const ds = raceSpanISO({date, end_date});
  const schedule = [];
  const order = [];      // 按日期首次出现的先后
  const total = {};      // 整个赛期场次合计
  ds.forEach(iso=>{
    const subs = normSubs(raceDaySubs[iso]||[]);
    schedule.push({date: iso, subs});
    subs.forEach(x=>{
      if(!order.includes(x)) order.push(x);
      total[x] = (total[x]||0) + 1;
    });
  });
  if(!schedule.some(x=> x.subs.length)){
    return {error:'多日定向越野请至少为一天勾选比赛项目（未勾选的日期视为无比赛）'};
  }
  const evTxt = order.map(x=> total[x] > 1 ? `${x}×${total[x]}` : x).join('、');
  return {event: `定向越野，${evTxt}`, schedule};
}
$('#raceMulti').onchange = syncRaceMultiUI;
$('#raceDate').onchange = ()=>{
  if(!$('#raceMulti').checked) return;
  const dv = $('#raceDate').value, eEl = $('#raceEnd');
  if(dv) eEl.min = dv;
  if(dv && (!eEl.value || eEl.value < dv)) eEl.value = dv;
  renderRaceDayList();
};
$('#raceEnd').onchange = ()=>{ if($('#raceMulti').checked) renderRaceDayList(); };
$('#raceSport').onchange = refreshRaceProjectUI;
$('#raceSubBtn').onclick = (e)=>{
  e.preventDefault(); e.stopPropagation();
  const pop = $('#raceSubPop');
  const wasOpen = pop && !pop.classList.contains('hidden');
  closeRacePops();
  if(pop && !wasOpen) pop.classList.remove('hidden');
};
$('#raceSubPop').onchange = (e)=>{
  const cb = e.target.closest('input[type="checkbox"]'); if(!cb) return;
  raceSubs = toggleSub(raceSubs, cb.value, cb.checked);
  renderRaceSubPop();   // 重绘后弹出层保持打开状态
};
$('#raceSubPop').onclick = (e)=>{
  const b = e.target.closest('.msel-inc,.msel-dec'); if(!b) return;
  e.preventDefault(); e.stopPropagation();
  raceSubs = stepSub(raceSubs, b.dataset.v, b.classList.contains('msel-inc') ? 1 : -1);
  renderRaceSubPop();
};
function refreshRaceDayRow(iso){
  const list = raceDaySubs[iso] || [];
  const txt = fmtSubs(list);
  const btn = document.querySelector(`#raceDayList [data-day-btn="${iso}"]`);
  if(btn){
    btn.textContent = txt || '无比赛（照常排课）';
    btn.classList.toggle('placeholder', !txt);
  }
  const pop = document.querySelector(`#raceDayList [data-day-pop="${iso}"]`);
  if(pop) pop.innerHTML = subPopHtml(list, iso);   // 只重绘该日面板，不改变展开状态
}
$('#raceDayList').onclick = (e)=>{
  const step = e.target.closest('.msel-inc,.msel-dec');
  if(step){
    e.preventDefault(); e.stopPropagation();
    const iso = step.dataset.day; if(!iso) return;
    raceDaySubs[iso] = stepSub(raceDaySubs[iso]||[], step.dataset.v, step.classList.contains('msel-inc') ? 1 : -1);
    refreshRaceDayRow(iso);
    return;
  }
  const btn = e.target.closest('[data-day-btn]');
  if(btn){
    e.preventDefault(); e.stopPropagation();
    const iso = btn.dataset.dayBtn;
    const pop = document.querySelector(`#raceDayList [data-day-pop="${iso}"]`);
    const wasOpen = pop && !pop.classList.contains('hidden');
    closeRacePops();
    if(pop && !wasOpen) pop.classList.remove('hidden');
  }
};
$('#raceDayList').onchange = (e)=>{
  const cb = e.target.closest('input[type="checkbox"]'); if(!cb) return;
  const iso = cb.dataset.day; if(!iso) return;
  raceDaySubs[iso] = toggleSub(raceDaySubs[iso]||[], cb.value, cb.checked);
  refreshRaceDayRow(iso);
};
document.addEventListener('click', (e)=>{
  if(!(e.target.closest && e.target.closest('#raceForm .msel'))) closeRacePops();
});
renderRaceSubPop(); updateRaceSubText();

function resetRaceForm(){
  raceEditId = null;
  const f = $('#raceForm'); if(f) f.classList.remove('editing');
  const t = $('#raceFormTitle'); if(t) t.textContent = '添加比赛';
  const b = $('#raceAdd'); if(b) b.textContent = '添加比赛';
  const c = $('#raceCancelEdit'); if(c) c.classList.add('hidden');
  $('#raceDate').value=''; $('#raceEnd').value=''; $('#raceMulti').checked=false;
  $('#raceLoc').value=''; $('#raceSport').value=''; $('#raceRoadDist').value='';
  raceDaySubs = {};
  setRaceSubs([]);
  syncRaceMultiUI();
  closeRacePops();
}
function startEditRace(rid){
  const r = (raceCache||[]).find(x=> x.id === rid);
  if(!r){ raceMsg('未找到该比赛，请刷新页面后重试', false); return; }
  if(curTab !== 'regular'){
    const tb = document.querySelector('.tab[data-p="regular"]');
    if(tb) tb.click();
  }
  raceEditId = rid;
  $('#raceForm').classList.add('editing');
  $('#raceFormTitle').textContent = '修改比赛';
  $('#raceAdd').textContent = '保存修改';
  $('#raceCancelEdit').classList.remove('hidden');
  const s0 = String(r.date||'').slice(0,10);
  const e0 = raceEndOf(r) || s0;
  const multi = !!(s0 && e0 && e0 > s0);
  $('#raceDate').value = s0;
  $('#raceMulti').checked = multi;
  $('#raceEnd').min = s0;
  $('#raceEnd').value = multi ? e0 : '';
  $('#raceLoc').value = r.location || '';
  const pev = parseRaceEvent(r.event);
  $('#raceSport').value = RACE_SPORTS.includes(pev.sport) ? pev.sport : '';
  $('#raceRoadDist').value = (pev.sport === '路跑' && pev.dist) ? pev.dist : '';
  setRaceSubs(pev.subs || []);
  raceDaySubs = {};
  if(pev.sport === '定向越野' && multi){
    const ds = raceSpanISO({date:s0, end_date:e0});
    const legacy = pev.subs || [];
    const sch = Array.isArray(r.schedule) ? r.schedule : [];
    if(sch.length){
      ds.forEach(iso=>{
        const it = sch.find(x=> x && String(x.date||'').slice(0,10) === iso);
        raceDaySubs[iso] = it ? normSubs(it.subs||[]) : [];
      });
    } else {
      // 旧数据没有逐日登记：默认每天沿用整场的二级项目，编辑时可逐天取消无比赛的日子
      ds.forEach(iso=>{ raceDaySubs[iso] = normSubs(legacy); });
    }
  }
  syncRaceMultiUI();
  const f = $('#raceForm'); if(f && f.scrollIntoView) f.scrollIntoView({block:'nearest', behavior:'smooth'});
  raceMsg('正在修改：' + (r.event||'比赛') + '（改完点「保存修改」）');
}
$('#raceCancelEdit').onclick = ()=>{ resetRaceForm(); raceMsg('已取消修改'); };
$('#raceAdd').onclick = async ()=>{
  const date = $('#raceDate').value;
  if(!date){ raceMsg('请选择比赛日期', false); return; }
  let end_date = date;
  if($('#raceMulti').checked){
    end_date = $('#raceEnd').value;
    if(!end_date){ raceMsg('多日比赛请选择结束日期', false); return; }
    if(end_date < date){ raceMsg('结束日期不能早于开始日期', false); return; }
  }
  const proj = buildRaceProject(date, end_date);
  if(!proj){ raceMsg('请选择比赛项目', false); return; }
  if(proj.error){ raceMsg(proj.error, false); return; }
  const editing = raceEditId;
  const payload = {action: editing ? 'update' : 'add', date, end_date,
    location:$('#raceLoc').value.trim(), event: proj.event, schedule: proj.schedule};
  if(editing) payload.id = editing;
  const r = await api('/api/races', {method:'POST', body:JSON.stringify(payload)});
  if(r.ok){
    raceCache = r.races||[];
    const n = daysBetweenISO(date, end_date) + 1;
    resetRaceForm();
    refreshRaceViews();
    if(editing) raceMsg(`比赛已修改${n > 1 ? `（多日赛，区间 ${n} 天）` : ''}；如需本周课表生效，请点「生成本周计划」重新生成`);
    else raceMsg((n > 1 ? `多日比赛已添加（区间 ${n} 天）` : '比赛已添加') + '；如需本周课表避开，请点「生成本周计划」重新生成');
  } else raceMsg((editing ? '修改失败：' : '添加失败：')+(r.error||''), false);
};

async function loadHistory(weekIso){
  let q = '';
  if(weekIso) q = '?week=' + encodeURIComponent(weekIso);
  else if(histData && histData.week_start) q = '?week=' + encodeURIComponent(histData.week_start);
  const r = await api('/api/history' + q);
  if(!r || r.error){ msg('历史计划加载失败：' + ((r&&r.error)||'未知错误'), false); return; }
  histData = r;
  renderHistory();
}
function renderHistory(){
  const d = histData; if(!d) return;
  $('#histMonthTitle').textContent = `${d.year} 年 ${d.month} 月`;
  $('#histHead').innerHTML = ['周','周一','周二','周三','周四','周五','周六','周日'].map(h=>`<div>${h}</div>`).join('');
  const flags = d.days || {};
  $('#histGrid').innerHTML = (d.weeks||[]).map(w=>{
    const sel = w.monday === d.week_start;
    const cells = w.days.map(dd=>{
      const f = flags[dd.date] || {};
      const cls = ['hcal-day'];
      if(!dd.in_month) cls.push('out');
      if(dd.date === d.today) cls.push('today');
      if(f.trained) cls.push('trained');
      if(f.race && f.race.length) cls.push('raceday');
      const tips = [dd.date];
      if(f.trained) tips.push((f.planned && f.activity) ? '训练（计划+实际）' : (f.planned ? '有计划训练' : '有实际训练'));
      if(f.race && f.race.length) tips.push('比赛：' + f.race.map(x=>(x.event||'比赛') + ((x.day_total && x.day_total>1) ? `（第 ${x.day_index||1}/${x.day_total} 个比赛日）` : '')).join('、'));
      return `<div class="${cls.join(' ')}" data-week="${w.monday}" title="${esc(tips.join(' · '))}"><span>${dd.day}</span>${f.trained?'<span class="hbar train"></span>':''}${(f.race&&f.race.length)?'<span class="hbar race"></span>':''}</div>`;
    }).join('');
    return `<div class="hcal-row${sel?' sel':''}">${weekBtnHtml(w)}${cells}</div>`;
  }).join('');
  renderHistWeek(d.week);
  updateHistDelBtn(d.week);
  renderHistRaces(d.races||[], d.today);
}
// 历史月历右上角「删除本周计划」：仅当当前查看的周有已保存留档时可用
function updateHistDelBtn(w){
  const btn = $('#histDelWeek'); if(!btn) return;
  const saved = !!(w && w.source === '已保存');
  btn.disabled = !saved;
  btn.title = saved
    ? `删除 ${w.week_year} 年第 ${w.week_no} 周（${w.start} ~ ${w.end}）已保存的计划留档`
    : '当前查看的周没有已保存的计划留档（只删除留档，不影响当前常规/目标计划）';
}
function renderHistWeek(w){
  const head = $('#histWeekHead'), daysEl = $('#histDays'), doneEl = $('#histDone');
  if(!head) return;
  if(!w){ head.innerHTML=''; daysEl.innerHTML=''; doneEl.innerHTML=''; return; }
  const label = `${w.week_year} 年第 ${w.week_no} 周（${w.start} ~ ${w.end}）`;
  const srcMap = {'已保存':'已保存周计划', '当前常规':'当前常规计划', '目标':'目标训练计划'};
  let srcHtml = '';
  if(w.plan){
    const bits = [`计划来源：${esc(srcMap[w.source] || w.source || '—')}`];
    if(w.source === '已保存' && (w.saved_at || w.at)) bits.push(`保存于 ${esc(fmtDateTime(w.saved_at || w.at))}`);
    else if(w.plan.generated_at) bits.push(`生成于 ${esc(fmtDateTime(w.plan.generated_at))}`);
    if(w.plan.loaded_from) bits.push(`加载自 ${esc(weekText(w.plan.loaded_from))}`);
    if(w.cycle) bits.push(`Cycle ${esc(w.cycle)}${w.cycle_phase?` · ${esc(w.cycle_phase)}`:''}${w.week_in_cycle?` · 该 Cycle 第 ${esc(w.week_in_cycle)}/${esc(w.cycle_week_total)} 周`:''}`);
    srcHtml = `<span class="hint">${bits.join(' · ')}</span>`;
  }
  head.innerHTML = `<h3>${esc(label)}</h3>` + srcHtml;
  const pd = (w.plan && w.plan.days) || [];
  if(pd.length){
    const histKey = 'hist:' + (w.start || '');
    const planForView = Object.assign({}, w.plan, {days: pd});
    daysEl.innerHTML = renderDays(pd, {editable:false, history:true}) + weekSummaryHtml(planForView, pd, histKey);
    bindHistWeekSummary(w);
  } else {
    daysEl.innerHTML = '<div class="hint">该周没有保存的计划记录：每周结束时在「常规训练」页点「保存本周计划」或目标训练页点「保存为当周计划」，即可按周留档并在历史计划/回到计划中调阅。</div>';
  }
  const blocks = [];
  const reviews = w.reviews || [];
  if(reviews.length){
    blocks.push(`<div class="done-block"><h4>每次训练的评价（周总结）</h4>${reviews.map(it=>`<div class="done-row"><span class="ws-item-date">${esc(fmtMD(it.date))}：</span>${esc(it.text||'')}</div>`).join('')}</div>`);
  }
  const rpe = w.rpe || [];
  if(rpe.length){
    blocks.push(`<div class="done-block"><h4>RPE 反馈</h4>${rpe.map(x=>`<div class="done-row"><b>${esc(x.date)}</b> · ${esc(x.activity||'训练')} · RPE <b>${esc(x.rpe)}</b>${x.note?` · ${esc(x.note)}`:''}</div>`).join('')}</div>`);
  }
  const acts = w.activities || [];
  if(acts.length){
    blocks.push(`<div class="done-block"><h4>实际活动（佳明）</h4>${acts.map(a=>{
      const bits = [fmtMD(a.date), a.name];
      if(a.distance_km!=null) bits.push(a.distance_km + ' km');
      if(a.duration_min!=null) bits.push(a.duration_min + ' 分钟');
      return `<div class="done-row">${bits.map(esc).join(' · ')}</div>`;
    }).join('')}</div>`);
  }
  const races = w.races || [];
  if(races.length){
    blocks.push(`<div class="done-block"><h4>本周比赛</h4>${races.map(r=>{
      const map = raceScheduleMap(r);
      const active = Object.keys(map).sort();
      const n = active.length || 1;
      const detail = (active.length > 1 || (raceEndOf(r) > r.date && active.length))
        ? ' · ' + active.map(iso=>`${fmtMD(iso)} ${esc((map[iso]&&map[iso].length)?fmtSubs(map[iso]):(r.event||'比赛'))}`).join('；')
        : '';
      return `<div class="done-row"><b>${esc(raceRangeLabel(r))}</b>${(raceEndOf(r) > r.date)?` <span class="rc-tag">多日赛 ${n} 天</span>`:''} · ${esc(r.location||'—')} · ${esc(raceEventSummary(r))}${detail}</div>`;
    }).join('')}</div>`);
  }
  doneEl.innerHTML = `<h4>当周完成情况</h4>` + (blocks.length ? blocks.join('') : '<div class="hint">该周暂无评价、RPE 或实际活动记录。</div>');
}
// 历史计划·当周周总结卡片（与常规/目标页同一张卡片样式，4 列网格 7 天 + 周总结）
function bindHistWeekSummary(w){
  const box = $('#histDays .week-summary'); if(!box) return;
  const list = box.querySelector('.ws-list');
  const revs = w.reviews || [];
  if(list){
    list.innerHTML = revs.length
      ? '<div class="ws-list-title">已保存评价</div>' + revs.map(it=>`<div class="ws-item"><span class="ws-item-date">${esc(fmtReviewDate(it.date))}：</span><span class="ws-item-text">${esc(it.text||'')}</span></div>`).join('')
      : '';
  }
  const ta = box.querySelector('textarea'), dt = box.querySelector('.ws-date');
  const stEl = box.querySelector('.ws-state'), btn = box.querySelector('.ws-save');
  if(!btn || !ta) return;
  if(dt && w.start) dt.value = w.start;
  const saveKey = w.review_key || ((w.origin === 'goal' ? 'goal:' : 'regular:') + (w.start || ''));
  stEl.textContent = '评价写入该周周总结（自动同步酸痛描述到 RPE）';
  btn.onclick = async () => {
    const text = ta.value.trim();
    if(!text){ stEl.textContent = '请先填写评价内容'; return; }
    stEl.textContent = '保存中…';
    btn.disabled = true;
    try{
      const r = await api('/api/review', {method:'POST', body:JSON.stringify({key: saveKey, action:'add', text, date: dt ? dt.value : ''})});
      if(r.ok){ msg(`已保存 ${w.start} 当周评价`); await loadHistory(w.start); }
      else { stEl.textContent = '保存失败'; msg('保存失败：'+(r.error||''), false); btn.disabled=false; }
    }catch(e){ stEl.textContent = '保存失败'; msg('保存失败：'+e, false); btn.disabled=false; }
  };
}
function renderHistRaces(races, today){
  const host = $('#histRaceList'); if(!host) return;
  const past = (races||[]).filter(r=> r.date && r.date <= today).sort((a,b)=> (raceEndOf(b)||'').localeCompare(raceEndOf(a)||''));
  if(!past.length){ host.innerHTML = '<div class="hint">暂无历史比赛记录（比赛日当天及以前会出现在这里）。</div>'; return; }
  host.innerHTML = past.map(r=>{
    const map = raceScheduleMap(r);
    const active = Object.keys(map).sort();
    const n = active.length || 1;
    const multi = raceEndOf(r) > r.date;
    const detail = active.length > 1
      ? active.map((iso, i)=>`<div class="hr-line${i === active.length - 1 ? ' hr-last' : ''}">${fmtMD(iso)} · ${esc((map[iso]&&map[iso].length)?fmtSubs(map[iso]):(r.event||'比赛'))}</div>`).join('')
      : '';
    return `<div class="hr-item">
      <div class="hr-date">${esc(raceRangeLabel(r))}${multi?` <span class="rc-tag">多日赛 ${n} 天</span>`:''}</div>
      <div class="hr-line${detail ? '' : ' hr-last'}">${esc(r.location||'—')} · ${esc(raceEventSummary(r))}</div>
      ${detail}
      <div class="hr-ops"><button class="mini ghost" data-race-edit="${esc(r.id)}">改</button><button class="mini ghost" data-race-del="${esc(r.id)}">删</button></div>
    </div>`;
  }).join('');
  bindRaceOps(host);
}
async function loadHistoryMonth(y, m){
  const r = await api(`/api/history?year=${y}&month=${m}`);
  if(!r || r.error){ msg('历史计划加载失败：' + ((r&&r.error)||'未知错误'), false); return; }
  histData = r;
  renderHistory();
}
$('#histPrevMonth').onclick = ()=>{ if(!histData) return; let y=histData.year, m=histData.month-1; if(m<1){m=12; y--;} loadHistoryMonth(y, m); };
$('#histNextMonth').onclick = ()=>{ if(!histData) return; let y=histData.year, m=histData.month+1; if(m>12){m=1; y++;} loadHistoryMonth(y, m); };
$('#histToday').onclick = ()=>{ histData = null; loadHistory(); };
$('#histGrid').onclick = (e)=>{
  const el = e.target.closest('[data-week]'); if(!el) return;
  loadHistory(el.dataset.week);
};
$('#histDelWeek').onclick = async () => {
  const w = histData && histData.week;
  if(!w || w.source !== '已保存'){ msg('当前查看的周没有已保存的计划留档', false); return; }
  const title = `${w.week_year} 年第 ${w.week_no} 周（${w.start} ~ ${w.end}）`;
  if(!confirm(`删除 ${title} 已保存的计划？\n\n只删除这一周的留档：该周在「历史计划」「回到计划」中不再有已保存记录；当周评价、RPE 与实际活动记录保留，当前常规/目标训练计划不受影响。`)) return;
  const btn = $('#histDelWeek'); btn.disabled = true;
  try{
    const r = await api('/api/plan/delete_week', {method:'POST', body:JSON.stringify({week: w.week_key})});
    if(r.ok){ msg(`已删除 ${title} 的已保存计划`); await loadHistory(w.start); }
    else { msg('删除失败：'+(r.error||''), false); updateHistDelBtn(w); }
  }catch(e){ msg('删除失败：'+e, false); updateHistDelBtn(w); }
};
