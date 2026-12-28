'use strict';
// ---------- 身体基础：心率区间 + 跑鞋 ----------
let bodyVer = null, shoesVer = null;
const ZONE_COLORS = {Z1:'var(--zone-1)', Z2:'var(--zone-2)', Z3:'var(--zone-3)', Z4:'var(--zone-4)', Z5:'var(--zone-5)'};
async function loadBody(){
  const r = await api('/api/body');
  bodyVer = r.version ?? null;
  const d = r.body||{}, z = r.zones||{}, rhr = r.rhr || {};
  $('#bodyAge').value = d.age ?? '';
  $('#bodyRhr').value = d.resting_hr ?? '';
  $('#bodyHrMaxMethod').value = d.hr_max_method || 'tanaka';
  $('#bodyHrMaxManual').value = d.hr_max_manual ?? '';
  $('#bodyNote').value = d.note || '';
  $('#hrFormula').textContent = (z.formula||'') + ' ｜ ' + (z.hr_max_note||'') +
    (z.hr_max ? `（最大心率 ${z.hr_max} bpm，心率储备 ${z.hr_reserve} bpm）` : '');
  $('#zonePcts').innerHTML = (z.zones||[]).map(x=>
    `<label>${esc(x.zone)} <input type="number" min="1" max="99" step="1" id="zpct_${x.zone}_lo" value="${Math.round(x.lo_raw*100)}">–<input type="number" min="2" max="100" step="1" id="zpct_${x.zone}_hi" value="${Math.round(x.hi_raw*100)}"> %</label>`).join('');
  $('#zoneTable').innerHTML = `<table><tr><th>区间</th><th>强度（心率储备）</th><th>心率范围</th><th>用途</th></tr>` +
    (z.zones||[]).map(x=>`<tr>
      <td><span class="z-sample" style="background:${ZONE_COLORS[x.zone]||'var(--sub)'}">${esc(x.zone)}</span></td>
      <td>${esc(x.pct)}</td>
      <td>${x.low!=null?`${esc(x.low)}–${esc(x.high)} bpm`:'—'}</td>
      <td>${esc(x.desc)}</td></tr>`).join('') + `</table>`;
  // 静息心率：口径（自动/手动）+ 近 28 天趋势
  bodyRhrAuto = (d.resting_hr_source || 'garmin_28d_mean') !== 'manual';
  updateBodyRhrHint(d, rhr);
  const h = r.history || {};
  vizHist = {from: h.from || '', to: h.to || dateStr(new Date()), days: Array.isArray(h.days) ? h.days : []};
  bindBodyVizNav();
  renderBodyViz();
  const foot = $('#rhrFoot');
  if(foot) foot.textContent = '数据来源：佳明中国 Personal API（日汇总 + 睡眠汇总），本地保存于 data/body_daily.json（保留去年 1 月 1 日至今）。睡眠柱：底部为入睡时刻、顶部为醒来时刻，柱内深/浅/快速眼动/清醒按各期总时长占比分段示意（Personal API 不提供夜间分期时间轴）；身体电量为当日最高值（睡醒后达到）。各量表右上角可「上一月」回溯，或切换「年度总览」查看整年演化（年度视图中睡眠只画柱、不标数字）。';
  const autoBtn = $('#bodyRhrAutoBtn');
  if(autoBtn) autoBtn.onclick = () => {
    if(rhr.mean == null){ msg('暂无近 28 天静息心率均值，请先点「同步身体状态」拉取', false); return; }
    $('#bodyRhr').value = rhr.mean;
    bodyRhrAuto = true;
    updateBodyRhrHint({...d, resting_hr_source:'garmin_28d_mean', resting_hr_synced_at: d.resting_hr_synced_at}, rhr, true);
    msg('已填入近 28 天均值，点「保存参数」后恢复自动更新');
  };
  const rhrInput = $('#bodyRhr');
  if(rhrInput) rhrInput.oninput = () => {
    if(bodyRhrAuto){ bodyRhrAuto = false; updateBodyRhrHint({...d, resting_hr_source:'manual'}, rhr); }
  };
  const bs = $('#bodySyncState');
  if(bs && r.last_sync){ bs.textContent = syncStateText(r.last_sync); bs.classList.toggle('err', !r.last_sync.ok); }
}
function updateBodyRhrHint(d, rhr, pendingAuto=false){
  const el = $('#bodyRhrHint'); if(!el) return;
  const src = pendingAuto ? 'garmin_28d_mean' : (d.resting_hr_source || 'garmin_28d_mean');
  if(src === 'manual'){
    el.innerHTML = `静息心率口径：<b>手动填写</b>${d.resting_hr_manual_at?`（${esc(fmtSyncTime(d.resting_hr_manual_at))}）`:''} —— 同步手表时不会覆盖；点「用 28 天均值」可恢复自动。`;
  }else{
    el.innerHTML = `静息心率口径：<b>随同步自动更新为近 28 天均值</b>${d.resting_hr_synced_at?`（最近 ${esc(fmtSyncTime(d.resting_hr_synced_at))}）`:''}；当前近 28 天均值 <b>${rhr.mean!=null?esc(rhr.mean):'—'} bpm</b>（样本 ${rhr.count||0} 天）${pendingAuto?' · 待保存':''}。`;
  }
}
// ---------- 身体状态趋势图（静息心率 / 睡眠 / 身体电量；支持上一月回溯与年度总览） ----------
const VIZ_C = {sleepDeep:'var(--sleep-deep)', sleepLight:'var(--sleep-light)', sleepRem:'var(--sleep-rem)', sleepAwake:'var(--sleep-awake)'};
let vizHist = {from:'', to:'', days:[]}, vizResizeTimer = 0;
const VIZ_KEYS = ['rhr','sleep','battery'];
const vizNav = {
  rhr: {mode:'month', off:0, year:null},
  sleep: {mode:'month', off:0, year:null},
  battery: {mode:'month', off:0, year:null}
};
function pad2(n){ return String(n).padStart(2,'0'); }
function dateStr(d){ return d.getFullYear() + '-' + pad2(d.getMonth()+1) + '-' + pad2(d.getDate()); }
function parseD(s){ const a = String(s).split('-').map(Number); return new Date(a[0], (a[1]||1)-1, a[2]||1); }
function addDays(s, n){ const d = parseD(s); d.setDate(d.getDate() + n); return dateStr(d); }
function dayTs(s){ return parseD(s).getTime(); }
function daysDiff(a, b){ return Math.round((dayTs(b) - dayTs(a)) / 86400000); }
function fmtMD(ts){ const d = new Date(ts); return pad2(d.getMonth()+1) + '-' + pad2(d.getDate()); }
function hhmm(min){ min = ((Math.round(min) % 1440) + 1440) % 1440; return pad2(Math.floor(min/60)) + ':' + pad2(min%60); }
function fmtDur(min){ min = Math.round(min); const h = Math.floor(min/60), m = min%60; return h ? `${h}h${pad2(m)}m` : `${m}m`; }
function fmtDurShort(min){ min = Math.round(min); const h = Math.floor(min/60), m = min%60; return m ? `${h}h${pad2(m)}` : `${h}h`; }
function niceScale(min, max, maxTicks=5){
  if(min === max){ min -= 1; max += 1; }
  const raw = (max - min) / Math.max(1, maxTicks - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const ticks = [];
  for(let v = lo; v <= hi + step * 1e-6; v += step) ticks.push(+v.toFixed(6));
  return {lo, hi, ticks};
}
// 按容器实测宽度出图（viewBox 宽度 = 容器像素宽），三列并排时文字仍按 1:1 像素显示
function chartW(host, min=240, fallback=420){
  const w = host.clientWidth || 0;
  return Math.max(min, Math.round(w || fallback));
}
// 横坐标：28 天窗口从起始日每 7 天一个刻度
function weekTicks(from, to, xOfDate, W, L, R){
  const span = Math.max(1, daysDiff(from, to));
  const ticks = [];
  for(let i = 0; i <= span; i += 7) ticks.push({x: xOfDate(i), label: addDays(from, i).slice(5)});
  if(ticks.length){ const lastX = xOfDate(span); if(lastX - ticks[ticks.length-1].x > 26) ticks.push({x: lastX, label: addDays(from, span).slice(5)}); }
  ticks.forEach(k => { k.anchor = k.x > W - R - 14 ? 'end' : (k.x < L + 14 ? 'start' : 'middle'); });
  return ticks;
}
// 横坐标：年度总览按自然月，每月一个刻度（1 月 … 12 月）
function monthTicks(from, xOfDate, midShift=0){
  const y = +String(from).slice(0, 4);
  const ticks = [];
  for(let m = 1; m <= 12; m++){
    const idx = daysDiff(from, `${y}-${pad2(m)}-01`) + midShift;
    ticks.push({x: xOfDate(idx), label: `${m}月`, anchor: 'middle'});
  }
  return ticks;
}
function bindVizHover(host, svg, W, H, pts, tipOf, hitPx){
  const tip = host.querySelector('.viz-tip');
  const guide = svg.querySelector('.viz-guide');
  const act = svg.querySelector('.viz-active');
  const hide = () => { tip.style.display = 'none'; if(guide) guide.style.display = 'none'; if(act) act.style.display = 'none'; };
  svg.addEventListener('mousemove', ev => {
    const r = svg.getBoundingClientRect();
    const vx = (ev.clientX - r.left) / r.width * W;
    let best = null, bd = 1e9;
    for(const p of pts){ const d = Math.abs(p.x - vx); if(d < bd){ bd = d; best = p; } }
    const lim = hitPx || (pts.length > 1 ? Math.max(4, (W / pts.length) * 0.95) : 30);
    if(!best || bd > lim){ hide(); return; }
    tip.innerHTML = tipOf(best);
    tip.style.display = 'block';
    if(guide){ guide.setAttribute('x1', best.x); guide.setAttribute('x2', best.x); guide.style.display = ''; }
    if(act){ act.setAttribute('cx', best.x); act.setAttribute('cy', best.y); act.style.display = ''; }
    const wr = host.getBoundingClientRect();
    const px = best.x / W * wr.width, py = (best.y || H/2) / H * wr.height;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    tip.style.left = Math.max(4, Math.min(wr.width - tw - 4, px - tw/2)) + 'px';
    tip.style.top = Math.max(2, py - th - 10) + 'px';
  });
  svg.addEventListener('mouseleave', hide);
}
// 折线图：静息心率 / 身体电量共用
function renderLineViz(host, o){
  const tr = o.trend || [];
  if(!tr.length){ host.innerHTML = `<div class="rhr-empty">${esc(o.emptyText || '暂无数据')}</div>`; return; }
  const W = chartW(host), H = 250, L = 38, R = 16, T = 26, B = 30;
  const vals = tr.map(x => +x.v);
  const sc = niceScale(Math.min(...vals), Math.max(...vals), 5);
  const span = Math.max(1, daysDiff(o.from, o.to));
  const idxOfDate = ds => daysDiff(o.from, ds);
  const xOfDate = i => L + i / span * (W - L - R);
  const yOf = v => T + (sc.hi - v) / (sc.hi - sc.lo) * (H - T - B);
  const pts = tr.map(x => ({ x: xOfDate(idxOfDate(x.date)), y: yOf(+x.v), date: x.date, v: +x.v }));
  const poly = pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const baseY = (H - B).toFixed(1);
  const area = `${L},${baseY} ${poly} ${pts[pts.length-1].x.toFixed(1)},${baseY}`;
  const grids = sc.ticks.map(v => `<line x1="${L}" y1="${yOf(v).toFixed(1)}" x2="${W-R}" y2="${yOf(v).toFixed(1)}" stroke="var(--line)" stroke-width="1"/>` +
    `<text x="${L-6}" y="${(yOf(v)+3.4).toFixed(1)}" text-anchor="end" font-size="10.5" fill="var(--sub)">${+v.toFixed(2)}</text>`).join('');
  const ticks = o.tickMode === 'month' ? monthTicks(o.from, xOfDate) : weekTicks(o.from, o.to, xOfDate, W, L, R);
  const xt = ticks.map(k => `<line x1="${k.x.toFixed(1)}" y1="${H-B}" x2="${k.x.toFixed(1)}" y2="${H-B+4}" stroke="var(--line-strong)"/>` +
    `<text x="${k.x.toFixed(1)}" y="${H-9}" text-anchor="${k.anchor}" font-size="10.5" fill="var(--sub)">${k.label}</text>`).join('');
  const meanLine = (o.mean != null) ? (() => {
    const my = yOf(+o.mean);
    return `<line x1="${L}" y1="${my.toFixed(1)}" x2="${W-R}" y2="${my.toFixed(1)}" stroke="${o.color}" stroke-width="1" stroke-dasharray="4 3" opacity=".65"/>` +
      `<text x="${L+4}" y="${(my-5).toFixed(1)}" text-anchor="start" font-size="10" fill="${o.color}" stroke="var(--glow)" stroke-width="3" stroke-linejoin="round" paint-order="stroke">均值 ${esc(o.mean)}</text>`;
  })() : '';
  const dots = pts.map(p => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${pts.length > 120 ? 1.6 : 2.4}" fill="var(--glow)" stroke="${o.color}" stroke-width="${pts.length > 120 ? 1 : 1.5}"/>`).join('');
  const last = pts[pts.length-1];
  const lastLabel = `<circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="${pts.length > 120 ? 2.4 : 3.4}" fill="${o.color}"/>` +
    `<text x="${(last.x > W - R - 44 ? last.x - 4 : last.x).toFixed(1)}" y="${(last.y-9).toFixed(1)}" text-anchor="${last.x > W - R - 44 ? 'end' : 'middle'}" font-size="11" font-weight="700" fill="${o.color}" stroke="var(--glow)" stroke-width="3" stroke-linejoin="round" paint-order="stroke">${esc(o.fmt(last.v))}</text>`;
  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.aria)}">
    <path d="M ${area} Z" fill="${o.fill}"/>
    ${grids}${xt}
    ${meanLine}
    <polyline points="${poly}" fill="none" stroke="${o.color}" stroke-width="${pts.length > 120 ? 1.4 : 2}" stroke-linejoin="round" stroke-linecap="round"/>
    ${dots}${lastLabel}
    <line class="viz-guide" x1="0" y1="${T}" x2="0" y2="${H-B}" stroke="var(--line-strong)" stroke-width="1" stroke-dasharray="3 3" style="display:none"/>
    <circle class="viz-active" cx="0" cy="0" r="4.6" fill="${o.color}" stroke="var(--glow)" stroke-width="2" style="display:none"/>
  </svg><div class="viz-tip"></div>`;
  bindVizHover(host, host.querySelector('svg'), W, H, pts, p => o.tip(p), o.hitPx || 0);
}
// 睡眠柱图：底部为入睡时刻、顶部为醒来时刻（时间自下而上流逝），柱高=实际在床区间，柱内按分期总时长占比四色分段
function renderSleepViz(host, o){
  const tr = o.trend || [];
  if(!tr.length){ host.innerHTML = `<div class="rhr-empty">${esc(o.emptyText || '暂无数据')}</div>`; return; }
  const compact = !!o.compact;                  // 年度总览：不标柱顶数字
  const W = chartW(host), H = 250, L = 42, R = 14, T = compact ? 14 : 46, B = 28;
  const daysN = Math.max(1, daysDiff(o.from, o.to) + 1);
  const slot = (W - L - R) / daysN;
  const barW = compact ? Math.max(1, Math.min(4, slot * 0.85)) : Math.min(20, Math.max(5, slot * 0.66));
  const horizLbl = !compact && slot >= 30;
  // 以 15:00 为锚点把入睡换算成相对分钟（单位：分钟，15:00=0），跨零点连续且 17:00–07:00 入睡顺序单调
  const toRel = m => ((m - 900) % 1440 + 1440) % 1440;
  const recs = tr.map(x => {
    const idx = Math.max(0, daysDiff(o.from, x.date));
    const dur = Math.max(1, x.end_min - x.start_min);
    const s = toRel(x.start_min);
    return {...x, idx, s, e: s + dur, cx: L + (idx + 0.5) * slot};
  }).filter(r => r.idx < daysN);
  // 纵轴范围取稳健分位（剔除个别超长/异常记录主导坐标轴），再向下/向上取整到整点
  const sSorted = recs.map(r => r.s).sort((a, b) => a - b);
  const eSorted = recs.map(r => r.e).sort((a, b) => a - b);
  const qIdx = (arr, p) => arr[Math.max(0, Math.min(arr.length - 1, Math.floor((arr.length - 1) * p)))];
  const hiQ = eSorted[Math.max(0, Math.floor((eSorted.length - 1) * 0.98))];
  // 入睡端默认取真实最早时刻（不裁入睡）；仅当最早一条明显早于常规（>90 分钟，如白天小睡）时用 2% 分位兜底
  const s2 = sSorted[Math.min(sSorted.length - 1, Math.max(0, Math.ceil((sSorted.length - 1) * 0.02)))];
  const startBasis = (s2 - sSorted[0] > 90) ? s2 : sSorted[0];
  const relLo = Math.floor(startBasis / 60) * 60;
  let relHi = Math.ceil(Math.max(hiQ, relLo + 180) / 60) * 60;
  relHi = Math.min(relHi, relLo + 1320);          // 最多跨 22 小时，避免个别超长记录把纵轴撑成整日循环
  const spanRel = relHi - relLo;
  const tickStep = spanRel <= 540 ? 60 : (spanRel <= 960 ? 120 : 180);
  // 纵轴反向：rel 越小越靠下（入睡在底部），rel 越大越靠上（醒来在顶部）
  const yOf = rel => (H - B) - (Math.max(relLo, Math.min(relHi, rel)) - relLo) / Math.max(60, spanRel) * (H - T - B);
  let grids = '';
  for(let v = relLo; v <= relHi + 1; v += tickStep){
    const yy = yOf(v).toFixed(1);
    grids += `<line x1="${L}" y1="${yy}" x2="${W-R}" y2="${yy}" stroke="var(--line)" stroke-width="1"/>` +
      `<text x="${L-6}" y="${(+yy+3.4).toFixed(1)}" text-anchor="end" font-size="10.5" fill="var(--sub)">${hhmm((900+v)%1440)}</text>`;
  }
  const xt = [];
  if(o.tickMode === 'month'){
    const y = +String(o.from).slice(0, 4);
    for(let m = 1; m <= 12; m++){
      const idx = daysDiff(o.from, `${y}-${pad2(m)}-01`) + 14;
      if(idx < 0 || idx >= daysN) continue;
      const cx = L + (idx + 0.5) * slot;
      xt.push(`<text x="${cx.toFixed(1)}" y="${H-8}" text-anchor="middle" font-size="${compact ? 9.5 : 10.5}" fill="var(--sub)">${m}月</text>`);
    }
  } else {
    for(let idx = 0; idx < daysN; idx += 7){
      const cx = L + (idx + 0.5) * slot;
      const anchor = cx > W - R - 14 ? 'end' : 'middle';
      xt.push(`<text x="${cx.toFixed(1)}" y="${H-8}" text-anchor="${anchor}" font-size="10.5" fill="var(--sub)">${daysDiff(o.from, o.to) >= idx ? addDays(o.from, idx).slice(5) : ''}</text>`);
    }
  }
  let bars = '', labels = '';
  for(const r of recs){
    const x = r.cx - barW / 2;
    const yBot = yOf(r.s), yTop = yOf(r.e), h = Math.max(1.5, yBot - yTop);
    const stages = [[r.deep_min, VIZ_C.sleepDeep], [r.light_min, VIZ_C.sleepLight], [r.rem_min, VIZ_C.sleepRem], [r.awake_min, VIZ_C.sleepAwake]];
    const tot = stages.reduce((a, b) => a + (b[0] || 0), 0) || 1;
    let cur = yBot;
    for(const [m, c] of stages){
      if(!(m > 0)) continue;
      const sh = h * m / tot;
      cur -= sh;
      bars += `<rect x="${x.toFixed(1)}" y="${cur.toFixed(2)}" width="${barW.toFixed(1)}" height="${Math.max(0.8, sh).toFixed(2)}" fill="${c}"/>`;
    }
    if(compact) continue;
    const txt = fmtDurShort(r.total_min);
    if(horizLbl){
      labels += `<text x="${r.cx.toFixed(1)}" y="${(yTop-6).toFixed(1)}" text-anchor="middle" font-size="11" fill="var(--sub)" stroke="var(--glow)" stroke-width="3" stroke-linejoin="round" paint-order="stroke">${txt}</text>`;
    }else{
      const fz = Math.max(8.5, Math.min(10.5, slot - 1.4));
      const ax = r.cx + fz * 0.28, ay = yTop - 6;
      labels += `<text x="${ax.toFixed(1)}" y="${ay.toFixed(1)}" text-anchor="start" font-size="${fz.toFixed(1)}" fill="var(--sub)" stroke="var(--glow)" stroke-width="3" stroke-linejoin="round" paint-order="stroke" transform="rotate(-90 ${ax.toFixed(1)} ${ay.toFixed(1)})">${txt}</text>`;
    }
  }
  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.aria)}">
    ${grids}${xt}${bars}${labels}
    <line class="viz-guide" x1="0" y1="${T}" x2="0" y2="${H-B}" stroke="var(--line-strong)" stroke-width="1" stroke-dasharray="3 3" style="display:none"/>
  </svg><div class="viz-tip"></div>`;
  const pts = recs.map(r => ({x: r.cx, y: yOf(r.e), payload: r}));
  bindVizHover(host, host.querySelector('svg'), W, H, pts, p => {
    const r = p.payload;
    const wake = r.end_min % 1440;
    return `<b>${r.date}</b><br>入睡 ${hhmm(r.start_min)} → 醒来 ${hhmm(wake)}<br>总睡眠 <b>${fmtDur(r.total_min)}</b><br>` +
      `深 ${fmtDur(r.deep_min)} · 浅 ${fmtDur(r.light_min)} · 快速眼动 ${fmtDur(r.rem_min)}` +
      (r.awake_min ? ` · 醒 ${fmtDur(r.awake_min)}` : '');
  }, o.hitPx || (compact ? 4 : 0));
}

