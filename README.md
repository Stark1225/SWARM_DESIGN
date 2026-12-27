# SWARM_DESIGN

面向软件工程的任务调度项目。对话端负责理解任务与编排，电脑端负责在指定环境中观察、执行和回传结果。

本仓库当前实现 [Remote Computer Use 电脑端](remote-computer-use/README.md)。双方通过[调用约定](remote-computer-use/CONTRACT.md)联调。电脑端不持有模型凭据，不负责模型选择或会话推理。

## 当前进展

[v0.4.0](CHANGELOG.md) 提供独立的[自动验收包](remote-computer-use/ACCEPTANCE.md)。机主启动一个限时、仅能点隔离计数器的服务。调用端通过 SSH 完成三轮 HTTP 观察和 MCP 接续，每轮重连后单击一次。机主可在本地核对双方报告。

本机 OpenSSH、丢包恢复及独立 macOS 窗口已通过测试。自动验收不使用模型额度。两轮中文模型对话在 v0.2.0 另行验证。尚未在第二台物理机验收。

| 目的 | 入口 |
| --- | --- |
| 首次自动验收 | [对方运行步骤与配对说明](remote-computer-use/ACCEPTANCE.md) · 机主执行 `npm run accept:host` |
| 跨机对接与打包 | [接入指南](remote-computer-use/CONNECT.md) · 在电脑端仓库目录运行 `npm run pack:handoff` |
| 本机启动和窗口选择 | [电脑端说明](remote-computer-use/README.md) |
| 实现 CLI 端调用 | [接口契约](remote-computer-use/CONTRACT.md) · [OpenAPI](remote-computer-use/openapi.json) |
| 分进程验证接续 | [两轮客户端](remote-computer-use/examples/two-turn.mjs) |
| 查看历史版本 | [更新记录](CHANGELOG.md) · [交付约定](AGENTS.md) |
