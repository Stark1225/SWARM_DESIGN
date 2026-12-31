# Remote Computer Use · macOS 电脑端

电脑端在这台 Mac 上运行。CLI 对话端通过 MCP 或 HTTP 发来结构化请求，电脑端只观察启动时选定的窗口，按策略执行操作，回传画面和回执。两种协议共用一套权限、租约和操作记录。模型登录、理解指令和多轮调度归 CLI 端。

- **给对接方**　[自动验收](ACCEPTANCE.md) · [跨机接入与验收](CONNECT.md) · [接口约定](CONTRACT.md) · [OpenAPI 3.1](openapi.json) · [独立 HTTP 客户端](examples/smoke.mjs) · [两轮客户端](examples/two-turn.mjs) · [Codex 配置片段](examples/codex.toml)
- **默认模式**　隔离的 AppKit 计数器。它在内存中绘制，不读取现有桌面，不移动鼠标。每个租约允许一次操作。
- **真实窗口**　macOS 14 及以上。只捕获指定窗口，默认只读。输入需要在本机逐次确认，支持标准按钮、勾选框、单选按钮和可写的普通文本控件。没有全屏读取、任意命令、剪贴板、全局按键或自动切换应用的接口。

## 跨机首次联调

**开始前**　请保持 Mac 图形桌面已解锁。锁屏时真实窗口模式会停止。若输入可能已经发出，请先核对原任务，切勿重发。

**单文档任务**　双击 [5-Swarm-Task.command](5-Swarm-Task.command) 或主菜单选 `5`。先将 Windows 便携包[升级到 v0.8.0](WINDOWS.md)。机主输入 `Y` 后创建新的测试文档。对话端第一轮提交并核对空白，第二轮接续，机主在 Mac 核对写入预览后批准一次。电脑端查回执、回读正文，释放后在本机显示保存进度并核对磁盘文件。对话端只取得验收状态。详见[任务和错误处理](TASKS.md)、[任务 OpenAPI](task-openapi.json)。

**找配对文件**　Mac 启动器会让访达选中本轮的 `*.pair.json`。若访达窗口被遮住或未打开，按 `Command + Shift + G`，粘贴启动器单独显示的 `.local/acceptance` 文件夹完整路径并回车。只传终端显示的同名文件。共享结束后本轮配对文件会自动移除，重新连接时请用新文件。

**文本编辑空白文档**　双击 [4-TextEdit.command](4-TextEdit.command) 或在主菜单选 `4`。屏幕录制用于取图，辅助功能用于核对应用、窗口与文档，连只读也需要这两项权限。默认只读，选 `2` 可逐次确认。输入 `Y` 后才创建专用的空白纯文本文件，用系统“文本编辑”新实例打开。不要在该窗口打开其他文档。Windows 端仍选 `2-Mac.cmd`，按[两轮操作说明](WINDOWS.md)连接。

本入口只允许一次写入确认。点击、其他文字、非正文区域、已有正文或身份不匹配都会被拒绝。写入时，必须在 Mac 确认红圈位于正文且拟写文字恰为“SWARM 文档测试”。Mac 回读正文，配对关闭后再等待自动保存，最多 45 秒。若测试文档仍在前台，Mac 会显示本机核对进度。成功时终端显示“磁盘核对通过”，并另列已保存文档和 `.local/textedit` 文件夹的路径。超时或不符时请核对原文档，切勿补发。测试文档保留在本机 `.local/textedit/`，用完后可自行关闭并清理。启动器不调用保存快捷键。

**Windows x64 调用端**　[升级及配对指南](WINDOWS.md)。首次在 Mac 安装依赖后，双击 [3-Mac-Window.command](3-Mac-Window.command)，选择独立测试窗口或已有应用，核对只读或逐次确认权限。使用本次 `Mac-Window-*.pair.json` 连接 Windows v0.6.0 或更新版本的 `2-Mac.cmd`。只读也会传输所选窗口的截图。每次配对仅限一个窗口任务，三分钟内最多两次输入确认，释放后重新配对。

**Mac 逐次确认**　传完文件后点一下原窗口标题栏。第二轮接续时若目标仍在后台，Mac 会提示切回，最多等待 25 秒。只需切回窗口，系统不会自动点击或写字。取到前台新图后，每次操作分别显示红圈、目标和拟替换文字，25 秒未批准即拒绝。审批前和实际执行前都要通过画面与控件检查。

