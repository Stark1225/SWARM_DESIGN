# SWARM_DESIGN

面向软件工程的任务调度项目。对话端负责理解任务与编排，电脑端负责在指定环境中观察、执行和回传结果。

本仓库当前实现 [Remote Computer Use 电脑端](remote-computer-use/README.md)。双方通过[调用约定](remote-computer-use/CONTRACT.md)联调。电脑端不持有模型凭据，不负责模型选择或会话推理。

## 当前进展

[v0.3.0](CHANGELOG.md) 已在同一台 Mac 上通过真实 OpenSSH 转发验证 HTTP 和 MCP。两个 Codex CLI 进程可以在隧道断开重连后接续同一会话。独立 macOS 应用验证了中文输入和单击去重。本次 CLI 联调使用本地固定响应。v0.2.0 另行通过了 ChatGPT 登录下的两轮中文对话。

另一台已授权的 CLI 电脑可以按[跨机接入与验收](remote-computer-use/CONNECT.md)开始联调。第二台物理机的网络路径和授权尚未验证。

| 目的 | 入口 |
| --- | --- |
| 跨机对接与打包 | [接入指南](remote-computer-use/CONNECT.md) · 在电脑端仓库目录运行 `npm run pack:handoff` |
| 本机启动和窗口选择 | [电脑端说明](remote-computer-use/README.md) |
| 实现 CLI 端调用 | [接口契约](remote-computer-use/CONTRACT.md) · [OpenAPI](remote-computer-use/openapi.json) |
| 分进程验证接续 | [两轮客户端](remote-computer-use/examples/two-turn.mjs) |
| 查看历史版本 | [更新记录](CHANGELOG.md) · [交付约定](AGENTS.md) |
