# Windows x64 便携对话端

适用于 Intel 或 AMD 处理器的 Windows 10/11。电脑上已有 Codex 桌面版时可以保留。下载或接收机主提供的 `SWARM_DESIGN-Codex-CLI-Windows-x64-v0.8.0.zip`，在自己的本地用户目录“全部解压”。预留约 1 GB。Windows 端无需预装 Node.js、npm 或 WSL。

## 从已有便携包升级

用入口 5 时，Windows 和 Mac 均需 v0.8.0。只用入口 1 至 4 的 Windows v0.6.x 或 v0.7.x 可以继续使用原来的 `2-Mac.cmd`。

1. 已有标准的 v0.5.0 至 v0.7.1 便携包时，先退出旧的 CLI，把 `SWARM_DESIGN-Windows-Update-v0.5-v0.7-to-v0.8.0.zip` **直接解压到原来的 `SWARM-CLI` 目录**。这个目录里应能同时看到 `2-Mac.cmd`、`runtime` 和 `windows`。允许覆盖同名文件并合并文件夹，保留运行程序。
2. 双击 `3-Check.cmd`，确认显示 **v0.8.0** 且校验通过。仍显示旧版本时，检查是否多解压了一层。文件缺失或版本不明时，把完整 ZIP 解压到新的空目录。便携账号配置保留在本机用户目录。
3. 关闭旧配对，用 Mac 重新生成文件。不要编辑或重复使用旧文件、旧校验码。

## 用 SWARM 下发单文档任务

1. **Mac** 双击 [5-Swarm-Task.command](5-Swarm-Task.command)，也可在 [Pair-Windows.command](Pair-Windows.command) 选 `5`。确认内网地址、获准登录的短用户名及任务范围，输入 `Y`。Mac 新建空白测试文档。请保持 Mac 已解锁，配对前需有屏幕录制与辅助功能权限。
2. **传文件** 只把本轮的 `Swarm-Task-*.pair.json` 私下传到自己的 Windows。保留 Mac 配对终端，切回新文档，不要手动编辑。
3. **Windows** 双击 `2-Mac.cmd`，拖入新文件并回车，输入 Mac 显示的 12 位校验码。核对“SWARM 文档任务”、账户、目标和一次写入范围，确认后输入 `Y`。按系统 SSH 提示登录。连接后应显示已核对 6 个任务工具。
4. **第一轮** 在 Windows 的 Codex 中发送下面一句。收到 `awaiting_confirmation` 和 `initial=empty` 后才继续。

> 提交 SWARM 文档任务，只检查空白，等我确认。

5. **第二轮** 在同一对话、三分钟内发送下一句。若 Mac 提示切回，在 25 秒内点一下新文档标题栏。弹出请求时核对空白正文、红圈和“SWARM 文档测试”，一致才批准一次。

> 继续原任务，写入指定文字，验收并关闭。

6. **验收** Mac 先释放操作权限，再显示本机保存进度，最长等待 3 分 30 秒。不要手动保存或补发。Windows 应得到 `passed`、`empty`、`applied`、`matched`、`released`、`saved`，确认收取后得到 `closed`。Mac 终端会区分“对话端已确认收取结果”和“未收到对话端确认”，并列出已保存文档的位置。Windows 输入 `/exit` 退出并删除配对文件副本。

若响应中断，只说“用原任务查询状态，不重新提交、不再次写入”。任务终态最多保留 60 秒，配对最长十分钟。若收到 `unverified` 或 `unknown`，在 Mac 核对原文档。此模式只返回验收状态，截图和文件名保留在 Mac。详见[任务契约](TASKS.md)。

## 找到本轮配对文件

Mac 配对成功后，访达会选中本轮的 `*.pair.json`。找不到时，先看 Mac 配对终端。按 `Command + Shift + G` 打开访达的“前往文件夹”，粘贴终端单独显示的文件夹路径并回车。此目录在电脑端的 `.local/acceptance/` 下，默认隐藏。

请核对完整文件名，只传本轮文件。测试文档位于 `.local/textedit/`，无需发送。共享结束后本轮配对文件会被清理，下一轮要重新生成。

## 用真实的“文本编辑”测试空白文档

已用 Windows 完成独立测试窗口的写入和点击时，继续使用原有的账户、内网和 Windows 便携包。首次使用请先看下方的跨机准备。

