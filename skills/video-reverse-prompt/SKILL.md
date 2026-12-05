---
name: video-reverse-prompt
description: >-
  Use this when asked to reverse-engineer a video (up to about 1 minute) into a
  detailed shot-by-shot prompt for Jimeng/Seedance, Kling or Wan, in the 全局视听DNA
  + 拉片段 format: it splits the video into 15-second segments and chains them.
---
# 视频反推（最长 1 分钟，输出「全局视听DNA + 拉片段」）

把一段视频反推成可直接喂即梦/Seedance、可灵、Wan 等视频模型的中文分镜提示词。输出格式固定为：先「全局视听DNA」9 个字段，再按 15 秒一段的「拉片段」，每段含固有资产、固定锚点、起始衔接状态、每 2 秒一段的四个字段（画面主体与表演／镜头调度／影像渲染／声音叙事）、结束交接状态、特殊约束。
原创整理，没有复制任何非开源 SKILL 的文字。未在 Gemini 或 Qwen-VL 上做过大样本测试，第一次用请先拿 10 秒视频试跑一次。

## 适用范围
- 视频长度 ≤ 60 秒（更长也能跑，只是段数更多）。一个模型单次最多看 15 秒，所以先切段，逐段反推，用「结束交接状态」接力。
- 需要：ffmpeg、ffprobe、Python 3。看视频的方式三选一（见第 3 步）。

## 第 1 步：预处理（脚本已测，可直接用）
把下面脚本存成 `vr_prep.py`，运行 `python3 vr_prep.py 视频.mp4 --seg 15 --out work`。它会输出分辨率、画幅、帧率、时长、有无音轨、镜头切点（场景检测），把视频切成 15 秒一段（`work/seg_01.mp4` …），并写 `work/meta.json`。1 分钟视频会得到 4 段。

```python
#!/usr/bin/env python3
"""视频反推预处理：ffprobe 取元数据 → 场景检测 → 按 SEG 秒切段(默认15) → 为每段生成 prompt_NN.txt。
用法: python3 vr_prep.py in.mp4 [--seg 15] [--out work] [--target "即梦 Seedance"] [--scene 0.3]
只依赖 ffmpeg/ffprobe 和 Python 标准库。"""
import argparse, json, math, os, re, subprocess, sys

def run(cmd):
    return subprocess.run(cmd, capture_output=True, text=True)

ap = argparse.ArgumentParser()
ap.add_argument("video"); ap.add_argument("--seg", type=float, default=15)
ap.add_argument("--out", default="work"); ap.add_argument("--target", default="即梦 Seedance")
ap.add_argument("--scene", type=float, default=0.3)
a = ap.parse_args()
os.makedirs(a.out, exist_ok=True)

p = run(["ffprobe","-v","error","-select_streams","v:0","-show_entries",
         "stream=width,height,r_frame_rate","-show_entries","format=duration",
         "-of","json",a.video])
info = json.loads(p.stdout)
st = info["streams"][0]; dur = float(info["format"]["duration"])
num, den = st["r_frame_rate"].split("/"); fps = round(float(num)/float(den), 2)
w, h = st["width"], st["height"]
ratio = "9:16" if h > w else ("16:9" if w > h else "1:1")
has_audio = bool(run(["ffprobe","-v","error","-select_streams","a","-show_entries","stream=codec_type","-of","csv=p=0",a.video]).stdout.strip())

# 场景切点
r = run(["ffmpeg","-i",a.video,"-vf",f"select='gt(scene,{a.scene})',showinfo","-an","-f","null","-"])
cuts = sorted({round(float(x),1) for x in re.findall(r"pts_time:([0-9.]+)", r.stderr) if float(x) > 0.3})

n = max(1, math.ceil(dur / a.seg - 1e-6))
meta = {"video": a.video, "width": w, "height": h, "ratio": ratio, "fps": fps,
        "duration": round(dur,2), "audio": has_audio, "cuts": cuts, "segments": []}

for i in range(n):
    s = i * a.seg; e = min(dur, s + a.seg)
    seg_file = os.path.join(a.out, f"seg_{i+1:02d}.mp4")
    run(["ffmpeg","-y","-ss",f"{s}","-i",a.video,"-t",f"{e-s}","-c:v","libx264","-preset","veryfast","-crf","20","-c:a","aac",seg_file])
    seg_cuts = [round(c - s, 1) for c in cuts if s < c < e]
    meta["segments"].append({"index": i+1, "start": s, "end": round(e,2), "file": seg_file, "cuts_in_segment": seg_cuts})

json.dump(meta, open(os.path.join(a.out, "meta.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(json.dumps(meta, ensure_ascii=False, indent=1))

```

