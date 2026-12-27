# Remote Computer Use · macOS 电脑端

电脑端在这台 Mac 上运行。CLI 对话端通过 MCP 或 HTTP 发来结构化请求，电脑端只观察启动时选定的窗口，按策略执行操作，回传画面和回执。两种协议共用一套权限、租约和操作记录。模型登录、理解指令和多轮调度归 CLI 端。

- **给对接方**　[接口约定](CONTRACT.md) · [OpenAPI 3.1](openapi.json) · [独立 HTTP 客户端](examples/smoke.mjs) · [Codex 配置片段](examples/codex.toml)
- **默认模式**　隔离的 AppKit 计数器。它在内存中绘制，不读取现有桌面，不移动鼠标。每个租约允许一次操作。
- **真实窗口**　macOS 14 及以上。只捕获指定窗口，默认只读。输入需要在本机逐次确认，支持标准按钮、勾选框、单选按钮和可写的普通文本控件。没有全屏读取、任意命令、剪贴板、全局按键或自动切换应用的接口。

## 1　跑通本机演示

需要已登录图形桌面的 Mac、带 Swift 6 编译器的 Xcode Command Line Tools、Node.js 24 或更新版本及 npm。用 `node --version`、`xcrun swiftc --version` 检查。普通启动不需要 Codex CLI 或模型密钥。

第一次从仓库根目录进入电脑端并初始化。

```sh
cd remote-computer-use
npm ci --ignore-scripts
npm run setup
npm start
```

安装后日常只需在同一目录运行 `npm start`。就绪时终端打印环境别名和本机地址，默认仅监听 `127.0.0.1:7821`。按 **Ctrl+C** 停止服务，撤销租约。服务不会随系统启动。

第二个终端从仓库根目录运行下面的命令。

```sh
cd remote-computer-use
npm run smoke
```

看到 `"passed": 3`，并且三轮的 `count` 都是 1 即通过。每轮客户端会检查环境、读取标识、点击一次、重发同一请求、独立查询回执、检查新画面并释放租约。客户端发现真实窗口或非自动演示模式时会停止。演示可用 `--port 17821` 换端口，客户端对应执行 `RCU_PORT=17821 npm run smoke`。

初始化生成只供本机使用的 `.local/host.env`，包含 `RCU_ENV_ID` 与随机的 `RCU_TOKEN`。重复初始化保留原文件。已有进程环境变量优先。请勿把凭据贴进对话、命令行参数、代码或 Git 仓库。需要更换密钥时，先停止服务，安全更新该文件和获授权的客户端，再重启。关闭服务即停止提供访问。

## 2　接入 CLI 或另一台电脑

同机可直连 `http://127.0.0.1:7821/mcp` 或 `http://127.0.0.1:7821/v1/<操作>`。跨机器时，保留电脑端的本机监听，使用已有且获授权的私有连接。若可以通过 SSH 登录这台 Mac，可在**调用方**另开终端建立转发，将示例主机名和账户替换为已核实的目标。

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:7821:127.0.0.1:7821 user@authorized-mac
```

调用方仍连自己的 `127.0.0.1:7821`。核对 SSH 主机身份，通过已有的安全凭据渠道提供 `RCU_TOKEN`，并单独登记预期的机器别名和目标窗口。测试结束后关闭转发。本项目不打开远程登录，不修改防火墙，不提供公网监听或公网上的 TLS 终止。

**普通 HTTP 客户端**只需把 [smoke.mjs](examples/smoke.mjs) 放到调用方。由本地凭据工具给该进程注入 `RCU_ENV_ID`、`RCU_TOKEN`，然后运行 `node smoke.mjs`。这个客户端仅用 Node 内置模块。在本机可直接使用上述 `npm run smoke`。

**Codex CLI** 可将 [codex.toml](examples/codex.toml) 的服务器块合并至调用方的配置文件，保留其它设置。启动 CLI 的进程需要有 `RCU_TOKEN`。在同一台 Mac 的电脑端目录可这样临时加载初始化生成的文件，仅在子进程内生效。

```sh
(
  set -a
  . ./.local/host.env
  set +a
  export NO_PROXY="${NO_PROXY:+$NO_PROXY,}127.0.0.1,localhost,::1"
  export no_proxy="${no_proxy:+$no_proxy,}127.0.0.1,localhost,::1"
  codex
)
```

仅加载自己生成且未被篡改的凭据文件。只将凭据交给可信进程，避免让无关的子进程或外部工具继承它。若本地服务已启动但 Codex 握手没有到达，优先检查两个代理例外变量、端口、路径 `/mcp` 与环境变量。无需修改全局代理。可先在服务未启动时独立运行 `npm run test:codex` 验证 CLI 工具协议。

## 3　选定真实应用窗口

先使用专用测试账户和没有隐私信息的窗口。取景权限允许对端看到目标窗口内的内容，启用只读也会传输截图。不要选择登录、支付、发送、删除、发布或含密码等敏感操作的界面。只选择可以独立核验结果的低风险控件。

1. 执行 `npm run doctor`。只读检查 `screen_recording`，操作还需要 `accessibility`。命令只查询当前运行环境的授权。权限不足时，由机主决定是否在系统设置的隐私与安全性中授权对应启动程序。切换启动程序后重新检查。
2. 打开测试应用，使用它的实际 Bundle ID 运行 `npm run windows -- com.example.TestApp`。返回该应用可见普通窗口的 PID、窗口编号、位置和大小，不返回标题。若不确定对应关系，先关闭无关测试窗口。
3. 停止演示服务。下列为启动示例，用上一步核实的三个值替换占位值。两条命令择一运行。

```sh
# 只读
npm start -- --macos --bundle com.example.TestApp --pid 1234 --window 5678