1. **Mac** 双击 [4-TextEdit.command](4-TextEdit.command)，或在 [Pair-Windows.command](Pair-Windows.command) 选 `4`。核对内网地址和 Mac 短用户名。权限选 `2` 逐次确认，核对后输入 `Y`。回车默认只读，不能写字。两种权限都需要终端已有屏幕录制与辅助功能授权。
2. **新文档** Mac 自动打开一份新的 `SWARM-…txt` 空白文档。只把本轮的 `Mac-Window-Confirm-*.pair.json` 通过私密方式传给自己的 Windows。保持配对终端打开，切回这份新文档。不要手动输入、保存、切换标签页或打开其他文档。
3. **Windows** 双击 `2-Mac.cmd`，拖入新配对文件，回车后输入 Mac 显示的 12 位校验码。核对“Mac 单窗口”、账户、`com.apple.TextEdit` 和逐次确认权限，确认一致后输入 `Y`，按 SSH 提示登录。旧包仍会介绍单窗口通用的两次输入上限。本模式只允许一次确认，禁止点击。
4. **同一会话内分两次发送**。第一轮返回文件名后核对标题，确认正文为空，再发第二轮。任务最多三分钟。

> 只观察已授权的 Mac 文本编辑窗口，告诉我文件名和正文是否为空。保留当前任务，等我下一条指令。

> 接续原任务，重新观察。仅当仍是上一轮的同一份 SWARM 测试文档且正文为空时，在正文中央用 set_text 写入“SWARM 文档测试”一次。查原回执，再观察并报告文件名、正文和状态。不点击、不保存、不切窗、不补发。若不符、被拒或结果不明就停止输入，最后释放任务。

5. **Mac 批准一次**。如提示切回，请在 25 秒内点一下新文档标题栏。看到确认框时核对文件名、空白正文、红圈位置和待写文字。完全一致时才批准，否则拒绝。审批超时或拒绝后停止，不再申请输入。
6. **核对结果**。Windows 的原回执应为 `applied`，新画面应显示同一文件和指定正文，最后为 `released`。Mac 汇总应显示写入 1 次、点击 0 次、成功回执已查询 1/1 份。共享关闭后若新文档仍在前台，Mac 会显示本机保存进度。最多等 45 秒，出现“磁盘核对通过”才算确认保存。若未确认，保留原文档核对，不要再次写入。文档留在 Mac 的 `.local/textedit/`。Windows 退出后删除本轮配对副本。

若只想观察，Mac 权限选 `1`，传 `Mac-Window-Read-*.pair.json`，Windows 只发“观察当前文本编辑窗口，报告文件名与正文是否为空，然后释放任务”。

## 单窗口快速上手

先完成下文的 SSH 和登录准备。Mac 使用已安装依赖的[电脑端目录](README.md)，Windows 先用 `1-Codex.cmd` 登录便携 CLI。

1. **Mac** 双击 [3-Mac-Window.command](3-Mac-Window.command)，或在 [Pair-Windows.command](Pair-Windows.command) 第一屏选 `3`。确认内网地址和获准远程登录的短用户名，按回车可用当前账户。
2. **选择目标** 首次回车选 `1`，打开带文本框和加号按钮的独立 Mac 测试应用。使用自己的应用时选 `2`，在弹窗里选中一个已打开的普通窗口，点击“选择此窗口”，再回到终端。最小化窗口、部分终端和系统面板不会出现在列表里。
3. **选择权限** 回车选 `1` 只读。需要测试写字和点击时选 `2` 逐次确认。核对窗口、权限和截图用途，再输入 `Y`。此时才生成配对文件。脚本只检查系统权限，屏幕录制和辅助功能由机主决定是否在系统设置授权。更改授权后可能需要重新启动终端。
4. **传文件** 访达会选中 `Mac-Window-Read-*.pair.json` 或 `Mac-Window-Confirm-*.pair.json`。仅通过私密方式传到自己的 Windows。保留 Mac 配对终端，传好后将目标窗口切回前台、保持可见。
5. **Windows** 双击 `2-Mac.cmd`，把传来的文件拖入命令窗口，回车，输入 Mac 显示的 12 位校验码。核对“Mac 单窗口”、账户、窗口标识和权限，正确再输入 `Y`。按 OpenSSH 的系统提示登录。
6. **切回窗口** 第二轮开始后，若 Mac 提示“请切回”，请在 25 秒内按 ⌘ Tab 回到所选应用，或点一下目标窗口的标题栏。不要点加号。窗口回到前台后会重新截图，原本已在前台就直接取图。
7. **确认输入** Mac 弹窗用红圈标出坐标。写字时会显示即将替换文本框全部内容的文字。核对后只批准这一次。不确定就选“拒绝”。25 秒无响应自动拒绝。批准后还会检查画面、焦点、窗口归属和控件。不要在等待操作时切换标签页、移动或遮挡窗口。
8. **结束** 机主可在 Mac 配对终端按 Control+C。每份单窗口配对最多有效十分钟，只允许一个最长三分钟的任务。释放后本次配对关闭，独立测试应用自动退出，机主已有的应用保持打开。Windows 输入 `/exit` 退出，并删除传来的临时文件。

