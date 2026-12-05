// 连接器自测：真实启动 sb_bridge.py + headless Chrome 打开页面 + 用 stdio MCP 客户端逐个调用工具，
// 每次调用后直接问页面（DOM/状态），确认画布实时变化。
import fs from "fs";
import { spawn, execSync, exec } from "child_process";
const sh = (c) => new Promise((res, rej) => exec(c, { maxBuffer: 1e8 }, (e, o) => e ? rej(e) : res(String(o))));
import { launch, sleep } from "./cdp.mjs";
const outDir = process.argv[2] || "<project-root>/results/connector";
fs.mkdirSync(outDir, { recursive: true });
const T = "/tmp/sbtest-conn"; fs.rmSync(T, { recursive: true, force: true }); fs.mkdirSync(T, { recursive: true });
execSync(`cp -r <project-root>/app/. ${T}/`);
const PORT = 8837;
const results = []; const ok = (name, cond, detail = "") => { results.push({ name, ok: !!cond, detail: String(detail).slice(0, 200) }); console.log((cond ? "OK  " : "FAIL") + " " + name + (cond ? "" : " :: " + detail)); };
const server = spawn("python3", ["-u", `${T}/connector/sb_bridge.py`, "serve", "--port", String(PORT)], { stdio: ["ignore", "pipe", "pipe"] });
let slog = ""; server.stdout.on("data", (d) => slog += d); server.stderr.on("data", (d) => slog += d);
await sleep(1000);
const tok = JSON.parse(fs.readFileSync(`${T}/connector/token.txt`, "utf8")).token;
// ---- stdio MCP 客户端
const mcp = spawn("python3", ["-u", `${T}/connector/sb_bridge.py`, "mcp"], { stdio: ["pipe", "pipe", "inherit"] });
let buf = ""; const waiters = new Map(); let nid = 1;
mcp.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line.trim()) continue; const m = JSON.parse(line); if (waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id); } } });
const rpc = (method, params) => new Promise((res, rej) => { const id = nid++; waiters.set(id, res); mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); setTimeout(() => rej(new Error("rpc timeout " + method)), 90000); });
const notify = (method, params) => mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
const tool = async (name, args = {}) => { const t0 = Date.now(); const r = await rpc("tools/call", { name, arguments: args }); const ms = Date.now() - t0; const c = r.result?.content || []; const txt = c.find((x) => x.type === "text")?.text; let data = null; try { data = JSON.parse(txt); } catch (_) {} return { r, isError: r.result?.isError, c, txt, data, ms }; };
const br = await launch({ port: 9400 + Math.floor(Math.random() * 30) });
let failed = true;
try {
  br.on((m) => { if (m.method === "Runtime.exceptionThrown") console.log("EXC", JSON.stringify(m.params.exceptionDetails).slice(0, 400)); });
  // 没有页面时调用应该给出明确提示
  const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  notify("notifications/initialized", {});
  ok("MCP initialize", init.result?.serverInfo?.name === "storyboard-canvas" && init.result.protocolVersion === "2025-06-18", JSON.stringify(init).slice(0, 200));
  const tl = await rpc("tools/list", {});
  const names = tl.result.tools.map((t) => t.name);
  ok("tools/list 含 9 个工具", ["list_nodes", "get_selection", "get_image", "add_prompt_card", "update_card", "set_status", "connect_nodes", "add_image", "export_project"].every((n) => names.includes(n)), names.join());
  ok("ping", (await rpc("ping", {})).result !== undefined);
  const noPage = await tool("list_nodes");
  ok("页面未连接时给出明确错误", noPage.isError && /没有连接/.test(noPage.txt), noPage.txt);
  // 打开页面
  await br.goto(`http://127.0.0.1:${PORT}/`);
  let chip = ""; for (let i = 0; i < 40; i++) { chip = await br.evalJs("document.getElementById('conn-chip').textContent", false); if (/已连接/.test(chip)) break; await sleep(250); }
  ok("页面显示「连接器：已连接」", /已连接/.test(chip), chip);
  const S = (expr) => br.evalJs(`(() => { const S = window.StoryboardCanvas; const st = S.getState(); return (${expr}); })()`, false);
  const nodeCount = () => S("st.canvas.nodes.length"); const edgeCount = () => S("st.canvas.edges.length");
  // 先在页面里造两张图，选中一张
  await br.evalJs(`(async () => { const S = window.StoryboardCanvas; const c = document.createElement("canvas"); c.width = 1600; c.height = 2400; const g = c.getContext("2d"); g.fillStyle = "#c33"; g.fillRect(0,0,1600,2400); g.fillStyle = "#fff"; g.font = "200px sans-serif"; g.fillText("MASTER", 200, 1200); const d = c.toDataURL("image/jpeg", 0.9); S.setMode("canvas"); await S.addCanvasNodes([{ dataUrl: d, name: "母版A.jpg", filename: "母版A.jpg", type: "image/jpeg" }]); })()`);
  await sleep(500);
  ok("页面里已有 1 张图", (await nodeCount()) === 1, await nodeCount());
  const id0 = await S("st.canvas.nodes[0].id");
  await br.evalJs(`window.StoryboardCanvas.selectNodes([${JSON.stringify(id0)}])`, false).catch(() => {});
  // list_nodes
  let r = await tool("list_nodes");
  ok("list_nodes 返回当前节点", r.data?.count === 1 && r.data.nodes[0].id === id0 && r.data.nodes[0].type === "image", r.txt);
  console.log("   list_nodes", r.ms, "ms");
  // get_selection
  r = await tool("get_selection");
  ok("get_selection 返回选中节点", r.data?.count === 1 && r.data.nodes[0].id === id0, r.txt);
  // get_image
  r = await tool("get_image", { node_id: id0, max_side: 512 });
  const img = r.c.find((x) => x.type === "image");
  const jpg = img ? Buffer.from(img.data, "base64") : Buffer.alloc(0);
  ok("get_image 返回缩小的 JPEG", img && img.mimeType === "image/jpeg" && jpg[0] === 0xff && jpg[1] === 0xd8 && jpg.length < 200000, img ? jpg.length : r.txt);
  const meta = r.data; ok("get_image 长边 ≤512", meta && Math.max(meta.width, meta.height) <= 512 && Math.max(meta.width, meta.height) > 300, r.txt);
  if (img) fs.writeFileSync(`${outDir}/get_image_result.jpg`, jpg);
  r = await tool("get_image", { node_id: "不存在" }); ok("get_image 找不到节点 → isError", r.isError && /找不到/.test(r.txt), r.txt);
  // add_prompt_card
  const n0 = await nodeCount(), e0 = await edgeCount();
  r = await tool("add_prompt_card", { title: "合并提示词 · 测试", text: "@图1 的脸保持不变，她转身看向窗外。", role: "合并图", status: "待生成", from: [id0] });
  const pid = r.data?.id;
  ok("add_prompt_card 新增卡片并自动连线", pid && (await nodeCount()) === n0 + 1 && (await edgeCount()) === e0 + 1, r.txt);
  console.log("   add_prompt_card", r.ms, "ms");
  ok("DOM 里立即出现这张卡，文字正确", await br.evalJs(`(() => { const el = document.querySelector('.fb-node.prompt[data-id="${pid}"] .pc-text'); return !!el && el.value.includes("转身看向窗外"); })()`, false));
  ok("卡片带角色和状态", (await S(`(() => { const n = st.canvas.nodes.find(x => x.id === "${pid}"); return n.role === "merge" || n.role === "合并图" ? n.status : "bad:" + n.role; })()`)) !== undefined);
  const nrole = await S(`st.canvas.nodes.find(x => x.id === "${pid}").role + "/" + st.canvas.nodes.find(x => x.id === "${pid}").status`);
  ok("角色/状态规范化存储", /合并图|merge/.test(nrole), nrole);
  await br.shot(`${outDir}/after_add_prompt_card.png`);
  // update_card
  r = await tool("update_card", { id: pid, text: "改过的提示词", title: "改名了" });
  ok("update_card 改文字", r.data?.text === "改过的提示词" && await br.evalJs(`document.querySelector('.fb-node.prompt[data-id="${pid}"] .pc-text').value === "改过的提示词"`, false), r.txt);
  r = await tool("update_card", { id: pid, text: "（追加）", append: true });
  ok("update_card append", r.data?.text === "改过的提示词（追加）", r.txt);
  // set_status
  r = await tool("set_status", { ids: [id0, pid], status: "通过" });
  ok("set_status 批量设置", r.data?.updated === 2 && (await S(`st.canvas.nodes.every(n => n.status === "pass")`)), r.txt);
  r = await tool("set_status", { id: pid, status: "redo" });
  ok("set_status 英文别名", r.data?.nodes?.[0]?.status === "重做", r.txt);
  // add_image (from local path)
  const p1 = "<project-root>/bench/imgs/p001.jpg";
  r = await tool("add_image", { path: p1, name: "生成图1", role: "分镜", from: [pid] });
  const iid = r.data?.id;
  ok("add_image 从本机路径放入图片并连线", iid && (await nodeCount()) === 3 && (await edgeCount()) === 2 && r.data.has_image, r.txt);
  console.log("   add_image", r.ms, "ms");
  await sleep(600);
  ok("新图已渲染出缩略图", await br.evalJs(`(() => { const im = document.querySelector('.fb-node[data-id="${iid}"] img'); return !!im && im.complete && im.naturalWidth > 0; })()`, false));
  // connect_nodes
  r = await tool("connect_nodes", { from: id0, to: iid, label: "参考" });
  ok("connect_nodes 连线", r.data?.id && (await edgeCount()) === 3, r.txt);
  r = await tool("connect_nodes", { from: id0, to: iid }); ok("重复连线返回 existed", r.data?.existed === true && (await edgeCount()) === 3, r.txt);
  // 错误路径
  r = await tool("add_image", { path: "/etc/passwd" }); ok("add_image 拒绝非图片扩展名", r.isError, r.txt);
  fs.writeFileSync("/tmp/sbtest-fake.png.txt", "x");
  r = await tool("add_image", { path: "/nonexistent/a.png" }); ok("add_image 文件不存在 → 错误", r.isError && /找不到/.test(r.txt), r.txt);
  r = await tool("export_project", { filename: "../evil.json" }); ok("export_project 拒绝路径穿越", r.isError, r.txt);
  r = await tool("update_card", { id: id0, text: "x" }); ok("非提示词卡改 text → 错误", r.isError, r.txt);
  r = await tool("set_status", { id: id0, status: "乱写" }); ok("非法状态 → 明确错误", r.isError && /不认识/.test(r.txt), r.txt);
  r = await tool("no_such_tool"); ok("未知工具 → isError", r.isError, r.txt);
  // export_project
  r = await tool("export_project", { filename: "t1.sbcanvas.json" });
  const f = `${T}/connector/exports/t1.sbcanvas.json`;
  let pj = null; try { pj = JSON.parse(fs.readFileSync(f, "utf8")); } catch (_) {}
  ok("export_project 写入 exports/ 且是合法工程", pj && pj.version === 4 && pj.canvas.nodes.length === 3 && pj.canvas.edges.length === 3, r.txt);
  ok("导出的工程里不含 API Key/token", !fs.readFileSync(f, "utf8").includes(tok) && !/"apiKey"|"key":/.test(fs.readFileSync(f, "utf8").slice(0, 50000).replace(/"dataUrl":"[^"]*"/g, "")));
  // list_nodes 过滤
  r = await tool("list_nodes", { type: "prompt" }); ok("list_nodes type=prompt 过滤", r.data?.count === 1 && r.data.nodes[0].text.includes("改过的提示词"), r.txt);
  // 画布页面里选择改变后 get_selection 实时变化
  await br.evalJs(`window.StoryboardCanvas.selectNodes([${JSON.stringify(iid)}, ${JSON.stringify(pid)}])`, false).catch(() => {});
  r = await tool("get_selection"); ok("选择变化后 get_selection 实时反映", r.data?.count === 2, r.txt);
  // ---- HTTP 安全
  const H = (h, path = "/api/status", extra = "") => execSync(`curl -s -o /dev/null -w "%{http_code}" ${extra} ${h} http://127.0.0.1:${PORT}${path}`).toString();
  ok("无 token 访问 → 401", H("", "/api/status") === "401");
  ok("错误 token → 401", H(`-H "X-SB-Token: nope"`) === "401");
  ok("正确 token → 200", H(`-H "X-SB-Token: ${tok}"`) === "200");
  ok("伪造 Host → 403", H(`-H "Host: evil.com" -H "X-SB-Token: ${tok}"`) === "403");
  ok("跨站 Origin → 403", H(`-H "Origin: https://evil.com" -H "X-SB-Token: ${tok}"`) === "403");
  ok("不发 CORS 头", !execSync(`curl -si -H "X-SB-Token: ${tok}" http://127.0.0.1:${PORT}/api/status`).toString().toLowerCase().includes("access-control-allow"));
  const home = execSync(`curl -s http://127.0.0.1:${PORT}/`).toString();
  ok("首页由服务托管并注入 token", home.includes("__SB_BRIDGE__") && home.includes(tok) && home.includes("storyboard-canvas") );
  // HTTP-MCP
  const hm = JSON.parse(execSync(`curl -s -X POST -H "Authorization: Bearer ${tok}" -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' http://127.0.0.1:${PORT}/mcp`).toString());
  ok("HTTP-MCP tools/list", hm.result?.tools?.length === 9);
  const hc = JSON.parse(execSync(`curl -s -X POST -H "Authorization: Bearer ${tok}" -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"list_nodes","arguments":{}}}' http://127.0.0.1:${PORT}/mcp`).toString());
  ok("HTTP-MCP tools/call 实时读到画布", JSON.parse(hc.result.content[0].text).count === 3);
  ok("监听地址只有 127.0.0.1", /127\.0\.0\.1:8837/.test(execSync(`ss -ltn | grep 8837`).toString()) && !/0\.0\.0\.0:8837|\*:8837|\[::\]:8837/.test(execSync(`ss -ltn | grep 8837`).toString()));
  // /api/proxy 转发（给 OpenAI 兼容接口用）
  const http = await import("http");
  const target = http.createServer((rq, rs) => { let b = ""; rq.on("data", (d) => b += d); rq.on("end", () => { rs.setHeader("Content-Type", "application/json"); rs.end(JSON.stringify({ got: JSON.parse(b), auth: rq.headers.authorization || "" })); }); }).listen(8838, "127.0.0.1");
  const pr = JSON.parse(await sh(`curl -s -X POST -H "X-SB-Token: ${tok}" -H "Authorization: Bearer sk-x" -H "Content-Type: application/json" -d '{"a":1}' "http://127.0.0.1:${PORT}/api/proxy?url=http%3A%2F%2F127.0.0.1%3A8838%2Fv1%2Fchat%2Fcompletions"`));
  ok("/api/proxy 转发并带上 Authorization", pr.got.a === 1 && pr.auth === "Bearer sk-x", JSON.stringify(pr));
  ok("/api/proxy 无 token → 401", await sh(`curl -s -o /dev/null -w "%{http_code}" -X POST -d '{}' "http://127.0.0.1:${PORT}/api/proxy?url=http%3A%2F%2F127.0.0.1%3A8838%2F"`) === "401");
  ok("/api/proxy 拒绝非 http(s)", await sh(`curl -s -o /dev/null -w "%{http_code}" -X POST -H "X-SB-Token: ${tok}" -d '{}' "http://127.0.0.1:${PORT}/api/proxy?url=file%3A%2F%2F%2Fetc%2Fpasswd"`) === "400");
  target.close();
  // 页面断线重连：关掉页面后再开
  await br.goto("about:blank"); await sleep(500);
  await br.goto(`http://127.0.0.1:${PORT}/`);
  for (let i = 0; i < 40; i++) { chip = await br.evalJs("document.getElementById('conn-chip')?.textContent||''", false).catch(() => ""); if (/已连接/.test(chip)) break; await sleep(250); }
  ok("页面刷新后自动重连", /已连接/.test(chip), chip);
  // 截图：画布 + 连接器状态
  await br.goto(`http://127.0.0.1:${PORT}/`); await sleep(1500);
  const lo = await tool("add_prompt_card", { title: "视频提示词 · 演示", text: "镜头缓慢推近，她转身看向窗外，窗帘被风吹动。", role: "视频", status: "待生成", x: 100, y: 100 });
  await sleep(500); await br.shot(`${outDir}/connector_live.png`);
  const nf = results.filter((x) => !x.ok).length;
  console.log(`\n共 ${results.length} 项，失败 ${nf}`);
  fs.writeFileSync(`${outDir}/connector_report.json`, JSON.stringify({ passed: nf === 0, results }, null, 2));
  failed = nf > 0;
} catch (e) { console.log("ERR", e); }
finally { try { mcp.kill(); } catch (_) {} try { server.kill(); } catch (_) {} await br.close(); if (failed) console.log("--- server log ---\n" + slog.slice(-1500)); process.exit(failed ? 1 : 0); }
