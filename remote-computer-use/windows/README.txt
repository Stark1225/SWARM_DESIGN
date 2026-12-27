SWARM_DESIGN  |  Windows 10 / 11 x64  |  Codex CLI 便携版 v0.5.2

已有 Windows v0.5.1 可继续用原来的 2-Mac.cmd。Mac v0.5.2 提供直接进入对话的启动器。
已通过三轮验收时，请按第三节重新生成对话文件。

完整包请在资源管理器里选择“全部解压”。建议放在当前用户的本地目录，如文档中的 SWARM-CLI。
请从解压后的文件夹运行。包内已带 Codex CLI、Node.js 和中文启动器，无需安装 npm、Git 或 WSL。
建议使用更新到最新补丁的 Windows 10 22H2 或 Windows 11。普通对话只需要网络和自己的 ChatGPT 账号。

一　我想在 Windows 上和 Codex 对话

双击 1-Codex.cmd。首次按提示在浏览器登录 ChatGPT，再用中文提问。输入 /exit 可退出。
便携 CLI 单独保存登录和会话，已登录桌面版也可能需要再登录一次。对话会使用该账号的额度。
可先试一句“请用中文回复，告诉我怎样退出 CLI”。无需 Mac 开机或配对。

二　我想在命令行输入 codex

双击 4-Terminal.cmd，在新窗口输入 codex --version 或 codex。输入 exit 关闭命令窗口。
也可在解压目录的 PowerShell 中输入 .\codex.cmd --version。无需改系统 PATH。
只有该窗口添加了便携命令路径。1-Codex.cmd 默认工作目录为 %LOCALAPPDATA%\SWARM_DESIGN\workspace。
首次请核实所信任的文件夹和系统授权。启动器默认只读并保留审批提示。

三　我想连接自己的 Mac（可选）

  1. 确保两台电脑处于同一可信内网。Mac 需允许该账户使用 SSH 远程登录。
     Windows 需有系统的 OpenSSH 客户端。缺少时从“设置 → 可选功能”添加 OpenSSH 客户端。
  2. 在 Mac 项目的 remote-computer-use 目录双击 2-Codex-Chat.command，直接进入对话配对。
     也可以双击 Pair-Windows.command，第一屏选 1 三轮验收或 2 Codex 中文对话。
     只有一个内网地址时自动选取。确认获准的 Mac 短用户名，按回车使用当前账户。保持窗口打开。
     对话文件以 Codex-Chat- 开头，验收文件以 Auto-Check- 开头。每次配对应使用新生成的文件。
  3. 只通过私密渠道把 Mac 选中的 .pair.json 文件复制到 Windows 本机用户目录。
     双击 2-Mac.cmd，将收到的文件拖进打开的黑色窗口，按回车。输入 Mac 屏幕上的 12 位校验码。
     核对 Mac 地址、账户和模式。要对话时，确认显示“Codex 中文对话”再输入 Y。
  4. 如 OpenSSH 提示登录，只在系统 SSH 提示下完成验证。SSH 密钥已配置时可直接使用。
     自动验收会建立四次 SSH 连接，使用密码时可能会多次提示。输入密码时屏幕不显示字符。
  5. 自动验收会显示每一轮的进度。如出现故障，只需记录“故障位置”一行。
     如果显示 forward_unavailable，请检查 Mac 配对窗口与 SSH 端口转发许可。
     验收不调用模型。成功显示 3/3，仅将 .caller.json 报告交回机主核对。
     对话模式用 1-Codex.cmd 登录的同一便携账号。可先说“请只观察计数器，告诉我数字和标识”。
     然后说“继续原会话，点一次加号并核对结果，然后释放”。两轮间请勿超过三分钟。
     Mac 窗口可以核对计数器从 0 到 1 的变化及任务释放。

配对仅供隔离计数器演示，不会开放真实 Mac 桌面。配对最多十分钟，Mac 按 Control+C 可提前结束。
不要把 .pair.json、登录缓存、密码或 SSH 私钥发到聊天、公共仓库和工单。结束后删除配对副本。
SSH 登录与临时计数器权限相互独立。按需在 Mac 关闭远程登录。

四　自检、更新与退出

双击 3-Check.cmd 核对包内文件、程序版本与 SSH 客户端。自检不登录、不访问 Mac、不调用模型。
如果安全软件拦截，请核对压缩包 SHA-256 和来源，保留系统防护。不要单独拖出 exe 或 cmd 使用。
本包不改桌面版配置，不注册服务。更新时把新 ZIP 解压到空目录。便携版数据只放在本机用户目录。
要退出便携账号，在 4-Terminal.cmd 输入 codex logout。清理前先备份自己的 workspace 工作文件。
请不要转发 %LOCALAPPDATA%\SWARM_DESIGN 目录。只可分发最初的 ZIP。

构建来源和版本见 bundle.json。随附软件的许可与声明见 licenses 和运行程序的 voice 目录。
使用说明  https://github.com/Stark1225/SWARM_DESIGN/blob/v0.5.2/remote-computer-use/WINDOWS.md
Codex CLI  https://learn.chatgpt.com/docs/cli