只读观察时可发送以下指令。

> 只观察已授权窗口，告诉我可见文字和控件，随后释放任务。

使用 **独立测试窗口 + 逐次确认** 时，在同一个 Windows Codex 窗口分两轮发送。第一轮完成后，在原会话内直接发第二句，保持 Mac 测试窗口在前台。第二轮 Mac 应分别出现两次输入确认。

> 只观察授权的测试窗口，报告当前数字、标识和文本框状态，保留当前任务，等待我的下一条指令。

> 接续原任务，重新观察。只有标识和上轮一致、数字是 0 且文本框为空时，写入“SWARM 中文测试”。查回执并重新观察。确认写入成功、数字与标识未变后，只点一次加号。再查回执和最终画面，报告文字、数字、新标识和两次操作状态。遇到不符、拒绝或结果不明立即停止操作，已提交的动作先查原回执，不要补发。最后释放任务。

**预期结果** 文本框出现指定中文，数字从 0 变为 1。操作结果和窗口 PNG 分别通过 MCP 返回给 Codex。真实窗口的回执表示系统接受了操作，业务结果仍需根据新画面核实。启动器不会自动在 Windows 目录另存 PNG。

**Mac 核对方式**　从 v0.6.2 起，任务结束时 Mac 终端会显示汇总。按上面的步骤操作，若每一步各取一张图，典型结果如下。

```text
单窗口汇总  返回画面 4 次 · 写入 1 次 · 点击 1 次 · 成功回执已查询 2/2 份
```

多次观察会增加画面次数。两次成功操作若只查询同一份回执，仍显示 `1/2`。请在 Windows 上按新画面核实文字和读数，并在释放前核对两份回执。已释放时共享即结束，不能为了补齐统计而重新执行动作。

**共享范围** 只读也会把所选窗口的截图交给 Windows 和当前 Codex 会话处理。不要共享含私人信息、密码、支付或不可逆操作的窗口。一个窗口可能包含多个标签页。切换标签页会改变共享的内容。输入只支持普通可写文本框和标准按钮、勾选框、单选按钮。每次新输入前先观察。每个任务最多两次输入确认。弹出确认框后即使拒绝也会占用一次。切回提示和输入预检查失败不占用次数。

## 先在 Windows 试用

| 想做什么 | 双击哪个文件 | 预期结果 |
| --- | --- | --- |
| 直接用中文对话 | `1-Codex.cmd` | 首次跟随浏览器用 ChatGPT 登录，在命令窗口提问，输入 `/exit` 退出 |
| 连接 Mac | `2-Mac.cmd` | 读取限时配对文件，核对 Mac 身份，进入指定模式 |
| 检查安装 | `3-Check.cmd` | 校验包内文件、CLI 和 Node.js 版本，检查系统 SSH 客户端，不调用模型 |
| 手动输入命令 | `4-Terminal.cmd` | 在此窗口可运行 `codex --version`、`codex`、`codex login status` 或 `codex logout` |

