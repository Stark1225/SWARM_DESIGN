# SWARM_DESIGN

面向软件工程的任务调度项目。对话端负责理解任务与编排，电脑端负责在指定环境中观察、执行和回传结果。

本仓库提供 [Remote Computer Use 电脑端](remote-computer-use/README.md)和 [Windows x64 对话端](remote-computer-use/WINDOWS.md)。双方通过[调用约定](remote-computer-use/CONTRACT.md)联调。电脑端不持有模型凭据，不负责模型选择或会话推理。

## 当前进展

**v0.8.0 接入了首个可由对话端下发的[单文档任务](remote-computer-use/TASKS.md)。** Windows 的 Codex 提交任务，Mac 先核对新文档为空。用户在原对话确认后，Mac 再请求本机批准，写入一次“SWARM 文档测试”，查询回执，核对正文，释放操作权限并检查自动保存。对话端直接收到验收结果。此模式只回传状态，截图和测试文件留在 Mac。

已完成 Windows 与 Mac 双机验收的范围包括连接、计数器、独立应用及入口 4 的手动文档流程。入口 5 的新调度流程仍需 Windows 实机验收。

## 如何启动

使用入口 5 前，先按[更新步骤](remote-computer-use/WINDOWS.md)把 Windows 便携包更新至 v0.8.0。Mac 双击 [5-Swarm-Task.command](remote-computer-use/5-Swarm-Task.command)，核对后输入 `Y`。只把本轮的 `Swarm-Task-*.pair.json` 私下传到自己的 Windows。Windows 双击 `2-Mac.cmd`，在同一对话分两轮发送。

> 提交 SWARM 文档任务，只检查空白，等我确认。

确认返回 `awaiting_confirmation` 和 `initial=empty` 后再发送下一句，并在 Mac 核对预览和文字后批准一次。

> 继续原任务，写入指定文字，验收并关闭。

| Mac 启动入口 | Windows 端 | 使用范围 |
| --- | --- | --- |
| [Pair-Windows.command](remote-computer-use/Pair-Windows.command) 选 `1` | `2-Mac.cmd` | 三轮自动验收，无需模型 |
| [2-Codex-Chat.command](remote-computer-use/2-Codex-Chat.command) 或选 `2` | `2-Mac.cmd` | 中文对话控制隔离计数器 |
| [3-Mac-Window.command](remote-computer-use/3-Mac-Window.command) 或选 `3` | v0.6.0 起的 `2-Mac.cmd` | 一个 Mac 应用窗口，单次任务，释放即撤销 |
| [4-TextEdit.command](remote-computer-use/4-TextEdit.command) 或选 `4` | v0.6.0 起的 `2-Mac.cmd` | 新建空白文档，默认只读。授权时仅可确认一次固定文字写入 |
| [5-Swarm-Task.command](remote-computer-use/5-Swarm-Task.command) 或选 `5` | v0.8.0 的 `2-Mac.cmd` | 单文档任务，按回执、正文、释放和磁盘保存验收 |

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
3. 每个输入都要有新画面和独立的操作编号。入口 3 和 4 由对话端查回执、观察和释放。入口 5 由 Mac 自动完成这三步并核对磁盘内容。结果未知时停止输入，禁止补发。

**下一步**　在 Windows 实机用入口 5 核对两轮对话、Mac 本地批准及最终 `passed`、`closed`，再评估增加其他任务类型。

## 文档与交付

| 目的 | 入口 |
| --- | --- |
| Windows 上使用 CLI | [双击启动与配对](remote-computer-use/WINDOWS.md) · 构建时运行 `npm run pack:windows` |
| 首次自动验收 | [对方运行步骤与配对说明](remote-computer-use/ACCEPTANCE.md) · 机主执行 `npm run accept:host` |
| 跨机对接与打包 | [接入指南](remote-computer-use/CONNECT.md) · 在电脑端仓库目录运行 `npm run pack:handoff` |
| 本机启动和窗口选择 | [电脑端说明](remote-computer-use/README.md) |
| 对接单文档任务 | [任务说明](remote-computer-use/TASKS.md) · [任务 OpenAPI](remote-computer-use/task-openapi.json) · [调度端示例](remote-computer-use/examples/swarm-task.mjs) |
| 实现 CLI 端调用 | [接口契约](remote-computer-use/CONTRACT.md) · [OpenAPI](remote-computer-use/openapi.json) |
| 分进程验证接续 | [两轮客户端](remote-computer-use/examples/two-turn.mjs) |
| 查看历史版本 | [更新记录](CHANGELOG.md) · [交付约定](AGENTS.md) |
