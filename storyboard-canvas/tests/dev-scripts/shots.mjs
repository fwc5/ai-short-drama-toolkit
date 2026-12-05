import fs from "fs";
import { spawn } from "child_process";
import { launch, sleep } from "./cdp.mjs";
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true });
const server = spawn("python3", ["-u", "<project-root>/tools/selftest_server.py", "<project-root>/app"], { stdio: "ignore" });
await sleep(800);
const br = await launch({ port: 9500 + Math.floor(Math.random() * 20), w: 1600, h: 1000 });
try {
  await br.goto("http://127.0.0.1:8765/storyboard-canvas.html?selftest=1");
  for (let i = 0; i < 200; i++) { const t = await br.evalJs("document.title", false); if (/SELFTEST_/.test(t)) break; await sleep(250); }
  await sleep(600);
  await br.evalJs(`document.getElementById("selftest-report").style.display = "none"; window.StoryboardCanvas.fitView()`, false);
  await sleep(400);
  await br.shot(`${out}/01-画布-提示词卡与流程面板.png`);
  await br.evalJs(`document.querySelector('[data-fa="export"][data-v="merge_prompt"]').click()`, false);
  await sleep(500);
  await br.shot(`${out}/02-导出给Agent.png`);
  await br.evalJs(`document.getElementById("exp-close").click(); document.getElementById("btn-agent-import").click(); document.getElementById("imp-text").value = JSON.stringify({ sb_agent: 1, cards: [{ title: "镜1 窗边对视", role: "merge", text: "人物来自 @图1，宠物来自 @图2，窗边对视，雨夜，9:16。\\n负面提示词：换脸、五官漂移", from: ["图1", "图2"] }], set_status: [{ node: "图1", status: "pass", note: "一致性好" }] }, null, 2); true`, false);
  await sleep(300);
  await br.shot(`${out}/03-导入Agent结果.png`);
  await br.evalJs(`document.getElementById("imp-close").click(); document.getElementById("btn-agent-cfg").click()`, false);
  await sleep(300);
  await br.shot(`${out}/04-Agent设置.png`);
} finally { await br.close(); server.kill(); process.exit(0); }
