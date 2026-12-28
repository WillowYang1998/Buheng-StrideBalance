# -*- coding: utf-8 -*-
"""系统与配置类 API：运行状态、主题、评价、示例数据、模型/佳明配置、训练总览、佳明课程导出与同步。"""
from __future__ import annotations

import json
from datetime import datetime
from urllib.parse import quote

import body_engine as be
import cycle_engine as ce
import fit_export as fe
import garmin_sync as gsync
import llm_client
import map_engine as me
import plan_engine as pe
import sample_data as sd
import theme as th
from web_core import BJ, DATA, version_of


def _review_items(data, key):
    """读取某 key 的评价列表，兼容旧的 {text, updated_at} 单条格式。"""
    v = data.get(key)
    if isinstance(v, dict) and isinstance(v.get("items"), list):
        return v["items"]
    if isinstance(v, dict) and v.get("text"):
        # 旧格式：单条评价。日期取 key 里 YYYY-MM-DD，否则用 updated_at 日期
        d = key.split(":")[-1]
        if len(d) != 10 or d[4] != "-":
            d = (v.get("updated_at") or "")[:10] or datetime.now(BJ).strftime("%Y-%m-%d")
        return [{"date": d, "text": v["text"], "updated_at": v.get("updated_at", "")}]
    return []


def get_status(req):
    st = ce.today_state()
    req.json(200, {
        "llm_configured": llm_client.configured(),
        "model": llm_client.load_config().get("model", ""),
        "plan_exists": (DATA / "plan.json").exists(),
        "goal_exists": (DATA / "goal_plan.json").exists(),
        "overview_exists": (DATA / "训练总览.md").exists(),
        "gpx_count": len(list((DATA / "gpx").glob("*.gpx"))) if (DATA / "gpx").exists() else 0,
        "today": datetime.now(BJ).date().isoformat(),
        "cycle_phase": st.get("phase_name"),
        "cycle_day": st.get("cycle_day"),
    })


def get_versions(req):
    req.json(200, {
        "plan": version_of(pe.PLAN_FILE),
        "goal": version_of(pe.GOAL_FILE),
        "shoes": version_of(be.SHOES_FILE),
    })


def get_review(req):
    key = req.arg("key").strip()
    data = {}
    f = DATA / "reviews.json"
    if f.exists():
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
            data = d if isinstance(d, dict) else {}
        except Exception:
            pass
    items = _review_items(data, key) if key else []
    req.json(200, {"key": key, "items": items,
                   "text": (items[-1].get("text", "") if items else ""),
                   "updated_at": (items[-1].get("updated_at", "") if items else "")})


def get_themes(req):
    req.json(200, {"current": th.current_id(), "themes": th.load()["themes"]})


def get_sample(req):
    req.json(200, {
        "sample_mode": sd.is_sample_mode(DATA),
        "llm_configured": llm_client.configured(),
        "tianditu_configured": bool(me.tk_status().get("configured")),
        "garmin_configured": gsync.credentials_configured(),
    })


def get_setup_config(req):
    _c = llm_client.load_config()
    req.json(200, {
        "configured": llm_client.configured(),
        "provider": _c.get("provider", "auto"),
        "provider_detected": llm_client.provider_of(_c),
        "endpoint": _c.get("endpoint", ""),
        "model": _c.get("model", "auto"),
        "publishableKey_set": bool(_c.get("publishableKey")),
        "apiKey_set": bool(_c.get("apiKey")),
    })


def get_overview(req):
    f = DATA / "训练总览.md"
    txt = f.read_text(encoding="utf-8") if f.exists() else "（无数据）"
    req.json(200, {"text": txt})


def get_garmin_download(req):
    if not fe.ZIP_FILE.exists():
        req.json(404, {"ok": False, "error": "尚未导出，请先点「导出佳明课程」"})
        return
    fname = quote("步衡佳明课程.zip")
    req.send(200, fe.ZIP_FILE.read_bytes(), "application/zip", {
        "Content-Disposition": f"attachment; filename=\"buheng_garmin_workouts.zip\"; filename*=UTF-8''{fname}",
    })


def get_sync_garmin(req):
    req.json(200, {"configured": gsync.credentials_configured(),
                   "last": gsync.last_status()})


def post_sample(req):
    body = req.body
    if str(body.get("action") or "") == "clear":
        n = sd.clear_sample(DATA)
        req.json(200, {"ok": True, "removed": n, "sample_mode": sd.is_sample_mode(DATA)})
    else:
        req.json(400, {"error": "unknown action"})


