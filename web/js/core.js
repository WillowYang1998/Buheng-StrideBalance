'use strict';
const $ = (s) => document.querySelector(s);
const T = () => window.BUHENG_THEMES.byId[window.BUHENG_THEMES.current()].vars;
const api = async (path, opts={}) => {
  const method = (opts.method || 'GET').toUpperCase();
  let url = path;
  if(method === 'GET') url += (url.includes('?') ? '&' : '?') + '_=' + Date.now();
  const r = await fetch(url, {cache:'no-store', ...opts, headers:{'Content-Type':'application/json', ...(opts.headers||{})}});
  return r.json();
};
let curTab = 'regular';
const esc = (s) => String(s??'').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function msg(text, ok=true, sticky=false){ $('#msg').innerHTML = `<div class="msg ${ok?'ok':'err'}">${esc(text)}</div>`; if(!sticky) setTimeout(()=>$('#msg').innerHTML='', 6000); }
let raceMsgTimer = null;
// 比赛相关提示：固定显示在常规训练页月历/添加比赛三栏下方
function raceMsg(text, ok=true){
  const host = $('#raceMsg'); if(!host) return;
  if(raceMsgTimer){ clearTimeout(raceMsgTimer); raceMsgTimer = null; }
  if(!text){ host.innerHTML=''; return; }
  host.innerHTML = `<div class="msg ${ok?'ok':'err'}">${esc(text)}</div>`;
  raceMsgTimer = setTimeout(()=>{ host.innerHTML=''; raceMsgTimer = null; }, 6000);
}

// ---------- tabs ----------
document.querySelectorAll('.tab').forEach(t => t.onclick = () => {
  document.querySelectorAll('.tab').forEach(x=>x.classList.remove('active'));
  document.querySelectorAll('.panel').forEach(x=>x.classList.remove('active'));
  t.classList.add('active'); $('#p-'+t.dataset.p).classList.add('active');
  curTab = t.dataset.p === 'goal' ? 'goal' : (t.dataset.p === 'regular' ? 'regular' : t.dataset.p);
  if(t.dataset.p==='overview') loadOverview();
  if(t.dataset.p==='tracks'){ loadTracks(); initTrackMap(); }
  if(t.dataset.p==='rpe') loadRpe();
  if(t.dataset.p==='cycle') loadCycle();
  if(t.dataset.p==='goal') loadGoal();
  if(t.dataset.p==='history') loadHistory();
  if(t.dataset.p==='body') { loadBody(); loadShoes(); loadPace(); }
});

// ---------- 手表同步（佳明 → 本机：活动/轨迹/总览/静息心率） ----------
let syncing = false;
let bodyRhrAuto = true;
function fmtSyncTime(iso){ return String(iso||'').slice(5,16).replace('T',' '); }
function syncStateText(st){
  if(!st || !st.synced_at) return '尚未同步过手表';
  if(!st.ok) return `上次同步失败（${fmtSyncTime(st.synced_at)}）：${st.error||'未知错误'}`;
  let s = `上次同步 ${fmtSyncTime(st.synced_at)} · 新增活动 ${st.new_activities??0} 条`;
  if(st.new_tracks) s += `（轨迹 ${st.new_tracks} 条）`;
  if(st.failed_tracks && st.failed_tracks.length) s += ` · ${st.failed_tracks.length} 条轨迹失败`;
  if(st.resting_hr!=null) s += ` · 静息心率 ${st.resting_hr} bpm`;
  return s;
}
async function refreshSyncStatus(){
  try{
    const r = await api('/api/sync/garmin');
    const st = r.last || {};
    const txt = (r.configured === false) ? '未配置佳明凭据（config/garmin）' : syncStateText(st);
    const bad = (r.configured === false) || !!(st && st.synced_at && !st.ok);
    ['#syncState','#bodySyncState'].forEach(sel=>{
      const el = $(sel); if(!el) return;
      el.textContent = txt; el.classList.toggle('err', bad);
    });
  }catch(e){
    const el = $('#syncState'); if(el){ el.textContent = '同步状态读取失败'; el.classList.add('err'); }
  }
}
async function syncGarmin(){
  if(syncing) return;
  syncing = true;
  const btns = ['#syncGarminBtn','#bodySyncBtn'].map(s=>$(s)).filter(Boolean);
  const labels = btns.map(b=>b.textContent);
  btns.forEach(b=>{ b.disabled = true; b.textContent = '同步中…'; });
  const slowTimer = setTimeout(()=>{ btns.forEach(b=>{ if(b.disabled) b.textContent = '同步中（佳明接口响应较慢，请稍候）…'; }); }, 10000);
  try{
    const r = await api('/api/sync/garmin', {method:'POST', body:'{}'});
    if(!r || r.ok !== true) throw new Error((r && r.error) || '同步失败');
    let t = `已同步：新增活动 ${r.new_activities??0} 条`;
    if(r.new_tracks) t += `，导出轨迹 ${r.new_tracks} 条`;
    if(r.resting_hr!=null) t += `，近 ${r.rhr_days} 天静息心率均值 ${r.resting_hr} bpm`;
    if(r.failed_tracks && r.failed_tracks.length) t += `；${r.failed_tracks.length} 条轨迹未导出（${r.failed_tracks.map(x=>x.reason).join('、')}）`;
    if(r.warnings && r.warnings.length) t += `；${r.warnings.join('；')}`;
    msg(t + `（用时 ${r.duration_s}s）`, true, false);
    await Promise.all([refreshStatus(), loadBody()]);
    if(curTab === 'tracks') await loadTracks();
    if(curTab === 'overview') await loadOverview();
    await refreshSyncStatus();
    if(typeof refreshOnboard === 'function') await refreshOnboard();
  }catch(e){
    const m = (e && (e.error || e.message)) ? (e.error || e.message) : '未知错误';
    msg('同步失败：' + m, false, true);
    await refreshSyncStatus();
  }finally{
    clearTimeout(slowTimer);
    syncing = false;
    btns.forEach((b,i)=>{ b.disabled = false; b.textContent = labels[i]; });
  }
}

async function refreshStatus(){
  const s = await api('/api/status');
  $('#status').innerHTML = `模型：${esc(s.model||'未配置')}　|　LLM：${s.llm_configured?'已配置':'<b style="color:var(--danger)">未配置</b>'}　|　常规计划：${s.plan_exists?'有':'无'}　|　目标计划：${s.goal_exists?'有':'无'}　|　今日阶段：${esc(s.cycle_phase||'—')}${s.cycle_day?`（第${s.cycle_day}天）`:''}　|　今天：${s.today}`;
  return s;
}
