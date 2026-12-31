# SWARM_DESIGN

面向软件工程的任务调度项目。对话端负责理解任务与编排，电脑端负责在指定环境中观察、执行和回传结果。

本仓库提供 [Remote Computer Use 电脑端](remote-computer-use/README.md)和 [Windows x64 对话端](remote-computer-use/WINDOWS.md)。双方通过[调用约定](remote-computer-use/CONTRACT.md)联调。电脑端不持有模型凭据，不负责模型选择或会话推理。

## 当前进展

**Windows 到 Mac 的真实文档读写已通过双机验收。** Windows 上的 Codex 先观察空白文档，接续原任务后仅写入一次“SWARM 文档测试”。Windows 查到 `applied` 回执并核对新画面，Mac 独立核对正文、共享关闭和自动保存的文件。

[Mac v0.7.1](CHANGELOG.md) 会分别提示本次配对文件和已保存文档的位置。在访达按 `Command + Shift + G`，粘贴终端单独列出的文件夹路径即可找到。Windows v0.6.x 和 v0.7.0 可继续使用原有 `2-Mac.cmd`。v0.5.x 用户请先按[升级与配对步骤](remote-computer-use/WINDOWS.md)更新便携包。

## 如何启动

验证真实应用时，Mac 双击 [4-TextEdit.command](remote-computer-use/4-TextEdit.command)。回车进入只读模式。测试写入则在权限菜单选 `2`，核对后输入 `Y`。通过私密方式把本次配对文件传到 Windows，切回刚打开的空白文档。Windows 端使用原有 `2-Mac.cmd`，按[两轮指令](remote-computer-use/WINDOWS.md)操作。

| Mac 启动入口 | Windows 端 | 使用范围 |
| --- | --- | --- |
| [Pair-Windows.command](remote-computer-use/Pair-Windows.command) 选 `1` | `2-Mac.cmd` | 三轮自动验收，无需模型 |
| [2-Codex-Chat.command](remote-computer-use/2-Codex-Chat.command) 或选 `2` | `2-Mac.cmd` | 中文对话控制隔离计数器 |
| [3-Mac-Window.command](remote-computer-use/3-Mac-Window.command) 或选 `3` | v0.6.0 起的 `2-Mac.cmd` | 一个 Mac 应用窗口，单次任务，释放即撤销 |
| [4-TextEdit.command](remote-computer-use/4-TextEdit.command) 或选 `4` | v0.6.0 起的 `2-Mac.cmd` | 新建空白文档，默认只读。授权时仅可确认一次固定文字写入 |

## 双机验收范围

| 已验证的阶段 | 实际结果 |
| --- | --- |
| 连接与重连 | Windows v0.5.1 和 Mac 完成三轮自动验收，Mac 核对了四次 SSH 连接和三份不同的应用回执。此流程无需模型。 |
| 中文对话与任务接续 | v0.5.2 在两台实体机上完成隔离计数器的两轮对话，读数从 0 变为 1，随后查回执并释放。 |
| 独立应用的真实窗口 | v0.6.0 可观察窗口，后台输入被拒绝。Mac v0.6.1 修复后完成写字和单击，双方记录一致。 |
| 系统文本编辑 | Mac v0.7.0 新建空白文档。Windows 核对文件名、写入回执与最终正文，Mac 验证磁盘正文为 18 字节 UTF-8，无多余换行。 |

## 两端如何协作

1. Windows 对话端理解中文指令，核对授权目标，使用同一会话和任务标识接续。HTTP 和 MCP 共用同一份租约与回执。
2. Mac 电脑端只捕获机主选定的窗口。默认只读。逐次确认时，Mac 在批准前和执行前分别核对窗口、画面与控件。
3. 每个输入都要有新画面和独立的操作编号。对话端查回执后重新观察，核实可见结果再释放。操作结果未知时停止输入，禁止补发。

**下一步**　接入 SWARM_DESIGN 任务调度时，先用单个文档任务验证会话接续、逐次授权、回执核对和释放。保存结果仍由 Mac 本地核对。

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
