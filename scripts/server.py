# -*- coding: utf-8 -*-
"""步衡本地服务（Python 标准库，零依赖）。

启动：python -B server.py  [--port 8766]
页面：http://127.0.0.1:8766/
API：
  GET  /api/status              - LLM 配置状态、数据就绪状态
  GET  /api/plan                - 当前计划
  POST /api/plan/generate       - 生成新计划（备份旧计划）
  POST /api/plan/adjust         - 基于变更重排（可用时长/新数据）
  GET  /api/overview            - 训练总览
  GET  /api/rpe                 - RPE 列表
  POST /api/rpe                 - 新增/更新 RPE
  GET  /api/tracks              - 轨迹列表（含本机自定义轨迹）
  POST /api/tracks/custom       - 生成自定义直线轨迹 GPX（默认 5 分钟、6'00"/km、向东）
  POST /api/tracks/custom/delete - 删除自定义轨迹（仅 custom_ 前缀）
  POST /api/garmin/export       - 把常规/目标计划导出为佳明 FIT 训练课程
  GET  /api/garmin/download     - 下载导出课程的 zip 包
  POST /api/sync/garmin         - 从佳明手表增量同步：新活动/轨迹、训练总览、身体状态（静息心率）
  GET  /api/sync/garmin         - 上次同步状态与凭据是否就绪
  GET  /api/pace                - 配速校准量表与当前生效配速
  POST /api/pace                - 保存/重置自报校准的 easy、tempo 配速
  GET  /api/races               - 已报名比赛列表（比赛日历）
  POST /api/races               - 添加/修改/删除比赛
  POST /api/plan/delete_week    - 删除某周已保存的计划留档（历史计划页「删除本周计划」）
  GET  /api/sample              - 是否处于示例数据模式与三步指引完成状态
  POST /api/sample              - 清空合成示例数据（只删示例清单内文件）
  GET  /api/setup/config        - 读取 AI 模型服务配置状态（不回传密钥）
  POST /api/setup/config        - 保存 AI 模型服务配置到本机 config.json
  POST /api/setup/garmin        - 保存佳明 Personal API Key 到项目内 config/garmin
  GET  /api/history             - 历史计划：月历标记、当周计划、评价/RPE/活动、比赛统计
  GET  /api/map/config          - 天地图 Key 本机配置状态（只回传掩码）
  POST /api/map/config          - 设置/清除天地图 Key（仅存项目内 config\\tianditu-tk（已 gitignore））
  GET  /api/map/tile            - 代理天地图 WMTS 瓦片（Key 不下发前端、瓦片不落盘；内存短时复用 + 上游限并发）
  GET  /api/map/dem             - 代理 AWS Terrain Tiles DEM（terrarium PNG，公开高程数据，本机缓存 data/dem_cache）
  GET  /api/map/track           - 解析 GPX 为 WGS-84 点数组
  GET  /api/map/areas           - 离线 OSM 路网区域列表
  GET  /api/map/area            - 读取离线区域路网
  POST /api/map/area            - 按 bbox 联网获取 OSM 路网并存为离线区域包
  POST /api/map/area/delete     - 删除离线区域包

架构：本文件只做入口与路由装配；HTTP 基础层（请求封装、静态资源、分发）在 web_core.py，
具体 API 按领域拆在 api_system / api_plan / api_health / api_records / api_map。
"""
from __future__ import annotations

import argparse
import os
import sys
from http.server import ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import api_health
import api_map
import api_plan
import api_records
import api_system
import sample_data as sd
import web_core
from web_core import BJ, DATA, ROOT, WEB, Handler, json_bytes

ROUTE_MODULES = (api_system, api_plan, api_health, api_records, api_map)


def build_routes():
    """汇总各领域模块的 GET/POST 路由表，装配到 Handler；重复注册直接报错，避免静默覆盖。"""
    gets = {"/": web_core.serve_index, "/index.html": web_core.serve_index}
    posts = {}
    for mod in ROUTE_MODULES:
        for path, fn in mod.GET.items():
            if path in gets:
                raise RuntimeError("重复的 GET 路由：" + path)
            gets[path] = fn
        for path, fn in mod.POST.items():
            if path in posts:
                raise RuntimeError("重复的 POST 路由：" + path)
            posts[path] = fn
    Handler.get_routes = gets
    Handler.post_routes = posts
    Handler.get_prefixes = (
        ("/static/", web_core.serve_static),
        ("/data/", api_map.serve_data),
    )
    return gets, posts


class QuietHTTPServer(ThreadingHTTPServer):
    """客户端提前断连（ConnectionError 家族）不打印回溯；其余异常照常输出，便于排障。"""
    daemon_threads = True

    def handle_error(self, request, client_address):
        et = sys.exc_info()[0]
        if et is not None and issubclass(et, (ConnectionError, TimeoutError)):
            return
        super().handle_error(request, client_address)


def main():
    # pythonw 无控制台窗口启动时 sys.stdout/stderr 为 None，指向空设备避免打印报错
    if sys.stdout is None or sys.stderr is None:
        _null = open(os.devnull, "w", encoding="utf-8")
        if sys.stdout is None:
            sys.stdout = _null
        if sys.stderr is None:
            sys.stderr = _null
    # 首次启动（data/ 为空且未初始化）时写入合成示例数据，避免空白工作台
    try:
        sd.init_if_empty(DATA)
    except Exception:
        pass
    build_routes()
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8766)
    args = ap.parse_args()
    srv = QuietHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"步衡本地服务已启动: http://127.0.0.1:{args.port}/")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("已停止")
        srv.shutdown()


if __name__ == "__main__":
    # pythonw 启动时 stderr 可能被丢弃：未捕获异常追加写入 logs/server.err，便于事后排障
    try:
        main()
    except SystemExit:
        raise
    except BaseException:
        import time
        import traceback
        try:
            log_dir = Path(__file__).resolve().parent.parent / "logs"
            log_dir.mkdir(parents=True, exist_ok=True)
            with open(log_dir / "server.err", "a", encoding="utf-8") as f:
                f.write(f"\n[{time.strftime('%Y-%m-%d %H:%M:%S')}] 服务进程异常退出\n")
                f.write(traceback.format_exc())
        except Exception:
            pass
        raise
