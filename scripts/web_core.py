# -*- coding: utf-8 -*-
"""步衡本地服务的 HTTP 基础层（仅标准库，零依赖）。

职责：路径常量、请求封装（Request）、响应发送、静态资源服务与路由分发。
具体 API 路由按领域拆到 api_system / api_plan / api_health / api_records / api_map，
由 server.py 统一装配到 Handler 的路由表上。
"""
from __future__ import annotations

import gzip
import json
import threading
from datetime import timedelta, timezone
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
DATA = ROOT / "data"
BJ = timezone(timedelta(hours=8))

JSON_CT = "application/json; charset=utf-8"
STATIC_TYPES = {
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".png": "image/png",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".jpg": "image/jpeg",
    ".ico": "image/x-icon",
}

GZIP_MIN = 256
_GZ_CACHE = {}
_GZ_LOCK = threading.Lock()
_GZ_MAX = 128


def json_bytes(obj):
    return json.dumps(obj, ensure_ascii=False).encode("utf-8")


def version_of(path: Path):
    try:
        return path.stat().st_mtime_ns
    except Exception:
        return 0


def etag_of_stat(st):
    return '"%x-%x"' % (st.st_mtime_ns, st.st_size)


def etag_matches(header, etag):
    if not header:
        return False
    for part in header.split(","):
        t = part.strip()
        if t == "*" or t == etag or t == "W/" + etag:
            return True
    return False


def _compressible(ctype):
    ct = (ctype or "").split(";")[0].strip().lower()
    return ct.startswith("text/") or ct in (
        "application/json", "application/javascript", "image/svg+xml", "application/gpx+xml")


_MEMO = {}
_MEMO_LOCK = threading.Lock()
_MEMO_MISS = object()
_MEMO_MAX = 64


def memo(key, build):
    # 进程内按 key 缓存；调用方把全部输入文件版本/日期/参数编进 key，变更即自然失效
    with _MEMO_LOCK:
        val = _MEMO.get(key, _MEMO_MISS)
    if val is not _MEMO_MISS:
        return val
    val = build()
    with _MEMO_LOCK:
        if len(_MEMO) >= _MEMO_MAX:
            _MEMO.clear()
        _MEMO[key] = val
    return val


def _gzip_body(body, key=None):
    ck = (key, len(body)) if key is not None else None
    if ck is not None:
        with _GZ_LOCK:
            hit = _GZ_CACHE.get(ck)
        if hit is not None:
            return hit
    out = gzip.compress(body, compresslevel=6)
    if ck is not None:
        with _GZ_LOCK:
            if len(_GZ_CACHE) >= _GZ_MAX:
                _GZ_CACHE.clear()
            _GZ_CACHE[ck] = out
    return out


class Request:
    """单次请求的只读视图 + 响应快捷方法。

    各路由处理函数统一接收本对象：req.path / req.query / req.body / req.arg()，
    并通过 req.json() / req.send() 写回响应。
    """

    __slots__ = ("handler", "method", "raw_path", "path", "query", "body")

    def __init__(self, handler, method, raw_path, body=None):
        self.handler = handler
        self.method = method
        self.raw_path = raw_path
        u = urlparse(raw_path)
        self.path = u.path
        self.query = parse_qs(u.query)
        self.body = body

    def arg(self, name, default=""):
        return (self.query.get(name) or [default])[0]

    def json(self, code, obj):
        self.handler._json(code, obj)

    def send(self, code, body, ctype=JSON_CT, extra=None):
        self.handler._send(code, body, ctype, extra)


def serve_index(req):
    idx = WEB / "index.html"
    if idx.exists():
        etag = etag_of_stat(idx.stat())
        extra = {"ETag": etag, "Cache-Control": "no-cache"}
        if etag_matches(req.handler.headers.get("If-None-Match"), etag):
            req.send(304, b"", "text/html; charset=utf-8", extra)
            return
        req.send(200, idx.read_bytes(), "text/html; charset=utf-8", extra)
    else:
        req.send(200, b"<h1>index.html missing</h1>", "text/html; charset=utf-8")


def serve_static(req):
    rel = req.path[len("/static/"):]
    f = WEB / rel
    if f.exists() and f.is_file() and (WEB.resolve() in f.resolve().parents):
        ctype = STATIC_TYPES.get(f.suffix.lower(), "application/octet-stream")
        etag = etag_of_stat(f.stat())
        extra = {"ETag": etag, "Cache-Control": "no-cache"}
        if etag_matches(req.handler.headers.get("If-None-Match"), etag):
            req.send(304, b"", ctype, extra)
            return
        req.send(200, f.read_bytes(), ctype, extra)
    else:
        req.send(404, b"")


class Handler(BaseHTTPRequestHandler):
    # 路由表由 server.py 装配：精确路径 -> 处理函数(req)；前缀 -> 处理函数(req)
    get_routes = {}
    post_routes = {}
    get_prefixes = ()
    protocol_version = "HTTP/1.1"
    timeout = 60

    def log_message(self, fmt, *args):
        # 不打印凭据；只打印方法与路径（不含 query 中的潜在敏感信息）
        pass

    def _send(self, code, body=b"", ctype=JSON_CT, extra=None):
        # 浏览器关标签/取消瓦片请求会提前断开连接（WinError 10053/10054），属正常现象：
        # 写响应时的断连静默忽略并关闭连接，避免每个请求线程向 stderr 打印整段回溯
        try:
            extra = dict(extra or {})
            custom_cc = extra.pop("Cache-Control", None)
            etag = extra.get("ETag")
            enc = None
            if body and code not in (204, 304) and len(body) >= GZIP_MIN and _compressible(ctype):
                if "gzip" in (self.headers.get("Accept-Encoding") or "").lower():
                    body = _gzip_body(body, (etag, ctype) if etag else None)
                    enc = "gzip"
            self.send_response(code)
            if code not in (204, 304):
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(body)))
            if enc:
                self.send_header("Content-Encoding", enc)
            for k, v in extra.items():
                self.send_header(k, v)
            if custom_cc:
                self.send_header("Cache-Control", custom_cc)
            else:
                self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
                self.send_header("Pragma", "no-cache")
                self.send_header("Expires", "0")
            if _compressible(ctype):
                self.send_header("Vary", "Accept-Encoding")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.end_headers()
            if code not in (204, 304) and body:
                self.wfile.write(body)
        except (ConnectionError, TimeoutError):
            self.close_connection = True

    def handle_one_request(self):
        # 读请求体/写响应中途断连时不向上抛，交由循环关闭该连接
        try:
            super().handle_one_request()
        except (ConnectionError, TimeoutError):
            self.close_connection = True

    @staticmethod
    def _version(path: Path):
        return version_of(path)

    def _json(self, code, obj):
        self._send(code, json_bytes(obj))

    def _body(self):
        n = int(self.headers.get("Content-Length", 0))
        if not n:
            return {}
        try:
            return json.loads(self.rfile.read(n))
        except Exception:
            return {}

    def do_OPTIONS(self):
        self._send(204, b"")

    def do_GET(self):
        req = Request(self, "GET", self.path)
        fn = self.get_routes.get(req.path)
        if fn is not None:
            fn(req)
            return
        for prefix, handler in self.get_prefixes:
            if req.path.startswith(prefix):
                handler(req)
                return
        self._json(404, {"error": "not found"})

    def do_POST(self):
        req = Request(self, "POST", self.path, self._body())
        fn = self.post_routes.get(req.path)
        if fn is None:
            self._json(404, {"error": "not found"})
            return
        try:
            fn(req)
        except Exception as e:
            self._json(500, {"ok": False, "error": str(e)})
