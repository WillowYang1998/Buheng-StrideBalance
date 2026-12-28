'use strict';
// ---------- 轨迹地图：天地图在线代理 + OSM 路网离线包（合规架构） ----------
var mapTrackMeta = {};
var mapState = {
  map: null, baseLayer: null, roadLayer: null, trackGroup: null,
  mode: 'online', base: 'vec', color: 'ele', onlyTrails: false,
  selected: new Set(), areas: [], drawMode: false, drawStart: null, drawRect: null,
  tkConfigured: false, activeArea: null, legendPos: 'right',
  groups: [], editingGroup: null, tileErr: 0, tileWarn: false,
  baseLabelLayer: null,
  contour: { mode: 'off', demZoom: 13, cache: new Map(), inflight: new Map(), canvas: null, seq: 0, timer: 0, last: null, stat: null, err: '' }
};
const ELE_COLORS = () => ['--elev-1','--elev-2','--elev-3','--elev-4','--elev-5'].map(k => T()[k]);
var TRAIL_HW = new Set(['path', 'footway', 'steps', 'track', 'bridleway', 'cycleway', 'pedestrian']);

function mapHasTrack(id){ return !!mapState.selected.has(id); }
function mapStatus(text, err){
  const el = $('#mapStatus'); if(!el) return;
  if(!text){ el.className = 'map-status'; el.innerHTML = ''; return; }
  el.className = 'map-status show' + (err ? ' err' : '');
  el.textContent = text;
}
function mapHasRoads(){
  return !!(mapState.roadLayer && mapState.roadLayer.getLayers && mapState.roadLayer.getLayers().length);
}
function mapEmptyState(){
  const el = $('#mapEmpty'); if(!el) return;
  if(mapState.mode === 'offline' && !mapHasRoads()){
    el.innerHTML = `<b>当前没有离线路网数据</b>离线区域仅含 OSM 路网，不含天地图瓦片。请切回「在线底图」后点「框选保存离线区域」或「按已叠加轨迹保存」，也可点「导入本地路网」加载 Geofabrik 裁剪的 GeoJSON。`;
    el.classList.add('show');
  } else el.classList.remove('show');
}
function mapCompliance(){
  const el = $('#mapCompliance'); if(!el) return;
  const osm = '路网：© OpenStreetMap contributors (ODbL 1.0)';
  const dem = (mapState.contour && mapState.contour.mode !== 'off')
    ? ' · 等高线高程：AWS Terrain Tiles（Mapzen；SRTM、Copernicus 等公开 DEM）' : '';
  let html;
  if(mapState.mode === 'offline'){
    html = (mapHasRoads()
      ? `离线模式：仅加载本地 OSM 路网与 GPX 轨迹，不含天地图瓦片`
      : `离线模式：暂无离线路网数据（不含天地图瓦片）`) + ` · ${osm}`;
  } else if(mapState.tkConfigured){
    html = `底图：天地图（审图号以天地图官方页面公布为准） · ${osm} · 瓦片仅在线代理、不落地`;
  } else {
    html = `未配置天地图 Key，当前仅显示路网与轨迹 · ${osm} · <a href="#" id="mapComplianceKey">设置 Key</a>`;
  }
  el.innerHTML = html + dem;
  if(mapState.mode !== 'offline' && !mapState.tkConfigured){
    const a = $('#mapComplianceKey');
    if(a) a.onclick = (e) => { e.preventDefault(); openMapKeyModal(); };
  }
}
function mapLegend(){
  const el = $('#mapLegend'); if(!el) return;
  if(mapState.color !== 'ele'){ el.innerHTML = '单色轨迹'; return; }
  el.innerHTML = `按高程着色（GPX 不含心率）<div class="bar"></div><span>低 → 高</span>`;
}

// 轨迹图例：把已叠加的轨迹汇总成「MM-DD · x.xkm」清单，位置可选右侧/下侧
function legendShortDate(d){
  const s = String(d || '');
  return s.length >= 10 ? s.slice(5) : (s || '—');
}
function legendItems(){
  return sortedTrackMetas()
    .filter(t => mapState.selected.has(t.id))
    .map(t => `${legendShortDate(t.date)}${t.distance_km != null ? ' · ' + t.distance_km + 'km' : ''}`);
}
function renderTrackLegend(){
  const el = $('#mapTrackLegend'); if(!el) return;
  const items = legendItems();
  el.classList.toggle('right', mapState.legendPos !== 'bottom');
  el.classList.toggle('bottom', mapState.legendPos === 'bottom');
  el.classList.toggle('show', items.length > 0);
  if(!items.length){ el.innerHTML = ''; return; }
  el.innerHTML = `<div class="mtl-title">轨迹图例 · ${items.length} 条</div><div class="mtl-list">` +
    items.map(s => `<span class="mtl-item">${esc(s)}</span>`).join('') + `</div>`;
}

function initTrackMap(){
  if(mapState.map) return;
  if(typeof L === 'undefined'){ mapStatus('地图组件未加载', true); return; }
  // 缩放粒度：0.25 级刻度（zoomSnap），滚轮 0.25 级/格、按钮与双击 0.5 级/次（默认 zoomSnap=1 每格直接跳一整级，难停在合适尺度）
  mapState.map = L.map('trackMap', {
    preferCanvas: true, zoomControl: true,
    zoomSnap: 0.25, zoomDelta: 0.5,
    wheelPxPerZoomLevel: 180, wheelDebounceTime: 25,
    bounceAtZoomLimits: false
  }).setView([32.06, 118.80], 11);
  // 固定层级：tilePane(200) < labelsPane(260，地形注记) < contourPane(300，等高线) < roadsPane(350) < tracksPane(450)
  mapState.map.createPane('labelsPane').style.zIndex = 260;
  mapState.map.createPane('contourPane').style.zIndex = 300;
  mapState.map.createPane('roadsPane').style.zIndex = 350;
  mapState.map.createPane('tracksPane').style.zIndex = 450;
  mapState.roadRenderer = L.canvas({pane: 'roadsPane'});
  mapState.trackRenderer = L.canvas({pane: 'tracksPane'});
  mapState.trackGroup = L.featureGroup({renderer: mapState.trackRenderer}).addTo(mapState.map);
  initContourLayer();
  mapLegend();
  mapCompliance();
  refreshMapConfig();
  refreshOfflineAreas();
  refreshGroups();
  bindMapControls();
  setTimeout(() => mapState.map.invalidateSize(), 60);
  // 地图容器尺寸变化（窗口缩放、侧栏布局变化）后让 Leaflet 重算尺寸
  if(window.ResizeObserver){
    const host = document.getElementById('trackMap');
    if(host) new ResizeObserver(() => { if(mapState.map) mapState.map.invalidateSize(); }).observe(host);
  }
  // 默认不预加载任何轨迹（避免一进页面就叠加多条轨迹与天地图瓦片请求把 Key 限流）；由用户手动勾选/叠加
}

// 右侧「快速路线叠加」：多选列表，与地图共用 mapState.selected
function mapSideMetaText(t){
  const p = [];
  if(t.distance_km != null) p.push(t.distance_km + ' km');
  if(t.elevation != null) p.push('↑' + t.elevation + 'm');
  if(t.descent != null) p.push('↓' + t.descent + 'm');
  return p.join(' · ');
}
function syncMapSideCount(){
  const el = $('#mapSideCount'); if(!el) return;
  el.textContent = `已叠加 ${mapState.selected.size} 条`;
}
function syncMapTrackUI(){
  document.querySelectorAll('.map-toggle').forEach(b => {
    const on = mapHasTrack(b.dataset.track);
    b.classList.toggle('on', on);
    b.textContent = on ? '移出地图' : '叠加到地图';
  });
  document.querySelectorAll('#mapSideList input[data-track]').forEach(cb => {
    const on = mapHasTrack(cb.dataset.track);
    cb.checked = on;
    const item = cb.closest('.map-side-item');
    if(item) item.classList.toggle('on', on);
  });
  syncMapSideCount();
  renderGroupChips();
  renderGroupEditBar();
}
function sortedTrackMetas(){
  return Object.values(mapTrackMeta || {}).sort((a,b) =>
    String(b.date||'').localeCompare(String(a.date||'')) || String(b.id||'').localeCompare(String(a.id||'')));
}
function renderMapSideList(){
  const host = $('#mapSideList'); if(!host) return;
  const arr = sortedTrackMetas();
  if(!arr.length){ host.innerHTML = '<div class="map-side-empty">暂无轨迹</div>'; syncMapSideCount(); return; }
  host.innerHTML = arr.map(t => {
    const on = mapState.selected.has(t.id);
    const info = mapSideMetaText(t) || '—';
    return `<label class="map-side-item${on?' on':''}" title="${esc(t.date||'')} ${esc(t.name||'')}${t.group==='trail'?'（越野）':'（路跑）'}">
      <input type="checkbox" data-track="${esc(t.id)}"${on?' checked':''}>
      <span class="ms-main">
        <span class="ms-date">${esc(t.date||'—')}</span>
        <span class="ms-name">${esc(t.name||t.id)}</span>
        <span class="ms-info">${esc(info)}</span>
      </span>
    </label>`;
  }).join('');
  host.querySelectorAll('input[data-track]').forEach(cb => cb.onchange = async () => {
    const id = cb.dataset.track;
    const ok = await toggleMapTrack(id, cb.checked);
    if(!ok) cb.checked = mapHasTrack(id);
    syncMapTrackUI();
  });
  syncMapSideCount();
}

