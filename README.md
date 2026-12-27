# SWARM_DESIGN

面向软件工程的任务调度项目。对话端负责理解任务与编排，电脑端负责在指定环境中观察、执行和回传结果。

本仓库提供 [Remote Computer Use 电脑端](remote-computer-use/README.md)和 [Windows x64 对话端](remote-computer-use/WINDOWS.md)。双方通过[调用约定](remote-computer-use/CONTRACT.md)联调。电脑端不持有模型凭据，不负责模型选择或会话推理。

## 当前进展

[v0.6.1](CHANGELOG.md) 修复了单窗口配对时，目标在后台却仍弹出输入确认框的问题。Windows v0.6.0 可直接连接新版 Mac。v0.5.x 用户请先按[升级与配对步骤](remote-computer-use/WINDOWS.md)更新便携包。

Mac 双击 [3-Mac-Window.command](remote-computer-use/3-Mac-Window.command)，确认账户后选 `1` 打开独立测试窗口，默认只读。需要写字和点击时选 `2` 逐次确认。传完新配对文件后回到测试窗口。接续时若提示切回，请在 25 秒内点窗口标题栏，等待新截图。写字和点击要分别核对红圈并批准。

| Mac 启动入口 | Windows 端 | 使用范围 |
| --- | --- | --- |
| [Pair-Windows.command](remote-computer-use/Pair-Windows.command) 选 `1` | `2-Mac.cmd` | 三轮自动验收，无需模型 |
| [2-Codex-Chat.command](remote-computer-use/2-Codex-Chat.command) 或选 `2` | `2-Mac.cmd` | 中文对话控制隔离计数器 |
| [3-Mac-Window.command](remote-computer-use/3-Mac-Window.command) 或选 `3` | v0.6.0 起的 `2-Mac.cmd` | 一个 Mac 应用窗口，单次任务，释放即撤销 |

[自动验收](remote-computer-use/ACCEPTANCE.md)仍可独立使用。机主启动一个限时、仅能点隔离计数器的服务。调用端通过 SSH 完成三轮 HTTP 观察和 MCP 接续，每轮重连后单击一次。机主可在本地核对双方报告。

本机 OpenSSH、丢包恢复及独立 macOS 窗口已通过测试。自动验收不使用模型额度。两轮中文模型对话在 v0.2.0 另行验证。Windows v0.5.1 到 Mac 的三轮自动验收已通过，Mac 端核对了四次 SSH 连接和三份应用回执。v0.5.2 已完成两台实体机上的计数器中文对话，原任务接续后仅点击一次，读数从 0 变为 1，回执已查询，任务已释放。v0.6.0 已在两台实体机上完成单窗口观察，后续写入因目标不在前台被拦截，任务已释放。v0.6.1 在本机用 OpenSSH、便携客户端代码和离线 Codex CLI 验证了切回窗口、中文写入、单击与释放。修复后的跨机输入仍待实测。

| 目的 | 入口 |
| --- | --- |
| Windows 上使用 CLI | [双击启动与配对](remote-computer-use/WINDOWS.md) · 构建时运行 `npm run pack:windows` |
| 首次自动验收 | [对方运行步骤与配对说明](remote-computer-use/ACCEPTANCE.md) · 机主执行 `npm run accept:host` |
| 跨机对接与打包 | [接入指南](remote-computer-use/CONNECT.md) · 在电脑端仓库目录运行 `npm run pack:handoff` |
| 本机启动和窗口选择 | [电脑端说明](remote-computer-use/README.md) |
| 实现 CLI 端调用 | [接口契约](remote-computer-use/CONTRACT.md) · [OpenAPI](remote-computer-use/openapi.json) |
| 分进程验证接续 | [两轮客户端](remote-computer-use/examples/two-turn.mjs) |
| 查看历史版本 | [更新记录](CHANGELOG.md) · [交付约定](AGENTS.md) |
