# -*- coding: utf-8 -*-
"""记录类 API：比赛日历、历史计划统计、轨迹列表与自定义轨迹。"""
from __future__ import annotations

import json
from datetime import datetime

import history_engine as he
import map_engine as me
import race_engine as racee
import week_store as ws
from web_core import BJ, DATA, memo, version_of


def get_races(req):
    req.json(200, {"races": racee.load()})


def get_history(req):
    today = datetime.now(BJ).date()
    week_s = req.arg("week").strip()
    mon = None
    if week_s:
        try:
            mon = he.monday_of(datetime.fromisoformat(week_s[:10]).date())
        except Exception:
            mon = None
    cal_y = cal_m = None
    if mon is None:
        y = m = None
        try:
            y = int(req.arg("year"))
            m = int(req.arg("month"))
        except Exception:
            pass
        if y and m and 1 <= m <= 12:
            cal_y, cal_m = y, m
            if (y, m) == (today.year, today.month):
                mon = he.monday_of(today)
            else:
                mon = he.monday_of(datetime(y, m, 1).date())
        else:
            mon = he.monday_of(today)
            cal_y, cal_m = today.year, today.month
    sig = (version_of(he.PLAN_FILE), version_of(he.GOAL_FILE), version_of(he.REVIEWS_FILE),
           version_of(he.RPE_FILE), version_of(he.ACT_FILE), version_of(ws.WEEK_FILE),
           version_of(racee.RACES_FILE))
    resp = memo(("history", mon, today, cal_y, cal_m) + sig,
                lambda: he.view(mon, today, cal_y, cal_m))
    req.json(200, resp)


def get_tracks(req):
    gpx = DATA / "gpx"
    items = []
    # 活动元数据（用于按爬升拆路跑/越野，并展示日期/距离/爬升/时长）
    meta = {}
    af = DATA / "activities" / "全部活动.json"
    if af.exists():
        try:
            for a in json.loads(af.read_text(encoding="utf-8")):
                meta[str(a.get("activityId"))] = a
        except Exception:
            pass
    try:
        custom_map = me.custom_track_map()
    except Exception:
        custom_map = {}
    if gpx.exists():
        for f in gpx.glob("*.gpx"):
            aid = f.stem
            c = custom_map.get(aid)
            if c:
                items.append({
                    "id": aid, "gpx": f"/data/gpx/{f.name}", "svg": None,
                    "date": c.get("date") or "", "time": c.get("time") or "",
                    "name": c.get("name") or "自定义轨迹",
                    "place": c.get("place") or "",
                    "distance_km": c.get("distance_km"),
                    "elevation": None, "descent": None,
                    "duration_min": c.get("duration_min"),
                    "pace": c.get("pace"), "avg_hr": None,
                    "group": "road", "garmin_type": "custom",
                    "custom": True,
                    "direction": c.get("direction") or "",
                })
                continue
            a = meta.get(aid) or {}
            elev = a.get("elevationGain")
            try:
                elev = float(elev) if elev is not None else None
            except Exception:
                elev = None
            loss = a.get("elevationLoss")
            try:
                loss = float(loss) if loss is not None else None
            except Exception:
                loss = None
            dist = a.get("distance")
            dur = a.get("duration")
            pace_txt = None
            if isinstance(dist, (int, float)) and isinstance(dur, (int, float)) and dist > 0 and dur > 0:
                psec = int(round(dur / (dist / 1000.0)))
                pace_txt = f"{psec // 60}'{psec % 60:02d}\"/km"
            # 双阈值口径：上升和下降都 <75m 记路跑；上升或下降任一 ≥75m 记越野（纯下坡也算越野）
            g75 = elev if elev is not None else 0.0
            l75 = loss if loss is not None else 0.0
            group = "trail" if (g75 >= 75 or l75 >= 75) else "road"
            items.append({
                "id": aid, "gpx": f"/data/gpx/{f.name}",
                "svg": (f"/data/tracks/{aid}.svg") if (DATA / "tracks" / f"{aid}.svg").exists() else None,
                "date": (a.get("startTimeLocal") or "")[:10],
                "name": a.get("activityName") or "",
                "distance_km": round(dist / 1000, 2) if isinstance(dist, (int, float)) else None,
                "elevation": round(elev, 0) if isinstance(elev, float) else None,
                "descent": round(loss, 0) if isinstance(loss, float) else None,
                "duration_min": round(dur / 60, 0) if isinstance(dur, (int, float)) else None,
                "pace": pace_txt,
                "avg_hr": round(float(a["averageHR"])) if isinstance(a.get("averageHR"), (int, float)) else None,
                "group": group,
                "garmin_type": (a.get("activityType") or {}).get("typeKey") or "",
            })
        items.sort(key=lambda x: (x.get("date") or "", x.get("id") or ""), reverse=True)
    road = sum(1 for x in items if x["group"] == "road")
    req.json(200, {"tracks": items,
                   "groups": {"road": road, "trail": len(items) - road}})


def post_tracks_custom(req):
    rec = me.custom_track_create(req.body)
    req.json(200, {"ok": True, "track": rec})


def post_tracks_custom_delete(req):
    me.custom_track_delete(str(req.body.get("id") or ""))
    req.json(200, {"ok": True})


def post_races(req):
    body = req.body
    action = str(body.get("action") or "add")
    if action == "add":
        races, item = racee.add(body)
        req.json(200, {"ok": True, "races": races, "item": item})
    elif action == "update":
        races = racee.update(str(body.get("id") or ""), body)
        req.json(200, {"ok": True, "races": races})
    elif action == "delete":
        races = racee.delete(str(body.get("id") or ""))
        req.json(200, {"ok": True, "races": races})
    else:
        raise RuntimeError("无效的比赛操作")


GET = {
    "/api/races": get_races,
    "/api/history": get_history,
    "/api/tracks": get_tracks,
}

POST = {
    "/api/tracks/custom": post_tracks_custom,
    "/api/tracks/custom/delete": post_tracks_custom_delete,
    "/api/races": post_races,
}
