'use strict';
// ---------- 总览 / 轨迹 ----------
async function loadOverview(){
  const r = await api('/api/overview');
  const src = r.text||'（无数据）';
  const host = $('#ovText');
  if(window.BUHENG_MD && typeof window.BUHENG_MD.render === 'function') host.innerHTML = window.BUHENG_MD.render(src);
  else host.textContent = src;
}
async function loadTracks(){
  const r = await api('/api/tracks');
  const arr = r.tracks||[];
  const host = $('#trackList');
  if(!arr.length){ host.innerHTML = '<p class="hint">暂无轨迹</p>'; return; }
  const sections = [
    {key:'road', title:'路跑（累计上升和下降均 <75m）', tip:'与训练总览同口径；按配速衡量', cls:'road'},
    {key:'trail', title:'越野跑（累计上升或下降 ≥75m）', tip:'任一超阈值即算越野，含纯下坡；按爬升/下降与时长衡量', cls:'trail'}
  ];
  host.innerHTML = sections.map(g=>{
    const list = arr.filter(t=>(t.group||'trail')===g.key);
    if(!list.length) return '';
    const cards = list.map(t=>{
      const info = [];
      if(t.distance_km!=null) info.push(`${esc(t.distance_km)} km`);
      if(t.elevation!=null) info.push(`↑${esc(t.elevation)}m`);
      if(t.descent!=null) info.push(`↓${esc(t.descent)}m`);
      if(t.duration_min!=null) info.push(`${esc(t.duration_min)} 分钟`);
      if(t.pace) info.push(`${esc(t.pace)}`);
      if(t.avg_hr) info.push(`均心率 ${esc(t.avg_hr)}`);
      return `<div class="trk">
        ${t.svg?`<a href="${t.svg}" target="_blank" title="查看大图"><img src="${t.svg}" alt="轨迹图" loading="lazy"></a>`:'<div class="trk-nosvg">无轨迹图</div>'}
        <div class="trk-meta">
          <div class="trk-date"><b>${esc(t.date||'—')}</b>${t.time?` <span class="hint">${esc(t.time)}</span>`:''}${t.custom?' <span class="trk-custom-tag" title="在轨迹页手动添加的自定义轨迹">自定义</span>':''} <span class="hint">${esc(t.name||'')}${t.custom && t.place ? ' · ' + esc(t.place) : ''}</span></div>
          <div class="trk-info">${info.join(' · ')||'—'}</div>
          <div class="trk-links"><a href="${t.gpx}" download>下载 GPX</a>${t.svg?` · <a href="${t.svg}" target="_blank">轨迹大图</a>`:''} · <button type="button" class="map-toggle ${mapHasTrack(t.id)?'on':''}" data-track="${esc(t.id)}">${mapHasTrack(t.id)?'移出地图':'叠加到地图'}</button>${t.custom?` · <button type="button" class="trk-del" data-del="${esc(t.id)}" title="删除这条自定义轨迹（仅本机）">删除</button>`:''}</div>
        </div>
      </div>`;
    }).join('');
    return `<div class="trk-group">
      <h3><span class="badge ${g.cls}">${g.cls==='road'?'路跑':'越野'}</span> ${esc(g.title)} <span class="hint">· ${list.length} 条 · ${esc(g.tip)}</span></h3>
      <div class="grid">${cards}</div>
    </div>`;
  }).join('');
  mapTrackMeta = {};
  arr.forEach(t => { mapTrackMeta[t.id] = t; });
  renderMapSideList();
  document.querySelectorAll('.map-toggle').forEach(b => b.onclick = async () => {
    await toggleMapTrack(b.dataset.track);
    syncMapTrackUI();
  });
  document.querySelectorAll('.trk-del').forEach(b => b.onclick = async () => {
    const id = b.dataset.del;
    const rec = mapTrackMeta[id] || {};
    if(!confirm(`确认删除自定义轨迹「${rec.name || id}」？只删除这条手动添加的记录，原始轨迹不受影响。`)) return;
    try {
      const r = await api('/api/tracks/custom/delete', {method:'POST', body: JSON.stringify({id})});
      if(r && r.error) throw r;
      mapState.selected.delete(id);
      if(mapState.trackCache) delete mapState.trackCache[id];
      renderTrackLayers();
      await loadTracks();
      syncMapTrackUI();
      await refreshGroups();
      mapStatus('已删除自定义轨迹');
    } catch(e){ mapStatus('删除失败：' + (e.error || e.message || '未知错误'), true); }
  });
}

