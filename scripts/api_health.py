# -*- coding: utf-8 -*-
"""身体与训练反馈类 API：经期记录、配速校准、身体基础、跑鞋档案、RPE。"""
from __future__ import annotations

from datetime import date, datetime

import body_engine as be
import cycle_engine as ce
import garmin_sync as gsync
import pace_engine as pce
import plan_engine as pe
import training_methods as tm
from web_core import BJ, DATA, memo, version_of


def get_cycle(req):
    try:
        y = int(req.arg("year"))
        m = int(req.arg("month"))
    except Exception:
        y = m = None
    today = datetime.now(BJ).date()
    if not (y and m):
        y, m = today.year, today.month

    def _build():
        data = ce.load()
        cs, ps = ce.settings()
        return {
            "settings": {"cycle_length": cs, "period_length": ps},
            "stats": ce.stats(),
            "stats_year": ce.stats_recent_year(today),
            "today": ce.today_state(today),
            "ring": ce.ring_segments(),
            "month": ce.month_data(y, m, today),
            "periods": data.get("periods", []),
            "prediction": ce.current_prediction(today),
            "last_period": ce.last_period_summary(),
            "ovulation_windows": data.get("ovulation_windows", []),
            "phase_meta": ce.phase_meta(),
        }

    req.json(200, memo(("cycle", version_of(ce.CYCLE_FILE), y, m, today.isoformat()), _build))


def get_pace(req):
    _eff = pce.effective()
    req.json(200, {
        "effective": _eff,
        "override": pce.load_override(),
        "scale": pce.scale_view(),
        "methods": tm.methods_view(_eff),
        "suggest": {"easy": _eff.get("easy", "6'00\""), "tempo": _eff.get("tempo", "5'15\""),
                    "vo2": _eff.get("vo2", "—"), "rep": _eff.get("rep", "—"),
                    "speed": _eff.get("speed", "—")},
        "version": version_of(pce.OVERRIDE_FILE),
    })


def get_body(req):
    today_iso = datetime.now(BJ).date().isoformat()

    def _build():
        return {"body": be.load_body(),
                "zones": be.compute_zones(),
                "rhr": gsync.rhr_view(),
                "sleep": gsync.sleep_view(),
                "battery": gsync.battery_view(),
                "history": gsync.history_view(),
                "last_sync": gsync.last_status(),
                "version": version_of(be.BODY_FILE)}

    key = ("body", version_of(be.BODY_FILE), version_of(gsync.DAILY_FILE),
           version_of(gsync.STATUS_FILE), version_of(DATA / "训练总览.md"), today_iso)
    req.json(200, memo(key, _build))


def get_shoes(req):
    d = be.load_shoes()
    req.json(200, {"shoes": d.get("shoes", []),
                   "version": version_of(be.SHOES_FILE)})


def get_rpe(req):
    req.json(200, {"rpe": pe.load_json(pe.RPE_FILE, []),
                   "review_sore": pe.reviews_sore(include_all=True)})


def post_pace(req):
    body = req.body
    if body.get("action") == "reset":
        pce.clear_override()
        req.json(200, {"ok": True, "effective": pce.effective()})
        return
    easy, tempo = body.get("easy"), body.get("tempo")
    if easy in (None, "") or tempo in (None, ""):
        raise ValueError("请选择 easy 和 tempo 配速")
    pce.save_override(easy, tempo, body.get("note", ""),
                      vo2_sec=body.get("vo2"), rep_sec=body.get("rep"), speed_sec=body.get("speed"))
    req.json(200, {"ok": True, "effective": pce.effective()})


def post_cycle_settings(req):
    body = req.body
    C = int(body.get("cycle_length") or 31)
    P = int(body.get("period_length") or 7)
    if not (18 <= C <= 60) or not (1 <= P <= 15) or P >= C:
        raise RuntimeError("周期/经期长度参数不合理")
    data = ce.load()
    data["settings"] = {"cycle_length": C, "period_length": P}
    ce.save(data)
    req.json(200, {"ok": True})


