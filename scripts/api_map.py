# -*- coding: utf-8 -*-
"""地图与轨迹资源类 API：天地图/高程代理、离线路网区域、轨迹解析分组，以及 `/data/` 静态数据服务。

合规口径：天地图 Key 只留在服务端；`/data/` 拒绝隐藏路径段并做目录逃逸校验。
"""
from __future__ import annotations

import json

import map_engine as me
import theme as th
from web_core import DATA, etag_matches, etag_of_stat, memo, version_of


def get_map_config(req):
    req.json(200, me.tk_status())


def get_map_tile(req):
    try:
        layer = req.arg("layer", "vec")
        z, x, y = int(req.arg("z", "-1")), int(req.arg("x", "-1")), int(req.arg("y", "-1"))
        raw, ctype = me.fetch_tile(layer, z, x, y)
        req.send(200, raw, ctype, {"Cache-Control": "public, max-age=3600"})
    except me.TileRateLimited as ex:
        req.send(429, json.dumps({"error": str(ex) or "天地图密钥被限流", "code": 302010, "detail": "服务端已按 Key 池切换并限制并发/短时复用瓦片；瞬时限流通常数秒内自动恢复，若全部 Key 持续被限流请稍后重试或添加新 Key"}, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8", {"Retry-After": "10"})
    except me.TileKeyInvalid as ex:
        req.send(403, json.dumps({"error": str(ex), "detail": "密钥无效或未授权，请检查或添加新 Key"}, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")
    except ValueError as ex:
        req.json(400, {"error": str(ex)})
    except Exception:
        req.send(502, b"")


def get_map_dem(req):
    try:
        z, x, y = int(req.arg("z", "-1")), int(req.arg("x", "-1")), int(req.arg("y", "-1"))
        raw = me.fetch_dem_tile(z, x, y)
        req.send(200, raw, "image/png", {"Cache-Control": "public, max-age=86400"})
    except ValueError as ex:
        req.json(400, {"error": str(ex)})
    except FileNotFoundError as ex:
        req.json(404, {"error": str(ex)})
    except Exception:
        req.send(502, b"")


def get_map_track(req):
    tid = req.arg("id")
    try:
        req.json(200, me.track_geojson(tid))
    except (ValueError, FileNotFoundError) as ex:
        req.json(400, {"error": str(ex)})


def get_map_areas(req):
    req.json(200, {"areas": me.area_list(), "attribution": me.ATTRIBUTION_OSM})


def get_map_groups(req):
    req.json(200, {"groups": me.group_list()})


def get_map_area(req):
    aid = req.arg("id")
    try:
        req.json(200, me.area_get(aid))
    except (ValueError, FileNotFoundError) as ex:
        req.json(400, {"error": str(ex)})


def post_map_config(req):
    body = req.body
    if body.get("action") == "clear":
        me.clear_tk()
    else:
        me.set_tk(str(body.get("tk") or ""))
    req.json(200, me.tk_status())


def post_map_area(req):
    res = me.area_create(req.body.get("bbox"), str(req.body.get("name") or ""))
    req.json(200, res)


def post_map_area_import(req):
    body = req.body
    res = me.area_import(body.get("geojson"), str(body.get("name") or "本地路网"), body.get("bbox"))
    req.json(200, res)


def post_map_area_delete(req):
    me.area_delete(str(req.body.get("id") or ""))
    req.json(200, {"ok": True})


def post_map_area_rename(req):
    body = req.body
    res = me.area_rename(str(body.get("id") or ""), str(body.get("name") or ""))
    req.json(200, res)


def post_map_groups(req):
    body = req.body
    if str(body.get("action") or "save") == "delete":
        me.group_delete(str(body.get("id") or ""))
        req.json(200, {"ok": True})
        return
    res = me.group_save(str(body.get("id") or "").strip() or None,
                        str(body.get("name") or ""), body.get("tracks"))
    req.json(200, {"ok": True, "group": res["group"]})


def serve_data(req):
    rel = req.path[len("/data/"):]
    if any(seg.startswith(".") for seg in rel.split("/")):
        req.send(404, b"")
        return
    f = DATA / rel
    if f.exists() and f.is_file() and (DATA.resolve() in f.resolve().parents):
        ctype = "application/gpx+xml" if f.suffix == ".gpx" else (
            "image/svg+xml" if f.suffix == ".svg" else "application/octet-stream")
        st = f.stat()
        is_track_svg = f.suffix.lower() == ".svg" and rel.startswith("tracks/")
        tid = None
        etag = etag_of_stat(st)
        theme_ver = version_of(th.SRC)
        if is_track_svg:
            ids = memo(("theme_ids", theme_ver), th.by_id)
            tid = req.arg("theme", None)
            if tid not in ids:
                tid = memo(("theme_cur", theme_ver, version_of(th.CURRENT_FILE)), th.current_id)
            etag = '"%s-%s-%x"' % (etag.strip('"'), tid, theme_ver)
        extra = {"ETag": etag, "Cache-Control": "no-cache"}
        if etag_matches(req.handler.headers.get("If-None-Match"), etag):
            req.send(304, b"", ctype, extra)
            return
        if is_track_svg:
            raw = memo(("svg", rel, st.st_mtime_ns, st.st_size, tid, theme_ver),
                       lambda: th.recolor_svg(f.read_bytes().decode("utf-8"), tid).encode("utf-8"))
        else:
            raw = f.read_bytes()
        req.send(200, raw, ctype, extra)
    else:
        req.send(404, b"")


GET = {
    "/api/map/config": get_map_config,
    "/api/map/tile": get_map_tile,
    "/api/map/dem": get_map_dem,
    "/api/map/track": get_map_track,
    "/api/map/areas": get_map_areas,
    "/api/map/groups": get_map_groups,
    "/api/map/area": get_map_area,
}

POST = {
    "/api/map/config": post_map_config,
    "/api/map/area": post_map_area,
    "/api/map/area/import": post_map_area_import,
    "/api/map/area/delete": post_map_area_delete,
    "/api/map/area/rename": post_map_area_rename,
    "/api/map/groups": post_map_groups,
}
