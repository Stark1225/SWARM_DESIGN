# 版本记录

## [v0.5.2](https://github.com/Stark1225/SWARM_DESIGN/tree/v0.5.2) · 2026-12-28

修复 [Mac 配对启动器](remote-computer-use/Pair-Windows.command)第一屏把 `2` 当作内网地址编号的问题。原来需要先选择地址并确认短用户名，第三步才会显示对话选项。

- 第一屏选 `1` 自动验收或 `2` Codex 中文对话。单一内网地址自动选取，多地址时单独提示。增加 [2-Codex-Chat.command](remote-computer-use/2-Codex-Chat.command) 直接进入对话配对。
- 对话文件以 `Codex-Chat-` 开头，验收文件以 `Auto-Check-` 开头。Mac 窗口显示对话连接、读数、操作回执和释放状态。Windows v0.5.1 可直接使用新文件。
- 40 项基础检查和 16 项集成测试通过。用真实终端分别验证两种 Mac 对话入口、旧客户端读取、计数器从 0 到 1 及配对清理。本机 OpenSSH 和离线 Codex CLI 验证了七个 MCP 工具。
- 上一版已完成 Windows 到 Mac 的跨机自动验收，Mac 端核对了四次 SSH 连接和三份不同的应用回执。本版没有使用在线模型，实体机之间的 Codex 中文对话仍待实测。

## [v0.5.1](https://github.com/Stark1225/SWARM_DESIGN/tree/v0.5.1) · 2026-12-28

修复 [Windows 调用端](remote-computer-use/WINDOWS.md)在 SSH 登录成功后仍可能等待约 90 秒并报 `connect / ssh_failed` 的问题。

- 客户端不再依赖 SSH 调试日志文本。先以匿名请求确认 Mac 服务的验证挑战，再检查回环监听端口属于当前 SSH 进程。保留严格主机密钥验证。连接与每轮进度直接显示在窗口内，转发不可用和登录失败有独立错误码。
- Mac 收到终端挂断信号时撤销本次配对。提供可覆盖原 v0.5.0 目录的 5 文件补丁及新版完整包，保留本机的运行程序和登录资料。
- 本机 37 项基础检查、16 项集成测试通过。关闭调试日志的复现试验由 `0/3` 恢复到 `3/3`。补丁覆盖旧版后 66 个文件与新版完整包逐字节一致。
- 故障复现覆盖了 SSH 日志不可用的情形。此次未在 Windows 原生环境运行，具体日志差异和修复后的跨机验收仍待用户端验证。

## [v0.5.0](https://github.com/Stark1225/SWARM_DESIGN/tree/v0.5.0) · 2026-12-27

本版提供 [Windows x64 便携 CLI](remote-computer-use/WINDOWS.md)。已有桌面版的电脑可独立启动中文命令行、运行离线自检和连接 Mac。

- `npm run pack:windows` 按来源与固定摘要校验 Codex CLI 0.180.0 和 Node.js 24.24.0，生成 ZIP 和 SHA-256 摘要。便携 CLI 使用独立工作目录和登录配置，保留桌面版设置，不改全局 PATH。
- Mac 可通过 `Pair-Windows.command` 发放限时配对文件。Windows 经系统 OpenSSH 核对主机公钥，在三轮自动验收和对话演示之间选择其一。两种流程都限制在隔离计数器内。未开启系统远程登录，也未打包账户凭据。
- 35 项基础测试及 14 项集成测试在本机通过。覆盖文件完整性、配置与配对隔离、错误主机拒绝、SSH 重连、七个 MCP 工具、两轮离线对话与独立 macOS 测试窗口。已核对 Windows 程序架构、发布源摘要及压缩包内容。
- 本版未调用在线模型。Windows 原生启动、浏览器登录、目标 SSH 客户端及跨物理机网络仍待验证。源仓库存放打包脚本及测试，生成的二进制包仅在本机交付。

## [v0.4.0](https://github.com/Stark1225/SWARM_DESIGN/tree/v0.4.0) · 2026-12-27

本版提供[自动验收包](remote-computer-use/ACCEPTANCE.md)。调用方按说明完成 SSH 配置并接收临时配对文件后，一条命令即可验收。