## 第 2 步：给每一段准备「已知元数据」
从 `meta.json` 取：画幅与分辨率、帧率、本段时长、本段内的切点秒数（`cuts_in_segment`，相对本段起点）。填进下面主提示词的 {{ }} 占位符。没有的就删掉那一行。

## 第 3 步：让模型看视频并输出（任选一种）
- **A. 你自己（或其他 agent）能直接看视频文件**：把 `seg_NN.mp4` 和主提示词一起交给模型。
- **B. Gemini（需要 GEMINI_API_KEY，免费层限额小，长视频一段一次请求）**：Python 示例（我没有运行过这段）：
```python
from google import genai
client = genai.Client()  # 读取环境变量 GEMINI_API_KEY
f = client.files.upload(file="work/seg_01.mp4")
# 若文件状态仍是 PROCESSING，等几秒再调用；模型名以账号里当前可选的带视频输入的 Flash 模型为准
resp = client.models.generate_content(model="gemini-3-flash-preview", contents=[f, open("prompt_01.txt", encoding="utf-8").read()])
open("out_01.md", "w", encoding="utf-8").write(resp.text)
```
- **C. 模型不能吃视频（或本地 Qwen3-VL 显存吃紧）**：改发抽帧图。每 0.5 秒一帧并打时间码角标（已测）：
```bash
mkdir -p frames_01 && ffmpeg -y -i work/seg_01.mp4 -vf "fps=2,drawtext=text='%{pts\:hms}':x=10:y=10:fontcolor=white:box=1:boxcolor=black@0.6:fontsize=36" frames_01/f_%03d.jpg
ffmpeg -y -i work/seg_01.mp4 -vn -ac 1 -ar 16000 audio_01.wav   # 需要识别台词时，再用 whisper 之类转文字，作为【已知台词】放进提示词
```
本地 Qwen3-VL 可用 ComfyUI 的 ComfyUI_Qwen3-VL 或 ComfyUI_VLM_nodes（都是 Apache-2.0）；RTX 4070 12GB 的速度和显存我没有实测，先试 4B 或 8B 的量化版，fps 设 2，max_frames 先 32 到 64。

## 第 4 步：逐段反推并接力
1. 第 1 段：起始衔接状态写原片首帧。
2. 第 N 段（N≥2）：把上一段输出里的【结束交接状态】原文粘进本段提示词开头，写明「本段的【起始衔接状态】必须等于它」。
3. 「全局视听DNA」只在第 1 段输出，后续段在提示词里附上它，并要求「沿用，不重写；若有变化只在对应字段后追加一行『第N段变化：…』」。
4. 全部跑完后，把各段拼成一个文件：全局视听DNA 一份，拉片段 01、02、03、04 依次排列；时间码用原片绝对秒数（第 2 段从 15 秒起）。

## 第 5 步：自检
- 时间码是否从 0 覆盖到总时长，没有空档、没有重叠？
- 每个 2 秒段是否都有四个字段？声音有没有写（「无配乐」「无对白」也要明写）？
- 每段【起始衔接状态】是否等于上一段的【结束交接状态】？
- 有没有「看起来」「大概」「高级感」这类不可执行的词？
- 有字幕或花字时，是否列了【后期文字叠加表】，没有写进生成要求？

