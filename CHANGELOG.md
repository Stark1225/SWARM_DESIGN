# 版本记录

## [v0.1.0](https://github.com/Stark1225/SWARM_DESIGN/tree/v0.1.0) · 2026-12-27

首次交付 [Remote Computer Use 电脑端](remote-computer-use/README.md)。CLI 对话端可按[调用约定](remote-computer-use/CONTRACT.md)接入，亦可使用 [OpenAPI 文件](remote-computer-use/openapi.json)和[独立联调客户端](remote-computer-use/examples/smoke.mjs)。

- MCP 与 HTTP 共用六项操作，支持目标识别、独占租约、窗口截图、点击和文本替换、查询回执、释放租约。
- 默认使用隔离演示。真实 macOS 窗口须指定应用、进程和窗口编号，默认只读，启用输入后逐次在本机确认。
- 支持重复请求去重、过期画面和重叠窗口拦截、审批时断线取消。执行结果不明时停止输入并撤销租约。
- 20 项基础测试通过。Codex App Server 经 MCP 在独立测试应用完成中文输入和单击。相同单击请求发送两次，应用最终计数为 1。直连与本机端口转发各通过三轮。
- 尚未验证跨物理机连接和自然语言多轮对话。电脑端未包含对话调度器。
