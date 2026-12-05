# 测试说明（普通使用不需要）
- `_selftest_server.py`：把 `storyboard-canvas.html` 复制到本目录后运行 `python _selftest_server.py`，浏览器打开 `http://127.0.0.1:8765/storyboard-canvas.html?selftest=1`，标题变 `SELFTEST_PASS` 即 76 项全过。它同时在 8766 端口起一个假的 OpenAI 兼容接口，用来测 API 流程。
- `dev-scripts/`：作者在 Linux 上用 headless Chrome + Node 跑自测、性能对比、连接器测试（含官方 MCP SDK 客户端）的脚本，路径写死为作者环境，仅供参考。
- `results/`：最近一次的结果（性能对比 JSON、连接器测试报告 47 项、自测报告 76 项）。