// ---- 窗口与导航：month=28 天滚动窗口（off 0 为近 28 天），year=自然年 ----
function vizLatest(){ return vizHist.to || dateStr(new Date()); }
function vizWin(key){
  const st = vizNav[key], latest = vizLatest();
  if(st.mode === 'year'){
    const y = st.year || +latest.slice(0, 4);
    return {mode:'year', year:y, from:`${y}-01-01`, to:`${y}-12-31`, label:`${y} 年`};
  }
  const off = Math.max(0, st.off | 0);
  const wTo = addDays(latest, -28 * off), wFrom = addDays(wTo, -27);
  return {mode:'month', off, from:wFrom, to:wTo, label: off === 0 ? '近 28 天' : `${wFrom.slice(5)} ~ ${wTo.slice(5)}`};
}
function vizCanPrev(key){
  const st = vizNav[key], latest = vizLatest();
  if(!vizHist.from) return false;
  if(st.mode === 'year') return (st.year || +latest.slice(0, 4)) > +vizHist.from.slice(0, 4);
  const nFrom = addDays(latest, -28 * (Math.max(0, st.off | 0) + 1) - 27);
  return nFrom >= vizHist.from;
}
function renderModule(key){
  const st = vizNav[key], win = vizWin(key), latest = vizLatest(), curYear = +latest.slice(0, 4);
  const period = $('#' + key + 'Period');
  if(period) period.textContent = '· ' + win.label;
  const prev = $('#' + key + 'NavPrev'), next = $('#' + key + 'NavNext'), modeBtn = $('#' + key + 'NavMode');
  if(win.mode === 'year'){
    if(prev){ prev.textContent = '‹ 上一年'; prev.disabled = !vizCanPrev(key); }
    if(next){ next.textContent = '下一年 ›'; next.disabled = win.year >= curYear; }
    if(modeBtn) modeBtn.textContent = '返回近 28 天';
  }else{
    if(prev){ prev.textContent = '‹ 上一月'; prev.disabled = !vizCanPrev(key); }
    if(next){ next.textContent = '下一月 ›'; next.disabled = win.off === 0; }
    if(modeBtn) modeBtn.textContent = '年度总览';
  }
  const rows = (vizHist.days || []).filter(d => d.d >= win.from && d.d <= win.to);
  const tickMode = win.mode === 'year' ? 'month' : 'week';
  const sum = $('#' + key + 'Summary');
  const range = win.mode === 'year' ? `${win.year} 年` : `${win.from} ~ ${win.to}`;
  if(key === 'rhr'){
    const tr = rows.filter(d => typeof d.rhr === 'number').map(d => ({date: d.d, v: d.rhr}));
    const mean = tr.length ? +(tr.reduce((a, x) => a + x.v, 0) / tr.length).toFixed(1) : null;
    renderLineViz($('#rhrTrend'), {
      trend: tr, from: win.from, to: win.to, tickMode,
      color: T()['--rhr'], fill: T()['--rhr-fill'], mean,
      fmt: v => `${v} bpm`, aria: `${win.label}静息心率趋势`,
      emptyText: `该时段暂无静息心率记录（${range}）—— 可点「同步身体状态」从佳明拉取。`,
      tip: p => `<b>${p.date}</b><br>静息心率 <b>${p.v} bpm</b>`,
      hitPx: win.mode === 'year' ? 5 : 0
    });
    if(sum){ sum.textContent = tr.length ? `均值 ${mean} bpm · ${tr.length} 天` : '暂无数据'; sum.title = tr.length ? range : ''; }
  }else if(key === 'battery'){
    const tr = rows.filter(d => typeof d.bat === 'number').map(d => ({date: d.d, v: d.bat}));
    const mean = tr.length ? +(tr.reduce((a, x) => a + x.v, 0) / tr.length).toFixed(1) : null;
    renderLineViz($('#batteryChart'), {
      trend: tr, from: win.from, to: win.to, tickMode,
      color: T()['--battery'], fill: T()['--battery-fill'], mean,
      fmt: v => `${v}`, aria: `${win.label}醒后身体电量峰值`,
      emptyText: `该时段暂无身体电量记录（${range}）—— 可点「同步身体状态」从佳明拉取。`,
      tip: p => `<b>${p.date}</b><br>醒后身体电量峰值 <b>${p.v}</b>`,
      hitPx: win.mode === 'year' ? 5 : 0
    });
    if(sum){ sum.textContent = tr.length ? `均值 ${mean} · ${tr.length} 天` : '暂无数据'; sum.title = tr.length ? range : ''; }
  }else{
    const tr = rows.filter(d => d.sl).map(d => ({
      date: d.d, total_min: d.sl.t, deep_min: d.sl.dp, light_min: d.sl.lt,
      rem_min: d.sl.rm, awake_min: d.sl.aw, start_min: d.sl.s, end_min: d.sl.e
    }));
    const avg = tr.length ? tr.reduce((a, x) => a + x.total_min, 0) / tr.length : null;
    renderSleepViz($('#sleepChart'), {
      trend: tr, from: win.from, to: win.to, tickMode, compact: win.mode === 'year',
      aria: `${win.label}睡眠时长与分期`,
      emptyText: `该时段暂无睡眠记录（${range}）—— 可点「同步身体状态」从佳明拉取。`,
      hitPx: win.mode === 'year' ? 10 : 0
    });
    if(sum){ sum.textContent = tr.length ? `平均 ${fmtDur(avg)} · ${tr.length} 天` : '暂无数据'; sum.title = tr.length ? range : ''; }
  }
}
function bodyVizStep(key, dir){
  const st = vizNav[key], latest = vizLatest(), curYear = +latest.slice(0, 4);
  if(st.mode === 'year'){
    const y = st.year || curYear;
    if(dir < 0 && vizCanPrev(key)) st.year = y - 1;
    if(dir > 0 && y < curYear) st.year = y + 1;
  }else if(dir < 0){
    if(vizCanPrev(key)) st.off = Math.max(0, st.off | 0) + 1;
  }else{
    st.off = Math.max(0, (st.off | 0) - 1);
  }
  renderModule(key);
}
function bodyVizMode(key){
  const st = vizNav[key], latest = vizLatest();
  if(st.mode === 'year'){ st.mode = 'month'; st.off = 0; st.year = null; }
  else { st.mode = 'year'; st.year = +latest.slice(0, 4); }
  renderModule(key);
}
function bindBodyVizNav(){
  VIZ_KEYS.forEach(key => {
    const p = $('#' + key + 'NavPrev'), n = $('#' + key + 'NavNext'), m = $('#' + key + 'NavMode');
    if(p) p.onclick = () => bodyVizStep(key, -1);
    if(n) n.onclick = () => bodyVizStep(key, 1);
    if(m) m.onclick = () => bodyVizMode(key);
  });
}
function renderBodyViz(){
  if(!vizHist.days || !vizHist.days.length) return;
  const lg = $('#sleepLegend');
  if(lg) lg.innerHTML =
    `<span><i style="background:${VIZ_C.sleepDeep}"></i>深睡眠</span>` +
    `<span><i style="background:${VIZ_C.sleepLight}"></i>浅睡眠</span>` +
    `<span><i style="background:${VIZ_C.sleepRem}"></i>快速眼动</span>` +
    `<span><i style="background:${VIZ_C.sleepAwake}"></i>中途清醒</span>`;
  renderModule('rhr');
  renderModule('sleep');
  renderModule('battery');
}
window.addEventListener('resize', () => {
  clearTimeout(vizResizeTimer);
  vizResizeTimer = setTimeout(() => { if(curTab === 'body') renderBodyViz(); }, 160);
});
$('#bodySave').onclick = async ()=>{
  const zone_pct = {};
  ['Z1','Z2','Z3','Z4','Z5'].forEach(z=>{
    const lo = parseFloat($('#zpct_'+z+'_lo').value), hi = parseFloat($('#zpct_'+z+'_hi').value);
    if(lo>0 && hi>lo && hi<=100) zone_pct[z] = [lo/100, hi/100];
  });
  const body = {
    age: $('#bodyAge').value ? parseInt($('#bodyAge').value) : null,
    resting_hr: parseFloat($('#bodyRhr').value) || 48,
    resting_hr_source: bodyRhrAuto ? 'garmin_28d_mean' : 'manual',
    hr_max_method: $('#bodyHrMaxMethod').value,
    hr_max_manual: $('#bodyHrMaxManual').value ? parseInt($('#bodyHrMaxManual').value) : null,
    note: $('#bodyNote').value,
    zone_pct
  };
  const r = await api('/api/body', {method:'POST', body:JSON.stringify(body)});
  if(r.ok){ msg('身体参数已保存'); loadBody(); }
  else msg('保存失败：'+r.error, false);
};

