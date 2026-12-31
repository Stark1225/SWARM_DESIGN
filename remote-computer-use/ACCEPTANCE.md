# SWARM_DESIGN · 自动验收包 v0.7.1

**Windows 10/11 x64**　请使用[便携 CLI 包和 Mac 配对入口](https://github.com/Stark1225/SWARM_DESIGN/blob/v0.7.1/remote-computer-use/WINDOWS.md)。下面的命令面向 POSIX 调用端。

**给 CLI 端同事**　这次只操作机主专门启动的隔离计数器。脚本连续跑三轮，每轮主动重连 SSH，先由 HTTP 读取 0，再由 MCP 接续并单击一次。最终由机主核对双方各自生成的报告。

准备 Node.js 24+、POSIX shell 和 OpenSSH 客户端。脚本已在 macOS 验证。无需安装 npm 依赖、Codex 或模型密钥。先取得到目标 Mac 的授权 SSH 通道，预先通过可信渠道核实主机公钥并登记到 known_hosts。仅凭此 ZIP 无法连接任何电脑。

## 调用方操作

**1　一次性准备。** 解压进入 `swarm-rcu-accept/`。如果使用完整 CLI 包或 Git 仓库，进入含 `examples/` 的那一级目录。请在自己的私有目录操作。

```sh
node examples/accept.mjs --init
```

用可信编辑器打开 `.local/ssh_config`。按 [SSH 模板](examples/ssh_config.example)填入已有的主机名、SSH 用户、SSH 端口和本机密钥路径。默认别名为 `swarm-mac`。如需解锁私钥，先通过本机 SSH 代理完成。重复初始化会保留已有文件。配置只放直接声明的别名，不含其他转发、`Match` 或 `Include`。请勿放入密码或私钥正文。

**2　接收临时配对文件。** 待双方准备好后，由机主启动下方的验收服务。通过已批准的私密渠道接收本次 `*.pair.json`，存为 `.local/accept.json`。该文件含短期访问令牌，默认十分钟内有效。只允许本人读取。不要发到聊天、工单、仓库或普通邮件中。

```sh
chmod 600 .local/accept.json
```

**3　运行一条命令。** 该命令明确授权三轮隔离单击。脚本自行建立和关闭 SSH 转发，不需要另开隧道。

```sh
node examples/accept.mjs --ssh swarm-mac
```

成功时退出码为 0，输出示例如下。

```json
{"status":"passed","passed":3,"report":".local/acceptance/<本次编号>.caller.json"}
```

**只回传命令输出中 `report` 指向的 `*.caller.json` 文件给机主。** 不要发送整份 `.local/`、SSH 配置或配对文件。结束后移除调用方保存的临时配对副本。报告中保留随机验收编号、读数、演示标识、应用回执以及重连和恢复次数，不包含访问凭据、真实机器地址、租约或截图。

## 机主操作

在[本版电脑端源码](https://github.com/Stark1225/SWARM_DESIGN/tree/v0.7.1/remote-computer-use)的 `remote-computer-use/` 目录执行。需要已登录图形桌面的 Mac、Swift 6、Node.js 24+ 和 npm。首次安装运行 `npm ci --ignore-scripts`。若已有服务使用 7821，先结束它或选择另一获准的转发目标端口。

```sh
npm run accept:host
```

终端输出 `ready`、端口、到期时间和 `pair` 文件位置。保持终端运行，只将本次的 `*.pair.json` 私密交给已授权的调用方。不要交出日常服务的 `.local/host.env`。临时服务不读取日常令牌，不提供真实窗口、文本写入或任意坐标操作。默认服务端口 `7821`，仅监听 `127.0.0.1`。使用 `npm run accept:host -- --port 17822 --ttl 300` 可指定另一端口及五分钟总时限。总时限最长 600 秒，每轮租约最长 180 秒。

三轮完成、主动取消或超时后，服务退出并删除机主侧临时配对文件。按 **Ctrl+C** 可在 Mac 上中止。若调用端意外退出且远端未收到释放请求，机主可直接停止服务，或等待到期。

收到 `*.caller.json` 后，复制本次机主终端输出的 `verify` 命令，在同一个电脑端目录执行。命令已经填好本次验收编号，只把最后的路径换成实际收到的报告路径。程序按机主指定的编号查找 `.local/acceptance/` 中的 `*.host.json`，逐轮对比，顺序也须一致。命令格式如下。

```sh
npm run accept:verify -- <机主终端给出的本次编号> ./received.caller.json
```

看到 `"status":"matched"` 和 `"rounds":3` 才算双方结果一致。报告比对不提供数字签名或机器位置证明。两端是否在不同物理机上，须由双方另外登记。此流程不验证自然语言模型、调度器或真实窗口控制。

## 出现错误时

| 输出 | 处理 |
| --- | --- |
| `private_directory`、`private_pair_required` | 核对工作目录、文件归属和权限。本人拥有的私有目录用 700，配对文件用 600。不要使用符号链接 |
| `invalid_pair`、`pair_expired` | 检查是否收到本轮完整文件，核对两端时钟。到期后由机主重新启动 |
| `ssh_configuration`、`ssh_authentication`、`ssh_host_key`、`ssh_failed` | 与机主核对别名、密钥、主机公钥及转发许可。不要关闭主机校验 |
| `port_in_use`、`local_port_in_use` | 前者由机主另选获准的目标端口，后者由调用方改用 `RCU_PORT=17823 node examples/accept.mjs --ssh swarm-mac`。调用方本地端口默认 17821 |
| `wrong_environment`、`wrong_target`、`wrong_policy`、`unauthorized` | 停止。检查是否连到本次专用验收实例，禁止自动切换到日常服务 |
| `connection_lost`、`outcome_unknown`、`receipt_mismatch` | 丢失点击或回执响应时，脚本最多额外重连一次，只查原操作。若仍失败，以机主记录为准，不补点。先终止旧实例，再开始新的独立验收 |
| `expected_session_required`、`invalid_caller_report`、`missing_or_invalid_host_report`、`evidence_mismatch` | 使用机主本次输出的核验命令，检查双方是否都完成三轮、报告是否为同一次运行，保留原文件排查 |

失败时退出码非零。配对配置通过后发生的错误会写入报告的 `stage` 和 `error`。更完整的接入方式见[跨机接入指南](https://github.com/Stark1225/SWARM_DESIGN/blob/v0.7.1/remote-computer-use/CONNECT.md)。
