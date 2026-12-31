# SWARM 单文档任务

入口 5 用一份隔离样本验证“对话下发、Mac 执行、结果回传、对话端验收”。每份配对只接受一个 `textedit_sample`。Mac 在本机新建测试文档并固定应用、进程、窗口和文件。对话端只能请求把空白正文写为“SWARM 文档测试”一次。没有自定义文本、文件路径、坐标、点击、按键、命令或上传截图的参数。

[Windows 双击与两轮指令](https://github.com/Stark1225/SWARM_DESIGN/blob/v0.8.0/remote-computer-use/WINDOWS.md) · [任务 OpenAPI](task-openapi.json) · [独立调度端示例](examples/swarm-task.mjs) · [SSH 接入](CONNECT.md)

## 两端职责

| 阶段 | 对话端 | Mac 电脑端 |
| --- | --- | --- |
| 配对 | 校验文件、主机、账户、策略和工具范围 | 机主在入口 5 输入 `Y`，新建私有文档并打开独立的文本编辑实例 |
| 第一轮 | 分配任务和会话标识，调用 `submit`，报告空白并等待用户 | 取得单次租约，观察窗口并独立核对正文为空，不请求输入 |
| 第二轮 | 用户明确同意后用原绑定调用一次 `resume` | 重新取前台画面，核对空白、目标、控件和像素，请机主批准一次。执行前再核对 |
| 回传 | 读取同一次响应中的证据，丢失响应时只查 `status` | 查原始回执，重新观察并回读正文，释放操作权限，在本机核对磁盘内容 |
| 收尾 | 记录结果后调用 `finish`，核对 `closed` | 撤销配对，关闭监听，清理机主的临时配对文件。测试文档留在本机 |

用户是否在下一轮明确同意，由对话端判断。Mac 只接受同一绑定的接续并强制执行本机审批。任务和会话标识用于关联请求，不提供身份认证。真实窗口需要已解锁的 Mac 图形桌面。机主可在配对终端按 Control+C 提前结束。

## 传输与约束

- 两端使用已授权的 SSH 本地转发。主机只监听回环地址。凭据只从本次私下交付的配对文件读取，禁止发到聊天或写进代码、参数、报告。
- 文件名以 `Swarm-Task-` 开头。格式为 `swarm-windows-v3`，模式为 `task`。沿用文件校验码、私网 SSH 目标、主机公钥、随机令牌、端口和过期时间。核对 `kind=textedit_sample`、`target=com.apple.TextEdit:PID:窗口编号`、`input_policy=confirm_each` 和 `max_actions=1`。旧格式继续用于入口 1 至 4。
- 当前配对只暴露下表六项操作。每次 HTTP 请求均为带 Bearer 凭据的 `POST /v1/tasks/<操作>`，使用 JSON 对象。MCP 使用同一凭据和 `/mcp`。HTTP 与 MCP 共用状态，返回结构化字段。没有通用桌面接口或 `rcu_*` 工具。
- 首次先调用 `identify`。要求 `version=1`（字符串）、`backend=macos`、`env_id=task-<配对 session>`，目标、模板与权限应和预先授权的配对完全一致，动作列表只有 `set_text`。不符即停。
- 四项绑定为 `task_id`、`thread_id`、`env_id`、`target`。前两项由对话端给出稳定的非敏感标识。标识以英文字母或数字开头，最多 96 个字符，可含点、下划线、冒号和短横线。不要将原始提示词写入标识。

| 操作 | MCP 工具 | 参数与行为 |
| --- | --- | --- |
| `identify` | `swarm_identify` | 空对象。核对目标和能力，不取图 |
| `submit` | `swarm_submit` | 四项绑定加 `kind=textedit_sample`。首次检查空白，重复请求读取原状态 |
| `resume` | `swarm_resume` | 四项绑定。只有 `awaiting_confirmation` 可进入第二轮。并发、迟到或重复请求不会重复执行 |
| `status` | `swarm_status` | 四项绑定。查询原状态，不延时、不申请新租约 |
| `cancel` | `swarm_cancel` | 四项绑定。取消尚未下发的输入。已经发往应用的写入无法撤销，仍以原结果为准 |
| `finish` | `swarm_finish` | 四项绑定。只允许在终态收取结果后调用。成功返回 `{"status":"closed"}` |

## 判断结果

第一轮应返回 `status=awaiting_confirmation`、`initial=empty`、`receipt=none`。原始租约标识、帧、截图、文件名及文档内容均不返回。第二轮通过必须同时满足以下条件。

| 字段 | 必须值 | 核验内容 |
| --- | --- | --- |
| `status` | `passed` | 同一任务的完整验收已通过 |
| `initial` | `empty` | 指定的新文档初始为空 |
| `receipt` | `applied` | 相同操作和操作前画面的原回执 |
| `body` | `matched` | 新画面及 Mac 辅助功能回读的正文与预期一致 |
| `release` | `released` | 原窗口操作权限已释放 |
| `save` | `saved` | 私有普通文件的 UTF-8 内容逐字节匹配，18 字节，无额外换行 |

`preparing`、`awaiting_confirmation`、`running`、`cancelling`、`saving` 都是进行中状态。`rejected`、`failed`、`cancelled`、`expired`、`unknown`、`unverified` 是未通过的终态。收到 HTTP 200 或 MCP 调用成功只表示取得报告。尤其是 `applied` 后仍可能因正文或磁盘不符得到 `unverified`。

- Mac 配对最多 10 分钟。提交后操作租约最长 3 分钟，受配对剩余时间限制。`expires_at` 是操作截止时间的 Unix 毫秒值。接续不会重置操作次数或延长授权。
- 机主批准后，Mac 先释放操作权限，再等待自动保存，最多 210 秒。若新文档仍在前台，本机显示核对进度。关闭进度窗口不会中断磁盘核对。等待时没有输入权限，调用方可留出 330 秒等待完整响应。配对截止时间始终有效。
- 调用断开时，尚未批准的操作停止，已下发的写入继续核对原结果。断线或超时后只能用原绑定查询，不能补发。遇到 `unknown` 或 `unverified` 请在 Mac 核对原文档。
- 报告只驻留在当前进程，终态最多保留 60 秒，并受配对截止时间限制。`finish`、机主停止、超时或进程退出后不能恢复。Mac 会区分对话端主动确认与超时未确认。若没有取到最终证据，保留“未核实”，不要新建任务重做。
- 参数不符、任务尚未提交、绑定不匹配或过早关闭会被拒绝。HTTP 返回非 2xx 和错误码，MCP 返回调用错误。不要把这些失败当成任务已执行的证明。

## 给上游程序的接入示例

Windows 便携版直接使用对话内工具。以下 Node.js 24 示例适用于已建立可信 SSH 转发、已有配对校验与凭据注入的程序。将当前配对的凭据、预期环境、目标、本地转发端口和本次会话标识分别注入 `RCU_TOKEN`、`RCU_ENV_ID`、`RCU_TARGET`、`RCU_PORT`、`RCU_TASK_ID`、`RCU_THREAD_ID`。各进程使用相同绑定，程序只访问回环地址。示例不建立 SSH，也不读取日常电脑端配置。

第一轮只执行提交。

```sh
node examples/swarm-task.mjs submit
```

收到空白报告且用户另行确认后，只接续一次。

```sh
node examples/swarm-task.mjs resume --confirmed
```

需要恢复时运行 `node examples/swarm-task.mjs status`。用户取消时使用 `cancel`。保留终态结果后使用 `finish`。退出码 0 表示请求已处理，仍须判断状态。退出码 2 表示返回未通过的终态，1 表示请求、配置或报告校验失败。

本版没有跨进程持久化队列、后台批量执行、第二份任务或任意文档编辑。下一步用实体 Windows 验证新配对及两轮中文指令，再决定扩展任务类型。
