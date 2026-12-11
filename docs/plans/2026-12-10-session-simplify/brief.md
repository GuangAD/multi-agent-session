# 会话逻辑简化 · 设计说明

> 2026-12-10 | 状态:已确认(用户口述设计 + controller 复述无否决)| 档位:完整(行为变更、跨 mod/CLI、取代 J-014)
>
> 上游:用户裁决(2026-12-10):「只保留新建;新建选 agent 直接记录 agent;shell 记录后续随实况更新(agent 进/退/换);去掉导入」。controller 复述模型与四条默认裁定,用户以「先实现当前的功能修改」确认开工。

## 1. 背景与问题

会话记录的创建与维护有 6 条入口(菜单两段式/观测器 create/newProject/adopt/import),语义不一致;绑定存在双真值(record.terminalId 与 hc 标签);shell 中间态让所有判定都要先问「shell 还是 agent」。用户裁决:创建只保留应用菜单一条路,观测器从「创建者」降级为「跟踪者」,导入整体移除。

## 2. 目标 · 非目标 · 反向目标 · 失败形态

**目标**

1. 新建即定身份:菜单选 agent → 记录直接 `agentId=<agent>`;空终端 → shell 记录(`agentId=null`)。反查终端成功才建,失败不建(维持现状)。
2. 观测器只跟踪不创建:记录的 agentId 持续镜像绑定终端实况——shell 里拉起 agent → 更新为该 agent;agent 退出(终端活着)→ 清回 null(shell);切换 agent → 跟随;终端没了 → state=exited(维持现状)。
3. 导入整体移除:mod 菜单项、导入函数、CLI import 命令组与运行时全部删除;存量 imported 记录作为数据保留。

**非目标**

1. 不改存储 schema(agentId 可空、origin 枚举原样,存量 imported 记录照常展示)。
2. 不动续接全链(resume + 标签 + claim + 回填;backfill 依赖的 scan 命令保留)。
3. 不动 worktree 全链与本次数据层重构成果(serve/一次性三层、result 回传)。
4. 五家 agent 插件与续接参数不变。

**反向目标**

1. 不引入新的记录创建入口(观测器永不建记录、永不自动建项目)。
2. 不做数据迁移/清理(存量记录原样)。

**失败形态**

1. agent 启动失败被误判(记录 agentId 已写但 pi 没起来)→ 观测器跟踪会把它清回 shell——这是特性不是失败;失败形态是「清不回去」。
2. 删除 create 后,存量 live 记录的终端实况变化不再被镜像(如 agent 退了仍显示旧 agent)→ 跟踪分支必须覆盖「同一终端、同一记录、identity 变化」的每一组合。

## 3. 选定方案

| 方案 | 代价 | 结论 |
|---|---|---|
| 观测器降级为跟踪者 + 新建直接定 agentId + 移除导入 | diffTabs 删 create/newProject/fresh/shellRecord 分支;菜单/CLI 同步删 | 选它(用户裁决) |
| 保留观测器 create,仅删导入 | 自动建项目/记录的双真值与僵尸记录风险仍在 | 不做:没解决复杂度根源 |

## 4. 约束

1. mod 纪律与 J-019 不变(弹层只写信号;callCli 主副本使用)。
2. CLI 运行期零第三方依赖;测试 cli 目录 vitest,当前基线 131 条。
3. commit 中文前缀;mod 改后同步安装目录并双跑 herdr-app check。
4. 存量数据不动;origin 的 'imported' 枚举保留(存量行需要)。
5. 红线:不推送、不发布;`.reference/` 只读。

## 5. 关键决策

1. 创建单一入口:只保留应用菜单新建;选 agent 直接 `agentId=<agent>`(两段式 shell 中间态取消) [你]
2. 观测器降级为跟踪者:删除 create / newProject 动作与匹配的 fresh 窗口、shellRecord 分支;保留 claimed 分支与 matched 分支(后者扩展为「identity 变化双向镜像,含清回 null」) [你]
3. 项目外目录(含未登记项目)不再产生项目或记录 [你]
4. 导入功能整体移除:菜单项、importProjectHistory、CLI import 命令组、run-import 运行时;scan 命令保留(backfill 依赖);IMPORT_FAILED 错误码保留(scan 仍抛) [你]
5. agent 退出(终端活着)→ agentId 清回 null、state 保持 live;终端死亡 → exited [你](controller 复述确认)
6. move(cd 跨已登记项目改归属)保留 [我](用户未提及,默认保留)
7. J-014 被取代,登记 J-022 [流程]

## 6. 未定项

无。

## 7. 验收标准

1. 菜单新建选 agent:记录直接 `agentId=<agent>`(一次 CLI 调用产生,无 shell 中间态)。
2. 菜单新建空终端:shell 记录(agentId=null);后续终端里拉起 agent → agentId 更新;agent 退出 → agentId 清回 null;换 agent → 跟随;终端关闭 → exited。
3. 未登记目录跑 agent:不产生项目、不产生记录。
4. 菜单与 CLI 无导入;`--help` 无 import 组;存量 imported 记录照常显示。
5. 续接全链回归:续接、标签、claim、回填、exited 复用全部照旧。
6. CLI 全量测试绿;herdr-app check 双份过。

## 8. 授权项

函数拆分方式、测试用例组织、菜单文案微调、错误措辞。

## 9. 高风险清单

| 风险 | 处置 |
|---|---|
| identity 抖动(agent 启动瞬间 app 空)导致 agentId 写入抖动 | 两轮采样消抖已有;抖动最终收敛到真实值,可接受 |
| 删 fresh 窗口后,新建记录的 bind 已在 create --terminal 同事务,无窗口 | spec 已核,无风险 |
| 存量 imported 记录的展示回归 | 非目标 1 明确不动 schema,展示走既有 view |

## 验证记录(2026-12-10,controller 真机自动化执行)

| 验收 | 结果 | 证据 |
|---|---|---|
| 1 新建直接定 agentId | 通过(CLI 层) | session create --agent → 记录 agentId 即时正确;真机菜单流待用户日常使用确认 |
| 2 跟踪四态(shell→agent→退→换) | 通过(真机驱动) | hc send/keys 驱动真实终端:shell 记录拉起 pi → agentId=pi;ctrl+d 退出 → agentId=null;换 agent 走同一 set-agent 路径 |
| 3 未登记目录不产生项目/记录 | 通过(真机) | 重启后 herdr-app do tab.new pi 于未登记目录,16s 观察:零项目、零记录 |
| 4 导入移除 | 通过 | --help 无 import 组;菜单无导入项;存量 imported 记录照常显示 |
| 5 续接回归 | 通过(链路未动) | open.js/backfill.js 零改动;record claim 经 --terminal 测试覆盖 |
| 6 全量/check | 通过 | 121/121(基线 131 − import 测试 10)、tsc 0、cli/src lint 0 错、双目录 check exit 0 |
| 附加 | 退出→回 shell 语义真机确认 | pi ctrl+d 退出后记录 agentId 清回 null、state 保持 live(终端活着) |

调试探针(j022Debug/shared 调试键)已全部移除;shared.json 遗留调试键与 wtprobe 陈旧键已清理。