// ---------- 自定义轨迹：比赛不允许佩戴手表时，按时间/地点生成匀速直线跑 ----------
let ctPickMode = false;
function parsePaceToSec(v){
  let s = String(v ?? '').trim().replace(/[’′]/g, "'").replace(/[“”″]/g, '"');
  if(!s) return null;
  let m = s.match(/^(\d{1,2})\s*[:']\s*(\d{1,2})\s*"?$/);
  if(m){ const mm = +m[1], ss = +m[2]; if(ss >= 60) return null; return mm * 60 + ss; }
  m = s.match(/^(\d+(?:\.\d+)?)$/);
  if(m) return Math.round(parseFloat(m[1]) * 60);
  return null;
}
function fmtPaceSec(sec){ return `${Math.floor(sec / 60)}'${String(sec % 60).padStart(2, '0')}"`; }
function fillCustomTrackDefaults(){
  const d = new Date(), p = n => String(n).padStart(2, '0');
  if(!$('#ctDate').value) $('#ctDate').value = localISO(d);
  if(!$('#ctTime').value) $('#ctTime').value = `${p(d.getHours())}:${p(d.getMinutes())}`;
  if($('#ctLat').value === '' || $('#ctLon').value === ''){
    if(mapState.map){
      const c = mapState.map.getCenter();
      $('#ctLat').value = c.lat.toFixed(6);
      $('#ctLon').value = c.lng.toFixed(6);
    }
  }
}
function updateCustomTrackSummary(){
  const sum = $('#ctSummary'); if(!sum) return;
  const dur = parseFloat($('#ctDuration').value), pace = parsePaceToSec($('#ctPace').value);
  const dirSel = $('#ctDir');
  const dir = dirSel && dirSel.selectedOptions[0] ? dirSel.selectedOptions[0].textContent : '东';
  const lat = parseFloat($('#ctLat').value), lon = parseFloat($('#ctLon').value);
  if(!(dur >= 0.5 && dur <= 600)){ sum.textContent = '时长需在 0.5–600 分钟之间'; return; }
  if(!pace || pace < 120 || pace > 1800){ sum.textContent = '配速格式如 6\'00" 或 6:00（2\'00"–30\'00"/km）'; return; }
  const dist = dur * 60 / pace;
  const pts = Math.max(4, Math.round(dur * 60 / 5)) + 1;
  const pos = (isFinite(lat) && isFinite(lon)) ? `起点 ${lat.toFixed(6)}, ${lon.toFixed(6)}（WGS-84）` : '尚未选择起点';
  sum.innerHTML = `预计：<b>${esc(+dur.toFixed(2))} 分钟</b> · <b>${esc(fmtPaceSec(pace))}/km</b> → <b>${dist.toFixed(2)} km</b> · 方向 ${esc(dir)}（直线）· ${pts} 个点 ｜ ${esc(pos)}`;
}
function openCustomTrackModal(){
  fillCustomTrackDefaults();
  $('#ctState').textContent = '';
  updateCustomTrackSummary();
  $('#customTrackModal').classList.add('open');
  setTimeout(() => { const f = $('#ctDate'); if(f) f.focus(); }, 30);
}
function closeCustomTrackModal(){ const el = $('#customTrackModal'); if(el) el.classList.remove('open'); }
function cancelCustomTrackPick(){
  ctPickMode = false;
  if(mapState.map){ const mc = mapState.map.getContainer(); if(mc) mc.classList.remove('picking-point'); }
}
function startCustomTrackPick(){
  if(!mapState.map){ mapStatus('地图未初始化', true); return; }
  closeCustomTrackModal();
  ctPickMode = true;
  const mc = mapState.map.getContainer();
  if(mc) mc.classList.add('picking-point');
  mapStatus('请在地图上点击选择自定义轨迹的起点（Esc 取消）');
}
async function submitCustomTrack(){
  const state = $('#ctState');
  const date = $('#ctDate').value, time = $('#ctTime').value || '07:00';
  if(!date){ state.textContent = '请选择日期'; return; }
  const lat = parseFloat($('#ctLat').value), lon = parseFloat($('#ctLon').value);
  if(!isFinite(lat) || !isFinite(lon)){ state.textContent = '请填写或在地图上选择起点'; return; }
  if(lat < -90 || lat > 90 || lon < -180 || lon > 180){ state.textContent = '起点经纬度超出范围'; return; }
  const dur = parseFloat($('#ctDuration').value);
  if(!(dur >= 0.5 && dur <= 600)){ state.textContent = '时长需在 0.5–600 分钟之间'; return; }
  const pace = parsePaceToSec($('#ctPace').value);
  if(!pace || pace < 120 || pace > 1800){ state.textContent = '配速格式如 6\'00" 或 6:00（2\'00"–30\'00"/km）'; return; }
  const payload = {
    date, time,
    name: ($('#ctName').value || '').trim(),
    place: ($('#ctPlace').value || '').trim(),
    lat, lon, duration_min: dur, pace_sec: pace,
    bearing_deg: parseFloat($('#ctDir').value)
  };
  state.textContent = '正在生成…';
  $('#ctSave').disabled = true;
  try {
    const r = await api('/api/tracks/custom', {method:'POST', body: JSON.stringify(payload)});
    if(r && r.error) throw r;
    closeCustomTrackModal();
    await loadTracks();
    await toggleMapTrack(r.track.id, true);
    syncMapTrackUI();
    const t = r.track;
    mapStatus(`已添加自定义轨迹「${t.name}」：${t.date} ${t.time} · ${t.distance_km} km · ${t.duration_min} 分钟 · ${t.pace} · 方向 ${t.direction}`);
  } catch(e){ state.textContent = '生成失败：' + (e.error || e.message || '未知错误'); }
  finally { $('#ctSave').disabled = false; }
}
function bindCustomTrackControls(){
  const btn = $('#trackCustomBtn'); if(!btn) return;
  btn.onclick = openCustomTrackModal;
  $('#ctClose').onclick = closeCustomTrackModal;
  $('#ctCancel').onclick = closeCustomTrackModal;
  $('#ctSave').onclick = submitCustomTrack;
  $('#ctPickMap').onclick = startCustomTrackPick;
  $('#ctCenter').onclick = () => {
    if(!mapState.map) return;
    const c = mapState.map.getCenter();
    $('#ctLat').value = c.lat.toFixed(6);
    $('#ctLon').value = c.lng.toFixed(6);
    updateCustomTrackSummary();
  };
  ['#ctDuration','#ctPace','#ctDir','#ctLat','#ctLon','#ctPlace','#ctName'].forEach(sel => {
    const el = $(sel);
    if(el){ el.oninput = updateCustomTrackSummary; el.onchange = updateCustomTrackSummary; }
  });
  ['#ctDate','#ctTime'].forEach(sel => {
    const el = $(sel);
    if(el) el.onchange = updateCustomTrackSummary;
  });
}
