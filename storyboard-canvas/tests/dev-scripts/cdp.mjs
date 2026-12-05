import { spawn } from "child_process";
import fs from "fs";
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function launch({ port = 9333, w = 1440, h = 900, url = "about:blank", extra = [] } = {}) {
  const userDir = `/tmp/sb-chrome-${port}-${Date.now()}`;
  const proc = spawn("google-chrome", [
    "--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars",
    "--disable-gpu", "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows", "--allow-file-access-from-files",
    `--user-data-dir=${userDir}`, `--remote-debugging-port=${port}`,
    `--window-size=${w},${h}`, "--force-device-scale-factor=1", ...extra, "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  let err = ""; proc.stderr.on("data", (d) => { err = (err + d).slice(-3000); });
  let ver = null;
  for (let i = 0; i < 100 && !ver; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json/version`); if (r.ok) ver = await r.json(); } catch (_) {}
    if (!ver) await sleep(150);
  }
  if (!ver) throw new Error("chrome did not start: " + err);
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  let id = 1; const pending = new Map(); const handlers = [];
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result || {}); }
    else if (m.method) handlers.forEach((h) => h(m));
  });
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const i = id++; pending.set(i, { res, rej });
    ws.send(JSON.stringify({ id: i, method, params, sessionId }));
  });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const call = (m, p) => send(m, p, sessionId);
  handlers.push((m) => { if (m.method === "Page.javascriptDialogOpening") { console.log("DIALOG:", m.params.type, String(m.params.message).slice(0, 200)); send("Page.handleJavaScriptDialog", { accept: true }, sessionId).catch(() => {}); } });
  await call("Page.enable"); await call("Runtime.enable"); await call("DOM.enable"); await call("Performance.enable");
  const evalJs = async (expression, awaitPromise = true) => {
    const r = await call("Runtime.evaluate", { expression, awaitPromise, returnByValue: true });
    if (r.exceptionDetails) throw new Error("eval: " + JSON.stringify(r.exceptionDetails).slice(0, 600));
    return r.result.value;
  };
  const rssKB = () => {
    try {
      const out = require_ps(userDir); return out;
    } catch (_) { return 0; }
  };
  return {
    call, evalJs, userDir, proc, port,
    on: (h) => handlers.push(h),
    goto: async (u) => { await call("Page.navigate", { url: u }); await sleep(300); },
    shot: async (file) => { const s = await call("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(file, Buffer.from(s.data, "base64")); },
    close: async () => { try { ws.close(); } catch (_) {} try { proc.kill("SIGTERM"); } catch (_) {} await sleep(300); try { fs.rmSync(userDir, { recursive: true, force: true }); } catch (_) {} },
  };
}
import { execSync } from "child_process";
function require_ps(userDir) {
  const out = execSync(`ps -eo rss,args | grep -- '--user-data-dir=${userDir}' | grep -v grep | awk '{s+=$1} END {print s+0}'`).toString().trim();
  return parseInt(out, 10) || 0;
}
export const rssKB = require_ps;