便携 CLI 使用独立的 `%LOCALAPPDATA%\SWARM_DESIGN\codex`。即使桌面版已登录，首次也可能要求重新登录。对话会使用本人的账号额度。包内没有 Mac 登录、SSH 私钥、用户配置或电脑端令牌。默认工作目录为 `%LOCALAPPDATA%\SWARM_DESIGN\workspace`，默认只读并保留审批。启动器不修改系统 PATH。也可以在解压目录运行 `.\codex.cmd --version`。详见 [Codex CLI](https://learn.chatgpt.com/docs/cli) 和 [登录说明](https://learn.chatgpt.com/docs/auth)。

## 跨机准备与计数器模式

1. 两台电脑接入同一个受信任的 IPv4 内网。Windows 需有系统的 [OpenSSH 客户端](https://learn.microsoft.com/zh-cn/windows-server/administration/openssh/openssh_install_firstuse)，缺少时从“设置 → 可选功能”添加客户端。
2. Mac 机主确认允许的 SSH 账户和本地端口转发。使用系统远程登录时，按 [Apple 说明](https://support.apple.com/zh-cn/guide/mac-help/mchlp1066/mac)在“系统设置 → 通用 → 共享”中只允许需要的账户。SSH 账户本身可能具有远程登录和文件访问能力。测试结束后按需关闭。脚本不启用远程登录，不改防火墙、系统密钥或 SSH 授权。
3. 在已按[电脑端说明](README.md)装好依赖的 Mac 上双击 [Pair-Windows.command](Pair-Windows.command) 或执行 `npm run pair:windows`。计数器测试在第一屏输入 `1` 自动验收或 `2` Codex 中文对话，按回车。普通单窗口选 `3`，文本编辑专用测试选 `4`，SWARM 文档任务选 `5`。也可以直接双击 [2-Codex-Chat.command](2-Codex-Chat.command) 进入对话模式。只有一个内网地址时自动选取，有多个时选择 Windows 能访问的地址。输入获授权的 Mac 短用户名，按回车可使用当前账户。普通电脑端占用 7821 时应先正常停止。
4. 保持 Mac 窗口打开。访达会选中本次的 `Codex-Chat-*.pair.json`（对话）或 `Auto-Check-*.pair.json`（验收）。用私密渠道把该文件传到自己的 Windows 用户目录。文件含临时令牌、内网地址、短用户名和 SSH 主机公钥。请勿发送到聊天、代码仓库或工单。
5. 在 Windows 双击 `2-Mac.cmd`，将文件拖进已打开的命令窗口并回车，输入 Mac 屏幕上的 12 位校验码。核对显示的主机、用户和模式后输入 `Y`。若要对话却显示“三轮自动验收”，请退出并重新选取对话文件。登录由系统 OpenSSH 处理。未配置密钥时验收可能需要多次输入该 Mac 账户的密码。
6. 完成后删除 Windows 上的配对副本。Mac 配对最长十分钟，机主随时可按 Control+C 结束。机主停止或到期会关闭电脑端并清理机主的配对文件。每次更换模式都需要重新配对。

**自动验收** 使用[三轮验收](ACCEPTANCE.md)的同一流程，核对隔离计数器，每轮重连一次 SSH。无需登录 Codex。通过时显示 `3/3`。只将 `*.caller.json` 交给机主，机主按本次终端输出的命令比对双方报告。

**Codex 中文对话** 建议先用 `1-Codex.cmd` 登录。连接前分别通过 HTTP 和 MCP 识别隔离计数器，核对环境、目标、权限和工具。启动器仅为此进程配置 `swarm_rcu`，不把令牌写入命令参数或配置文件。可以分两轮提问。

> 请只观察 Mac 隔离计数器，告诉我数字和标识，保留租约等我确认。

> 接续原任务，核对标识，点击一次加号，核对回执和新数字，然后释放。

Mac 窗口会显示 Windows 连接、计数器读数、回执和任务释放。第一轮应看到读数 0，第二轮应看到读数 1 及释放提示。每次租约三分钟，最多一次输入。对话模式由模型编排，实际工具调用需用户核实。模式 `1`、`2` 只能操作隔离计数器。访问单个实际应用窗口请使用模式 `3` 的专用文件。

## 连接失败时

单窗口遇到 `read_only` 时，需要刻意开启输入才可写入。`approval_denied` 表示机主拒绝、超时或本次确认未完成。`stale_frame`、`window_mismatch`、`not_foreground` 或 `target_obstructed` 时，先恢复原窗口并观察，禁止根据旧画面重试。`unsupported_control` 表示控件不在支持范围，请勿用全局键鼠代替。`outcome_unknown` 时先检查原回执和实际画面。

v0.5.0 依赖 SSH 调试日志中的两行文字判断连接是否就绪。若登录已成功而日志不可读或格式不匹配，客户端可能等待约 90 秒后显示 `0/3` 和 `connect / ssh_failed`。v0.5.1 改为先发送不含凭据的回环请求，检查电脑端发出的身份验证挑战，再通过 Windows 自带的 [netstat](https://learn.microsoft.com/windows-server/administration/windows-commands/netstat) 核对监听端口和本次 SSH 进程。两项均通过后才发送配对令牌。

| Windows 窗口中的错误 | 下一步 |
| --- | --- |
| `ssh_authentication` | 在 Mac 检查“远程登录”选择的账户。只在系统 SSH 提示下验证 |
| `ssh_timeout` | 确认 Windows 登录提示是否已完成，检查本次配对有效期 |
| `forward_unavailable` | 核实 Mac 配对窗口是否仍在运行、转发是否获准，再重新生成配对文件 |
| `listener_check_failed` 或 `listener_owner_mismatch` | 检查 Windows 的系统 netstat.exe 和 OpenSSH 客户端，保留主机密钥和端口归属检查 |
| `not_foreground` 或 `stale_frame` | 未通过前台或画面检查。停止输入，已提交的请求先查回执。切回测试窗口，保持不动，重新观察。已释放时用新配对从第一轮开始 |
| `pair_expired` 或 `unauthorized` | 使用新配对文件和本次校验码，核对两端时间 |

若仍失败，只需提供“故障位置”一行，例如 `connect / forward_unavailable`。避免上传配对文件、凭据和完整 SSH 日志。

## 排查与清理

- 解压后请保留整个目录。若安全软件提示风险，先核对压缩包来源和 SHA-256，保留安全防护。可在 PowerShell 运行 `Get-FileHash .\SWARM_DESIGN-Codex-CLI-Windows-x64-v0.8.0.zip -Algorithm SHA256`，与机主通过可信渠道提供的摘要比对。
- 系统 OpenSSH 使用端口 22，Mac 端电脑服务只监听 `127.0.0.1:7821`。主机公钥不匹配时应停止核实。校验码用于匹配 Mac 屏幕与收到的文件，不能替代 SSH 登录或加密传输。
- 请用 Windows 配对入口生成新文件。旧 POSIX 验收包的凭据、日常服务令牌与 Windows 配对文件互不替代。不要自行编辑配对文件。
- 要清理便携版，可先在便携命令窗口执行 `codex logout`，备份自己的工作文件，再删除解压目录和当前用户的 `%LOCALAPPDATA%\SWARM_DESIGN`。不需要删除桌面版资料。

## 由源码构建

在干净的 Git 检出中进入 `remote-computer-use/`，运行 `npm run pack:windows`。打包机需 Python 3.9+、Git、curl 和 Node.js 24+。脚本从当前提交的明确清单导出启动器，校验官方 [Codex CLI 0.180.0 平台包](https://registry.npmjs.org/@openai/codex/0.180.0-win32-x64)和 [Node.js 24.24.0](https://nodejs.org/dist/v24.24.0/SHASUMS256.txt)，保留原生程序、配套文件与许可。本版生成完整 ZIP、适用标准 v0.5.0 至 v0.7.1 的七文件更新包及各自的 SHA-256 摘要，保存在 `dist/`。更新包保留旧目录中相同的运行程序，启动器会按新版清单校验文件。源仓库不提交下载缓存、二进制包或私人文件。

构建输入缓存于 `.local/windows-cache/`。已有缓存时可用 `npm run pack:windows -- --offline`。开发中可加 `--preview` 在 `dist/.preview/` 检查工作区草稿，正式交付只用已提交的版本。

`npm run check` 检查配置隔离、传输文件和完整性保护等。Mac 上的 `npm run test:windows` 用真实本机 OpenSSH、隔离计数器和本机同版本 Codex CLI 检查不依赖 shell 的连接逻辑。`npm run test:windows:window` 会打开项目自带的真实测试应用，核对单窗口权限、前后截图、确认与拒绝。两台实体机已完成三轮自动验收和隔离计数器中文对话。Mac v0.6.1 已通过双机单窗口验收。Windows 端核对了中文写入、一次加号点击、两份成功回执、最终画面和释放。Mac v0.6.2 的本机汇总经过 OpenSSH 与离线 Codex CLI 测试。`npm run test:textedit` 在 Mac 本机用同一链路验证系统文本编辑的只读、拒绝、单次写入、回执与文件保存。Mac v0.7.0 已完成 Windows 实机的两轮文档验收。Windows 核对到 `applied` 和新画面，Mac 核对了正文、自动保存的文件以及共享关闭。

`npm run test:task:dialogue` 用两个离线 Codex 进程、两条真实 SSH 通道和模拟桌面核对会话恢复。`npm run test:task` 在 Mac 本机验证 v3 配对、真实 OpenSSH 转发、离线 Codex CLI、文本编辑单次写入、回执与磁盘核对、结果回传和确认关闭。入口 5 尚未在实体 Windows 上复测。
