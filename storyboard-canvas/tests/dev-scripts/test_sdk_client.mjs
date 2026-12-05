// 用官方 MCP SDK（@modelcontextprotocol/sdk）当客户端，验证 stdio 和 HTTP 两种方式都能连、能调工具
import fs from "fs";
import { spawn, execSync } from "child_process";
import { launch, sleep } from "./cdp.mjs";
const SDK = "/tmp/mcpsdk/node_modules/@modelcontextprotocol/sdk/dist/esm";
const { Client } = await import(`${SDK}/client/index.js`);
const { StdioClientTransport } = await import(`${SDK}/client/stdio.js`);
const { StreamableHTTPClientTransport } = await import(`${SDK}/client/streamableHttp.js`);
const T = "/tmp/sbtest-sdk"; fs.rmSync(T, { recursive: true, force: true }); fs.mkdirSync(T, { recursive: true });
execSync(`cp -r <project-root>/app/. ${T}/`);
const PORT = 8839;
const server = spawn("python3", ["-u", `${T}/connector/sb_bridge.py`, "serve", "--port", String(PORT)], { stdio: "ignore" });
await sleep(900);
const tok = JSON.parse(fs.readFileSync(`${T}/connector/token.txt`, "utf8")).token;
const br = await launch({ port: 9480 + Math.floor(Math.random() * 20) });
let bad = 0; const ok = (n, c, d = "") => { if (!c) bad++; console.log((c ? "OK  " : "FAIL") + " " + n + (c ? "" : " :: " + d)); };
try {
  await br.goto(`http://127.0.0.1:${PORT}/`);
  for (let i = 0; i < 40; i++) { if (/已连接/.test(await br.evalJs("document.getElementById('conn-chip').textContent", false))) break; await sleep(250); }
  await br.evalJs(`(async () => { const S = window.StoryboardCanvas; S.setMode("canvas"); const c = document.createElement("canvas"); c.width = 900; c.height = 1200; const g = c.getContext("2d"); g.fillStyle = "#38a"; g.fillRect(0,0,900,1200); await S.addCanvasNodes([{ dataUrl: c.toDataURL("image/png"), name: "图A", filename: "a.png", type: "image/png" }]); })()`);
  await sleep(400);
  for (const mode of ["stdio", "http"]) {
    const client = new Client({ name: "sdk-test-" + mode, version: "1.0.0" });
    const transport = mode === "stdio"
      ? new StdioClientTransport({ command: "python3", args: [`${T}/connector/sb_bridge.py`, "mcp"] })
      : new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${PORT}/mcp`), { requestInit: { headers: { Authorization: "Bearer " + tok } } });
    await client.connect(transport);
    const tools = await client.listTools();
    ok(`[${mode}] 官方 SDK listTools = 9 个，带 inputSchema`, tools.tools.length === 9 && tools.tools.every((t) => t.inputSchema && t.inputSchema.type === "object"), tools.tools.length);
    const ln = await client.callTool({ name: "list_nodes", arguments: {} });
    const d = JSON.parse(ln.content[0].text);
    ok(`[${mode}] callTool list_nodes`, !ln.isError && d.count >= 1, ln.content[0].text.slice(0, 100));
    const gi = await client.callTool({ name: "get_image", arguments: { node_id: d.nodes.find((n) => n.type === "image").id, max_side: 400 } });
    ok(`[${mode}] callTool get_image 得到 image 内容块`, gi.content.some((c) => c.type === "image" && c.mimeType === "image/jpeg" && c.data.length > 500), JSON.stringify(gi).slice(0, 100));
    const ap = await client.callTool({ name: "add_prompt_card", arguments: { title: "SDK " + mode, text: "from sdk", role: "video", from: [d.nodes[0].id] } });
    ok(`[${mode}] callTool add_prompt_card`, !ap.isError && JSON.parse(ap.content[0].text).type === "prompt", ap.content[0].text.slice(0, 100));
    const bad1 = await client.callTool({ name: "update_card", arguments: { id: "nope", text: "x" } });
    ok(`[${mode}] 出错时 isError=true`, bad1.isError === true, JSON.stringify(bad1).slice(0, 100));
    await client.close();
  }
  const cnt = await br.evalJs("window.StoryboardCanvas.getState().canvas.nodes.filter(n => n.type === 'prompt').length", false);
  ok("画布上出现 stdio + http 各一张卡", cnt === 2, cnt);
} catch (e) { bad++; console.log("ERR", e); }
finally { server.kill(); await br.close(); console.log(bad ? "FAILED " + bad : "ALL OK"); process.exit(bad ? 1 : 0); }