**核对结果**　从 Mac v0.6.2 起，启动器会在配对终端显示本次的画面、写入和点击次数，以及成功回执中已被查询的份数。重复请求或重复查询同一份回执均只计一次。出现结果未知或处理中时，先核对应用实际状态，避免补发。汇总只包含计数，单窗口模式不会生成报告文件。

[Pair-Windows.command](Pair-Windows.command) 的 `1` 仍用于三轮验收，`2` 或 [2-Codex-Chat.command](2-Codex-Chat.command) 用于隔离计数器对话，`3` 为单窗口模式，`4` 用于手动操作新的文本编辑文档，`5` 用于下发并验收文档任务。以下验收命令适用于 POSIX 调用端。

双方只验证接口时，优先使用[自动验收](ACCEPTANCE.md)。调用端初始化 SSH 别名后，机主在已安装依赖的 `remote-computer-use/` 运行 `npm run accept:host`。将终端标注的临时配对文件经私密渠道交给调用方。此模式只允许三轮预设任务，不加载日常服务的凭据，不读取桌面。不要与占用同一端口的普通服务同时启动。

调用方运行 `node examples/accept.mjs --ssh swarm-mac`，只回传生成的 `*.caller.json`。机主运行本次终端输出的 `verify` 命令，保留本次编号，把最后一个参数改为收到的报告路径。双方各自完成三轮且逐轮证据一致时，输出 `matched`。验收结果仅覆盖指定协议流程，不能单靠报告证明使用了两台不同的物理机。

## 1　跑通本机演示

需要已登录图形桌面的 Mac、带 Swift 6 编译器的 Xcode Command Line Tools、Node.js 24 或更新版本及 npm。用 `node --version`、`xcrun swiftc --version` 检查。普通启动不需要 Codex CLI 或模型密钥。

第一次从仓库根目录进入电脑端并初始化。

```sh
cd remote-computer-use
npm ci --ignore-scripts
npm run setup
npm start
```

安装后日常只需在同一目录运行 `npm start`。就绪时终端打印环境别名和本机地址，默认仅监听 `127.0.0.1:7821`。按 **Ctrl+C** 停止服务，撤销租约。服务不会随系统启动。

第二个终端从仓库根目录运行下面的命令。

```sh
cd remote-computer-use
npm run smoke
```

看到 `"passed": 3`，并且三轮的 `count` 都是 1 即通过。每轮客户端会检查环境、读取标识、点击一次、重发同一请求、独立查询回执、检查新画面并释放租约。客户端发现真实窗口或非自动演示模式时会停止。演示可用 `--port 17821` 换端口，客户端对应执行 `RCU_PORT=17821 npm run smoke`。

初始化生成只供本机使用的 `.local/host.env`，包含 `RCU_ENV_ID` 与随机的 `RCU_TOKEN`。重复初始化保留原文件。已有进程环境变量优先。请勿把凭据贴进对话、命令行参数、代码或 Git 仓库。需要更换密钥时，先停止服务，安全更新该文件和获授权的客户端，再重启。关闭服务即停止提供访问。

### 分两轮试用

保持默认演示服务运行。在第二个终端里执行第一条命令，第一次进程退出后，用户可以决定是否继续。

```sh
npm run counter -- observe
```

本轮打印随机标识、初始读数 0、任务和会话信息。服务端锁定输入。收到第二轮指令后，在同一份客户端目录运行下一条命令。

```sh
npm run counter -- click
```

程序接续原租约，重新取图，确认与上一轮一致后只提交一次点击。输出的 `status` 应为 `verified`，`challenge` 与首轮一致，`count` 为 1，并包含应用生成的 `receipt`。正常完成会释放租约并清理本地会话。也可使用以下命令。

| 命令 | 行为 |
| --- | --- |
| `npm run counter -- status` | 点击前重新观察，不解锁。提交后只查回执并核对画面，确认成功后释放租约。若结果不明，停止并保留记录 |
| `npm run counter -- cancel` | 取消未完成的会话，释放租约并清理本地记录。已执行的动作无法撤回 |