def post_cycle_periods(req):
    body = req.body
    action = body.get("action", "add")
    data = ce.load()
    if action == "add":
        st, en = body.get("start"), body.get("end")
        date.fromisoformat(st)
        date.fromisoformat(en)
        if en < st:
            raise RuntimeError("结束日期早于开始日期")
        data.setdefault("periods", []).append({"start": st, "end": en})
        data["periods"].sort(key=lambda x: x["start"])
    elif action == "delete":
        st = body.get("start")
        data["periods"] = [x for x in data.get("periods", []) if x.get("start") != st]
    elif action == "mark_start":
        res = ce.mark_period_start(str(body.get("start") or "")[:10])
        req.json(200, res)
        return
    elif action == "mark_end":
        res = ce.mark_period_end(str(body.get("end") or "")[:10])
        req.json(200, res)
        return
    else:
        raise RuntimeError("无效的经期操作")
    ce.save(data)
    req.json(200, {"ok": True})


def post_body(req):
    body = req.body
    cur = be.load_body()
    for k in ("age", "hr_max_method", "hr_max_manual", "note"):
        if k in body:
            cur[k] = body[k]
    if "resting_hr" in body:
        cur["resting_hr"] = float(body["resting_hr"])
        # 前端保存时带回口径：仅当仍为「近 28 天均值」时保持自动，否则记为手动（同步不再覆盖）
        if body.get("resting_hr_source") == "garmin_28d_mean":
            cur["resting_hr_source"] = "garmin_28d_mean"
        else:
            cur["resting_hr_source"] = "manual"
            cur["resting_hr_manual_at"] = datetime.now(BJ).isoformat(timespec="seconds")
    zp = body.get("zone_pct") or {}
    if isinstance(zp, dict):
        for z, pair in zp.items():
            if z in cur.get("zone_pct", {}) and isinstance(pair, list) and len(pair) == 2:
                lo, hi = float(pair[0]), float(pair[1])
                if 0 < lo < hi <= 1:
                    cur["zone_pct"][z] = [lo, hi]
    be.save_body(cur)
    req.json(200, {"ok": True, "zones": be.compute_zones(cur)})


def post_shoes(req):
    body = req.body
    name = (body.get("name") or "").strip()
    if not name:
        raise RuntimeError("请填写鞋款名称")
    item = be.add_shoe(body.get("category", "road"), name, body.get("note", ""))
    be.generate_shoe_background(item["id"])
    req.json(200, {"ok": True, "shoe": item})


def post_shoes_refresh(req):
    sid = req.body.get("id")
    be.update_shoe(sid, status="pending", error=None)
    be.generate_shoe_background(sid)
    req.json(200, {"ok": True})


def post_shoes_delete(req):
    be.delete_shoe(req.body.get("id"))
    req.json(200, {"ok": True})


def post_rpe(req):
    body = req.body
    entry = body.get("entry") or body
    rpe = pe.add_rpe(entry, old_date=body.get("old_date"))
    req.json(200, {"ok": True, "rpe": rpe})


def post_rpe_delete(req):
    day = req.body.get("date")
    if not day:
        raise RuntimeError("缺少日期")
    rpe = pe.delete_rpe(day)
    req.json(200, {"ok": True, "rpe": rpe})


GET = {
    "/api/cycle": get_cycle,
    "/api/pace": get_pace,
    "/api/body": get_body,
    "/api/shoes": get_shoes,
    "/api/rpe": get_rpe,
}

POST = {
    "/api/pace": post_pace,
    "/api/cycle/settings": post_cycle_settings,
    "/api/cycle/periods": post_cycle_periods,
    "/api/body": post_body,
    "/api/shoes": post_shoes,
    "/api/shoes/refresh": post_shoes_refresh,
    "/api/shoes/delete": post_shoes_delete,
    "/api/rpe": post_rpe,
    "/api/rpe/delete": post_rpe_delete,
}
