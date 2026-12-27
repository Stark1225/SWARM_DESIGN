# Windows x64 便携对话端

适用于 Intel 或 AMD 处理器的 Windows 10/11。电脑上已有 Codex 桌面版时可以保留。下载或接收机主提供的 `SWARM_DESIGN-Codex-CLI-Windows-x64-v0.5.2.zip`，在自己的本地用户目录“全部解压”。预留约 1 GB。Windows 端无需预装 Node.js、npm 或 WSL。

## 已经完成 3/3，下一步怎么开始对话

Windows v0.5.1 不用重装。关闭旧的配对窗口，在更新到 v0.5.2 的 Mac 上双击 [2-Codex-Chat.command](2-Codex-Chat.command)。如果只有一个内网地址，直接确认短用户名即可。使用本次新生成的 `Codex-Chat-*.pair.json`。Windows 打开原来的 `2-Mac.cmd`，看到“Codex 中文对话”再确认连接。之前的验收文件不能切换模式。

如果 Mac 第一屏仍然只列出地址，说明打开了旧启动器。旧版需要先选择地址、确认用户名，第三步才会询问模式。请检查打开的项目目录和版本。

## 仍在使用 Windows v0.5.0 时

1. 关闭旧的 `2-Mac.cmd` 窗口。将 `SWARM_DESIGN-Windows-Fix-v0.5.0-to-v0.5.1.zip` 直接“全部解压”到原来的 `SWARM-CLI` 文件夹，即能同时看到 `2-Mac.cmd` 和 `runtime` 的目录。替换同名文件。补丁只包含 5 个文件，不能单独启动。
2. 双击原目录的 `3-Check.cmd`，应显示 `v0.5.1` 且文件完整性通过。若仍显示旧版，检查是否解压到了子目录。也可将新版完整包解压到新的空目录，登录配置会保留。
3. Mac 端重新配对，保持窗口打开。用 `2-Mac.cmd` 读取新文件，按提示操作。只在选择自动验收时需要比对三轮报告。

## 先在 Windows 试用

| 想做什么 | 双击哪个文件 | 预期结果 |
| --- | --- | --- |
| 直接用中文对话 | `1-Codex.cmd` | 首次跟随浏览器用 ChatGPT 登录，在命令窗口提问，输入 `/exit` 退出 |
| 连接 Mac | `2-Mac.cmd` | 读取限时配对文件，核对 Mac 身份，进入指定模式 |
| 检查安装 | `3-Check.cmd` | 校验包内文件、CLI 和 Node.js 版本，检查系统 SSH 客户端，不调用模型 |
| 手动输入命令 | `4-Terminal.cmd` | 在此窗口可运行 `codex --version`、`codex`、`codex login status` 或 `codex logout` |