仅支持隔离演示。两个进程应使用相同的 `RCU_ENV_ID` 和可信访问凭据。可选 `RCU_THREAD_ID` 用于核对调用端会话。默认租约 180 秒，超时后用 `cancel` 清理旧记录。客户端将租约标识和测试标识保存在同目录树的 `.local/counter-session.json`。发出动作前写入一次性发送标记，响应丢失时也不重发。此目录须限制为本人访问，不对外共享。

## 2　接入 CLI 或另一台电脑

同机可直连 `http://127.0.0.1:7821/mcp` 或 `http://127.0.0.1:7821/v1/<操作>`。跨机请使用[跨机接入指南](CONNECT.md)。调用方在已核实 SSH 主机身份并配置专用别名后，用 [tunnel.sh](examples/tunnel.sh) 建立回环转发，再用 [preflight.mjs](examples/preflight.mjs) 核对环境、目标与输入策略。预检不申请租约或截图，转发和电脑端服务分别前台运行。

如需交付给 CLI 端，在干净的 Git 检出目录中进入 `remote-computer-use/`，运行 `npm run pack:handoff`。需要支持 `git archive --add-virtual-file` 和 `--mtime` 的 Git。脚本将当前提交的自动验收包、完整 CLI 对接包、电脑端源码和 SHA-256 校验清单写入 `dist/`。POSIX 调用端首次对接只需转发原始 `SWARM_DESIGN-Acceptance-v0.8.0.zip`。正式集成可用完整 CLI 对接包。三份包放在同一目录时可用 `shasum -a 256 -c SWARM_DESIGN-v0.8.0.sha256` 核对。配置后的 `.local/` 始终留在各自电脑。

**普通 HTTP 客户端**将 [smoke.mjs](examples/smoke.mjs) 和 [two-turn.mjs](examples/two-turn.mjs) 保存在调用方的 `examples/` 目录。由本地凭据工具给进程注入 `RCU_ENV_ID`、`RCU_TOKEN`，然后运行 `node examples/smoke.mjs`。两轮联调用 `node examples/two-turn.mjs observe` 和 `node examples/two-turn.mjs click`。两个客户端仅使用 Node 内置模块。

**Codex CLI** 可将 [codex.toml](examples/codex.toml) 的服务器块合并至调用方的配置文件，保留其它设置。启动 CLI 的进程需要有 `RCU_TOKEN`。在同一台 Mac 的电脑端目录可这样临时加载初始化生成的文件，仅在子进程内生效。

```sh
(
  set -a
  . ./.local/host.env
  set +a
  export NO_PROXY="${NO_PROXY:+$NO_PROXY,}127.0.0.1,localhost,::1"
  export no_proxy="${no_proxy:+$no_proxy,}127.0.0.1,localhost,::1"
  codex
)
```

仅加载自己生成且未被篡改的凭据文件。只将凭据交给可信进程，避免让无关的子进程或外部工具继承它。若本地服务已启动但 Codex 握手没有到达，优先检查两个代理例外变量、端口、路径 `/mcp` 与环境变量。无需修改全局代理。可先在服务未启动时独立运行 `npm run test:codex` 验证 CLI 工具协议。

## 3　选定真实应用窗口

先使用专用测试账户和没有隐私信息的窗口。取景权限允许对端看到目标窗口内的内容，启用只读也会传输截图。不要选择登录、支付、发送、删除、发布或含密码等敏感操作的界面。只选择可以独立核验结果的低风险控件。

1. 执行 `npm run doctor`。普通窗口只读检查 `screen_recording`，操作还需要 `accessibility`。命令只查询当前运行环境的授权。权限不足时，由机主决定是否在系统设置的隐私与安全性中授权对应启动程序。切换启动程序后重新检查。
2. 打开测试应用，使用它的实际 Bundle ID 运行 `npm run windows -- com.example.TestApp`。返回该应用可见普通窗口的 PID、窗口编号、位置和大小，不返回标题。若不确定对应关系，先关闭无关测试窗口。
3. 停止演示服务。下列为启动示例，用上一步核实的三个值替换占位值。两条命令择一运行。

```sh
# 只读
npm start -- --macos --bundle com.example.TestApp --pid 1234 --window 5678

# 逐次确认，本次每个租约最多尝试两次输入
npm start -- --macos --bundle com.example.TestApp --pid 1234 --window 5678 --confirm --max-actions 2
```

