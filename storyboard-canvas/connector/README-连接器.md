# 分镜拼板 · 本地连接器（让 Agent 直接操作画布）

## 它是什么
一个只用 Python 标准库写的小程序（`sb_bridge.py`），做三件事：
1. 托管 `storyboard-canvas.html`（地址 `http://127.0.0.1:8787/`），画布页面每隔一会儿向它「领任务」（长轮询，约每 15 秒一轮，没任务时几乎不占资源）；
2. 对外是一个标准 **MCP 服务器**：`stdio` 方式（Claude Desktop、Cursor、Claude Code 等用）和 `HTTP` 方式（`http://127.0.0.1:8787/mcp`）；
3. 可选：替画布转发 OpenAI 兼容接口的请求（`/api/proxy`）。

```
Agent（Claude / Cursor …） --MCP--> sb_bridge.py --长轮询--> 画布页面（浏览器）
                                      ↑ 托管本页、校验 token
```

## 一、启动
1. 电脑上需要 **Python 3.8 以上**（免费；没有的话 `start-connector.bat` 会告诉你怎么装：python.org 安装时勾选 *Add python.exe to PATH*，或 `winget install Python.Python.3.12`）。
2. 双击 `start-connector.bat`（在上一级文件夹）。会开一个黑色窗口（**关掉它 = 关掉连接器**）和一个分镜拼板窗口（Edge 应用模式）。
3. 分镜拼板顶部右侧看到绿色的「**连接器：已连接 ●**」就通了。
4. 换端口：`start-connector.bat 8790`。

首次运行时 Windows 防火墙可能弹窗：连接器只监听本机 `127.0.0.1`，选「取消 / 不允许」也能用。

## 二、把它接到 Agent

### Claude Desktop
编辑 `%APPDATA%\Claude\claude_desktop_config.json`（没有就新建），内容参考 `claude_desktop_config.example.json`，把路径改成你自己的实际路径（JSON 里反斜杠要写成 `\\`）：
```json
{
  "mcpServers": {
    "storyboard-canvas": {
      "command": "python",
      "args": ["C:\\Users\\你的用户名\\分镜拼板v4\\connector\\sb_bridge.py", "mcp"]
    }
  }
}
```
如果命令行里 `python` 不能用、只有 `py`，用 `claude_desktop_config.example-pylauncher.json`（`"command": "py", "args": ["-3", "…", "mcp"]`）。保存后**完全退出并重启** Claude Desktop。

### Cursor
全局：`%USERPROFILE%\.cursor\mcp.json`；项目内：`<项目>\.cursor\mcp.json`。内容见 `cursor_mcp.example.json`（和上面同样的 `command / args`）。
Cursor 也支持 HTTP 方式，见 `cursor_mcp_http.example.json`：`url` 填 `http://127.0.0.1:8787/mcp`，`headers` 里 `Authorization: Bearer <token>`。token 每次启动连接器都会重新随机生成；想固定它，在 `connector` 文件夹新建 `my-token.txt`，里面只写一串 12 位以上的字母数字。

> stdio 方式不用手填 token：`mcp` 子进程会自动读 `connector/token.txt`（连接器启动时写入），每次调用都会重新读，所以重启连接器后不用改配置。
> **顺序**：先双击 `start-connector.bat`，等页面显示「已连接」，再让 Agent 调工具。

### 其他客户端
任何支持 MCP 的客户端都可以：stdio 用 `python sb_bridge.py mcp`，HTTP 用 `http://127.0.0.1:8787/mcp` + `Authorization: Bearer <token>`。
**ChatGPT**：据我所知 ChatGPT 对 MCP 的支持以远程 HTTPS 服务为主，不能直接启动本地 stdio 程序，所以没验证过 ChatGPT 能不能接；用 ChatGPT 请走「导出给 Agent / 导入 Agent 结果」手动桥。（这一条是我没有实测的判断。）

## 三、工具一览（9 个）

