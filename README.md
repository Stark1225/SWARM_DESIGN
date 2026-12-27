# SWARM_DESIGN

面向软件工程的任务调度项目。对话端负责理解任务与编排，电脑端负责在指定环境中观察、执行和回传结果。

本仓库提供 [Remote Computer Use 电脑端](remote-computer-use/README.md)和 [Windows x64 对话端](remote-computer-use/WINDOWS.md)。双方通过[调用约定](remote-computer-use/CONTRACT.md)联调。电脑端不持有模型凭据，不负责模型选择或会话推理。

## 当前进展

**Windows 与 Mac 的单窗口双机验收已通过。** Windows 上的 Codex CLI 经 SSH 接续同一任务，在 Mac 独立测试应用中写入中文并单击一次加号。Windows 核对两份 `applied` 回执和最终画面，读数由 0 变为 1，文字保留。Mac v0.6.1 记录了两次执行、两次回执查询和任务释放，随后关闭了本次共享。

[Mac v0.6.2](CHANGELOG.md) 在任务结束时显示按操作去重的本机汇总。Windows v0.6.0 和 v0.6.1 可继续使用原有 `2-Mac.cmd`。v0.5.x 用户请先按[升级与配对步骤](remote-computer-use/WINDOWS.md)更新便携包。

## 如何启动

Mac 双击 [3-Mac-Window.command](remote-computer-use/3-Mac-Window.command)，确认账户后选 `1` 打开独立测试窗口，默认只读。需要写字和点击时选 `2` 逐次确认。传完新配对文件后回到测试窗口。接续时若提示切回，请在 25 秒内点窗口标题栏，等待新截图。写字和点击要分别核对红圈并批准。

| Mac 启动入口 | Windows 端 | 使用范围 |
| --- | --- | --- |
| [Pair-Windows.command](remote-computer-use/Pair-Windows.command) 选 `1` | `2-Mac.cmd` | 三轮自动验收，无需模型 |
| [2-Codex-Chat.command](remote-computer-use/2-Codex-Chat.command) 或选 `2` | `2-Mac.cmd` | 中文对话控制隔离计数器 |
| [3-Mac-Window.command](remote-computer-use/3-Mac-Window.command) 或选 `3` | v0.6.0 起的 `2-Mac.cmd` | 一个 Mac 应用窗口，单次任务，释放即撤销 |

## 双机验收范围

| 已验证的阶段 | 实际结果 |
| --- | --- |
| 连接与重连 | Windows v0.5.1 和 Mac 完成三轮自动验收，Mac 核对了四次 SSH 连接和三份不同的应用回执。此流程无需模型。 |
| 中文对话与任务接续 | v0.5.2 在两台实体机上完成隔离计数器的两轮对话，读数从 0 变为 1，随后查回执并释放。 |
| 独立应用的真实窗口 | v0.6.0 可观察窗口，后台输入被拒绝。Mac v0.6.1 修复后完成写字和单击，双方记录一致。 |

## 两端如何协作

1. Windows 对话端理解中文指令，核对授权目标，使用同一会话和任务标识接续。HTTP 和 MCP 共用同一份租约与回执。
2. Mac 电脑端只捕获机主选定的窗口。默认只读。逐次确认时，Mac 在批准前和执行前分别核对窗口、画面与控件。
3. 每个输入都要有新画面和独立的操作编号。对话端查回执后重新观察，核实可见结果再释放。操作结果未知时停止输入，禁止补发。

**下一步**　用指定业务应用的空白测试窗口做只读观察，核对目标与可见控件。确认目标支持标准辅助功能控件后，再用测试数据验证可撤销的输入。当前双机实测仅覆盖项目自带应用，尚未验证第三方应用或多任务调度。

## 文档与交付

| 目的 | 入口 |
| --- | --- |
| Windows 上使用 CLI | [双击启动与配对](remote-computer-use/WINDOWS.md) · 构建时运行 `npm run pack:windows` |
| 首次自动验收 | [对方运行步骤与配对说明](remote-computer-use/ACCEPTANCE.md) · 机主执行 `npm run accept:host` |
| 跨机对接与打包 | [接入指南](remote-computer-use/CONNECT.md) · 在电脑端仓库目录运行 `npm run pack:handoff` |
| 本机启动和窗口选择 | [电脑端说明](remote-computer-use/README.md) |
| 实现 CLI 端调用 | [接口契约](remote-computer-use/CONTRACT.md) · [OpenAPI](remote-computer-use/openapi.json) |
| 分进程验证接续 | [两轮客户端](remote-computer-use/examples/two-turn.mjs) |
| 查看历史版本 | [更新记录](CHANGELOG.md) · [交付约定](AGENTS.md) |
