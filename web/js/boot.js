'use strict';
// ---------- 定时同步：磁盘上的计划变了就自动重绘 ----------
let pollBusy = false;
async function pollPlanVersion(){
  if(pollBusy || document.hidden) return;
  pollBusy = true;
  try{
    const v = await api('/api/versions');
    if(planVer === null) planVer = v.plan ?? null;
    else if(v.plan !== planVer){
      const r = await api('/api/plan');
      if(r.version !== planVer){
        planVer = r.version;
        regularPlan = r.plan || null;
        if(curTab === 'regular') { renderRegular(r.plan); renderRegularCalendar(); }
      }
    }
    if(goalVer === null) goalVer = v.goal ?? null;
    else if(v.goal !== goalVer){
      if(curTab === 'goal'){
        const g = await api('/api/goal');
        goalVer = g.version ?? v.goal;
        renderGoal(g.plan);
      } else {
        goalVer = v.goal ?? null;
      }
    }
    if(shoesVer === null) shoesVer = v.shoes ?? null;
    else if(v.shoes !== shoesVer){
      if(curTab === 'body') loadShoes();
      else shoesVer = v.shoes ?? null;
    }
  }catch(e){ /* 服务暂时不可达时静默，下次重试 */ }
  finally{ pollBusy = false; }
}
setInterval(pollPlanVersion, 2500);
window.addEventListener('pageshow', (e)=>{
  if(e.persisted){
    refreshStatus();
    loadRegular();
    if(curTab === 'goal') loadGoal();
    if(curTab === 'cycle') loadCycle();
    if(curTab === 'history') loadHistory();
    if(curTab === 'body') { loadBody(); loadShoes(); }
    loadPace();
  }
});
document.addEventListener('visibilitychange', ()=>{
  if(!document.hidden) pollPlanVersion();
});

