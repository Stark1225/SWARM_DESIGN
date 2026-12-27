# SWARM_DESIGN

面向软件工程的任务调度项目。对话端负责理解任务与编排，电脑端负责在指定环境中观察、执行和回传结果。

本仓库当前实现 [Remote Computer Use 电脑端](remote-computer-use/README.md)。双方通过[调用约定](remote-computer-use/CONTRACT.md)联调。电脑端不持有模型凭据，不负责模型选择或会话推理。
