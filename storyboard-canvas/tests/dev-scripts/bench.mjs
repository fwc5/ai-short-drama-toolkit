import fs from "fs";
import { launch, sleep, rssKB } from "./cdp.mjs";
const [file, label, outFile, nImgs = "100"] = process.argv.slice(2);
const N = parseInt(nImgs, 10);
const IMG_DIR = "<project-root>/bench/imgs";
const files = fs.readdirSync(IMG_DIR).sort().slice(0, N).map((f) => `${IMG_DIR}/${f}`);
const pct = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const r1 = (x) => Math.round(x * 10) / 10;
const br = await launch({ port: 9340 + Math.floor(Math.random() * 50) });
const res = { label, file, images: N }; const log = (...a) => console.log(new Date().toISOString().slice(11,19), ...a);
try {
  await br.goto("file://" + file);
  await sleep(800);
  await br.evalJs(`(() => {
    window.__frames = []; window.__lt = [];
    let last = performance.now();
    (function loop(t){ window.__frames.push(t - last); last = t; requestAnimationFrame(loop); })(performance.now());
    try { new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__lt.push(e.duration))).observe({ entryTypes: ["longtask"] }); } catch (e) {}
    document.getElementById("mode-canvas").click();
    return true;
  })()`, false);
  const reset = () => br.evalJs(`(window.__frames.length = 0, window.__lt.length = 0, true)`, false);
  const grab = async () => br.evalJs(`({ f: window.__frames.slice(2), lt: window.__lt.slice() })`, false);
  const metrics = async () => {
    const m = await br.call("Performance.getMetrics");
    const o = {}; m.metrics.forEach((x) => { o[x.name] = x.value; }); return o;
  };
  const summarize = (g) => {
    const f = g.f.filter((x) => x < 2000);
    return { frames: f.length, avgMs: r1(f.reduce((a, b) => a + b, 0) / Math.max(1, f.length)), p50: r1(pct(f, 0.5)), p95: r1(pct(f, 0.95)), maxMs: r1(Math.max(0, ...f)), over50: f.filter((x) => x > 50).length,
      longTaskCount: g.lt.length, longTaskTotalMs: r1(g.lt.reduce((a, b) => a + b, 0)), longTaskMaxMs: r1(Math.max(0, ...g.lt)) };
  };

  res.rssBeforeMB = r1(rssKB(br.userDir) / 1024);
  // ---- import
  await reset();
  const t0 = Date.now();
  br.evalJs(`(async () => { const dt = new DataTransfer(); for (const f of ${JSON.stringify(files)}) { const b = await (await fetch("file://" + f)).blob(); dt.items.add(new File([b], f.split("/").pop(), { type: "image/jpeg" })); } window.__t0 = performance.now(); const inp = document.getElementById("file-images"); inp.files = dt.files; inp.dispatchEvent(new Event("change", { bubbles: true })); return dt.files.length; })()`).catch((e) => console.log("inject err", e.message));
  let nodes = 0;
  while (Date.now() - t0 < 180000) {
    nodes = await br.evalJs(`window.StoryboardCanvas.getState().canvas.nodes.length`, false);
    if (nodes >= N) break;
    await sleep(40);
  }
  log("import done", nodes, Date.now() - t0);
  res.importMs = Date.now() - t0; res.nodesAfterImport = nodes;
  res.import = summarize(await grab());
  // wait for any thumbnails / autosave to settle
  const t1 = Date.now();
  for (let i = 0; i < 400; i++) {
    const pend = await br.evalJs(`window.StoryboardCanvas.thumbsPending ? window.StoryboardCanvas.thumbsPending() : 0`, false);
    if (!pend) break; await sleep(100);
  }
  res.thumbsReadyAfterImportMs = Date.now() - t1;
  await sleep(2500);

  log("settled"); // ---- memory after import
  try { await br.call("HeapProfiler.collectGarbage"); } catch (_) {}
  const m1 = await metrics();
  res.mem = { jsHeapMB: r1(m1.JSHeapUsedSize / 1e6), domNodes: m1.Nodes, rssMB: r1(rssKB(br.userDir) / 1024) };

  // ---- serialize cost (explicit Save)
  res.serializeMs = r1(await br.evalJs(`(() => { const t = performance.now(); const s = window.StoryboardCanvas.serialize(); return performance.now() - t; })()`, false));

  const rect = await br.evalJs(`(() => { const r = document.getElementById("viewport").getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; })()`, false);
  const sleepF = () => sleep(16);
  const panRun = async () => {
    await reset();
    const sx = rect.l + 30, sy = rect.t + 30;
    await br.call("Input.dispatchMouseEvent", { type: "mousePressed", x: sx, y: sy, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 120; i++) {
      await br.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: sx + i * 6, y: sy + Math.round(i * 2.5), button: "left", buttons: 1 });
      await sleepF();
    }
    await br.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: sx + 720, y: sy + 300, button: "left", buttons: 0, clickCount: 1 });
    await sleep(300);
    return summarize(await grab());
  };
  const wheelRun = async () => {
    await reset();
    const cx = rect.l + rect.w / 2, cy = rect.t + rect.h / 2;
    for (let i = 0; i < 40; i++) { await br.call("Input.dispatchMouseEvent", { type: "mouseWheel", x: cx, y: cy, deltaX: 0, deltaY: i < 20 ? -120 : 120 }); await sleepF(); }
    await sleep(400);
    return summarize(await grab());
  };
  const visibleIdx = async () => br.evalJs(`(() => { const st = window.StoryboardCanvas.getState(); const v = st.canvas.view; const r = document.getElementById("viewport").getBoundingClientRect(); const out = []; st.canvas.nodes.forEach((n, i) => { const cx = v.x + (n.x + n.w / 2) * v.zoom, cy = v.y + (n.y + 24 + n.h / 2) * v.zoom; if (cx > 20 && cx < r.width - 20 && cy > 20 && cy < r.height - 20) out.push(i); }); return out; })()`, false);
  let VIS = [];
  const nodeCenter = (k) => br.evalJs(`(() => { const S = window.StoryboardCanvas; const st = S.getState(); const n = st.canvas.nodes[${VIS.length ? "VIS_PLACEHOLDER" : "0"}]; const v = st.canvas.view; const r = document.getElementById("viewport").getBoundingClientRect(); return { x: r.left + v.x + (n.x + n.w / 2) * v.zoom, y: r.top + v.y + (n.y + 24 + n.h / 2) * v.zoom }; })()`.replace("VIS_PLACEHOLDER", String(VIS[k % Math.max(1, VIS.length)] ?? 0)), false);
  const clickRun = async () => {
    const times = [];
    for (let k = 0; k < 10; k++) {
      const c = await nodeCenter(k * 2);
      const t = Date.now();
      await br.call("Input.dispatchMouseEvent", { type: "mousePressed", x: c.x, y: c.y, button: "left", buttons: 1, clickCount: 1 });
      await br.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: c.x, y: c.y, button: "left", buttons: 0, clickCount: 1 });
      await br.evalJs("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))");
      times.push(Date.now() - t); await sleep(120);
    }
    return { avgMs: r1(times.reduce((a, b) => a + b, 0) / times.length), maxMs: Math.max(...times) };
  };
  const dragRun = async () => {
    await reset();
    const c = await nodeCenter(1);
    await br.call("Input.dispatchMouseEvent", { type: "mousePressed", x: c.x, y: c.y, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 80; i++) { await br.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: c.x + i * 3, y: c.y + i * 2, button: "left", buttons: 1 }); await sleepF(); }
    await br.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: c.x + 240, y: c.y + 160, button: "left", buttons: 0, clickCount: 1 });
    await sleep(2500); // include the autosave after mouseup
    return summarize(await grab());
  };

  log("pre-A");
  // A: all images visible (fit)
  await br.evalJs(`document.getElementById("btn-fit").click(); true`, false); await sleep(1200);
  const zA = await br.evalJs(`window.StoryboardCanvas.getView().zoom`, false);
  res.A_fit = { zoom: r1(zA * 100) / 100 };
  res.A_fit.pan = await panRun(); log("pan done");
  res.A_fit.wheel = await wheelRun(); log("wheel done");
  await br.evalJs(`document.getElementById("btn-fit").click(); true`, false); await sleep(1200);
  VIS = await visibleIdx(); res.A_fit.visibleNodes = VIS.length;
  res.A_fit.click = await clickRun(); log("click done");
  VIS = await visibleIdx();
  res.A_fit.drag = await dragRun(); log("drag done");
  const m2 = await metrics();
  res.mem.afterInteractionJsHeapMB = r1(m2.JSHeapUsedSize / 1e6);
  res.mem.rssAfterMB = r1(rssKB(br.userDir) / 1024);
  res.A_fit.metricsTotal = { taskS: r1(m2.TaskDuration), scriptS: r1(m2.ScriptDuration), layoutS: r1(m2.LayoutDuration), recalcS: r1(m2.RecalcStyleDuration) };

  // B: 100% zoom on first row
  await br.evalJs(`(() => { const S = window.StoryboardCanvas; const v = S.getView(); v.zoom = 1; v.x = 20; v.y = 20; S.applyView(); return true; })()`, false); await sleep(1200);
  res.B_100 = {};
  res.B_100.pan = await panRun();
  res.B_100.wheel = await wheelRun();

  await br.shot(outFile.replace(/\.json$/, ".png"));
  fs.writeFileSync(outFile, JSON.stringify(res, null, 2));
  console.log(JSON.stringify(res, null, 2));
} catch (e) {
  console.error("BENCH ERROR", e); console.error(JSON.stringify(res)); res.error = String(e); fs.writeFileSync(outFile, JSON.stringify(res, null, 2));
} finally { await br.close(); process.exit(0); }