// ---------- 轨迹分组：命名保存选中的轨迹，点击分组直接叠加整组；支持增删成员、改名、删除 ----------
function groupDefaultName(){
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `分组 ${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
async function refreshGroups(){
  try {
    const r = await api('/api/map/groups');
    mapState.groups = r.groups || [];
  } catch(e){ mapState.groups = mapState.groups || []; }
  if(mapState.editingGroup && !mapState.groups.some(g => g.id === mapState.editingGroup)) mapState.editingGroup = null;
  renderGroupChips();
  renderGroupEditBar();
}
function groupMatchSelection(g){
  if(!g || !g.tracks || g.tracks.length !== mapState.selected.size) return false;
  return g.tracks.every(id => mapState.selected.has(id));
}
function renderGroupChips(){
  const host = $('#mapGroupChips'); if(!host) return;
  const groups = mapState.groups || [];
  const hint = $('#mapGroupHint');
  if(hint) hint.textContent = groups.length ? '点名称叠加整组，✎ 可增删成员/改名' : '勾选轨迹后点右侧按钮存为分组';
  if(!groups.length){ host.innerHTML = ''; return; }
  host.innerHTML = groups.map(g => {
    const on = groupMatchSelection(g);
    const editing = mapState.editingGroup === g.id;
    const tt = g.name + '（' + g.tracks.length + ' 条）：点击直接叠加整组轨迹';
    return `<span class="map-gchip${on?' on':''}${editing?' editing':''}" data-gid="${esc(g.id)}">
      <button type="button" class="mg-main" data-gact="apply" data-gid="${esc(g.id)}" title="${esc(tt)}">${esc(g.name)} · ${g.tracks.length}</button>
      <button type="button" class="mg-edit" data-gact="edit" data-gid="${esc(g.id)}" title="编辑分组：增删成员 / 改名 / 删除">✎</button>
    </span>`;
  }).join('');
  host.querySelectorAll('button[data-gact]').forEach(b => {
    b.onclick = (e) => {
      e.stopPropagation();
      if(b.dataset.gact === 'edit') enterGroupEdit(b.dataset.gid);
      else applyGroup(b.dataset.gid);
    };
  });
}
function renderGroupEditBar(){
  const bar = $('#mapGroupEdit'); if(!bar) return;
  const g = mapState.editingGroup ? (mapState.groups || []).find(x => x.id === mapState.editingGroup) : null;
  bar.classList.toggle('show', !!g);
  if(!g) return;
  const txt = $('#mapGroupEditText');
  if(txt) txt.innerHTML = `正在编辑分组「${esc(g.name)}」：在下方列表勾选/取消轨迹即增删成员（原 ${g.tracks.length} 条，当前已选 ${mapState.selected.size} 条），改完点「保存修改」。`;
}
// 一次性把地图叠加集合替换为给定轨迹（供点分组、进入分组编辑使用）
async function setMapSelection(ids){
  if(!mapState.trackCache) mapState.trackCache = {};
  const valid = (ids || []).filter(id => mapTrackMeta && mapTrackMeta[id]);
  const missing = valid.filter(id => !mapState.trackCache[id]);
  await Promise.all(missing.map(async id => {
    try { mapState.trackCache[id] = await api('/api/map/track?id=' + encodeURIComponent(id)); } catch(e){}
  }));
  mapState.selected = new Set(valid.filter(id => mapState.trackCache[id]));
  renderTrackLayers();
  syncMapTrackUI();
  const b = trackBounds();
  if(b && mapState.map){ mapState.map.invalidateSize(); mapState.map.fitBounds(b.pad(0.15), {animate:false}); }
}
async function applyGroup(gid){
  const g = (mapState.groups || []).find(x => x.id === gid); if(!g) return;
  mapState.editingGroup = null;
  await setMapSelection(g.tracks);
  renderGroupChips();
  renderGroupEditBar();
  mapStatus(`已按分组「${g.name}」叠加 ${mapState.selected.size} 条轨迹`);
}
async function enterGroupEdit(gid){
  const g = (mapState.groups || []).find(x => x.id === gid); if(!g) return;
  mapState.editingGroup = gid;
  await setMapSelection(g.tracks);
  renderGroupChips();
  renderGroupEditBar();
  mapStatus(`正在编辑分组「${g.name}」：勾选/取消轨迹调整成员，完成后点「保存修改」`);
}
var groupDlgState = {mode: '', id: ''};
function openGroupNameModal(mode, opts){
  opts = opts || {};
  groupDlgState = {mode, id: opts.id || ''};
  const title = $('#groupNameTitle'), hint = $('#groupNameHint'), input = $('#groupNameInput'), ok = $('#groupNameOk');
  if(!title || !input) return;
  $('#groupNameState').textContent = '';
  if(mode === 'rename'){
    title.textContent = '分组改名';
    hint.textContent = '只修改分组名称，成员轨迹保持不变。';
    ok.textContent = '保存名称';
    input.placeholder = '输入新的分组名称';
    input.value = opts.name || '';
  } else {
    title.textContent = '保存为轨迹分组';
    hint.textContent = `将把当前已叠加的 ${mapState.selected.size} 条轨迹存为一个分组（保存在本机 data/track_groups.json），之后点分组名即可一次显示整组，也可随时回来增删成员。`;
    ok.textContent = '保存分组';
    input.placeholder = '如：示例公园越野路线';
    input.value = opts.defaultName || '';
  }
  $('#groupNameModal').classList.add('open');
  setTimeout(() => { input.focus(); input.select(); }, 30);
}
function closeGroupNameModal(){ const el = $('#groupNameModal'); if(el) el.classList.remove('open'); groupDlgState = {mode: '', id: ''}; }
async function submitGroupName(){
  const st = groupDlgState; if(!st.mode) return;
  const name = ($('#groupNameInput').value || '').trim().slice(0, 40);
  if(!name){ $('#groupNameState').textContent = '请输入分组名称'; return; }
  try {
    let body;
    if(st.mode === 'rename'){
      const g = (mapState.groups || []).find(x => x.id === st.id);
      if(!g){ $('#groupNameState').textContent = '分组不存在'; return; }
      body = {action: 'save', id: st.id, name, tracks: g.tracks};
    } else {
      const tracks = Array.from(mapState.selected).filter(id => mapTrackMeta && mapTrackMeta[id]);
      if(!tracks.length){ $('#groupNameState').textContent = '请先勾选轨迹'; return; }
      body = {action: 'save', name, tracks};
    }
    const r = await api('/api/map/groups', {method:'POST', body: JSON.stringify(body)});
    closeGroupNameModal();
    await refreshGroups();
    if(st.mode === 'create') mapStatus(`已保存分组「${r.group.name}」：${r.group.tracks.length} 条轨迹`);
    else mapStatus(`分组已改名为「${r.group.name}」`);
  } catch(e){ $('#groupNameState').textContent = '保存失败：' + (e.error || '未知错误'); }
}

function refreshBaseLayer(){
  const m = mapState.map; if(!m) return;
  if(mapState.baseLayer){ m.removeLayer(mapState.baseLayer); mapState.baseLayer = null; }
  if(mapState.baseLabelLayer){ m.removeLayer(mapState.baseLabelLayer); mapState.baseLabelLayer = null; }
  mapState.tileErr = 0;
  if(mapState.mode === 'online' && mapState.tkConfigured){
    const layer = mapState.base;
    const url = `/api/map/tile?layer=${encodeURIComponent(layer)}&z={z}&x={x}&y={y}`;
    // updateWhenIdle/updateWhenZooming=false + keepBuffer=1：拖动/缩放过程中不抢发成批瓦片，减少对天地图的突发请求
    const tileOpts = {maxZoom: 18, minZoom: 3, attribution: '', updateWhenIdle: true, updateWhenZooming: false, keepBuffer: 1};
    const tl = L.tileLayer(url, tileOpts);
    tl.on('tileload', () => { if(mapState.baseLayer === tl && mapState.tileErr > 0) mapState.tileErr = 0; });
    tl.on('tileerror', () => {
      if(mapState.baseLayer !== tl || mapState.tileErr < 0) return;
      mapState.tileErr += 1;
      if(mapState.tileErr >= 8) handleBaseTileFailure(layer);
    });
    mapState.baseLayer = tl.addTo(m);
    mapState.baseLayer.bringToBack();
    // 地形晕渲不含地名注记：叠一层地形注记（cta）在 labelsPane（260），位于路网与轨迹之下
    if(layer === 'ter'){
      mapState.baseLabelLayer = L.tileLayer('/api/map/tile?layer=cta&z={z}&x={x}&y={y}', Object.assign({}, tileOpts, {pane: 'labelsPane'})).addTo(m);
    }
  }
  mapCompliance();
  mapEmptyState();
  applyRoadStyle();
}

// 底图瓦片连续失败：矢量被限流时自动降级到影像底图，并给出明确提示（不再是无提示的灰底）
function handleBaseTileFailure(layer){
  mapState.tileErr = -1;
  mapState.tileWarn = true;
  if(layer === 'vec'){
    mapState.base = 'img';
    const sel = $('#mapBase'); if(sel) sel.value = 'img';
    refreshBaseLayer();
    mapStatus('天地图「矢量」底图被限流（密钥配额受限，code 302010），已临时切换为「影像」底图；配额恢复后可切回矢量，或改用「离线路网」模式。', true);
  } else {
    mapStatus('底图瓦片加载失败：天地图密钥可能被限流或本机网络异常；可切换到「离线路网」模式继续查看已保存路网与轨迹。', true);
  }
}

// ---------- 地形高程：DEM 等高线叠加（AWS Terrain Tiles terrarium 编码；服务端代理 /api/map/dem + 本机缓存） ----------
var CONTOUR_MIN_Z = 9, CONTOUR_MAX_Z = 14, CONTOUR_CACHE_MAX = 80;
// marching squares 查表：case 位序 TL=1, TR=2, BR=4, BL=8；边号 0=上 1=右 2=下 3=左（case 5/10 鞍点单独判断）
var CONTOUR_MS = [null, [[3, 0]], [[0, 1]], [[3, 1]], [[1, 2]], null, [[0, 2]], [[3, 2]], [[2, 3]], [[0, 2]], null, [[2, 1]], [[1, 3]], [[1, 0]], [[0, 3]], null];
var CONTOUR_PAIRS_A = [[0, 1], [2, 3]], CONTOUR_PAIRS_B = [[3, 0], [1, 2]];

function contourInterval(mode, zoom){
  if(mode === 'off') return 0;
  if(mode !== 'auto') return Math.max(1, Number(mode) || 0);
  if(zoom < 11.5) return 100;
  if(zoom < 13.2) return 50;
  if(zoom < 14.5) return 20;
  return 10;
}
function contourDemZoom(zoom){ return Math.max(CONTOUR_MIN_Z, Math.min(CONTOUR_MAX_Z, Math.floor(zoom + 0.001))); }

function initContourLayer(){
  const m = mapState.map; if(!m) return;
  const c = mapState.contour;
  if(!c.canvas){
    const cv = L.DomUtil.create('canvas', 'leaflet-contour-canvas');
    cv.style.position = 'absolute';
    cv.style.pointerEvents = 'none';
    cv.style.zIndex = 1;
    m.getPane('contourPane').appendChild(cv);
    c.canvas = cv;
  }
  m.on('move', contourReposition);
  m.on('moveend resize', () => scheduleContourDraw(120));
  m.on('zoomstart', () => { if(c.canvas) c.canvas.style.display = 'none'; });
  m.on('zoomend', () => { if(c.canvas) c.canvas.style.display = ''; scheduleContourDraw(60); });
  m.on('mousemove', contourHover);
  m.on('mouseout', () => updateElevBadge(null));
  scheduleContourDraw(300);
}
function contourReposition(){
  const c = mapState.contour, m = mapState.map;
  if(c.canvas && c.last && m) L.DomUtil.setPosition(c.canvas, m.containerPointToLayerPoint([0, 0]));
}
function scheduleContourDraw(delay){
  const c = mapState.contour;
  clearTimeout(c.timer);
  c.timer = setTimeout(() => { drawContours(); }, delay == null ? 160 : delay);
}
function updateElevBadge(html){
  const el = $('#mapElev'); if(!el) return;
  if(!html){ el.classList.remove('show'); el.innerHTML = ''; return; }
  el.innerHTML = html; el.classList.add('show');
}
function contourHover(e){
  const c = mapState.contour, m = mapState.map;
  if(c.mode === 'off' || !c.last || !c.canvas || c.canvas.style.display === 'none'){ updateElevBadge(null); return; }
  const z = c.demZoom;
  const p = m.project(e.latlng, z);
  const gx = Math.floor(p.x), gy = Math.floor(p.y);
  if(gx < 0 || gy < 0){ updateElevBadge(null); return; }
  const tile = c.cache.get(z + '/' + (gx >> 8) + '/' + (gy >> 8));
  if(!tile){ updateElevBadge(null); return; }
  const v = tile[(gy & 255) * 256 + (gx & 255)];
  if(!(v === v)){ updateElevBadge(null); return; }
  updateElevBadge('海拔 <b>' + Math.round(v) + '</b> m');
}
function setContourMode(mode){
  const c = mapState.contour;
  c.mode = mode;
  if(mode === 'off'){
    c.seq++; c.last = null;
    updateElevBadge(null);
    paintContours();
    mapCompliance();
    return;
  }
  mapCompliance();
  scheduleContourDraw(0);
}

function loadDemTile(z, x, y){
  const c = mapState.contour;
  const k = z + '/' + x + '/' + y;
  if(c.cache.has(k)){
    const v = c.cache.get(k); c.cache.delete(k); c.cache.set(k, v);
    return Promise.resolve(v);
  }
  if(c.inflight.has(k)) return c.inflight.get(k);
  const p = new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const cv = document.createElement('canvas'); cv.width = 256; cv.height = 256;
        const cx = cv.getContext('2d', {willReadFrequently: true});
        cx.drawImage(img, 0, 0);
        const d = cx.getImageData(0, 0, 256, 256).data;
        const arr = new Float32Array(65536);
        for(let i = 0, j = 0; i < 65536; i++, j += 4) arr[i] = d[j] * 256 + d[j + 1] + d[j + 2] / 256 - 32768;
        c.cache.set(k, arr);
        while(c.cache.size > CONTOUR_CACHE_MAX){ const first = c.cache.keys().next().value; c.cache.delete(first); }
        c.inflight.delete(k);
        resolve(arr);
      } catch(e){ c.inflight.delete(k); reject(e); }
    };
    img.onerror = () => { c.inflight.delete(k); reject(new Error('DEM 瓦片加载失败')); };
    img.src = '/api/map/dem?z=' + z + '&x=' + x + '&y=' + y;
  });
  c.inflight.set(k, p);
  return p;
}

function fetchDemWindow(z, x0, y0, x1, y1){
  const tx0 = Math.floor(x0 / 256), tx1 = Math.floor(x1 / 256);
  const ty0 = Math.floor(y0 / 256), ty1 = Math.floor(y1 / 256);
  const max = 1 << z;
  const tasks = [];
  for(let ty = ty0; ty <= ty1; ty++) for(let tx = tx0; tx <= tx1; tx++){
    if(tx < 0 || ty < 0 || tx >= max || ty >= max) continue;
    tasks.push(loadDemTile(z, tx, ty).catch(() => null));
  }
  return Promise.all(tasks);
}

function buildDemGrid(z, x0, y0, x1, y1){
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const data = new Float32Array(w * h).fill(NaN);
  const c = mapState.contour;
  const tx0 = Math.floor(x0 / 256), tx1 = Math.floor(x1 / 256);
  const ty0 = Math.floor(y0 / 256), ty1 = Math.floor(y1 / 256);
  for(let ty = ty0; ty <= ty1; ty++) for(let tx = tx0; tx <= tx1; tx++){
    const tile = c.cache.get(z + '/' + tx + '/' + ty);
    if(!tile) continue;
    const gx0 = Math.max(x0, tx * 256), gx1 = Math.min(x1, tx * 256 + 255);
    const gy0 = Math.max(y0, ty * 256), gy1 = Math.min(y1, ty * 256 + 255);
    if(gx0 > gx1 || gy0 > gy1) continue;
    const len = gx1 - gx0 + 1;
    for(let gy = gy0; gy <= gy1; gy++){
      const src = (gy - ty * 256) * 256 + (gx0 - tx * 256);
      data.set(tile.subarray(src, src + len), (gy - y0) * w + (gx0 - x0));
    }
  }
  return { x0: x0, y0: y0, w: w, h: h, data: data };
}

// marching squares：输出各级别等高线线段（全局 DEM 像素坐标，扁平整型数组）
function marchingContours(grid, interval){
  const x0 = grid.x0, y0 = grid.y0, w = grid.w, h = grid.h, g = grid.data;
  const cw = w - 1, ch = h - 1;
  const buckets = new Map();
  for(let j = 0; j < ch; j++){
    const r0 = j * w, r1 = r0 + w;
    for(let i = 0; i < cw; i++){
      const v00 = g[r0 + i], v10 = g[r0 + i + 1], v11 = g[r1 + i + 1], v01 = g[r1 + i];
      if(!(v00 === v00) || !(v10 === v10) || !(v11 === v11) || !(v01 === v01)) continue;
      let lo = v00, hi = v00;
      if(v10 < lo) lo = v10; else if(v10 > hi) hi = v10;
      if(v11 < lo) lo = v11; else if(v11 > hi) hi = v11;
      if(v01 < lo) lo = v01; else if(v01 > hi) hi = v01;
      if(hi - lo < 1e-6) continue;
      const kEnd = Math.floor(hi / interval);
      for(let k = Math.ceil(lo / interval); k <= kEnd; k++){
        const L = k * interval;
        if(L < lo || L > hi) continue;
        const cse = (v00 >= L ? 1 : 0) | (v10 >= L ? 2 : 0) | (v11 >= L ? 4 : 0) | (v01 >= L ? 8 : 0);
        if(cse === 0 || cse === 15) continue;
        let pairs;
        if(cse === 5 || cse === 10){
          const cen = (v00 + v10 + v11 + v01) * 0.25;
          if(cse === 5) pairs = cen >= L ? CONTOUR_PAIRS_A : CONTOUR_PAIRS_B;
          else pairs = cen >= L ? CONTOUR_PAIRS_B : CONTOUR_PAIRS_A;
        } else pairs = CONTOUR_MS[cse];
        if(!pairs) continue;
        let t0 = (L - v00) / (v10 - v00), t1 = (L - v10) / (v11 - v10);
        let t2 = (L - v01) / (v11 - v01), t3 = (L - v00) / (v01 - v00);
        if(!(t0 >= 0 && t0 <= 1)) t0 = 0;
        if(!(t1 >= 0 && t1 <= 1)) t1 = 0;
        if(!(t2 >= 0 && t2 <= 1)) t2 = 0;
        if(!(t3 >= 0 && t3 <= 1)) t3 = 0;
        const gx = x0 + i, gy = y0 + j;
        let segs = buckets.get(k);
        if(!segs){ segs = []; buckets.set(k, segs); }
        for(let q = 0; q < pairs.length; q++){
          const ea = pairs[q][0], eb = pairs[q][1];
          let ax, ay, bx, by;
          if(ea === 0){ ax = gx + t0; ay = gy; } else if(ea === 1){ ax = gx + 1; ay = gy + t1; } else if(ea === 2){ ax = gx + t2; ay = gy + 1; } else { ax = gx; ay = gy + t3; }
          if(eb === 0){ bx = gx + t0; by = gy; } else if(eb === 1){ bx = gx + 1; by = gy + t1; } else if(eb === 2){ bx = gx + t2; by = gy + 1; } else { bx = gx; by = gy + t3; }
          segs.push(ax, ay, bx, by);
        }
      }
    }
  }
  const levels = [];
  buckets.forEach((segs, k) => { levels.push({ level: k * interval, major: (k % 5 === 0), segs: segs }); });
  return levels;
}

function paintContours(){
  const c = mapState.contour, m = mapState.map, cv = c.canvas;
  if(!cv || !m) return;
  const size = m.getSize();
  if(!size.x || !size.y) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(size.x * dpr), h = Math.round(size.y * dpr);
  if(cv.width !== w || cv.height !== h){
    cv.width = w; cv.height = h; cv.style.width = size.x + 'px'; cv.style.height = size.y + 'px';
  }
  L.DomUtil.setPosition(cv, m.containerPointToLayerPoint([0, 0]));
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size.x, size.y);
  if(!c.last || !c.last.levels || !c.last.levels.length) return;
  const zoom = m.getZoom();
  const scale = Math.pow(2, zoom - c.last.demZoom);
  const origin = m.project(m.containerPointToLatLng([0, 0]), zoom);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  c.last.levels.forEach(lv => {
    const segs = lv.segs;
    if(!segs.length) return;
    ctx.beginPath();
    for(let i = 0; i < segs.length; i += 4){
      const x1 = segs[i] * scale - origin.x, y1 = segs[i + 1] * scale - origin.y;
      const x2 = segs[i + 2] * scale - origin.x, y2 = segs[i + 3] * scale - origin.y;
      if((x1 < -20 && x2 < -20) || (y1 < -20 && y2 < -20) || (x1 > size.x + 20 && x2 > size.x + 20) || (y1 > size.y + 20 && y2 > size.y + 20)) continue;
      ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    }
    ctx.strokeStyle = lv.major ? 'var(--contour-major)' : 'var(--contour-minor)';
    ctx.lineWidth = lv.major ? 1.6 : 1;
    ctx.stroke();
  });
}

async function drawContours(){
  const c = mapState.contour, m = mapState.map;
  if(!c.canvas || !m) return;
  if(c.mode === 'off'){ c.seq++; c.last = null; paintContours(); return; }
  const seq = ++c.seq;
  const zoom = m.getZoom();
  const interval = contourInterval(c.mode, zoom);
  if(!interval){ c.last = null; paintContours(); return; }
  const dz = contourDemZoom(zoom);
  const size = m.getSize();
  if(!size.x || !size.y) return;
  const pad = 48;
  const tl = m.project(m.containerPointToLatLng([-pad, -pad]), dz);
  const br = m.project(m.containerPointToLatLng([size.x + pad, size.y + pad]), dz);
  const world = 256 * Math.pow(2, dz);
  const x0 = Math.max(0, Math.floor(tl.x)), y0 = Math.max(0, Math.floor(tl.y));
  const x1 = Math.min(world - 1, Math.ceil(br.x)), y1 = Math.min(world - 1, Math.ceil(br.y));
  if(x1 - x0 < 1 || y1 - y0 < 1){ c.last = null; paintContours(); return; }
  c.demZoom = dz;
  const t0 = performance.now();
  try { await fetchDemWindow(dz, x0, y0, x1, y1); }
  catch(e){ c.err = 'DEM 加载失败'; }
  if(seq !== c.seq || c.mode === 'off' || mapState.map !== m) return;
  const grid = buildDemGrid(dz, x0, y0, x1, y1);
  const levels = marchingContours(grid, interval);
  let segs = 0; levels.forEach(l => { segs += l.segs.length / 4; });
  c.last = { demZoom: dz, interval: interval, levels: levels };
  c.demZoom = dz;
  paintContours();
  c.stat = { ms: Math.round(performance.now() - t0), segs: segs, levels: levels.length, tiles: c.cache.size, demZoom: dz, interval: interval };
}

function roadStyle(hw, opacity){
  const trail = TRAIL_HW.has(hw);
  if(trail) return {color: T()['--accent'], weight: 2.2, opacity: opacity, dashArray: '5,4'};
  if(/^(motorway|trunk|primary|secondary|tertiary)/.test(hw)) return {color: T()['--sub'], weight: 1.8, opacity: opacity};
  return {color: T()['--line-strong'], weight: 1.3, opacity: opacity};
}

function applyRoadStyle(){
  if(!mapState.roadLayer || !mapState.roadLayer.eachLayer) return;
  const opacity = mapState.mode === 'offline' ? 0.95 : 0.55;
  mapState.roadLayer.eachLayer(l => {
    const hw = (l.feature && l.feature.properties && l.feature.properties.highway) || '';
    const st = roadStyle(hw, opacity);
    l.setStyle(st);
    if(mapState.onlyTrails){
      if(!TRAIL_HW.has(hw) && mapState.map.hasLayer(l)) mapState.map.removeLayer(l);
      else if(TRAIL_HW.has(hw) && !mapState.map.hasLayer(l)) mapState.map.addLayer(l);
    } else if(!mapState.map.hasLayer(l)) mapState.map.addLayer(l);
  });
  if(mapState.trackGroup) mapState.trackGroup.bringToFront();
}

function renderRoads(fc){
  const m = mapState.map; if(!m) return;
  if(mapState.roadLayer) m.removeLayer(mapState.roadLayer);
  const opacity = mapState.mode === 'offline' ? 0.95 : 0.55;
  mapState.roadLayer = L.geoJSON(fc, {
    style: f => roadStyle((f.properties && f.properties.highway) || '', opacity),
    renderer: mapState.roadRenderer,
    interactive: false
  }).addTo(m);
  applyRoadStyle();
  mapCompliance();
  mapEmptyState();
  if(mapState.trackGroup) mapState.trackGroup.bringToFront();
}

function renderTrackLayers(){
  const m = mapState.map; if(!m) return;
  mapState.trackGroup.clearLayers();
  const all = [];
  mapState.selected.forEach(id => {
    const d = mapState.trackCache && mapState.trackCache[id];
    if(d && Array.isArray(d.points)) all.push({id, points: d.points});
  });
  const eles = [];
  all.forEach(d => d.points.forEach(p => { if(p[2] != null) eles.push(p[2]); }));
  eles.sort((a,b) => a-b);
  const lo = eles.length ? eles[Math.floor(eles.length * 0.02)] : 0;
  const hi = eles.length ? eles[Math.floor(eles.length * 0.98)] : 1;
  const span = Math.max(1, hi - lo);
  const lvl = e => Math.min(4, Math.max(0, Math.floor(((e - lo) / span) * 5)));
  let segCount = 0;
  all.forEach(d => {
    const pts = d.points;
    const meta = mapTrackMeta[d.id] || {};
    const tip = `${meta.date || ''} ${meta.name || d.id}${meta.distance_km ? ' · ' + meta.distance_km + ' km' : ''}`;
    if(mapState.color !== 'ele'){
      const latlngs = pts.map(p => [p[0], p[1]]);
      L.polyline(latlngs, {color: T()['--danger'], weight: 3.2, opacity: 0.92, renderer: mapState.trackRenderer}).bindTooltip(tip).addTo(mapState.trackGroup);
    } else {
      // 同色相邻点合并成段，减少图元数量
      let i = 0;
      while(i < pts.length - 1 && segCount < 3000){
        const c = pts[i][2] == null ? 2 : lvl(pts[i][2]);
        let j = i + 1;
        while(j < pts.length - 1 && (pts[j][2] == null ? 2 : lvl(pts[j][2])) === c) j++;
        const seg = pts.slice(i, j + 1).map(p => [p[0], p[1]]);
        if(seg.length >= 2){
          L.polyline(seg, {color: ELE_COLORS()[c], weight: 3.2, opacity: 0.92, renderer: mapState.trackRenderer}).addTo(mapState.trackGroup);
          segCount++;
        }
        i = j;
      }
      L.polyline(pts.map(p => [p[0], p[1]]), {color: 'transparent', weight: 1, opacity: 0, renderer: mapState.trackRenderer})
        .bindTooltip(tip).addTo(mapState.trackGroup);
    }
    const s = pts[0], e = pts[pts.length - 1];
    L.circleMarker([s[0], s[1]], {radius: 5, color: T()['--glow'], weight: 1.5, fillColor: T()['--elev-2'], fillOpacity: 1, renderer: mapState.trackRenderer})
      .bindTooltip('起点：' + tip).addTo(mapState.trackGroup);
    L.circleMarker([e[0], e[1]], {radius: 5, color: T()['--glow'], weight: 1.5, fillColor: T()['--danger'], fillOpacity: 1, renderer: mapState.trackRenderer})
      .bindTooltip('终点：' + tip).addTo(mapState.trackGroup);
  });
  mapLegend();
  renderTrackLegend();
}

// ---------- 导出当前地图图像：底图瓦片 + 路网 + 轨迹 canvas + 图例/色条/合规署名 ----------
function canvasRoundRect(ctx, x, y, w, h, r){
  ctx.beginPath();
  if(ctx.roundRect){ ctx.roundRect(x, y, w, h, r); return; }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function drawElevLegendOnCanvas(ctx, mapRect){
  const el = $('#mapLegend'); if(!el) return;
  const r = el.getBoundingClientRect(); if(r.width < 2 || r.height < 2) return;
  const x = r.left - mapRect.left, y = r.top - mapRect.top;
  ctx.save();
  canvasRoundRect(ctx, x + 0.5, y + 0.5, r.width - 1, r.height - 1, 6);
  ctx.fillStyle = T()['--white-a94']; ctx.fill();
  ctx.strokeStyle = T()['--line']; ctx.lineWidth = 1; ctx.stroke();
  ctx.font = '11px "Segoe UI","Microsoft YaHei",sans-serif';
  ctx.textBaseline = 'top';
  if(mapState.color === 'ele'){
    ctx.fillStyle = T()['--ink'];
    ctx.fillText('按高程着色（GPX 不含心率）', x + 9, y + 6);
    const bx = x + 9, by = y + 25, bw = Math.min(150, r.width - 18), bh = 8;
    const g = ctx.createLinearGradient(bx, 0, bx + bw, 0);
    g.addColorStop(0, T()['--elev-1']); g.addColorStop(0.25, T()['--elev-2']); g.addColorStop(0.5, T()['--elev-3']);
    g.addColorStop(0.75, T()['--elev-4']); g.addColorStop(1, T()['--elev-5']);
    ctx.fillStyle = g; ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = T()['--ink']; ctx.fillText('低 → 高', x + 9, by + 11);
  } else {
    ctx.fillStyle = T()['--ink']; ctx.fillText('单色轨迹', x + 9, y + 6);
  }
  ctx.restore();
}
function drawTrackLegendOnCanvas(ctx, mapRect){
  const el = $('#mapTrackLegend');
  if(!el || !el.classList.contains('show')) return;
  const pr = el.getBoundingClientRect(); if(pr.width < 2 || pr.height < 2) return;
  const x = pr.left - mapRect.left, y = pr.top - mapRect.top;
  ctx.save();
  canvasRoundRect(ctx, x + 0.5, y + 0.5, pr.width - 1, pr.height - 1, 6);
  ctx.fillStyle = T()['--white-a95']; ctx.fill();
  ctx.strokeStyle = T()['--line']; ctx.lineWidth = 1; ctx.stroke();
  const list = el.querySelector('.mtl-list');
  const clip = list ? list.getBoundingClientRect() : null;
  const drawText = (node, useClip) => {
    const r = node.getBoundingClientRect();
    if(useClip && (r.top < clip.top - 1 || r.bottom > clip.bottom + 1)) return;
    const cs = getComputedStyle(node);
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    ctx.fillStyle = cs.color;
    ctx.textBaseline = 'middle';
    ctx.fillText(node.textContent, r.left - mapRect.left, r.top - mapRect.top + r.height / 2);
  };
  const title = el.querySelector('.mtl-title');
  if(title) drawText(title, false);
  el.querySelectorAll('.mtl-item').forEach(it => drawText(it, true));
  ctx.restore();
}
function drawComplianceOnCanvas(ctx, W, H){
  const el = $('#mapCompliance'); if(!el) return;
  const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
  if(!txt) return;
  ctx.save();
  ctx.font = '11px "Segoe UI","Microsoft YaHei",sans-serif';
  const h = 22;
  let s = txt;
  while(ctx.measureText(s).width > W - 24 && s.length > 12) s = s.slice(0, -2);
  const tw = ctx.measureText(s).width;
  ctx.fillStyle = T()['--white-a92'];
  ctx.fillRect(0, H - h, Math.min(W, tw + 20), h);
  ctx.fillStyle = T()['--ink']; ctx.textBaseline = 'middle';
  ctx.fillText(s, 9, H - h / 2);
  ctx.restore();
}
function exportMapImage(){
  initTrackMap();
  const map = mapState.map;
  if(!map){ mapStatus('地图尚未加载，无法导出', true); return; }
  const size = map.getSize();
  if(!size.x || !size.y){ mapStatus('地图尚未初始化，无法导出', true); return; }
  const scale = 2;
  const cv = document.createElement('canvas');
  cv.width = Math.round(size.x * scale);
  cv.height = Math.round(size.y * scale);
  const ctx = cv.getContext('2d');
  ctx.scale(scale, scale);
  ctx.fillStyle = T()['--surface-map']; ctx.fillRect(0, 0, size.x, size.y);
  const mapRect = map.getContainer().getBoundingClientRect();
  try {
    // 1) 天地图底图瓦片（在线模式，同源代理）；地形底图另含 cta 注记层
    [mapState.baseLayer, mapState.baseLabelLayer].forEach(bl => {
      if(!bl || !bl._tiles) return;
      const tiles = bl._tiles;
      Object.keys(tiles).forEach(k => {
        const im = tiles[k] && tiles[k].el;
        if(!im || !im.complete || !im.naturalWidth) return;
        const r = im.getBoundingClientRect();
        const x = r.left - mapRect.left, y = r.top - mapRect.top;
        if(x + r.width <= 0 || y + r.height <= 0 || x >= size.x || y >= size.y) return;
        ctx.drawImage(im, x, y, r.width, r.height);
      });
    });
    // 2) DEM 等高线叠加画布（视口定位的单画布）
    const cc = mapState.contour && mapState.contour.canvas;
    if(cc && cc.width && cc.height){
      const cr = cc.getBoundingClientRect();
      if(cr.width >= 1 && cr.height >= 1) ctx.drawImage(cc, cr.left - mapRect.left, cr.top - mapRect.top, cr.width, cr.height);
    }
    // 3) OSM 路网与轨迹（Leaflet Canvas 渲染层）
    //    注意：Leaflet 的 canvas 会按当前视图外扩并整体平移（宽度/高度可大于地图视口，带 CSS translate），
    //    不能当作「从 (0,0) 起、与视口等大」来画，否则轨道会被压缩偏移；必须按其在屏幕上的矩形定位。
    [mapState.roadRenderer, mapState.trackRenderer].forEach(rd => {
      const c = rd && rd._container;
      if(!c || !c.width || !c.height) return;
      const cr = c.getBoundingClientRect();
      if(cr.width < 1 || cr.height < 1) return;
      ctx.drawImage(c, cr.left - mapRect.left, cr.top - mapRect.top, cr.width, cr.height);
    });
    // 3) 图例、高程色条、合规署名
    drawElevLegendOnCanvas(ctx, mapRect);
    drawTrackLegendOnCanvas(ctx, mapRect);
    drawComplianceOnCanvas(ctx, size.x, size.y);
  } catch(err){
    mapStatus('导出失败：' + (err.message || '画布绘制异常'), true);
    return;
  }
  cv.toBlob(blob => {
    if(!blob){ mapStatus('导出失败：浏览器未生成图像', true); return; }
    const d = new Date(), p = n => String(n).padStart(2, '0');
    const name = `步衡_轨迹地图_${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.png`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    mapStatus('已导出当前地图图像：' + name + `（${cv.width}×${cv.height}）`);
  }, 'image/png');
}

function trackBounds(){
  const b = L.latLngBounds([]);
  mapState.selected.forEach(id => {
    const d = mapState.trackCache && mapState.trackCache[id];
    if(d && d.bounds){
      b.extend(L.latLng(d.bounds[0][0], d.bounds[0][1]));
      b.extend(L.latLng(d.bounds[1][0], d.bounds[1][1]));
    }
  });
  return b.isValid() ? b : null;
}

async function toggleMapTrack(id, force){
  initTrackMap();
  const want = (force === undefined) ? !mapState.selected.has(id) : !!force;
  if(!want){
    if(mapState.selected.delete(id)){ renderTrackLayers(); syncMapTrackUI(); }
    return true;
  }
  if(mapState.selected.has(id)) return true;
  if(!mapState.trackCache) mapState.trackCache = {};
  if(!mapState.trackCache[id]){
    try {
      mapState.trackCache[id] = await api('/api/map/track?id=' + encodeURIComponent(id));
    } catch(e){ mapStatus('轨迹解析失败：' + (e.error || '未知错误'), true); return false; }
  }
  mapState.selected.add(id);
  renderTrackLayers();
  const b = trackBounds();
  if(b){ mapState.map.invalidateSize(); mapState.map.fitBounds(b.pad(0.15), {animate:false}); }
  syncMapTrackUI();
  return true;
}

async function refreshMapConfig(){
  try {
    const s = await api('/api/map/config');
    mapState.tkConfigured = !!s.configured;
    refreshBaseLayer();
    return s;
  } catch(e){ return {}; }
}

async function refreshOfflineAreas(){
  try {
    const r = await api('/api/map/areas');
    mapState.areas = r.areas || [];
    const sel = $('#mapAreaSel');
    if(!sel) return;
    const cur = mapState.activeArea || '';
    sel.innerHTML = '<option value="">（未选择）</option>' + mapState.areas.map(a =>
      `<option value="${esc(a.id)}" ${a.id === cur ? 'selected' : ''}>${esc(a.name)} · ${a.ways} 段 · ${(a.size_bytes/1024).toFixed(0)} KB</option>`
    ).join('');
    if(mapState.mode === 'offline' && !mapState.activeArea && mapState.areas.length){
      const pick = pickOfflineArea();
      await loadOfflineArea(pick.id);
      sel.value = pick.id;
    } else mapEmptyState();
  } catch(e){ mapStatus('离线区域列表读取失败', true); }
}

function pickOfflineArea(){
  if(!mapState.areas.length) return null;
  const tb = trackBounds();
  if(tb){
    const c = tb.getCenter();
    const hit = mapState.areas.find(a => a.bbox && c.lat >= a.bbox[0] && c.lat <= a.bbox[2] && c.lng >= a.bbox[1] && c.lng <= a.bbox[3]);
    if(hit) return hit;
  }
  return mapState.areas[0];
}

async function loadOfflineArea(id){
  if(!id){
    mapState.activeArea = null;
    if(mapState.roadLayer){ mapState.map.removeLayer(mapState.roadLayer); mapState.roadLayer = null; }
    mapCompliance(); mapEmptyState();
    return;
  }
  try {
    const r = await api('/api/map/area?id=' + encodeURIComponent(id));
    mapState.activeArea = id;
    renderRoads(r.roads);
    const ab = L.latLngBounds([r.meta.bbox[0], r.meta.bbox[1]], [r.meta.bbox[2], r.meta.bbox[3]]);
    const tb = trackBounds();
    let fit = ab, outside = false;
    if(tb){
      const c = tb.getCenter();
      outside = !(c.lat >= r.meta.bbox[0] && c.lat <= r.meta.bbox[2] && c.lng >= r.meta.bbox[1] && c.lng <= r.meta.bbox[3]);
      if(outside) fit = ab.extend(tb);
    }
    mapState.map.invalidateSize(); mapState.map.fitBounds(fit, {animate:false});
    mapStatus(outside
      ? `已加载离线路网：${r.meta.name}（${r.meta.ways} 段）；当前叠加轨迹不在该区域内，可对该轨迹重新「按已叠加轨迹保存」`
      : `已加载离线路网：${r.meta.name}（${r.meta.ways} 段，不含天地图瓦片）`);
  } catch(e){ mapStatus('离线区域加载失败：' + (e.error || ''), true); }
}

function startDrawArea(){
  initTrackMap();
  mapState.drawMode = true;
  $('#mapDrawHint').classList.add('show');
  $('#mapSaveAreaBtn').classList.add('act');
  mapState.map.dragging.disable();
  mapStatus('在地图上按住并拖拽矩形框选需要保存的区域');
}
function stopDrawArea(){
  mapState.drawMode = false;
  $('#mapDrawHint').classList.remove('show');
  $('#mapSaveAreaBtn').classList.remove('act');
  if(mapState.map) mapState.map.dragging.enable();
  if(mapState.drawRect){ mapState.map.removeLayer(mapState.drawRect); mapState.drawRect = null; }
  mapState.drawStart = null;
}
function bboxPad(b, ratio){
  const la = (b[2]-b[0])*ratio, lo = (b[3]-b[1])*ratio;
  return [b[0]-la, b[1]-lo, b[2]+la, b[3]+lo];
}
// 离线区域命名弹窗：mode='create' 框选/按轨迹保存前命名；mode='rename' 重命名已有区域
var areaDlgState = { mode: '', bbox: null, id: null };
function areaDefaultName(){
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `离线区域 ${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function openAreaNameModal(mode, opts){
  opts = opts || {};
  areaDlgState = { mode, bbox: opts.bbox || null, id: opts.id || null };
  const title = $('#areaNameTitle'), hint = $('#areaNameHint'), input = $('#areaNameInput'), ok = $('#areaNameOk');
  if(!title || !input) return;
  $('#areaNameState').textContent = '';
  if(mode === 'rename'){
    title.textContent = '重命名离线区域';
    hint.textContent = '修改后的名称仅保存在本机，显示在「离线区域」下拉与列表里；路网数据不变。';
    ok.textContent = '保存名称';
    input.placeholder = '输入新的区域名称';
    input.value = opts.name || '';
  } else {
    title.textContent = '保存离线区域';
    hint.textContent = '给这块区域起个名字（仅保存在本机，显示在「离线区域」下拉里）；留空则使用默认名。';
    ok.textContent = '保存并获取路网';
    input.placeholder = '如：示例公园越野路网';
    input.value = opts.defaultName || '';
  }
  $('#areaNameModal').classList.add('open');
  setTimeout(() => { input.focus(); input.select(); }, 30);
}
function closeAreaNameModal(){
  const el = $('#areaNameModal'); if(el) el.classList.remove('open');
  areaDlgState = { mode: '', bbox: null, id: null };
}
async function submitAreaName(){
  const st = areaDlgState;
  if(!st.mode) return;
  const name = ($('#areaNameInput').value || '').trim().slice(0, 40);
  if(st.mode === 'rename'){
    const id = st.id;
    if(!name){ $('#areaNameState').textContent = '请输入名称'; return; }
    try {
      const r = await api('/api/map/area/rename', {method:'POST', body: JSON.stringify({id, name})});
      closeAreaNameModal();
      await refreshOfflineAreas();
      $('#mapAreaSel').value = id;
      mapState.activeArea = id;
      mapStatus(`已将离线区域重命名为「${r.meta.name}」`);
    } catch(e){ $('#areaNameState').textContent = '重命名失败：' + (e.error || '未知错误'); }
    return;
  }
  const bbox = st.bbox;
  closeAreaNameModal();
  await saveOfflineArea(bbox, name);
}

async function saveOfflineArea(bbox, name){
  stopDrawArea();
  const nm = String(name || '').trim().slice(0, 40);
  mapStatus('正在联网获取 OSM 路网并保存离线区域，约需 10–60 秒…');
  try {
    const r = await api('/api/map/area', {method:'POST', body: JSON.stringify({bbox, name: nm})});
    await refreshOfflineAreas();
    $('#mapAreaSel').value = r.meta.id;
    mapState.activeArea = r.meta.id;
    renderRoads(r.roads);
    mapState.map.invalidateSize();
    mapState.map.fitBounds(L.latLngBounds([r.meta.bbox[0], r.meta.bbox[1]], [r.meta.bbox[2], r.meta.bbox[3]]), {animate:false});
    mapStatus(`已保存离线区域「${r.meta.name}」：${r.meta.ways} 段路网（${(r.meta.size_bytes/1024).toFixed(0)} KB），不含天地图瓦片`);
  } catch(e){
    mapStatus('区域保存失败：' + (e.error || '网络超时') + '；可改用「导入本地路网」', true);
  }
}

function keyPoolText(s){
  if(!s || !s.configured) return '尚未配置';
  const LN = {vec: '矢量', img: '影像', ter: '地形', cva: '矢量注记', cta: '地形注记'};
  const list = (s.keys || []).map(k => {
    if(k.status === 'ok') return k.masked;
    if(k.status === 'invalid') return k.masked + '（失效，暂时跳过）';
    const ls = (k.limited_layers || []).map(x => LN[x] || x).join('/');
    return k.masked + '（' + (ls ? '仅' + ls + '图层' : '') + '限流冷却中，暂时跳过）';
  });
  const cache = s.tile_cache ? `；服务端内存短时复用瓦片 ${s.tile_cache.entries}/${s.tile_cache.max} 张（${s.tile_cache.ttl_sec}s，不写盘）` : '';
  return `已配置 ${s.count || list.length} 个 Key（按顺序优先尝试，某 Key 某图层限流时自动切换/冷却）：${list.join('、')}${cache}`;
}
function openMapKeyModal(){
  $('#mapKeyModal').classList.add('open');
  refreshMapConfig().then(s => {
    $('#mapKeyState').textContent = keyPoolText(s);
  });
}
function closeMapKeyModal(){ $('#mapKeyModal').classList.remove('open'); }

function bindMapControls(){
  const m = mapState.map;
  $('#mapMode').onchange = async (e) => {
    mapState.mode = e.target.value;
    refreshBaseLayer();
    if(mapState.mode === 'offline' && !mapState.activeArea && mapState.areas.length){
      const pick = pickOfflineArea();
      await loadOfflineArea(pick.id);
      $('#mapAreaSel').value = pick.id;
    }
    if(mapState.mode === 'online') mapStatus('');
  };
  const contourSel = $('#mapContour');
  if(contourSel){
    contourSel.value = mapState.contour.mode;
    contourSel.onchange = (e) => setContourMode(e.target.value);
  }
  $('#mapBase').onchange = (e) => {
    mapState.base = e.target.value;
    if(mapState.tileWarn){ mapState.tileWarn = false; mapStatus(''); }
    refreshBaseLayer();
  };
  $('#mapColor').onchange = (e) => { mapState.color = e.target.value; renderTrackLayers(); };
  const clearBtn = $('#mapSideClear');
  if(clearBtn) clearBtn.onclick = () => {
    if(!mapState.selected.size) return;
    mapState.selected.clear();
    renderTrackLayers();
    syncMapTrackUI();
    mapStatus('');
  };
  // 轨迹分组：存为分组 / 命名弹窗 / 编辑分组（保存修改、改名、删除、退出）
  const groupNewBtn = $('#mapGroupNew');
  if(groupNewBtn) groupNewBtn.onclick = () => {
    if(!mapState.selected.size){ mapStatus('请先在右侧列表勾选要归入分组的轨迹', true); return; }
    openGroupNameModal('create', {defaultName: groupDefaultName()});
  };
  const groupNameOk = $('#groupNameOk');
  if(groupNameOk) groupNameOk.onclick = submitGroupName;
  const groupNameCancel = $('#groupNameCancel');
  if(groupNameCancel) groupNameCancel.onclick = closeGroupNameModal;
  const groupNameClose = $('#groupNameClose');
  if(groupNameClose) groupNameClose.onclick = closeGroupNameModal;
  const groupNameInput = $('#groupNameInput');
  if(groupNameInput) groupNameInput.onkeydown = (e) => { if(e.key === 'Enter'){ e.preventDefault(); submitGroupName(); } };
  const groupSaveEdit = $('#mapGroupSaveEdit');
  if(groupSaveEdit) groupSaveEdit.onclick = async () => {
    const g = mapState.editingGroup && (mapState.groups || []).find(x => x.id === mapState.editingGroup);
    if(!g){ mapStatus('当前没有正在编辑的分组', true); return; }
    const tracks = Array.from(mapState.selected).filter(id => mapTrackMeta && mapTrackMeta[id]);
    if(!tracks.length){ mapStatus('分组至少需要一条轨迹，请先勾选', true); return; }
    try {
      const r = await api('/api/map/groups', {method:'POST', body: JSON.stringify({action:'save', id: g.id, name: g.name, tracks})});
      mapState.editingGroup = null;
      await refreshGroups();
      mapStatus(`分组「${r.group.name}」已更新：${r.group.tracks.length} 条轨迹`);
    } catch(e){ mapStatus('保存分组失败：' + (e.error || '未知错误'), true); }
  };
  const groupRenameBtn = $('#mapGroupRename');
  if(groupRenameBtn) groupRenameBtn.onclick = () => {
    const g = mapState.editingGroup && (mapState.groups || []).find(x => x.id === mapState.editingGroup);
    if(!g){ mapStatus('请先点分组上的 ✎ 进入编辑', true); return; }
    openGroupNameModal('rename', {id: g.id, name: g.name});
  };
  const groupDelBtn = $('#mapGroupDelete');
  if(groupDelBtn) groupDelBtn.onclick = async () => {
    const g = mapState.editingGroup && (mapState.groups || []).find(x => x.id === mapState.editingGroup);
    if(!g){ mapStatus('请先点分组上的 ✎ 进入编辑', true); return; }
    if(!confirm('确认删除分组「' + g.name + '」？只删除分组本身，不会删除轨迹。')) return;
    try {
      await api('/api/map/groups', {method:'POST', body: JSON.stringify({action:'delete', id: g.id})});
      mapState.editingGroup = null;
      await refreshGroups();
      mapStatus(`已删除分组「${g.name}」（轨迹本身未删除）`);
    } catch(e){ mapStatus('删除分组失败：' + (e.error || '未知错误'), true); }
  };
  const groupExitBtn = $('#mapGroupExit');
  if(groupExitBtn) groupExitBtn.onclick = () => {
    mapState.editingGroup = null;
    renderGroupChips();
    renderGroupEditBar();
    mapStatus('');
  };
  const lpSel = $('#mapLegendPos');
  if(lpSel){
    lpSel.value = mapState.legendPos;
    lpSel.onchange = (e) => { mapState.legendPos = e.target.value; renderTrackLegend(); };
  }
  const exBtn = $('#mapExportBtn');
  if(exBtn) exBtn.onclick = exportMapImage;
  $('#mapOnlyTrails').onchange = (e) => { mapState.onlyTrails = e.target.checked; applyRoadStyle(); };
  $('#mapKeyBtn').onclick = openMapKeyModal;
  $('#mapKeyClose').onclick = closeMapKeyModal;
  $('#mapKeySave').onclick = async () => {
    const tk = $('#mapKeyInput').value.trim();
    if(!tk){ mapStatus('请输入天地图 Key', true); return; }
    try {
      const s = await api('/api/map/config', {method:'POST', body: JSON.stringify({tk})});
      $('#mapKeyInput').value = '';
      $('#mapKeyState').textContent = keyPoolText(s);
      mapState.tkConfigured = true;
      refreshBaseLayer();
      mapStatus(`天地图 Key 已保存（共 ${s.count} 个，新 Key 置顶优先；被限流或失效时后台自动换下一个）`);
    } catch(e){ mapStatus('Key 保存失败：' + (e.error || ''), true); }
  };
  $('#mapKeyClear').onclick = async () => {
    await api('/api/map/config', {method:'POST', body: JSON.stringify({action:'clear'})});
    $('#mapKeyState').textContent = '已清除';
    mapState.tkConfigured = false;
    refreshBaseLayer();
  };
  $('#mapSaveAreaBtn').onclick = () => { if(mapState.drawMode) stopDrawArea(); else startDrawArea(); };
  $('#mapSaveTrackBtn').onclick = () => {
    const b = trackBounds();
    if(!b){ mapStatus('请先叠加至少一条轨迹', true); return; }
    openAreaNameModal('create', {bbox: bboxPad([b.getSouth(), b.getWest(), b.getNorth(), b.getEast()], 0.15), defaultName: areaDefaultName()});
  };
  // 命名弹窗按钮与重命名入口
  const areaNameOk = $('#areaNameOk');
  if(areaNameOk) areaNameOk.onclick = submitAreaName;
  const areaNameCancel = $('#areaNameCancel');
  if(areaNameCancel) areaNameCancel.onclick = closeAreaNameModal;
  const areaNameClose = $('#areaNameClose');
  if(areaNameClose) areaNameClose.onclick = closeAreaNameModal;
  const areaNameInput = $('#areaNameInput');
  if(areaNameInput) areaNameInput.onkeydown = (e) => { if(e.key === 'Enter'){ e.preventDefault(); submitAreaName(); } };
  const areaRenameBtn = $('#mapAreaRename');
  if(areaRenameBtn) areaRenameBtn.onclick = () => {
    const id = $('#mapAreaSel').value;
    if(!id){ mapStatus('请先在「离线区域」下拉里选择要重命名的区域', true); return; }
    const a = mapState.areas.find(x => x.id === id);
    openAreaNameModal('rename', {id, name: a ? a.name : ''});
  };
  $('#mapImportBtn').onclick = () => $('#mapImportFile').click();
  $('#mapImportFile').onchange = async (e) => {
    const f = e.target.files && e.target.files[0]; e.target.value = '';
    if(!f) return;
    try {
      const txt = await f.text();
      const gj = JSON.parse(txt);
      const name = f.name.replace(/\.(geo)?json$/i, '');
      mapStatus('正在导入本地路网 GeoJSON…');
      const r = await api('/api/map/area/import', {method:'POST', body: JSON.stringify({geojson: gj, name})});
      await refreshOfflineAreas();
      $('#mapAreaSel').value = r.meta.id;
      mapState.activeArea = r.meta.id;
      renderRoads(r.roads);
      mapState.map.invalidateSize();
    mapState.map.fitBounds(L.latLngBounds([r.meta.bbox[0], r.meta.bbox[1]], [r.meta.bbox[2], r.meta.bbox[3]]), {animate:false});
      mapStatus(`已导入「${r.meta.name}」：${r.meta.ways} 段路网（不含天地图瓦片）`);
    } catch(err){ mapStatus('导入失败：' + (err.error || err.message || 'GeoJSON 无效'), true); }
  };
  $('#mapAreaSel').onchange = (e) => loadOfflineArea(e.target.value);
  $('#mapAreaDel').onclick = async () => {
    const id = $('#mapAreaSel').value;
    if(!id){ mapStatus('请先选择要删除的离线区域', true); return; }
    const a = mapState.areas.find(x => x.id === id);
    if(!confirm('确认删除离线区域「' + (a ? a.name : id) + '」？此操作不可撤销。')) return;
    try {
      await api('/api/map/area/delete', {method:'POST', body: JSON.stringify({id})});
      $('#mapAreaSel').value = '';
      await loadOfflineArea('');
      await refreshOfflineAreas();
      mapStatus('已删除离线区域');
    } catch(e){ mapStatus('删除失败：' + (e.error || ''), true); }
  };
  m.on('mousedown', e => {
    if(!mapState.drawMode) return;
    mapState.drawStart = e.latlng;
    if(mapState.drawRect) m.removeLayer(mapState.drawRect);
    mapState.drawRect = L.rectangle(L.latLngBounds(e.latlng, e.latlng), {color:T()['--warn'], weight:2, fillOpacity:0.15}).addTo(m);
  });
  m.on('mousemove', e => {
    if(!mapState.drawMode || !mapState.drawStart || !mapState.drawRect) return;
    mapState.drawRect.setBounds(L.latLngBounds(mapState.drawStart, e.latlng));
  });
  m.on('mouseup', e => {
    if(!mapState.drawMode || !mapState.drawStart) return;
    const b = L.latLngBounds(mapState.drawStart, e.latlng);
    const s = b.getSouth(), w = b.getWest(), n = b.getNorth(), ee = b.getEast();
    stopDrawArea();
    if((n-s) < 0.001 || (ee-w) < 0.001){ mapStatus('框选区域过小，请重新框选', true); return; }
    openAreaNameModal('create', {bbox: [s, w, n, ee], defaultName: areaDefaultName()});
  });
  m.on('click', e => {
    if(!ctPickMode) return;
    const lat = +e.latlng.lat.toFixed(6), lon = +e.latlng.lng.toFixed(6);
    cancelCustomTrackPick();
    $('#ctLat').value = lat;
    $('#ctLon').value = lon;
    openCustomTrackModal();
    mapStatus(`已选择起点：${lat}, ${lon}（WGS-84）`);
  });
  bindCustomTrackControls();
  document.addEventListener('keydown', e => {
    if(e.key !== 'Escape') return;
    if(ctPickMode){ cancelCustomTrackPick(); openCustomTrackModal(); mapStatus(''); return; }
    if($('#customTrackModal').classList.contains('open')){ closeCustomTrackModal(); return; }
    if($('#groupNameModal').classList.contains('open')){ closeGroupNameModal(); return; }
    if($('#areaNameModal').classList.contains('open')){ closeAreaNameModal(); return; }
    if(mapState.drawMode) stopDrawArea();
  });
}

// ---------- 主题切换：重绘受主题影响的动态视图 ----------
window.addEventListener('buheng:themechange', () => {
  try {
    if (typeof renderBodyViz === 'function') renderBodyViz();
    if (curTab === 'body') { if (typeof loadBody === 'function') loadBody(); }
    if (curTab === 'cycle') { if (typeof loadCycle === 'function') loadCycle(); }
    if (curTab === 'tracks') {
      document.querySelectorAll('.trk img[src*="/data/tracks/"]').forEach(img => {
        const base = img.getAttribute('src').split('?')[0];
        img.setAttribute('src', base + '?theme=' + window.BUHENG_THEMES.current());
      });
      if (typeof applyRoadStyle === 'function') applyRoadStyle();
      if (typeof renderTrackLayers === 'function') renderTrackLayers();
      if (typeof mapLegend === 'function') mapLegend();
      if (mapState.contour && mapState.contour.cache) { mapState.contour.cache.clear(); if (typeof drawContours === 'function') drawContours(); }
      if (typeof renderTrackLegend === 'function') renderTrackLegend();
    }
    if (typeof loadOverview === 'function' && curTab === 'overview') loadOverview();
  } catch(e) { console.warn('theme redraw', e); }
});