| 工具 | 作用 |
|---|---|
| `list_nodes` | 列出画布上的节点（图片 / 提示词卡 / 组合框）和连线，带 id、角色、状态、位置、是否选中；提示词卡带全文。可按 `type` / `role` / `status` 过滤 |
| `get_selection` | 用户此刻选中的节点 |
| `get_image` | 取一张图的缩小图（JPEG，默认长边 768，最大 2048）。组合框可用 `index` 取框里第几张 |
| `add_prompt_card` | 新建提示词卡：`title`、`text`、`role`、`status`；`from` / `to` 自动连线；`near` 放在某节点旁 |
| `update_card` | 改卡的文字（可 `append` 追加）、标题、备注、角色、状态、位置 |
| `set_status` | 批量改状态 / 角色标签（通过、重做……） |
| `connect_nodes` | 两个节点之间连线，可写 `label` |
| `add_image` | 把电脑上的图片文件放进画布（`path` 本机绝对路径），可自动连线 |
| `export_project` | 把整个工程存成 `.sbcanvas.json` 到 `connector/exports/`，返回路径 |

节点可以用 `list_nodes` 返回的 id 引用。角色写 `母版 / 合并图 / 分镜 / 视频`（也认 `master / merge / shot / video`），状态写 `待生成 / 已生成 / 通过 / 重做`（也认 `todo / done / pass / redo`），写错会返回明确的错误提示。

## 四、对 Agent 这样说
- 「先用 list_nodes 看看画布。」
- 「用 get_selection 取我选中的母版，get_image 逐张看，检查一致性和清晰度；通过的 set_status 标成『通过』，不行的标『重做』，并用 add_prompt_card 写一张改进的母版提示词卡，from 指向那张图。」
- 「把选中的两张母版合并：写 2 条合并提示词卡（脸交给图，写 @图1 @图2，文字只管动作），from 指向这两张图，role 用『合并图』。」
- 「我把生成好的图放在 D:\生成\镜1.png，用 add_image 放进画布，from 连到刚才那张提示词卡，role 用『分镜』。」
- 「给每张通过的分镜图写视频提示词卡，role『视频』，from 连到对应的图。」

## 五、安全说明
- 只监听 `127.0.0.1`，局域网里的别的电脑连不上。
- 所有接口要 token；画布页面由本服务托管，自动拿到 token。校验 `Host` 和 `Origin`，不发 CORS 头，别的网页没法借你的浏览器去操作它。
- `add_image` 只读 `png / jpg / jpeg / webp / gif / bmp`，单张 ≤ 30MB；`export_project` 只能写进 `connector/exports/`，只接受文件名（带路径会被拒绝）。
- 连接器**不会**读你的 API Key（Key 在浏览器 localStorage 里）；`/api/proxy` 只是原样转发页面带来的 `Authorization` 头。
- 谁能以你的身份运行本机程序，谁就能用这个连接器：**别把 token 发给别人，别把端口映射到外网。**
- 一次只支持一个画布页面：同时开两个画布窗口会互相抢任务，请只开一个。

## 六、常见问题
- **Agent 说「画布页面没有连接」**：确认黑色窗口还开着，且分镜拼板窗口右上角显示「连接器：已连接」；页面要用连接器给的地址打开（不是直接双击 html）。
- **页面一直显示「重连中…」**：连接器窗口被关了，或端口被占用（换端口再启动）。
- **端口被占用**：`start-connector.bat 8790`，同时改 HTTP 配置里的端口（stdio 配置不用改，它读 token.txt 里记录的端口）。
- **Claude Desktop 看不到工具**：路径里的 `\` 要写成 `\\`；改完要彻底退出（托盘图标也退出）再开；也可以先在命令行运行 `python sb_bridge.py mcp` 看有没有报错。
- 连接器地址打开的页面和直接双击 html 的页面存储空间不同（自动备份、API 设置各自独立），保存的工程文件是通用的。