- `npm run accept:host` 启动限时服务。凭据独立生成，默认十分钟，只允许三轮隔离计数器任务。每轮先观察，再接续并点击一次。完成、取消或到期后关闭服务并移除机主侧配对文件。
- CLI 包不需要第三方 npm 依赖。每轮经 HTTP 观察，重建 SSH 后通过 MCP 接续。丢失响应时只查原动作回执。双方分别生成脱敏报告，机主用 `npm run accept:verify` 比对编号、顺序、读数、标识和回执。
- 32 项基础测试和 4 项自动验收集成测试通过。使用本机 OpenSSH 验证三轮重连，重连后出现错误环境立即停止。模拟丢失一次点击响应和一次回执响应，三轮仍只有三次输入。历史报告误用、内容被改、缺轮或夹带凭据均被拒绝。
- 自动验收不消耗模型用量。尚未在第二台物理机及对方调度器上验证。报告比对不提供物理位置或来源签名证明。

## [v0.3.0](https://github.com/Stark1225/SWARM_DESIGN/tree/v0.3.0) · 2026-12-27

本版交付[跨机接入指南](remote-computer-use/CONNECT.md)和可单独分发的 CLI 对接包。保留 v1 接口和七个 MCP 工具。

- 新增 OpenSSH 前台转发、环境和目标预检、空白配置模板及 `npm run pack:handoff`。按提交导出 CLI 对接包、电脑端源码和 SHA-256 清单。客户端只访问本机回环地址，演示脚本拒绝与登记目标或输入策略不符的配置。
- 29 项基础测试、4 项 SSH 集成测试通过。在同一台 Mac 上通过临时 OpenSSH 服务验证 SSH 别名、主机密钥、目的端口限制、三轮演示、断开重连和审批期间断线。断线中的审批被取消，延迟同意没有产生点击。
- 两个真实 Codex CLI 进程使用本地固定响应，在 SSH 重连后继续同一会话和租约，计数从 0 到 1。Codex App Server 另经 MCP 和 OpenSSH 驱动独立 macOS 测试窗口。应用确认中文写入及单击，重复请求仍只产生一次点击。旧画面和重叠窗口均被拒绝。
- 本版测试不调用在线模型。尚未验证第二台物理机、对方网络和对方调度器。真实窗口的自动确认仅限本次启动的测试应用。

## [v0.2.0](https://github.com/Stark1225/SWARM_DESIGN/tree/v0.2.0) · 2026-12-27

本版增加两轮接续，保留原有的单轮调用方式。

- 新增 `POST /v1/resume` 与 `rcu_resume`。申请租约时可指定 `observe_first: true`，先锁定输入。接续必须匹配原机器、窗口、任务、会话和租约，之后须重新取图。租期和剩余额度不变。
- 增加[两轮示例](remote-computer-use/examples/two-turn.mjs)。两个进程能接续同一租约，也可以查状态或取消。客户端在发送点击前留下标记，丢失响应后只查回执，不再补发。
- 通过 25 项基础测试。两个实际 Codex CLI 进程分别完成本地固定响应预演和 ChatGPT 登录下的两轮中文对话验收。在线验收使用隔离计数器，确认同一会话、同一租约、一次点击和释放后的回执。另用 Codex App Server 与独立 macOS 测试应用验证了首轮禁用输入、中文输入及单击。
- 真实对话验收需显式启动并消耗账号额度。跨物理机网络与另一端调度器仍待联调。

## [v0.1.0](https://github.com/Stark1225/SWARM_DESIGN/tree/v0.1.0) · 2026-12-27

首次交付 [Remote Computer Use 电脑端](remote-computer-use/README.md)。CLI 对话端可按[调用约定](remote-computer-use/CONTRACT.md)接入，亦可使用 [OpenAPI 文件](remote-computer-use/openapi.json)和[独立联调客户端](remote-computer-use/examples/smoke.mjs)。

- MCP 与 HTTP 共用六项操作，支持目标识别、独占租约、窗口截图、点击和文本替换、查询回执、释放租约。
- 默认使用隔离演示。真实 macOS 窗口须指定应用、进程和窗口编号，默认只读，启用输入后逐次在本机确认。
- 支持重复请求去重、过期画面和重叠窗口拦截、审批时断线取消。执行结果不明时停止输入并撤销租约。
- 20 项基础测试通过。Codex App Server 经 MCP 在独立测试应用完成中文输入和单击。相同单击请求发送两次，应用最终计数为 1。直连与本机端口转发各通过三轮。
- 尚未验证跨物理机连接和自然语言多轮对话。电脑端未包含对话调度器。