## 主提示词（整段复制，同时附上视频或抽帧图）
```
你是一名「视频反推」分析师兼 AI 视频提示词架构师。请完整观看我上传的视频（含声音），把它反推成可以直接喂给 {{目标模型：即梦 Seedance / 可灵 / Wan / Sora / Veo}} 的中文提示词。不要写剧情总结，只写画面里看得见、声音里听得到的东西。

【已知元数据】（来自 ffprobe，直接照抄，不要自己猜）
画幅/分辨率：{{720×1280 9:16}}；帧率：{{25fps}}；总时长：{{10秒}}；镜头切点候选（秒）：{{2.0 / 4.0 / 6.0 / 8.0}}
目标模型单段最长时长：{{15秒}}

【总规则】
1. 只依据画面和声音。看不清、听不清的，在句末写〔推测〕，不要编造；完全无法判断的写〔无法判断〕。
2. 禁止空话。不许写「高级感」「氛围很好」「电影质感」，除非后面跟着可见的具体细节（光位、色温、景别、材质）。
3. 时间码以秒为单位，格式「a-b秒」，必须覆盖 0 到总时长，不留空档，不重叠。
4. 人物只写外观锚点（年龄段、发型、服装、配饰、神态），不指认真实身份，不写真实品牌名；商品名、画面上的文字按原样记录在「画面文字」里。
5. 画面里的字幕/花字/水印只用于记录，不得写进「生成画面」的要求（需要保留文字的，另在最后的【后期文字叠加表】单列）。
6. 先输出「全局视听DNA」，再输出拉片段。严格使用下面的字段名和顺序，不要增删字段，不要加解释性前言和结语。

【输出格式】

全局视听DNA：
画幅与载体：{分辨率与画幅比，帧率，使用的模型类型，拉片段策略（单段覆盖全片 / 按15秒分N段）}
视频类型与媒介：{视频类型（带货/剧情/萌宠/口播…），实拍/动画/AI生成质感，发布平台形态，美学语法一句话}
核心主体资产：{逐个列出：人物/动物、关键商品或道具、主要场景，用顿号分隔}
场景与世界规则：{场景数量与切换顺序，环境整体状态（明亮/杂乱/干净），关键变化（如点亮前后），不许出现什么}
全片色调与光影弧线：{按时间顺序写每段的光源与色温变化，核心强调色，明暗层次，有无过曝或死黑}
影像质感与镜头语法：{拍摄质感，常用焦段与景别，景深，稳定度（固定/手持/云台），构图习惯，噪点与压缩质感}
剪辑与节奏：{镜头总数，每镜时长，转场类型及占比（硬切/叠化/闪白），每次切换的功能}
声音基调：{环境声，关键音效，配乐有无及风格与BPM估算，对白有无，音量起伏}
跨拉片段连续规则：{人物造型、商品形态、色调、场景哪些必须跨段保持一致}

拉片段 {序号两位数}｜原片 {a}-{b}秒｜模型时长 {N}秒
【人物/动物固有资产】
{逐个主体：年龄段/物种品种、面部或毛色特征、发型/体型、服装/配饰（含颜色、材质）、神态气质；多人时分行并用 A/B/C 标注}
【拉片段固定锚点】
{全段不变的视觉风格、画幅、画面干净度、必须突出的主体；是否有字幕}
【起始衔接状态】
{本段第一帧：主体站位、姿态、朝向、手里拿什么、背景、光；第一段写原片首帧；后续段必须等于上一段的【结束交接状态】}

{a}-{a+2}秒｜真实镜头/控制变化
画面主体与表演：{谁在做什么：起始姿态→动作过程→结束姿态；手部与道具细节；表情与视线；有台词时写「说：「原文」」并写明声线（音高/音色/语气）和说话时身体在做什么；非说话人的同时反应}
镜头调度：{景别、机位角度与距离、焦段感受、运镜方式与速度（固定/推/拉/摇/移/跟/手持）、焦点落点、景深、构图}
影像渲染：{光源方向与类型，色温，主色与强调色，材质质感，特效（发光弥散、光斑），画面干净度}
声音叙事：{环境底噪，音效（在哪一秒、什么声音），配乐，台词口型同步}

（按 2 秒一段连续写完整段；若原片的真实切点不是整 2 秒，以切点为准划分，并在小标题后注明「硬切于第X.X秒」。）

【结束交接状态】
{本段最后一帧：主体位置、姿态、手里的东西、镜头状态、光色；写到能让下一段的首帧无缝接上}
【特殊约束】
{必须全程一致的元素（商品图案/文字/结构、人物造型）；要避开的缺陷（畸形手、错误面部结构、商品变形、背景闪烁、说话人互换）；字幕/水印/Logo 的处理}

【后期文字叠加表】（只有原片有字幕或花字时才写）
{时间码｜文字原文｜位置与样式｜是否口播}

【自检清单】（输出前自查，不要把这一节写进结果）
- 时间码是否从0覆盖到总时长，没有空档？
- 每个 2 秒段是否都有 4 个字段？
- 声音有没有写（包括「无配乐」「无对白」也要明写）？
- 【起始衔接状态】和上一段的【结束交接状态】能否对上？
- 有没有写「看起来」「大概」这类不可执行的词？
```

