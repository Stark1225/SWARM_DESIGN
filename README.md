# SWARM_DESIGN

面向软件工程的任务调度项目。对话端负责理解任务与编排，电脑端负责在指定环境中观察、执行和回传结果。

本仓库提供 [Remote Computer Use 电脑端](remote-computer-use/README.md)和 [Windows x64 对话端](remote-computer-use/WINDOWS.md)。双方通过[调用约定](remote-computer-use/CONTRACT.md)联调。电脑端不持有模型凭据，不负责模型选择或会话推理。

## 当前进展

[v0.5.2](CHANGELOG.md) 支持在 Windows 上用 Codex 中文对话操作 Mac 的隔离计数器。Mac 机主双击 [2-Codex-Chat.command](remote-computer-use/2-Codex-Chat.command)，也可以双击 [Pair-Windows.command](remote-computer-use/Pair-Windows.command) 在第一屏选 `2`。把新生成的 `Codex-Chat-*.pair.json` 私下传到 Windows，用 `2-Mac.cmd` 读取。已有 Windows v0.5.1 可继续使用。[完整步骤](remote-computer-use/WINDOWS.md)涵盖首次登录、配对和两轮示例。

[自动验收](remote-computer-use/ACCEPTANCE.md)仍可独立使用。机主启动一个限时、仅能点隔离计数器的服务。调用端通过 SSH 完成三轮 HTTP 观察和 MCP 接续，每轮重连后单击一次。机主可在本地核对双方报告。

本机 OpenSSH、丢包恢复及独立 macOS 窗口已通过测试。自动验收不使用模型额度。两轮中文模型对话在 v0.2.0 另行验证。Windows v0.5.1 到 Mac 的三轮自动验收已通过，Mac 端核对了四次 SSH 连接和三份应用回执。两台实体机上的 Codex 中文对话仍待验证。

| 目的 | 入口 |
| --- | --- |
| Windows 上使用 CLI | [双击启动与配对](remote-computer-use/WINDOWS.md) · 构建时运行 `npm run pack:windows` |
| 首次自动验收 | [对方运行步骤与配对说明](remote-computer-use/ACCEPTANCE.md) · 机主执行 `npm run accept:host` |
| 跨机对接与打包 | [接入指南](remote-computer-use/CONNECT.md) · 在电脑端仓库目录运行 `npm run pack:handoff` |
| 本机启动和窗口选择 | [电脑端说明](remote-computer-use/README.md) |
| 实现 CLI 端调用 | [接口契约](remote-computer-use/CONTRACT.md) · [OpenAPI](remote-computer-use/openapi.json) |
| 分进程验证接续 | [两轮客户端](remote-computer-use/examples/two-turn.mjs) |
| 查看历史版本 | [更新记录](CHANGELOG.md) · [交付约定](AGENTS.md) |