便携 CLI 使用独立的 `%LOCALAPPDATA%\SWARM_DESIGN\codex`。即使桌面版已登录，首次也可能要求重新登录。对话会使用本人的账号额度。包内没有 Mac 登录、SSH 私钥、用户配置或电脑端令牌。默认工作目录为 `%LOCALAPPDATA%\SWARM_DESIGN\workspace`，默认只读并保留审批。启动器不修改系统 PATH。也可以在解压目录运行 `.\codex.cmd --version`。详见 [Codex CLI](https://learn.chatgpt.com/docs/cli) 和 [登录说明](https://learn.chatgpt.com/docs/auth)。

## 需要跨机时再配对

1. 两台电脑接入同一个受信任的 IPv4 内网。Windows 需有系统的 [OpenSSH 客户端](https://learn.microsoft.com/zh-cn/windows-server/administration/openssh/openssh_install_firstuse)，缺少时从“设置 → 可选功能”添加客户端。
2. Mac 机主确认允许的 SSH 账户和本地端口转发。使用系统远程登录时，按 [Apple 说明](https://support.apple.com/zh-cn/guide/mac-help/mchlp1066/mac)在“系统设置 → 通用 → 共享”中只允许需要的账户。SSH 账户本身可能具有远程登录和文件访问能力。测试结束后按需关闭。脚本不启用远程登录，不改防火墙、系统密钥或 SSH 授权。
3. 在已按[电脑端说明](README.md)装好依赖的 Mac 上双击 [Pair-Windows.command](Pair-Windows.command) 或执行 `npm run pair:windows`。第一屏输入 `1` 自动验收或 `2` Codex 中文对话，按回车。也可以直接双击 [2-Codex-Chat.command](2-Codex-Chat.command) 进入对话模式。只有一个内网地址时自动选取，有多个时选择 Windows 能访问的地址。输入获授权的 Mac 短用户名，按回车可使用当前账户。普通电脑端占用 7821 时应先正常停止。
4. 保持 Mac 窗口打开。访达会选中本次的 `Codex-Chat-*.pair.json`（对话）或 `Auto-Check-*.pair.json`（验收）。用私密渠道把该文件传到自己的 Windows 用户目录。文件含临时令牌、内网地址、短用户名和 SSH 主机公钥。请勿发送到聊天、代码仓库或工单。
5. 在 Windows 双击 `2-Mac.cmd`，将文件拖进已打开的命令窗口并回车，输入 Mac 屏幕上的 12 位校验码。核对显示的主机、用户和模式后输入 `Y`。若要对话却显示“三轮自动验收”，请退出并重新选取对话文件。登录由系统 OpenSSH 处理。未配置密钥时验收可能需要多次输入该 Mac 账户的密码。
6. 完成后删除 Windows 上的配对副本。Mac 配对最长十分钟，机主随时可按 Control+C 结束。机主停止或到期会关闭电脑端并清理机主的配对文件。每次更换模式都需要重新配对。

**自动验收** 使用[三轮验收](ACCEPTANCE.md)的同一流程，核对隔离计数器，每轮重连一次 SSH。无需登录 Codex。通过时显示 `3/3`。只将 `*.caller.json` 交给机主，机主按本次终端输出的命令比对双方报告。

**Codex 中文对话** 建议先用 `1-Codex.cmd` 登录。连接前分别通过 HTTP 和 MCP 识别隔离计数器，核对环境、目标、权限和工具。启动器仅为此进程配置 `swarm_rcu`，不把令牌写入命令参数或配置文件。可以分两轮提问。

> 请只观察 Mac 隔离计数器，告诉我数字和标识，保留租约等我确认。

> 接续原任务，核对标识，点击一次加号，核对回执和新数字，然后释放。

Mac 窗口会显示 Windows 连接、计数器读数、回执和任务释放。第一轮应看到读数 0，第二轮应看到读数 1 及释放提示。每次租约三分钟，最多一次输入。对话模式由模型编排，实际工具调用需用户核实。两种配对都只能到达本次启动的计数器。访问真实窗口需机主另行按[常规接入指南](CONNECT.md)指定目标和确认策略。

## 连接失败时

v0.5.0 依赖 SSH 调试日志中的两行文字判断连接是否就绪。若登录已成功而日志不可读或格式不匹配，客户端可能等待约 90 秒后显示 `0/3` 和 `connect / ssh_failed`。v0.5.1 改为先发送不含凭据的回环请求，检查电脑端发出的身份验证挑战，再通过 Windows 自带的 [netstat](https://learn.microsoft.com/windows-server/administration/windows-commands/netstat) 核对监听端口和本次 SSH 进程。两项均通过后才发送配对令牌。

| Windows 窗口中的错误 | 下一步 |
| --- | --- |
| `ssh_authentication` | 在 Mac 检查“远程登录”选择的账户。只在系统 SSH 提示下验证 |
| `ssh_timeout` | 确认 Windows 登录提示是否已完成，检查本次配对有效期 |
| `forward_unavailable` | 核实 Mac 配对窗口是否仍在运行、转发是否获准，再重新生成配对文件 |
| `listener_check_failed` 或 `listener_owner_mismatch` | 检查 Windows 的系统 netstat.exe 和 OpenSSH 客户端，保留主机密钥和端口归属检查 |
| `pair_expired` 或 `unauthorized` | 使用新配对文件和本次校验码，核对两端时间 |

若仍失败，只需提供“故障位置”一行，例如 `connect / forward_unavailable`。避免上传配对文件、凭据和完整 SSH 日志。

## 排查与清理

- 解压后请保留整个目录。若安全软件提示风险，先核对压缩包来源和 SHA-256，保留安全防护。可在 PowerShell 运行 `Get-FileHash .\SWARM_DESIGN-Codex-CLI-Windows-x64-v0.5.2.zip -Algorithm SHA256`，与机主通过可信渠道提供的摘要比对。
- 系统 OpenSSH 使用端口 22，Mac 端电脑服务只监听 `127.0.0.1:7821`。主机公钥不匹配时应停止核实。校验码用于匹配 Mac 屏幕与收到的文件，不能替代 SSH 登录或加密传输。
- 请用 Windows 配对入口生成新文件。旧 POSIX 验收包的凭据、日常服务令牌与 Windows 配对文件互不替代。不要自行编辑配对文件。
- 要清理便携版，可先在便携命令窗口执行 `codex logout`，备份自己的工作文件，再删除解压目录和当前用户的 `%LOCALAPPDATA%\SWARM_DESIGN`。不需要删除桌面版资料。

## 由源码构建

在干净的 Git 检出中进入 `remote-computer-use/`，运行 `npm run pack:windows`。打包机需 Python 3.9+、Git、curl 和 Node.js 24+。脚本从当前提交的明确清单导出启动器，校验官方 [Codex CLI 0.180.0 平台包](https://registry.npmjs.org/@openai/codex/0.180.0-win32-x64)和 [Node.js 24.24.0](https://nodejs.org/dist/v24.24.0/SHASUMS256.txt)，保留原生程序、配套文件与许可。生成的完整 ZIP 与校验摘要在 `dist/`。上文的五文件补丁由 v0.5.1 构建。源仓库不提交下载缓存、二进制包或私人文件。

构建输入缓存于 `.local/windows-cache/`。已有缓存时可用 `npm run pack:windows -- --offline`。开发中可加 `--preview` 在 `dist/.preview/` 检查工作区草稿，正式交付只用已提交的版本。

`npm run check` 检查配置隔离、传输文件和完整性保护等。Mac 上的 `npm run test:windows` 用真实本机 OpenSSH、隔离计数器和本机同版本 Codex CLI 检查不依赖 shell 的连接逻辑。Windows v0.5.1 到 Mac 的三轮自动验收已完成。两台实体机之间的 Codex 中文对话仍待实测。