4. 对端先核对 `identify` 的环境及目标，再用约定的 `target`（示例为 `com.example.TestApp:1234:5678`）申请租约。保持目标窗口在前台，等画面稳定后取图。每次执行前都要有一张新画面。
5. `--confirm` 会在服务终端显示任务、会话、目标、坐标和拟写入的文本。只在核实无误时输入当次随机确认码。其他回复拒绝，批准与切换窗口共限 30 秒。批准后有 4 秒切回目标窗口。若画面、焦点或控件变化，重新观察并重新判断。频繁变化的窗口可能持续被拒绝。
6. 结束时调用 `release`。切换窗口或应用重启后，停止服务并重新选择。按 Ctrl+C 可直接停止主机。停止或取消无法撤回已经发给系统的动作。

`--ttl` 以秒计，默认 180，范围 1 到 600。输入模式的 `--max-actions` 默认 1，范围 1 到 100。预检查失败不占用操作额度。进入审批或原生执行的尝试占用一次额度。真实窗口未显式指定 `--confirm` 时始终只读。`--read-only` 也能将演示切为只读。

## 4　验收与排查

| 命令 | 验证范围 |
| --- | --- |
| `npm run check` | Swift 编译、TypeScript 检查、OpenAPI 一致性、鉴权与租约、真实 AppKit 离屏画面、HTTP 和 MCP 行为 |
| `npm run test:codex` | 单独启动 Codex App Server，发现七个工具，通过 MCP 对演示窗口操作。使用临时配置，不发模型对话 |
| `npm run test:resume` | 运行实际的 `codex exec` 和 `codex exec resume <原会话 ID>`。固定的本地测试服务提供协议响应，检查工具链、跨进程上下文与计数器回执，不调用在线模型 |
| `npm run test:dialogue` | 另行选择的在线验收。用已有 ChatGPT 登录发送两轮中文指令，会消耗账号额度，具体配置见下文 |
| `npm run test:accept` | 验收包实测。自动重连三轮，校验双端报告，模拟重连后错误环境及点击与回执响应丢失，测试空白配置初始化与失效配对 |
| `npm run test:ssh` | 本机启动临时 OpenSSH 服务和独立客户端。验证主机密钥、端口、允许的目的地、预检、三轮演示、重连和审批时断线取消 |
| `npm run test:ssh:cli` | 两个实际 Codex CLI 进程使用本地固定响应，在两轮之间关闭再建立 SSH 通道，核对原会话、租约与回执 |
| `npm run test:ssh:window` | Codex App Server 通过 MCP 和真实 SSH 转发操作自建 macOS 测试应用 |
| `npm run test:windows:window` | 用临时测试应用、真实 SSH 和离线 Codex 走 Windows 单窗口配对，验证截图、只读拒绝、逐次确认、中文输入、单击、取消与释放。仅在图形桌面上主动运行 |
| `npm run test:task:dialogue` | 两个离线 Codex CLI 进程分别提交和接续文档任务。两轮之间重建真实 SSH 通道，桌面使用测试替身 |
| `npm run test:task` | 新建隔离样本文档，用真实 OpenSSH、Windows 连接逻辑及离线 Codex CLI 验证任务调度与磁盘验收 |
| `npm run test:textedit` | 单独启动真实的文本编辑与空白测试文档，经本机 OpenSSH 和离线 Codex 检查只读、拒绝、一次写入、查回执、释放和自动保存 |
| `npm run test:window` | 启动项目自带的独立 macOS 应用，验证限定窗口取图、旧帧拒绝、中文写入、单击回执和重叠窗口拒绝 |
| `npm run test:combined` | 由 Codex App Server 经 MCP 完成上项真实窗口验收 |
| `npm run schema` | 依据代码中的参数定义重新生成 `openapi.json` 与 `task-openapi.json`，修改协议后再运行 `npm run check` |

涉及 SSH 的集成测试均在普通 macOS 用户下执行，使用系统自带的 OpenSSH，生成临时密钥和私有配置，仅监听 `127.0.0.1`，只允许到本轮服务端口的转发。测试结束后关闭转发、停止独立的 sshd 并移除临时身份。不会更改系统远程登录、用户 SSH 配置或防火墙。这些测试都不调用在线模型。CLI 和窗口的测试结果分别写入 `.local/ssh-test/scripted.json`、`.local/ssh-test/window/`。

