# SWARM_DESIGN

面向软件工程的任务调度项目。对话端负责理解任务与编排，电脑端负责在指定环境中观察、执行和回传结果。

本仓库当前实现 [Remote Computer Use 电脑端](remote-computer-use/README.md)。双方通过[调用约定](remote-computer-use/CONTRACT.md)联调。电脑端不持有模型凭据，不负责模型选择或会话推理。

## 当前进展

[v0.2.0](CHANGELOG.md) 已在同一台 Mac 上验证两轮中文对话。两个独立的 Codex CLI 进程在原会话中完成观察、接续、单次点击和回执核对。另一次独立应用测试验证了 macOS 窗口操作。下一步是从另一台已授权的电脑接入同一个接口。

| 目的 | 入口 |
| --- | --- |
| 本机启动和窗口选择 | [电脑端说明](remote-computer-use/README.md) |
| 实现 CLI 端调用 | [接口契约](remote-computer-use/CONTRACT.md) · [OpenAPI](remote-computer-use/openapi.json) |
| 分进程验证接续 | [两轮客户端](remote-computer-use/examples/two-turn.mjs) |
| 查看历史版本 | [更新记录](CHANGELOG.md) · [交付约定](AGENTS.md) |
