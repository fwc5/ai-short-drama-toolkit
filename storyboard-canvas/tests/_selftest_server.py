#!/usr/bin/env python3
"""Local self-test server for storyboard-canvas.html. Not needed for normal use."""
import base64
import json
from http.server import BaseHTTPRequestHandler, SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import sys
ROOT = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(__file__).resolve().parent
OUT = ROOT / "selftest-output"
OUT.mkdir(exist_ok=True)
RESULT = {"posted": False}

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, fmt, *args):
        pass

    def do_POST(self):
        if self.path != "/__test__/save":
            self.send_error(404)
            return
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length)
        data = json.loads(raw.decode("utf-8"))
        png = OUT / "canvas-export.png"
        js = OUT / "project.sbcanvas.json"
        png.write_bytes(base64.b64decode(data["pngBase64"]))
        js.write_text(data["json"], encoding="utf-8")
        group_bytes = 0
        if data.get("groupPngBase64"):
            gp = OUT / "group-export.png"
            gp.write_bytes(base64.b64decode(data["groupPngBase64"]))
            group_bytes = gp.stat().st_size
        meta = {
            "width": data.get("width"),
            "height": data.get("height"),
            "groupWidth": data.get("groupWidth"),
            "groupHeight": data.get("groupHeight"),
            "png_bytes": png.stat().st_size,
            "json_bytes": js.stat().st_size,
            "group_png_bytes": group_bytes,
        }
        (OUT / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
        RESULT["posted"] = True
        body = json.dumps(meta).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


# ---------------------------------------------------------------- 自测用：假的 OpenAI 兼容接口（127.0.0.1:8766，跨域，和 OpenAI 一样回 CORS）
import threading, struct, re as _re
MOCK_LOG = []

def _jpeg_dims(b):
    i = 2
    while i < len(b) - 9:
        if b[i] != 0xFF:
            i += 1; continue
        m = b[i + 1]
        if m in (0xC0, 0xC1, 0xC2):
            h, w = struct.unpack(">HH", b[i + 5:i + 9]); return [w, h]
        seg = struct.unpack(">H", b[i + 2:i + 4])[0]; i += 2 + seg
    return [0, 0]

def _mock_reply(task, model):
    if model == "mock-plain":
        return "这是纯文本回复，没有 JSON。"
    if task == "role":
        return {"sb_agent": 1, "cards": [{"title": "母版提示词 · 橘猫", "role": "master", "status": "todo", "text": "橘猫母版：正脸全身，纯灰背景，竖版 9:16。\n负面提示词：文字、水印"}]}
    if task == "check":
        return {"sb_agent": 1, "set_status": [{"node": "图1", "status": "pass", "note": "一致性好"}, {"node": "图2", "status": "redo", "note": "整体偏暗，边缘糊"}],
                "cards": [{"title": "重做 · 母版2", "role": "master", "status": "todo", "text": "提亮、锐化的蓝猫母版。", "from": ["图2"]}], "notes": "图1 可作母版。"}
    if task == "merge":
        return {"sb_agent": 1, "cards": [{"ref": "新1", "title": "镜1 窗边对视", "role": "merge", "text": "人物来自 @图1，宠物来自 @图2，窗边对视，9:16。", "from": ["图1", "图2"]},
                {"ref": "新2", "title": "镜2 靠近", "role": "merge", "text": "@图1 靠近 @图2，雨夜。", "from": ["图1", "图2"]}]}
    if task == "video":
        return {"sb_agent": 1, "cards": [{"title": "视频 · 镜1", "role": "video", "text": "以 @图1 为首帧，缓慢推近。", "from": ["图1"]}]}
    return {"cards": []}

class MockHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass
    def _cors(self):
        o = self.headers.get("Origin")
        if o:
            self.send_header("Access-Control-Allow-Origin", o)
            self.send_header("Access-Control-Allow-Headers", "authorization, content-type")
            self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
    def _json(self, code, obj, cors=True):
        b = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code); self.send_header("Content-Type", "application/json; charset=utf-8"); self.send_header("Content-Length", str(len(b)))
        if cors: self._cors()
        self.end_headers(); self.wfile.write(b)
    def do_OPTIONS(self):
        self.send_response(204); self._cors(); self.send_header("Content-Length", "0"); self.end_headers()
    def do_GET(self):
        if self.path.startswith("/__reset"):
            MOCK_LOG.clear(); return self._json(200, {"ok": True})
        if self.path.startswith("/__all"):
            return self._json(200, [{k: v for k, v in r.items() if k not in ("system", "userText", "imageList")} for r in MOCK_LOG])
        if self.path.startswith("/__last_by_task"):
            t = self.path.split("t=")[-1]
            c = [r for r in MOCK_LOG if r["task"] == t]
            r = dict(c[-1]) if c else {}
            r["images"] = r.get("imageList", []); return self._json(200, r)
        self._json(404, {"error": "not found"})
    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(n).decode("utf-8") or "{}")
        if self.path != "/v1/chat/completions":
            return self._json(404, {"error": "not found"})
        if self.headers.get("Authorization") != "Bearer sk-test-123":
            return self._json(401, {"error": {"message": "Incorrect API key provided", "type": "invalid_request_error"}}, cors=False)  # 和 OpenAI 一样：401 不带 CORS 头
        msgs = body.get("messages", [])
        system = next((m["content"] for m in msgs if m["role"] == "system"), "")
        user = next((m["content"] for m in msgs if m["role"] == "user"), "")
        parts = user if isinstance(user, list) else [{"type": "text", "text": user}]
        text = "".join(p.get("text", "") for p in parts if p.get("type") == "text")
        urls = [p["image_url"]["url"] for p in parts if p.get("type") == "image_url"]
        dims = []
        for u in urls:
            try:
                import base64 as _b; dims.append(_jpeg_dims(_b.b64decode(u.split(",", 1)[1])))
            except Exception:
                dims.append([0, 0])
        task = "merge" if "合并生成分镜照片" in text else "check" if "逐张检查" in text else "role" if "母版提示词卡" in text and "写 1–3 张" in text else "video" if "生成视频" in text else "other"
        MOCK_LOG.append({"auth": self.headers.get("Authorization"), "model": body.get("model"), "task": task, "system": system, "userText": text, "images": len(urls), "imageList": urls, "imageDims": dims})
        rep = _mock_reply(task, body.get("model"))
        content = rep if isinstance(rep, str) else "```json\n" + json.dumps(rep, ensure_ascii=False) + "\n```"
        self._json(200, {"id": "mock", "object": "chat.completion", "choices": [{"index": 0, "message": {"role": "assistant", "content": content}, "finish_reason": "stop"}]})

def start_mock():
    srv = ThreadingHTTPServer(("127.0.0.1", 8766), MockHandler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()

if __name__ == "__main__":
    start_mock()
    httpd = ThreadingHTTPServer(("127.0.0.1", 8765), Handler)
    print("serving on http://127.0.0.1:8765", flush=True)
    httpd.serve_forever()