真实窗口测试需要已有的屏幕录制和辅助功能权限，会短暂显示测试窗口并取得焦点。它们以本次创建的应用 PID 和窗口编号为限定条件，受控测试只对自建测试应用或 `test:textedit`、`test:task` 刚创建的专用空白文档使用测试审批函数。后者还会核对文件、画面和固定文字，完成后仅在文档与磁盘一致时关闭新实例，仅 `test:textedit` 在 `.local/textedit-test/` 保存样本截图。正常配对必须由机主当场批准。测试应用另行报告实际读到的文本、计数和回执。不经 SSH 的窗口测试将截图与脱敏结果放在 `.local/window-test/`，后续运行更新此目录。日常服务不保存截图或动作内容日志。目标应用可以保存文档，客户端和本地确认终端仍可能留存内容。

### Codex 两轮验收

工具测试需要 `codex app-server`，跨进程对话测试需要支持 `exec resume`、`--json`、`--ignore-user-config` 及按工具审批配置的 Codex CLI。本机离线预演通过了 CLI 0.135.0 和 0.180.0-alpha.5.1，真实两轮使用后一个版本。用 `command -v codex` 和 `codex --version` 核对实际执行的版本。优先运行 `npm run test:resume`。它在独立临时目录里启动 CLI，无需登录。首轮只允许识别、申请租约和观察。第二轮显式恢复同一个 CLI 会话，不使用 `--last`。

如需真实对话，使用单独的 Codex 测试目录，通过官方 CLI 登录 ChatGPT。将 `RCU_TEST_CODEX_HOME` 指向该目录，`RCU_TEST_MODEL` 设为该账号可以使用且支持低推理强度的模型名，再执行 `npm run test:dialogue`。在线测试会将合成的计数器画面和工具结果发给模型。测试不接入常驻的电脑端服务，不开放真实窗口，不传入 API 密钥。首次配置请先核对目录内的全局指令与登录方式，勿分享该目录。正式会话可能保存在此目录。

两种测试各自启动带有随机令牌的新隔离演示服务，只允许测试计数器中心的一次点击。CLI 真实会话编号用于启动第二个进程，电脑端收到固定的测试会话别名。两轮分别校验工具顺序、初始标识、读数、应用回执和释放结果。脱敏输出位于 `.local/cli-test/scripted.json` 与 `.local/cli-test/chatgpt.json`。在线测试独立于常规检查，离线验收不代表模型推理已经成功。

非交互 CLI 可能列出工具，但在需要人工审批时取消调用。测试夹具只给本次启动的隔离演示逐项配置限定许可。不要将这些测试许可搬到真实电脑的长期配置中。若网络需要代理，保持模型服务沿用可信的 HTTPS 代理，同时对本机 MCP 地址设置代理例外。遇到 `model_not_found` 时核对 CLI 版本与该登录实际可用的模型。若装有多份 CLI，可在测试终端临时调整 `PATH`。本次实测中，旧版在模型调用处被拒绝，切换到应用内置版本、明确指定可用模型后通过。

## 5　实现位置

- [验收端](scripts/accept-host.ts)在[限定的任务流程](src/acceptance.ts)中调用同一套电脑端实现。[独立客户端](examples/accept.mjs)与[报告核对程序](scripts/verify-acceptance.ts)分别运行在两端。
- [服务与传输](src/http.ts) 和 [MCP 工具](src/mcp.ts) 共用[电脑端租约及策略](src/computer.ts)和[回执表](src/receipts.ts)。
- [原生进程通道](src/native.ts) 为每个租约单独启动 [Swift 驱动](native/Driver.swift)。[演示窗口](native/DemoWindow.swift) 和[真实窗口](native/MacWindow.swift) 互不回退。
- [联合测试](test/window.integration.ts) 启动[独立测试应用](test/fixture/WindowTest.swift)。测试应用的回执通过单独通道交给测试程序。

参考文档包括 [MCP 传输](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)、[Codex MCP 配置](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)、[Codex App Server](https://learn.chatgpt.com/docs/app-server)、[非交互会话接续](https://learn.chatgpt.com/docs/non-interactive-mode)、[配置示例](https://learn.chatgpt.com/docs/config-file/config-sample)、[Apple 窗口采集](https://developer.apple.com/documentation/screencapturekit/sccontentfilter) 和 [Apple 辅助功能操作](https://developer.apple.com/documentation/applicationservices/1462091-axuielementperformaction?language=objc)。