// ---------- 首次使用引导（示例数据模式） ----------
const OB_PRESETS = {
  ollama: {provider:'openai-compatible', endpoint:'http://127.0.0.1:11434/v1', model:'qwen2.5:14b',
    hint:'安装 Ollama 后执行 ollama pull qwen2.5:14b；endpoint 与模型名照填，apiKey 留空，数据完全不出本机。'},
  deepseek: {provider:'openai-compatible', endpoint:'https://api.deepseek.com/v1', model:'deepseek-flash',
    hint:'到 platform.deepseek.com/api_keys 创建以 sk- 开头的 API Key，填在 apiKey；模型 deepseek-flash，调用发往 DeepSeek 云端。'},
  workbuddy: {provider:'workbuddy-cloud', endpoint:'', model:'auto',
    hint:'endpoint 形如 https://<your-app>.app.workbuddy.host，publishableKey 形如 wbpk_...；需由 WorkBuddy 为该应用激活云服务后获得。'},
  custom: {provider:'openai-compatible', endpoint:'', model:'',
    hint:'任何兼容 /v1/chat/completions 的服务（如 LM Studio http://127.0.0.1:1234/v1）；apiKey 按服务要求填写。'}
};
function applyObPreset(key, fillFields){
  const p = OB_PRESETS[key] || OB_PRESETS.ollama;
  const hint = $('#obProviderHint'); if(hint) hint.textContent = p.hint;
  if(fillFields){
    if($('#obEp')) $('#obEp').value = p.endpoint;
    if($('#obModel')) $('#obModel').value = p.model;
    if($('#obKey')) $('#obKey').value = '';
    if($('#obPk')) $('#obPk').value = '';
  }
}
async function refreshOnboard(){
  const bar = $('#onboardBar'); if(!bar) return;
  let s;
  try { s = await api('/api/sample'); } catch(e){ return; }
  bar.hidden = !s.sample_mode;
  if(!s.sample_mode) return;
  let cfg = {};
  try { cfg = await api('/api/setup/config'); } catch(e){}
  const sel = $('#obProvider');
  if(sel && !sel.dataset.touched){
    const ep = cfg.endpoint || '';
    let key = 'ollama';
    if(cfg.provider_detected === 'workbuddy-cloud' || cfg.provider === 'workbuddy-cloud') key = 'workbuddy';
    else if(ep.includes('api.deepseek.com')) key = 'deepseek';
    else if(ep.includes('11434')) key = 'ollama';
    else if(ep) key = 'custom';
    sel.value = key;
    applyObPreset(key, !ep);
  }
  if(!$('#obEp').value && cfg.endpoint) $('#obEp').value = cfg.endpoint;
  if(cfg.endpoint && cfg.model) $('#obModel').value = cfg.model;
  const states = [
    ['#obStep1', s.llm_configured],
    ['#obStep2', s.tianditu_configured],
    ['#obStep3', s.garmin_configured],
  ];
  states.forEach(([sel, ok]) => {
    const el = $(sel); if(!el) return;
    el.classList.toggle('done', !!ok);
    const tag = el.querySelector('.ob-state');
    if(tag) tag.textContent = ok ? '已配置' : '待配置';
  });
}
function bindOnboard(){
  const bar = $('#onboardBar'); if(!bar) return;
  const toggle = $('#obToggle'), body = $('#obBody');
  if(toggle) toggle.onclick = () => {
    const open = body.hidden;
    body.hidden = !open;
    toggle.textContent = open ? '收起首次使用指引' : '展开首次使用指引';
  };
  const close = $('#obClose');
  if(close) close.onclick = () => { bar.hidden = true; };
  const clear = $('#obClear');
  if(clear) clear.onclick = async () => {
    if(!confirm('确认清空全部合成示例数据？只会删除示例清单中的文件，之后新增的数据不受影响。')) return;
    try {
      const r = await api('/api/sample', {method:'POST', body:JSON.stringify({action:'clear'})});
      if(!r || r.ok !== true) throw new Error((r && r.error) || '清空失败');
      msg('示例数据已清空，现在可以开始录入自己的数据或点击「同步手表」。', true, false);
      await refreshOnboard();
      await Promise.all([refreshStatus(), loadRegular(), refreshSyncStatus()]);
    } catch(e){ msg('清空失败：' + (e.message || e), false, true); }
  };
  const provSel = $('#obProvider');
  if(provSel) provSel.onchange = () => {
    provSel.dataset.touched = '1';
    applyObPreset(provSel.value, true);
  };
  const saveCfg = $('#obSaveCfg');
  if(saveCfg) saveCfg.onclick = async () => {
    saveCfg.disabled = true;
    try {
      const key = provSel ? provSel.value : 'ollama';
      const r = await api('/api/setup/config', {method:'POST', body:JSON.stringify({
        provider: (OB_PRESETS[key] || OB_PRESETS.ollama).provider,
        endpoint: $('#obEp').value.trim(),
        apiKey: $('#obKey') ? $('#obKey').value.trim() : '',
        publishableKey: $('#obPk').value.trim(),
        model: $('#obModel').value.trim()
      })});
      if(!r || r.ok !== true) throw new Error((r && r.error) || '保存失败');
      if($('#obKey')) $('#obKey').value = '';
      if($('#obPk')) $('#obPk').value = '';
      msg('AI 模型服务配置已保存在本机 config.json。', true, false);
      await Promise.all([refreshOnboard(), refreshStatus()]);
    } catch(e){ msg('保存失败：' + (e.message || e), false, true); }
    finally { saveCfg.disabled = false; }
  };
  const saveTk = $('#obSaveTk');
  if(saveTk) saveTk.onclick = async () => {
    const tk = $('#obTk').value.trim();
    if(!tk){ msg('请先填写天地图 tk（也可留空跳过，使用离线路网）。', false, false); return; }
    saveTk.disabled = true;
    try {
      const r = await api('/api/map/config', {method:'POST', body:JSON.stringify({tk})});
      if(!r || r.error) throw new Error((r && r.error) || '保存失败');
      $('#obTk').value = '';
      msg('天地图 Key 已保存在项目目录 config/tianditu-tk。', true, false);
      await refreshOnboard();
    } catch(e){ msg('保存失败：' + (e.message || e), false, true); }
    finally { saveTk.disabled = false; }
  };
  const goMap = $('#obGoMap');
  if(goMap) goMap.onclick = () => { const t = document.querySelector('.tab[data-p="tracks"]'); if(t) t.click(); };
  const saveGarmin = $('#obSaveGarmin');
  if(saveGarmin) saveGarmin.onclick = async () => {
    const key = $('#obGarminKey').value.trim();
    if(!key){ msg('请先填写佳明 Personal API Key。', false, false); return; }
    saveGarmin.disabled = true;
    try {
      const r = await api('/api/setup/garmin', {method:'POST', body:JSON.stringify({apiKey: key})});
      if(!r || r.ok !== true) throw new Error((r && r.error) || '保存失败');
      $('#obGarminKey').value = '';
      msg('佳明凭据已保存在项目目录 config/garmin。现在可以点「同步手表」。', true, false);
      await Promise.all([refreshOnboard(), refreshSyncStatus()]);
    } catch(e){ msg('保存失败：' + (e.message || e), false, true); }
    finally { saveGarmin.disabled = false; }
  };
  const syncNow = $('#obSyncNow');
  if(syncNow) syncNow.onclick = () => syncGarmin();
}

// ---------- init ----------
(async () => {
  const act = document.querySelector('.tab.active');
  if(act) curTab = act.dataset.p === 'regular' ? 'regular' : act.dataset.p;
  const sgBtn = $('#syncGarminBtn'); if(sgBtn) sgBtn.onclick = () => syncGarmin();
  const bsBtn = $('#bodySyncBtn'); if(bsBtn) bsBtn.onclick = () => syncGarmin();
  bindOnboard();
  refreshOnboard();
  refreshSyncStatus();
  await refreshStatus();
  await loadRegular();
  await pollPlanVersion();
  if(curTab === 'body') { await loadBody(); await loadShoes(); }
  loadPace();
})();
