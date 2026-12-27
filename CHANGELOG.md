# 版本记录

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
