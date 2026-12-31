# 跨机接入与验收

**Windows 10/11 x64**　请使用[便携 CLI 包和 Mac 配对入口](https://github.com/Stark1225/SWARM_DESIGN/blob/v0.8.0/remote-computer-use/WINDOWS.md)。下面的命令面向 POSIX 调用端。

**单文档任务**　入口 5 提供独立的[调度接口](TASKS.md)、[任务 OpenAPI](task-openapi.json)与[分轮调用示例](examples/swarm-task.mjs)。使用本轮授权的 SSH 通道，只访问 `/v1/tasks/` 或对应的六个任务工具。以下普通电脑端预检与计数器命令适用于其他入口。

**第一次联调**　先按[自动验收](ACCEPTANCE.md)说明生成十分钟临时凭据，执行三轮重连和单次点击，核对两端报告。该流程使用单独的验收服务和配对文件，无需分发日常窗口控制令牌。

以下步骤适合已准备好接入普通服务的开发者。自动验收结束后再启用。

**交给 CLI 开发者**　把原始 CLI 对接包发给调用方即可。包内有[接口约定](CONTRACT.md)、[OpenAPI](openapi.json)、SSH 配置模板和独立客户端。包内没有电脑端服务或访问凭据。不要转发已经填过配置的目录。

```text
CLI 电脑                                           被操作的 Mac
对话程序或测试客户端                                  机主启动的电脑端
    ↓ HTTP / MCP                                    ↓ 固定目标
127.0.0.1:7821 ── 已授权的 SSH 连接 ──→ 127.0.0.1:7821 → 计数器或指定窗口
```

两端的 `127.0.0.1` 分别指向自己。电脑端继续仅监听回环地址。先用隔离计数器完成下列步骤，再由机主选择真实窗口。已在同一台 Mac 上验证真实 OpenSSH 接续，并在 Windows v0.5.1 与 Mac 间完成三轮自动验收。两台实体机已完成隔离计数器的两轮中文对话。在 Mac v0.6.1 上，两端已通过独立应用的单窗口验收。Windows 核对中文写入、加号单击、两份回执与最终画面，Mac 核对执行顺序、释放和关闭。在 Mac v0.7.0 上，Windows 已完成系统“文本编辑”的双机读写。Windows 核对原回执与新截图，Mac 回读正文，并在共享关闭后核对了自动保存的 UTF-8 文件。新调用端需单独核实 SSH 权限、网络路径及 CLI 配置。

## 1　机主启动电脑端

在已登录图形桌面的 Mac 上使用 macOS 14+、Swift 6、Node.js 24+ 和 npm。首次从 [SWARM_DESIGN 源码](https://github.com/Stark1225/SWARM_DESIGN/tree/v0.8.0/remote-computer-use)目录执行以下命令。已有安装时只需进入电脑端目录，执行最后一条。

```sh
cd remote-computer-use
npm ci --ignore-scripts
npm run setup
npm start
```

请保持服务前台运行。机主确认对方已有到这台 Mac 的合法 SSH 通道，允许本地转发到 `127.0.0.1:7821`。通过已批准的渠道登记预期目标，并单独提供该服务的 `RCU_TOKEN`。它保存在机主的 `.local/host.env` 中。每台机器使用独立令牌，令牌持有者可访问该服务。不要在对话、工单、命令参数、Git 或 ZIP 包里传递令牌与 SSH 私钥。

| 双方要核对的内容 | 首次联调 |
| --- | --- |
| SSH 服务器、端口、用户、主机公钥指纹 | 由机主或管理员独立确认。使用已核实的 known_hosts 条目 |
| Mac 服务端口与 CLI 本地端口 | 两者默认都是 `7821`，可以不同 |
| 环境标识 `RCU_ENV_ID` | 机主从电脑端启动输出核实 |
| 预期目标 `RCU_TARGET` 与策略 `RCU_INPUT_POLICY` | `demo-counter` 和 `demo_auto` |
| 输入额度与租期 | 默认每个租约 1 次，180 秒 |

无需把服务端口开放到局域网或公网。未获授权的机器应先由管理员配置连接。项目不会开启系统远程登录或修改防火墙。对于专用 SSH 账号，管理员可以限制仅转发到电脑端端口，禁用登录会话和其他转发。相关选项见 [OpenSSH 服务配置](https://man.openbsd.org/sshd_config.5)。

## 2　调用方建立 SSH 通道

在 CLI 机解压后进入 `swarm-rcu-client/`。也可以直接使用仓库的 `remote-computer-use/`。以下步骤需要 POSIX shell、OpenSSH 客户端和 Node.js 24+，无需安装 npm 依赖或登录模型。示例在 macOS 上验证。

**终端 A**　首次配置时执行下列命令。保留已有文件，目录须为本人所有。

```sh
umask 077
mkdir -p .local
chmod 700 .local
cp -n examples/ssh_config.example .local/ssh_config
cp -n examples/client.env.example .local/client.env
chmod 600 .local/ssh_config .local/client.env
```

用可信编辑器修改 [SSH 模板](examples/ssh_config.example)的本地副本 `.local/ssh_config`，填入已核实的主机名、SSH 用户、SSH 端口和本机已有的密钥路径。保留别名 `swarm-mac` 或换成自己的别名。使用专用且可信的配置。脚本要求 `Host` 行直接列出该别名，不接受额外转发、`Match` 或 `Include`。请勿添加其他命令。加密私钥需提前通过本机 SSH 代理解锁。主机指纹未知或变化时，停止并联系机主核实。

```sh
sh examples/tunnel.sh swarm-mac
```

等待 `RCU_SSH_READY`，并保持终端 A 运行。脚本用 OpenSSH 的 `-N -T -L` 建立前台转发，启用严格主机校验和非交互认证。固定的本地 `echo` 只报告转发端口已绑定。远端服务是否可用还要做下一步检查。参见 [SSH 端口转发](https://man.openbsd.org/ssh.1)和[客户端配置](https://man.openbsd.org/ssh_config.5)。

若本机端口已占用，可用 `RCU_PORT=17821 sh examples/tunnel.sh swarm-mac`，同时修改终端 B 的 `RCU_PORT` 和 Codex 的 URL。Mac 服务换端口时才设置终端 A 的 `RCU_REMOTE_PORT`。如需指定另一份专用 SSH 配置，可设置 `RCU_SSH_CONFIG`。这些设置都在终端 A 生效，脚本不读取 `.local/client.env`。

## 3　调用方先核验身份

**终端 B**　进入同一目录。用可信编辑器填写 [客户端模板](examples/client.env.example)的本地副本 `.local/client.env`。填入机主提供的 `RCU_ENV_ID`。优先通过凭据管理器给进程注入 `RCU_TOKEN`，也可在同一私有文件中填写。已有进程环境变量优先，切换机器前检查是否遗留旧配置。

```sh
node --env-file=.local/client.env examples/preflight.mjs
```

预检只发送一次 `POST /v1/identify`，不获取租约、不取图也不执行输入。核对结果与约定一致后再继续。默认演示应返回以下信息。

```json
{"status":"ready","backend":"demo","input_policy":"demo_auto","max_actions":1,"ttl_ms":180000}
```

仅在自己的 SSH 进程保持运行、主机身份和目标端口均已确认时提供令牌。预检属于接入检查。正式 CLI 在每次任务开始时仍需核对 `identify`，按预登记目标申请租约。若端口对应的进程无法确认，立即停止。

## 4　隔离计数器验收

在终端 B 中先运行三轮自动测试，预期 `passed` 为 3，每轮计数均为 1。随后启动首轮观察。

```sh
node --env-file=.local/client.env examples/smoke.mjs
node --env-file=.local/client.env examples/two-turn.mjs observe
```

首轮应输出 `observed`、随机标识 `challenge` 和读数 0。可在租期内关闭终端 A 的通道并重新建立，保持 Mac 服务不变。重连后重新预检，运行 `status` 确认标识和读数。等用户给出第二轮指令后，才在终端 B 执行下方命令。

```sh
node --env-file=.local/client.env examples/two-turn.mjs click
```

成功应有 `verified`、相同的 `challenge`、`count` 为 1 和应用回执 `receipt`。原租约随后释放。对接方记录两端版本、是否经第二台物理机、预检结果、三轮计数、首末读数、重连情况及脱敏回执。不要回传配置文件、私钥、原始截图或租约编号。

| 遇到的情况 | 处理 |
| --- | --- |
| 主机身份校验失败或 SSH 提示权限不足 | 停止并核对主机公钥、用户、密钥、SSH 代理和转发权限。保持严格校验 |
| `unreachable` | 核实终端 A 仍在运行，电脑端已启动，两个端口与转发目的地正确 |
| `unauthorized` 或 `invalid_configuration` | 通过可信渠道核对令牌和本地配置，不打印凭据 |
| `wrong_environment`、`wrong_target`、`wrong_policy`、`unexpected_response` | 停止并请机主核实环境、目标和服务版本。不要自动采纳返回值 |
| 点击响应丢失 | 重连并预检，用 `node --env-file=.local/client.env examples/two-turn.mjs status` 查回执。结果不明时停止，禁止盲目补发 |
| 放弃演示或租约到期 | 用 `node --env-file=.local/client.env examples/two-turn.mjs cancel` 清理。已执行的操作无法撤销 |

## 5　接入 CLI 与真实窗口

- HTTP 客户端使用 `http://127.0.0.1:7821/v1/<操作名>`，MCP 使用 `http://127.0.0.1:7821/mcp`。两者按[接口约定](CONTRACT.md)共用租约。对话端分两轮保留自己的会话、任务和租约绑定，首轮传入 `observe_first: true`。第二轮先接续再重新取图。
- 使用 Codex 时，仅把 [codex.toml](examples/codex.toml) 的服务器块合入已有配置，保留原有设置。由凭据工具为启动的 Codex 进程提供 `RCU_TOKEN`。Node 的 `--env-file` 只对本次 Node 命令生效。为 CLI 进程在 `NO_PROXY`、`no_proxy` 两个变量中追加 `127.0.0.1,localhost,::1`，保留已有例外。
- 切到真实窗口前，机主按[电脑端说明](https://github.com/Stark1225/SWARM_DESIGN/blob/v0.8.0/remote-computer-use/README.md)指定单一测试窗口并告知完整的 `Bundle ID:PID:窗口编号`。调用方更新 `RCU_TARGET`，把 `RCU_INPUT_POLICY` 改为 `read_only`，重新预检。只有机主启用逐次确认且双方明确同意时才使用 `confirm_each`。真实窗口不要运行计数器示例。只读同样会传输窗口图像。
- 收尾先释放租约，再按 **Ctrl+C** 关闭终端 A，机主按 **Ctrl+C** 停止电脑端。转发中断不自动释放租约，等待批准中的请求在服务感知断开时取消。已送达系统的操作须查证实际结果。停止共享后按需轮换专用令牌。
