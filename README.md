# AI Short Drama Toolkit

Offline storyboard canvas and reusable prompt skills for AI short-drama production.

This repository collects tools I use to plan and write AI short videos — including cute-pet (萌宠) and suspense-comedy (悬疑搞笑) series, as well as AI ambience clips. The cat-drama leads are Dundun (墩墩) and Piaopiao (飘飘). Production uses local ComfyUI on an RTX 4070 (12GB), MiniMax H3, and Meta Muse.

## What's inside

- `storyboard-canvas/` — Storyboard canvas v4, a single-file offline HTML tool. Open `storyboard-canvas/storyboard-canvas.html` in a browser; the basic canvas does not need a server.
- `skills/` — reusable prompt skills:
  - `muse-fullbody-video` — full-body character video prompts for Meta Muse
  - `video-reverse-prompt` — reverse-engineer a short video into a shot-by-shot prompt
- `docs/workflow.md` — a short overview of the production workflow

## Open the canvas

1. Clone or download this repository.
2. Open `storyboard-canvas/storyboard-canvas.html` in a modern browser (Chrome, Edge, or Firefox).
3. Optional: the `storyboard-canvas/connector/` folder can connect an agent to the canvas. See `storyboard-canvas/connector/README-连接器.md`. The connector writes local token files at runtime; do not commit them.

## Links

- X: [@tianguovm](https://x.com/tianguovm)
- Douyin: 封忆
- GitHub: [fwc5](https://github.com/fwc5)

## License

MIT License © Tian Guo

---

# AI 短剧工具包

这是我做 AI 短剧时用的离线分镜画布和可复用提示词 Skill。

主要做萌宠、悬疑搞笑和 AI 氛围向短视频，猫咪短剧的固定角色是「墩墩」和「飘飘」。本地使用 ComfyUI（RTX 4070 12GB），也会使用 MiniMax H3 和 Meta Muse。

## 目录说明

- `storyboard-canvas/`：分镜拼板画布 v4，单文件离线使用。用浏览器打开 `storyboard-canvas/storyboard-canvas.html` 即可，基础功能不需要服务器。
- `skills/`：可复用提示词 Skill
  - `muse-fullbody-video`：为 Meta Muse 写全身人物视频提示词
  - `video-reverse-prompt`：把短视频反推成分镜提示词
- `docs/workflow.md`：制作流程简述

## 如何打开画布

1. 下载或克隆本仓库。
2. 用 Chrome、Edge 或 Firefox 打开 `storyboard-canvas/storyboard-canvas.html`。
3. 如需让 Agent 写入画布，见 `storyboard-canvas/connector/README-连接器.md`。连接器会在本地生成 token 文件，请不要把它们提交进仓库。

## 链接

- X：[@tianguovm](https://x.com/tianguovm)
- 抖音：封忆
- GitHub：[fwc5](https://github.com/fwc5)

## 许可

MIT License © Tian Guo