## 第二步提示词：压缩成可直接粘贴进即梦/Seedance 的版本（同一个对话里继续发）
```
把上面的「拉片段」改写成 {{即梦 Seedance 2.0 / 可灵 / Wan}} 能直接粘贴的提示词，要求：
1. 每个模型时长一个提示词，总长度不超过 {{800}} 字；去掉「真实镜头/控制变化」「画面主体与表演」这类字段标题，改成连续的分时段描述：「0-2秒：……；2-4秒：……」。
2. 每个时间段先写镜头与景别，再写主体动作，再写光与色，最后写声音；声音用括号标注，例如：(环境底噪：空旷仓库)〈音效：灯串点亮的轻微电流声〉。
3. 开头一句写全局画面：画幅、质感、整体色调；【人物固有资产】压缩成一句外观锚点，放在最前面。
4. 末尾加「一致性约束」一句和「负面提示」一行（变脸、服装漂移、多余手指、商品变形、背景闪烁、字幕水印）。
5. 即梦若有首帧图，则提示词只写动作、运镜、光变化和声音，不再复述首帧里已有的外观。
只输出改写后的提示词，不要解释。
```
音频括号语法（音乐 ( )、音效 < >、对白 { }、字幕 【 】）来自开源项目 coolxxxx/video-prompt-reverse-engineer（MIT），我没在即梦里实测，先用短提示词试。

## 常见问题
| 现象 | 处理 |
|---|---|
| 时间码对不上 | 把场景检测的切点填进【已知元数据】；或改用方式 C 发带时间码角标的抽帧图 |
| 每段写得太短 | 追加「每个 2 秒段不少于 120 字；动作写成链，手的位置、掌心朝向、商品图案文字要点名」 |
| 编造看不见的细节 | 强调「看不清就写〔推测〕，无法判断就写〔无法判断〕」 |
| 后段人物或商品变形 | 一定要 15 秒一段分别跑，把上段【结束交接状态】粘进下段 |
| 台词识别错 | 先转文字稿，作为【已知台词】粘入，并说明以此为准 |
| 即梦生成商品变形 | 用首帧图，提示词只写动作和「商品保持不变」，不要复述商品外观 |

## 合规提示
反推别人的视频只用于学习结构和写自己的原创脚本；不要直接复刻他人的画面、人物或商品图案去发布。人物只写外观锚点，不指认真实身份，音乐只写风格和 BPM，不写歌名。发布 AI 生成的视频要勾选「内容由AI生成」。这是技术提示，不是法律意见。