# 逐次确认，本次每个租约最多尝试两次输入
npm start -- --macos --bundle com.example.TestApp --pid 1234 --window 5678 --confirm --max-actions 2
```

4. 对端先核对 `identify` 的环境及目标，再用约定的 `target`（示例为 `com.example.TestApp:1234:5678`）申请租约。保持目标窗口在前台，等画面稳定后取图。每次执行前都要有一张新画面。
5. `--confirm` 会在服务终端显示任务、会话、目标、坐标和拟写入的文本。只在核实无误时输入当次随机确认码。其他回复拒绝，批准与切换窗口共限 30 秒。批准后有 4 秒切回目标窗口。若画面、焦点或控件变化，重新观察并重新判断。频繁变化的窗口可能持续被拒绝。
6. 结束时调用 `release`。切换窗口或应用重启后，停止服务并重新选择。按 Ctrl+C 可直接停止主机。停止或取消无法撤回已经发给系统的动作。

`--ttl` 以秒计，默认 180，范围 1 到 600。输入模式的 `--max-actions` 默认 1，范围 1 到 100。进入审批或原生执行的尝试占用一次额度。真实窗口未显式指定 `--confirm` 时始终只读。`--read-only` 也能将演示切为只读。

## 4　验收与排查

| 命令 | 验证范围 |
| --- | --- |
| `npm run check` | Swift 编译、TypeScript 检查、OpenAPI 一致性、鉴权与租约、真实 AppKit 离屏画面、HTTP 和 MCP 行为 |
| `npm run test:codex` | 单独启动 Codex App Server，发现六个工具，通过 MCP 对演示窗口操作。使用临时配置，不发模型对话 |
| `npm run test:window` | 启动项目自带的独立 macOS 应用，验证限定窗口取图、旧帧拒绝、中文写入、单击回执和重叠窗口拒绝 |
| `npm run test:combined` | 由 Codex App Server 经 MCP 完成上项真实窗口验收 |
| `npm run schema` | 依据代码中的参数定义重新生成 `openapi.json`，修改协议后再运行 `npm run check` |

最后两种窗口测试需要已有的屏幕录制和辅助功能权限，会短暂显示测试窗口并取得焦点。它们以本次创建的应用 PID 和窗口编号为限定条件，测试程序只为自建应用提供自动确认，正常启动命令不提供这种模式。测试应用另行报告实际读到的文本、计数和回执。测试截图与脱敏结果放在 `.local/window-test/`，后续运行更新此目录。日常服务不主动保存截图或操作文本到磁盘，客户端和本地确认终端仍可能留存内容。

`test:codex` 和 `test:combined` 需要调用方可执行 `codex app-server`。当前验证覆盖工具调用协议、Mac 窗口和独立应用回执。自然语言两轮对话、另一台物理机器及其网络连接由双方联调时另验。

## 5　实现位置

- [服务与传输](src/http.ts) 和 [MCP 工具](src/mcp.ts) 共用[电脑端租约及策略](src/computer.ts)和[回执表](src/receipts.ts)。
- [原生进程通道](src/native.ts) 为每个租约单独启动 [Swift 驱动](native/Driver.swift)。[演示窗口](native/DemoWindow.swift) 和[真实窗口](native/MacWindow.swift) 互不回退。
- [联合测试](test/window.integration.ts) 启动[独立测试应用](test/fixture/WindowTest.swift)。测试应用的回执通过单独通道交给测试程序。

参考文档包括 [MCP 传输](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)、[Codex MCP 配置](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)、[Codex App Server](https://learn.chatgpt.com/docs/app-server)、[Apple 窗口采集](https://developer.apple.com/documentation/screencapturekit/sccontentfilter) 和 [Apple 辅助功能操作](https://developer.apple.com/documentation/applicationservices/1462091-axuielementperformaction?language=objc)。