def post_setup_config(req):
    body = req.body
    provider = str(body.get("provider") or "auto").strip().lower()
    ep = str(body.get("endpoint") or "").strip()
    pk = str(body.get("publishableKey") or "").strip()
    ak = str(body.get("apiKey") or "").strip()
    model = str(body.get("model") or "auto").strip() or "auto"
    if provider not in ("auto", "openai-compatible", "workbuddy-cloud"):
        req.json(400, {"error": "provider 无效"})
        return
    if not (ep.startswith("https://") or ep.startswith("http://")):
        req.json(400, {"error": "endpoint 应以 http:// 或 https:// 开头"})
        return
    probe = {"provider": provider, "endpoint": ep, "publishableKey": pk}
    if llm_client.provider_of(probe) == "workbuddy-cloud" and not pk:
        req.json(400, {"error": "WorkBuddy 云服务需要填写 publishableKey"})
        return
    if "api.deepseek.com" in ep and ak and not ak.startswith("sk-"):
        req.json(400, {"error": "DeepSeek API Key 应以 sk- 开头；带连字符的 UUID 不是 API Key，请到 platform.deepseek.com/api_keys 创建"})
        return
    cfg = {"provider": provider, "endpoint": ep, "publishableKey": pk,
           "apiKey": ak, "model": model, "temperature": 0.6,
           "_comment": "本机私有配置，已由 .gitignore 排除，请勿提交到任何仓库。"}
    llm_client.CONFIG.write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    req.json(200, {"ok": True, "configured": llm_client.configured(),
                   "provider_detected": llm_client.provider_of(cfg)})


def post_setup_garmin(req):
    key = str(req.body.get("apiKey") or "").strip()
    if not key:
        req.json(400, {"error": "请填写佳明 Personal API Key"})
        return
    import garmin_client as gc
    gc.CFG.mkdir(parents=True, exist_ok=True)
    gc.KEY_FILE.write_text(key + "\n", encoding="utf-8")
    try:
        gc.TOKEN_CACHE.unlink()
    except FileNotFoundError:
        pass
    req.json(200, {"ok": True, "configured": gsync.credentials_configured(),
                   "path": str(gc.KEY_FILE)})


def post_theme(req):
    tid = str(req.body.get("id") or "")
    if th.set_current(tid):
        req.json(200, {"ok": True, "id": tid})
    else:
        req.json(400, {"error": "unknown theme"})


def post_review(req):
    body = req.body
    key = str(body.get("key") or "").strip()
    if not key or len(key) > 100:
        raise ValueError("评价标识无效")
    f = DATA / "reviews.json"
    data = {}
    if f.exists():
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
            data = d if isinstance(d, dict) else {}
        except Exception:
            pass
    items = _review_items(data, key)
    action = str(body.get("action") or "add")
    updated = datetime.now(BJ).isoformat(timespec="seconds")
    if action == "add":
        text = str(body.get("text") or "").strip()[:5000]
        date = str(body.get("date") or "").strip()[:10]
        if not text:
            raise ValueError("评价内容不能为空")
        if not date:
            date = datetime.now(BJ).strftime("%Y-%m-%d")
        items.append({"date": date, "text": text, "updated_at": updated})
    elif action == "delete":
        idx = body.get("index")
        if isinstance(idx, int) and 0 <= idx < len(items):
            items.pop(idx)
    elif action == "update":
        idx = body.get("index")
        text = str(body.get("text") or "").strip()[:5000]
        date = str(body.get("date") or "").strip()[:10]
        if isinstance(idx, int) and 0 <= idx < len(items):
            if text:
                items[idx]["text"] = text
            if date:
                items[idx]["date"] = date
            items[idx]["updated_at"] = updated
    else:
        raise ValueError("无效的评价操作")
    data[key] = {"items": items}
    f.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    req.json(200, {"ok": True, "key": key, "items": items, "updated_at": updated})


def post_garmin_export(req):
    plans = req.body.get("plans") if isinstance(req.body.get("plans"), list) else None
    res = fe.export_all(plans)
    req.json(200, res)


def post_sync_garmin(req):
    res = gsync.sync()
    req.json(200, res)


GET = {
    "/api/status": get_status,
    "/api/versions": get_versions,
    "/api/themes": get_themes,
    "/api/review": get_review,
    "/api/sample": get_sample,
    "/api/setup/config": get_setup_config,
    "/api/overview": get_overview,
    "/api/garmin/download": get_garmin_download,
    "/api/sync/garmin": get_sync_garmin,
}

POST = {
    "/api/sample": post_sample,
    "/api/setup/config": post_setup_config,
    "/api/setup/garmin": post_setup_garmin,
    "/api/theme": post_theme,
    "/api/review": post_review,
    "/api/garmin/export": post_garmin_export,
    "/api/sync/garmin": post_sync_garmin,
}
