#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
分镜拼板 · 本地连接器（只用 Python 标准库，不需要 pip install）

两种运行方式：
  python sb_bridge.py serve      启动本地服务：托管 storyboard-canvas.html、与画布页面通信、提供 HTTP 版 MCP（/mcp）
  python sb_bridge.py mcp        MCP「stdio」模式：给 Claude Desktop / Cursor 等客户端当子进程用，
                                 它把工具调用转给上面已经启动的服务

安全：
  * 只监听 127.0.0.1（本机），外部电脑连不上。
  * 所有接口都要 token（启动时随机生成，写进 connector/token.txt；画布页面由本服务托管，会自动拿到）。
  * 校验 Host / Origin，不发 CORS 头，别的网页没法借你的浏览器来操作它。
  * add_image 只读指定扩展名的图片、≤ 30MB；export_project 只写进 connector/exports/ 目录里（只接受文件名，不接受路径）。
"""
import argparse, base64, json, mimetypes, os, queue, re, secrets, sys, threading, time, traceback
import urllib.request, urllib.error, urllib.parse, webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
DEFAULT_PORT = 8787
SERVER_NAME, SERVER_VERSION = "storyboard-canvas", "4.0.0"
IMG_EXT = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"}
MAX_IMG_BYTES = 30 * 1024 * 1024
PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"]
POLL_ALIVE_SEC = 25  # 页面最近一次轮询距今超过这个秒数，就当作没连接

def _t(desc, props=None, required=None):
    return {"type": "object", "properties": props or {}, "required": required or [], "additionalProperties": False, "description": desc}

STR = lambda d: {"type": "string", "description": d}
NUM = lambda d: {"type": "number", "description": d}
IDLIST = lambda d: {"type": "array", "items": {"type": "string"}, "description": d}
ROLE = STR("角色标签：母版 / 合并图 / 分镜 / 视频（也可以写 master / merge / shot / video；空字符串=清除）")
STATUS = STR("状态：待生成 / 已生成 / 通过 / 重做（也可以写 todo / done / pass / redo；空字符串=清除）")

TOOLS = [
    {"name": "list_nodes", "description": "列出画布上所有节点（图片、提示词卡、组合框）和连线。返回每个节点的 id、类型、名字、角色标签、状态、位置、是否被选中；提示词卡会带全文。先调用它了解画布。",
     "inputSchema": _t("", {"type": STR("只看某种类型：image / prompt / group"), "role": ROLE, "status": STATUS})},
    {"name": "get_selection", "description": "返回用户此刻在画布上选中的节点（用户常常先点选图片再让你处理）。",
     "inputSchema": _t("")},
    {"name": "get_image", "description": "取某个图片节点的缩小图（JPEG，默认长边 768px），让你「看」这张图。组合框用 index 指定框里的第几张（从 0 开始）。",
     "inputSchema": _t("", {"node_id": STR("节点 id（也可以用 @图1 这样的别名）"), "max_side": NUM("长边像素，64–2048，默认 768"), "index": NUM("组合框里的第几张，从 0 开始")}, ["node_id"])},
    {"name": "add_prompt_card", "description": "在画布上新建一张提示词卡（可编辑、可一键复制）。可指定角色标签/状态，并自动连线：from 里的节点 → 这张卡，这张卡 → to 里的节点。不指定位置时会放在 near 节点旁边或视野中央的空位。",
     "inputSchema": _t("", {"title": STR("卡片标题，如「母版提示词 · 小橘」"), "text": STR("提示词正文"), "role": ROLE, "status": STATUS,
         "from": IDLIST("连到这张卡的来源节点 id（例如这条提示词是根据哪几张图写的）"), "to": IDLIST("这张卡连向的节点 id（例如这条提示词生成了哪张图）"),
         "near": STR("放在这个节点旁边"), "x": NUM("画布坐标 x"), "y": NUM("画布坐标 y"), "edge_label": STR("连线上的文字")}, ["text"])},
    {"name": "update_card", "description": "修改节点：改提示词卡的正文/标题，或改任意节点的备注、角色、状态、位置。",
     "inputSchema": _t("", {"id": STR("节点 id"), "title": STR("新标题/名字"), "text": STR("新的提示词正文（仅提示词卡）"), "append": {"type": "boolean", "description": "true=追加到原文末尾而不是覆盖"},
         "note": STR("备注"), "role": ROLE, "status": STATUS, "x": NUM("x"), "y": NUM("y"), "w": NUM("宽度")}, ["id"])},
    {"name": "set_status", "description": "批量给节点打状态/角色标签（例如把检查通过的母版标成「通过」，把要重做的标成「重做」）。",
     "inputSchema": _t("", {"ids": IDLIST("节点 id 列表"), "id": STR("单个节点 id（和 ids 二选一）"), "status": STATUS, "role": ROLE})},
    {"name": "connect_nodes", "description": "在两个节点之间连一条线（自动选择最近的连接点）。",
     "inputSchema": _t("", {"from": STR("起点节点 id"), "to": STR("终点节点 id"), "label": STR("连线上的文字")}, ["from", "to"])},
    {"name": "add_image", "description": "把电脑上的一张图片文件放进画布（只读本机路径，仅限 png/jpg/jpeg/webp/gif/bmp，≤30MB）。可自动连线：from 里的节点 → 新图。",
     "inputSchema": _t("", {"path": STR("本机图片的绝对路径"), "name": STR("节点名字"), "role": ROLE, "status": STATUS, "from": IDLIST("连到新图的来源节点 id（如生成它的提示词卡）"),
         "near": STR("放在这个节点旁边"), "x": NUM("x"), "y": NUM("y")}, ["path"])},
    {"name": "export_project", "description": "把当前整个画布工程保存成 .sbcanvas.json（含图片），写进连接器的 exports/ 文件夹，返回文件路径和统计（不会把巨大的 JSON 塞回对话）。",
     "inputSchema": _t("", {"filename": STR("文件名，不要带路径，如 mytask.sbcanvas.json；不填则按时间生成")})},
]
TOOL_NAMES = {t["name"] for t in TOOLS}
for _t_ in TOOLS:
    _t_["inputSchema"].pop("description", None)

# ------------------------------------------------------------------ 状态
class Hub:
    def __init__(self):
        self.q = queue.Queue()
        self.results = {}
        self.cv = threading.Condition()
        self.last_poll = 0.0
        self.seq = 0
        self.gen = 0

    def alive(self):
        return time.time() - self.last_poll < POLL_ALIVE_SEC

    def call_page(self, method, params, timeout=60):
        if not self.alive():
            # 页面刚打开/刚重连时给几秒钟
            t0 = time.time()
            while not self.alive() and time.time() - t0 < 6:
                time.sleep(0.2)
        if not self.alive():
            raise RuntimeError("画布页面没有连接。请用 start-connector.bat 打开（或在浏览器打开 http://127.0.0.1:%d/ ），页面右上角显示「连接器：已连接」后再试。" % PORT)
        with self.cv:
            self.seq += 1
            cid = "c%d" % self.seq
        self.q.put({"id": cid, "method": method, "params": params})
        t0 = time.time()
        with self.cv:
            while cid not in self.results:
                left = timeout - (time.time() - t0)
                if left <= 0:
                    raise RuntimeError("画布页面超时没有响应（%ds）。" % timeout)
                self.cv.wait(min(left, 1.0))
            r = self.results.pop(cid)
        if not r.get("ok"):
            raise RuntimeError(r.get("error") or "画布执行失败")
        return r.get("result")

    def poll(self, wait):
        self.last_poll = time.time()
        with self.cv:
            self.gen += 1
            mine = self.gen
        end = time.time() + max(0.1, min(wait, 25))
        cmd = None
        while time.time() < end:
            if self.gen != mine:  # 页面已经发起了新的轮询（刷新/断线重连），这一条是废弃连接，不能再领命令
                return None
            try:
                cmd = self.q.get(timeout=0.25)
                break
            except queue.Empty:
                self.last_poll = time.time()
        self.last_poll = time.time()
        return cmd

    def put_result(self, r):
        with self.cv:
            self.results[r.get("id")] = r
            self.cv.notify_all()

HUB = Hub()
TOKEN = ""
PORT = DEFAULT_PORT

# ------------------------------------------------------------------ 工具实现（服务端）
def safe_export_name(name):
    name = (name or "").strip()
    if not name:
        name = "project-" + time.strftime("%Y%m%d-%H%M%S")
    if re.search(r"[\\/:*?\"<>|\x00-\x1f]", name) or name in (".", "..") or ".." in name:
        raise ValueError("filename 只能是文件名，不能带路径或特殊字符")
    if not name.lower().endswith(".json"):
        name += ".sbcanvas.json"
    return name

def run_tool(name, args):
    """返回 MCP content 列表"""
    args = args or {}
    if name not in TOOL_NAMES:
        raise ValueError("未知工具：" + str(name))
    if name == "add_image":
        p = Path(os.path.expanduser(str(args.get("path", "")))).resolve()
        if p.suffix.lower() not in IMG_EXT:
            raise ValueError("只支持这些图片格式：" + " ".join(sorted(IMG_EXT)))
        if not p.is_file():
            raise ValueError("找不到文件：" + str(p))
        size = p.stat().st_size
        if size > MAX_IMG_BYTES:
            raise ValueError("图片太大（%.1f MB，上限 30 MB）" % (size / 1048576))
        params = {k: v for k, v in args.items() if k != "path"}
        params.update({"base64": base64.b64encode(p.read_bytes()).decode("ascii"),
                       "mime": mimetypes.guess_type(p.name)[0] or "image/png", "filename": p.name})
        res = HUB.call_page("add_image", params, timeout=120)
        return [{"type": "text", "text": json.dumps(res, ensure_ascii=False)}]
    if name == "export_project":
        fn = safe_export_name(args.get("filename"))
        res = HUB.call_page("export_project", {}, timeout=120)
        out_dir = HERE / "exports"
        out_dir.mkdir(exist_ok=True)
        dest = out_dir / fn
        dest.write_text(res["json"], encoding="utf-8")
        info = {"saved_to": str(dest), "bytes": dest.stat().st_size, "nodes": res.get("nodes"), "edges": res.get("edges"), "title": res.get("title")}
        return [{"type": "text", "text": json.dumps(info, ensure_ascii=False)}]
    if name == "get_image":
        res = HUB.call_page("get_image", args, timeout=60)
        meta = {k: res[k] for k in ("id", "name", "width", "height") if k in res}
        return [{"type": "image", "data": res["base64"], "mimeType": res.get("mime", "image/jpeg")},
                {"type": "text", "text": json.dumps(meta, ensure_ascii=False)}]
    res = HUB.call_page(name, args)
    return [{"type": "text", "text": json.dumps(res, ensure_ascii=False)}]

# ------------------------------------------------------------------ MCP（JSON-RPC 2.0）
def mcp_handle(msg, tool_runner):
    """处理一条 JSON-RPC 消息；通知返回 None"""
    if not isinstance(msg, dict):
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid Request"}}
    mid, method = msg.get("id"), msg.get("method")
    is_note = "id" not in msg
    try:
        if method == "initialize":
            want = (msg.get("params") or {}).get("protocolVersion")
            ver = want if want in PROTOCOLS else PROTOCOLS[0]
            return {"jsonrpc": "2.0", "id": mid, "result": {"protocolVersion": ver, "capabilities": {"tools": {"listChanged": False}},
                    "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION},
                    "instructions": "这是「分镜拼板」画布的连接器。先 list_nodes / get_selection 看画布，再用 get_image 看图，用 add_prompt_card 把提示词写到画布上并连线，用 set_status 标记通过/重做。"}}
        if method == "ping":
            return {"jsonrpc": "2.0", "id": mid, "result": {}}
        if method == "tools/list":
            return {"jsonrpc": "2.0", "id": mid, "result": {"tools": TOOLS}}
        if method == "tools/call":
            p = msg.get("params") or {}
            try:
                content = tool_runner(p.get("name"), p.get("arguments") or {})
                return {"jsonrpc": "2.0", "id": mid, "result": {"content": content, "isError": False}}
            except Exception as e:  # 工具执行错误按 MCP 约定放在 result 里
                return {"jsonrpc": "2.0", "id": mid, "result": {"content": [{"type": "text", "text": "错误：" + str(e)}], "isError": True}}
        if is_note or (method or "").startswith("notifications/"):
            return None
        return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": "Method not found: %s" % method}}
    except Exception as e:
        traceback.print_exc(file=sys.stderr)
        return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32603, "message": str(e)}}

# ------------------------------------------------------------------ HTTP 服务
class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "SBBridge/4"

    def log_message(self, fmt, *a):
        if os.environ.get("SB_VERBOSE"):
            sys.stderr.write("[http] " + (fmt % a) + "\n")

    # --- 校验
    def _hosts(self):
        return {"127.0.0.1:%d" % PORT, "localhost:%d" % PORT}

    def _check_host(self):
        return (self.headers.get("Host") or "") in self._hosts()

    def _check_origin(self):
        o = self.headers.get("Origin")
        return (not o) or o in {"http://127.0.0.1:%d" % PORT, "http://localhost:%d" % PORT}

    def _token_ok(self):
        t = self.headers.get("X-SB-Token") or ""
        a = self.headers.get("Authorization") or ""
        if not t and a.lower().startswith("bearer "):  # /api/proxy 里 Authorization 是转发给 OpenAI 的 Key，所以 X-SB-Token 优先
            t = a[7:].strip()
        if not t:
            t = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("token", [""])[0]
        return secrets.compare_digest(t, TOKEN)

    def _send(self, code, body=b"", ctype="application/json; charset=utf-8", extra=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False).encode("utf-8")
        elif isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _guard(self, need_token=True):
        if not self._check_host() or not self._check_origin():
            self._send(403, {"error": "forbidden host/origin"})
            return False
        if need_token and not self._token_ok():
            self._send(401, {"error": "bad token"})
            return False
        return True

    def _read_body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(n) if n else b""

    # --- GET
    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        path = u.path
        if path in ("/", "/index.html", "/storyboard-canvas.html"):
            if not self._guard(need_token=False):
                return
            f = HERE.parent / "storyboard-canvas.html"
            if not f.is_file():
                return self._send(404, {"error": "找不到 storyboard-canvas.html（它应该在 connector 文件夹的上一级）"})
            html = f.read_text(encoding="utf-8")
            inj = "<script>window.__SB_BRIDGE__=%s;</script>" % json.dumps({"token": TOKEN, "port": PORT})
            i = html.find("<script>")
            html = html[:i] + inj + html[i:] if i >= 0 else html + inj
            return self._send(200, html, "text/html; charset=utf-8")
        if path == "/api/poll":
            if not self._guard():
                return
            wait = float(urllib.parse.parse_qs(u.query).get("wait", ["15"])[0])
            cmd = HUB.poll(wait)
            try:
                return self._send(200, {"cmd": cmd})
            except (BrokenPipeError, ConnectionResetError):
                if cmd:
                    HUB.q.put(cmd)  # 页面刚好断了，命令放回队列等下一次轮询
                return
        if path == "/api/status":
            if not self._guard():
                return
            return self._send(200, {"page_connected": HUB.alive(), "version": SERVER_VERSION})
        if path == "/mcp":
            return self._send(405, {"error": "use POST"}, extra={"Allow": "POST"})
        if path == "/favicon.ico":
            ico = HERE.parent / "storyboard-canvas.ico"
            if ico.is_file():
                return self._send(200, ico.read_bytes(), "image/x-icon")
            return self._send(204)
        self._send(404, {"error": "not found"})

    # --- POST
    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        path = u.path
        if not self._guard():
            return
        body = self._read_body()
        if path == "/api/result":
            try:
                HUB.put_result(json.loads(body.decode("utf-8")))
            except Exception as e:
                return self._send(400, {"error": str(e)})
            return self._send(200, {"ok": True})
        if path == "/api/rpc":  # 给 mcp(stdio) 子进程用
            try:
                req = json.loads(body.decode("utf-8"))
                content = run_tool(req.get("name"), req.get("arguments") or {})
                return self._send(200, {"ok": True, "content": content})
            except Exception as e:
                return self._send(200, {"ok": False, "error": str(e)})
        if path == "/mcp":
            try:
                msg = json.loads(body.decode("utf-8"))
            except Exception:
                return self._send(400, {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}})
            if isinstance(msg, list):
                outs = [r for r in (mcp_handle(m, run_tool) for m in msg) if r is not None]
                return self._send(200, outs) if outs else self._send(202)
            r = mcp_handle(msg, run_tool)
            return self._send(200, r) if r is not None else self._send(202)
        if path == "/api/proxy":  # 可选：转发 OpenAI 兼容接口，绕开浏览器直连限制
            target = urllib.parse.parse_qs(u.query).get("url", [""])[0]
            if not re.match(r"^https?://", target):
                return self._send(400, {"error": "url must be http(s)"})
            hdr = {"Content-Type": self.headers.get("Content-Type", "application/json")}
            if self.headers.get("Authorization"):
                hdr["Authorization"] = self.headers["Authorization"]
            req = urllib.request.Request(target, data=body, headers=hdr, method="POST")
            try:
                with urllib.request.urlopen(req, timeout=180) as r:
                    return self._send(r.status, r.read(), r.headers.get("Content-Type", "application/json"))
            except urllib.error.HTTPError as e:
                return self._send(e.code, e.read(), e.headers.get("Content-Type", "application/json"))
            except Exception as e:
                return self._send(502, {"error": "转发失败：" + str(e)})
        self._send(404, {"error": "not found"})

def cmd_serve(a):
    global TOKEN, PORT
    PORT = a.port
    fixed = HERE / "my-token.txt"  # 想让 token 固定（HTTP-MCP 配置不用每次改）：新建这个文件，里面只写一串字母数字
    fixed_tok = fixed.read_text(encoding="utf-8").strip() if fixed.is_file() else ""
    if fixed_tok and len(fixed_tok) < 12:
        print("my-token.txt 里的 token 太短（至少 12 位），已忽略")
        fixed_tok = ""
    TOKEN = os.environ.get("SB_TOKEN") or a.token or fixed_tok or secrets.token_urlsafe(18)
    try:
        srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    except OSError as e:
        print("端口 %d 打不开（%s）。可能连接器已经在运行；换个端口：start-connector.bat 8790" % (PORT, e))
        return 2
    srv.daemon_threads = True
    (HERE / "token.txt").write_text(json.dumps({"token": TOKEN, "port": PORT}), encoding="utf-8")
    url = "http://127.0.0.1:%d/" % PORT
    print("=" * 60)
    print(" 分镜拼板连接器已启动（只监听本机 127.0.0.1）")
    print(" 画布网址：", url)
    print(" token   ：", TOKEN, "  （已写入 connector/token.txt，MCP 客户端自动读取）")
    print(" HTTP-MCP：", url + "mcp   （请求头 Authorization: Bearer <token>）")
    print(" 关闭本窗口 = 关闭连接器")
    print("=" * 60, flush=True)
    if a.open:
        threading.Timer(0.8, lambda: open_browser(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0

def open_browser(url):
    cands = []
    if os.name == "nt":
        for env in ("ProgramFiles(x86)", "ProgramFiles", "LocalAppData"):
            base = os.environ.get(env)
            if base:
                cands.append(Path(base) / "Microsoft/Edge/Application/msedge.exe")
                cands.append(Path(base) / "Google/Chrome/Application/chrome.exe")
        for c in cands:
            if c.is_file():
                import subprocess
                subprocess.Popen([str(c), "--app=" + url])
                return
    webbrowser.open(url)

# ------------------------------------------------------------------ MCP stdio（子进程模式）
def load_conn():
    port, token = DEFAULT_PORT, os.environ.get("SB_TOKEN", "")
    tf = HERE / "token.txt"
    if tf.is_file():
        try:
            j = json.loads(tf.read_text(encoding="utf-8"))
            port = int(j.get("port", port))
            token = token or j.get("token", "")
        except Exception:
            pass
    port = int(os.environ.get("SB_PORT", port))
    return port, token

def forward_tool(name, args):
    port, token = load_conn()
    req = urllib.request.Request("http://127.0.0.1:%d/api/rpc" % port, data=json.dumps({"name": name, "arguments": args}).encode("utf-8"),
                                 headers={"Content-Type": "application/json", "X-SB-Token": token}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=200) as r:
            j = json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raise RuntimeError("连接器返回 %s（token 不对？重新运行 start-connector.bat 后重启 MCP 客户端）" % e.code)
    except Exception:
        raise RuntimeError("连不上连接器服务（127.0.0.1:%d）。请先双击 start-connector.bat 启动它。" % port)
    if not j.get("ok"):
        raise RuntimeError(j.get("error") or "失败")
    return j["content"]

def cmd_mcp(a):
    out = sys.stdout
    sys.stdout = sys.stderr  # 防止任何 print 污染协议通道
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except Exception:
            out.write(json.dumps({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}) + "\n"); out.flush(); continue
        msgs = msg if isinstance(msg, list) else [msg]
        outs = [r for r in (mcp_handle(m, forward_tool) for m in msgs) if r is not None]
        if outs:
            out.write(json.dumps(outs if isinstance(msg, list) else outs[0], ensure_ascii=False) + "\n"); out.flush()
    return 0

def main():
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8"); sys.stderr.reconfigure(encoding="utf-8"); sys.stdin.reconfigure(encoding="utf-8")
        except Exception:
            pass
    ap = argparse.ArgumentParser(description="分镜拼板本地连接器")
    sub = ap.add_subparsers(dest="cmd")
    s = sub.add_parser("serve"); s.add_argument("--port", type=int, default=DEFAULT_PORT); s.add_argument("--token", default=""); s.add_argument("--open", action="store_true")
    sub.add_parser("mcp")
    a = ap.parse_args()
    if a.cmd == "mcp":
        return cmd_mcp(a)
    if a.cmd is None:
        a = ap.parse_args(["serve"])
    return cmd_serve(a)

if __name__ == "__main__":
    sys.exit(main())