// ---------- 配速校准（RPE 体感量表） ----------
let paceData = null;
function paceTxt(sec){ sec=Math.round(sec); return `${Math.floor(sec/60)}'${String(sec%60).padStart(2,'0')}"`; }
function paceOptions(sel, chosen, lo=240, hi=450){
  if(!sel) return;
  const opts=[];
  for(let sec=hi; sec>=lo; sec-=5){
    const t=paceTxt(sec);
    opts.push(`<option value="${t}"${t===chosen?' selected':''}>${t}/km</option>`);
  }
  sel.innerHTML = opts.join('');
}
function syncPaceHighlight(){
  if(!paceData) return;
  const e=$('#calEasy')?.value, t=$('#calTempo')?.value;
  const v=$('#calVo2')?.value, r=$('#calRep')?.value, sp=$('#calSpeed')?.value;
  document.querySelectorAll('#paceScaleWrap tr[data-sec]').forEach(tr=>{
    const p=paceTxt(parseInt(tr.dataset.sec));
    tr.classList.toggle('hit-easy', p===e);
    tr.classList.toggle('hit-tempo', p===t);
    tr.classList.toggle('hit-vo2', p===v);
    tr.classList.toggle('hit-rep', p===r);
    tr.classList.toggle('hit-speed', p===sp);
    const tags=tr.querySelector('.pace-tags');
    if(tags) tags.innerHTML = (p===e?'<span class="pace-pill e">EASY</span>':'') + (p===t?'<span class="pace-pill t">TEMPO</span>':'')
      + (p===v?'<span class="pace-pill v">VO2max</span>':'') + (p===r?'<span class="pace-pill r">400m</span>':'') + (p===sp?'<span class="pace-pill s">200m</span>':'');
  });
}
async function loadPace(){
  const r = await api('/api/pace');
  paceData = r;
  const eff=r.effective||{}, scale=r.scale||[], sug=r.suggest||{};
  let now = `<b>当前生效</b>：easy <b>${esc(eff.easy)}</b>/km · tempo/阈值 <b>${esc(eff.tempo)}</b>/km · VO2max 间歇 <b>${esc(eff.vo2||'—')}</b>/km · 400m 重复 <b>${esc(eff.rep||'—')}</b>/km · 200m 短冲 <b>${esc(eff.speed||'—')}</b>/km ｜ 来源：${esc(eff.source_label||'—')}`;
  if(eff.source==='user'){
    now += ` <span class="hint">（已覆盖历史统计 ${esc(eff.stats_easy)} / ${esc(eff.stats_tempo)}${eff.updated_at?'；校准于 '+esc(eff.updated_at):''}${eff.note?'；备注：'+esc(eff.note):''}）</span>`;
  }else{
    now += ` <span class="hint">（尚未校准，下面选好并保存后才会覆盖统计值）</span>`;
  }
  $('#paceNow').innerHTML = now;
  if($('#methodList')){
    const ms = r.methods||[];
    $('#methodList').innerHTML = `<table class="pace-table"><tr><th>课型</th><th>目的</th><th>典型处方（按当前配速）</th><th>RPE</th><th>心率</th></tr>` +
      ms.map(x=>`<tr><td><b>${esc(x.name)}</b></td><td>${esc(x.purpose)}</td><td>${esc(x.rx)}</td><td>${esc(x.rpe)}</td><td>${esc(x.hr)}</td></tr>`).join('') + `</table>
      <div class="hint">资料依据：李卓业定向亚锦赛体能准备（阈值 82–90%HRmax、把 10km 节奏拆成 6×1600m 阈值间歇、有氧后 100–150m 加速跑）；芬兰/瑞士定向队周计划（每周 2–3 次高强度、以阈值为主，1–2 次力量，山坡 5–7×800m、公路 8×4min）；极化原则（低强度 75–85%）。业余 3–4 天/周不照搬一日双练，改为每周 1 次结构化质量课轮换：阈值间歇为主，每 7–10 天最多 1 次 VO2max 间歇或越野法特莱克/爬坡间歇。</div>`;
  }
  $('#paceScaleWrap').innerHTML = `<table class="pace-table"><tr><th>配速 /km</th><th>RPE</th><th>这个配速的体感</th><th>说话测试</th><th>适合用途</th><th></th></tr>` +
    scale.map(x=>`<tr data-sec="${esc(x.sec)}"><td><b>${esc(x.pace)}</b></td><td>${esc(x.rpe)}</td><td>${esc(x.feel)}</td><td>${esc(x.talk)}</td><td>${esc(x.use)}</td><td class="pace-tags"></td></tr>`).join('') + `</table>`;
  const chosenEasy = eff.source==='user' ? eff.easy : (sug.easy||"6'00\"");
  const chosenTempo = eff.source==='user' ? eff.tempo : (sug.tempo||"5'15\"");
  paceOptions($('#calEasy'), chosenEasy, 270, 450);
  paceOptions($('#calTempo'), chosenTempo, 255, 420);
  paceOptions($('#calVo2'), eff.vo2 || sug.vo2, 230, 360);
  paceOptions($('#calRep'), eff.rep || sug.rep, 195, 330);
  paceOptions($('#calSpeed'), eff.speed || sug.speed, 160, 290);
  $('#calNote').value = eff.note || '';
  $('#paceStatus').textContent = eff.source==='user' ? '已启用自报校准' : `建议起点：easy ${sug.easy||'—'} / tempo ${sug.tempo||'—'}，可自行改选`;
  ['#calEasy','#calTempo','#calVo2','#calRep','#calSpeed'].forEach(id=>{ const el=$(id); if(el) el.onchange = syncPaceHighlight; });
  syncPaceHighlight();
}
$('#paceSave').onclick = async ()=>{
  const r = await api('/api/pace', {method:'POST', body:JSON.stringify({easy:$('#calEasy').value, tempo:$('#calTempo').value,
    vo2:$('#calVo2').value, rep:$('#calRep').value, speed:$('#calSpeed').value, note:$('#calNote').value})});
  if(r.ok){ msg('配速校准已保存，下次生成/调整计划将使用新配速'); await loadPace(); }
  else msg('保存失败：'+r.error, false);
};
$('#paceReset').onclick = async ()=>{
  if(!confirm('恢复为历史统计反推的 easy / tempo 配速？')) return;
  const r = await api('/api/pace', {method:'POST', body:JSON.stringify({action:'reset'})});
  if(r.ok){ msg('已恢复历史统计配速'); await loadPace(); }
  else msg('操作失败：'+r.error, false);
};

