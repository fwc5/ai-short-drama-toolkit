# Production workflow

A compact outline of how I make AI short dramas. This is a working method, not a rigid production bible, and it does not include account metrics or traffic numbers.

## 1. Characters and assets

Lead characters stay consistent across episodes. For the cat series, the fixed pair is Dundun (墩墩) and Piaopiao (飘飘). Character, prop, and scene assets are kept reusable in ComfyUI so later episodes can lock the same look.

## 2. Story and boards

Work starts from a short story beat — usually cute-pet slice of life, suspense-comedy, or an ambience piece. The offline storyboard canvas in this repository is used to lay out beats, stills, and prompt cards before any video is generated.

## 3. Prompts

Reusable skills in `skills/` turn a board or a reference clip into generation prompts:

- `video-reverse-prompt` breaks a reference clip (up to about one minute) into chained segments, with a global audiovisual brief and shot-by-shot notes.
- `muse-fullbody-video` writes Meta Muse prompts for full-body character shots, with first-frame lock, action-focused wording, and checks for hands, feet, and face drift.

## 4. Generation

Stills and clips are generated with a mix of local ComfyUI on an RTX 4070 (12GB), MiniMax H3, and Meta Muse. The model is chosen per shot.

## 5. Assembly

Clips are checked against the board, regenerated if consistency fails, then cut together. Music and sound are added last. Prompt text does not include real song titles or private account details.

---

# 制作流程

这是我做 AI 短剧时的工作方式简述，不是固定规范，也不包含任何账号数据。

## 1. 角色与资产

短剧角色保持固定。猫咪系列的主角是墩墩和飘飘。角色、道具和场景会做成可复用的 ComfyUI 资产，方便后续集锁住外观。

## 2. 剧本与分镜

先定故事节拍（萌宠日常、悬疑搞笑，或氛围向短片），再用本仓库的离线分镜画布摆提示词卡和参考图。

## 3. 提示词

用 `skills/` 里的 Skill 把分镜或参考视频写成可生成的提示词。`video-reverse-prompt` 用来反推参考视频；`muse-fullbody-video` 用来写 Muse 全身视频提示词。

## 4. 生成

按镜头需要，选用本地 ComfyUI（RTX 4070 12GB）、MiniMax H3 或 Meta Muse。

## 5. 剪辑

对照分镜检查一致性，不行就重抽，再拼接成片。提示词里不写真实歌名或账号隐私。
