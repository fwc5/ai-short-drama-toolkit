import fs from "fs";
import { spawn } from "child_process";
import { launch, sleep } from "./cdp.mjs";
const [appDir, outDir, shotName = "ui-selftest.png", extraQuery = ""] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const server = spawn("python3", ["-u", "<project-root>/tools/selftest_server.py", appDir], { stdio: ["ignore", "pipe", "inherit"] });
server.stdout.on("data", () => {});
await sleep(800);
const br = await launch({ port: 9360 + Math.floor(Math.random() * 30) });
let code = 1;
try {
  br.on((m) => { if (m.method === "Runtime.exceptionThrown") console.log("EXC", JSON.stringify(m.params.exceptionDetails).slice(0, 500)); });
  await br.goto("http://127.0.0.1:8765/storyboard-canvas.html?selftest=1" + extraQuery);
  let title = "";
  for (let i = 0; i < 200; i++) { title = await br.evalJs("document.title", false); if (title === "SELFTEST_PASS" || title === "SELFTEST_FAIL") break; await sleep(250); }
  await sleep(500);
  await br.shot(`${outDir}/${shotName}`);
  const txt = await br.evalJs("document.getElementById('selftest-report').textContent", false);
  fs.writeFileSync(`${outDir}/report.json`, txt || "{}");
  const rep = JSON.parse(txt || "{}");
  console.log("TITLE=" + title, "passed=" + rep.passed, "count=" + (rep.results || []).length);
  (rep.results || []).forEach((r) => console.log((r.ok ? "OK  " : "FAIL") + " " + r.name + (r.ok ? "" : " :: " + r.detail)));
  code = rep.passed ? 0 : 1;
} catch (e) { console.log("ERR", e); } finally { await br.close(); server.kill(); process.exit(code); }