function shoeCard(s){
  const spec = s.spec || {};
  let st = '';
  if(s.status==='pending') st = '<span class="pending">后台生成中…（稍后自动刷新）</span>';
  else if(s.status==='failed') st = `<span class="failed">生成失败：${esc(s.error||'')}</span>`;
  const fields = [['定位','summary'],['参考重量','weight_g'],['落差','drop_mm'],['中底厚度','stack_mm'],
    ['缓震','cushion'],['板材','plate'],['甜点配速','sweet_spot_pace'],['甜点说明','sweet_spot_note'],
    ['适合路况','terrain'],['适合课表','best_use'],['不建议','avoid'],['耐久','durability_note'],
    ['计划建议','match_to_plan'],['说明','disclaimer']];
  return `<div class="shoe-card"><div class="sh-head"><b>${esc(s.name)}</b><span>${st}
    <button class="ghost" data-shoe-refresh="${esc(s.id)}" style="padding:2px 8px;font-size:11px">重新生成</button>
    <button class="ghost" data-shoe-del="${esc(s.id)}" style="padding:2px 8px;font-size:11px">删除</button></span></div>
    ${s.note?`<div class="hint">备注：${esc(s.note)}</div>`:''}
    ${Object.keys(spec).length?`<div class="spec-grid">${fields.filter(([_,k])=>spec[k]).map(([label,k])=>`<div><b>${label}：</b>${esc(spec[k])}</div>`).join('')}</div>`:''}</div>`;
}
async function loadShoes(){
  const r = await api('/api/shoes');
  shoesVer = r.version ?? null;
  const arr = r.shoes||[];
  [['road','路跑鞋','#shoeRoad'],['trail','越野跑鞋','#shoeTrail']].forEach(([key,title,sel])=>{
    const list = arr.filter(x=>x.category===key);
    $(sel).innerHTML = `<div class="shoe-group"><h4>${title}（${list.length} 双）</h4>` +
      (list.length ? list.map(shoeCard).join('') : '<div class="hint">暂无，添加一双试试</div>') + '</div>';
  });
  document.querySelectorAll('[data-shoe-del]').forEach(b=>b.onclick = async ()=>{
    if(!confirm('删除这双鞋的记录？')) return;
    await api('/api/shoes/delete', {method:'POST', body:JSON.stringify({id:b.dataset.shoeDel})});
    msg('已删除'); loadShoes();
  });
  document.querySelectorAll('[data-shoe-refresh]').forEach(b=>b.onclick = async ()=>{
    msg('已提交后台重新生成…');
    await api('/api/shoes/refresh', {method:'POST', body:JSON.stringify({id:b.dataset.shoeRefresh})});
    loadShoes();
  });
}
$('#shoeAdd').onclick = async ()=>{
  const name = $('#shoeName').value.trim();
  if(!name){ msg('请填写鞋款名称', false); return; }
  const r = await api('/api/shoes', {method:'POST', body:JSON.stringify({
    category:$('#shoeCat').value, name, note:$('#shoeNote').value})});
  if(r.ok){ msg('已添加，参数正在后台生成，稍后自动显示'); $('#shoeName').value=''; $('#shoeNote').value=''; loadShoes(); }
  else msg('添加失败：'+r.error, false);
};
