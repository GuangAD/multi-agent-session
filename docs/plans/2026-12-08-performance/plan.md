# Soloport 数据层与交互反馈重构 · 最终方案(v3 定稿,2026-12-08)

> 状态:定稿,待实施。已合并全部裁决:SQLite 换型(知情确认)、J-019 信号架构(已落地 commit 7f359bc4)、确认层移除(J-020)、快泵 120ms(已落地)、方案 B 结果回传(本轮新增)。
> 初稿(D′→B→A→C 渐进版)与 v2(SQLite 从零设计)由本文档取代;核心演进:D′ 的「增量缓存一致性」问题在 serve 架构下整体消失,新增 Phase 0 补齐信号架构的双向通道。

## 0. 已裁决与前提

- **数据层**:store.json 舍弃 → SQLite(Node 内置 `node:sqlite`;experimental + 版本门槛 ≥22.5 已知情确认,运行时检测 + `SQLITE_UNAVAILABLE` 兜底)。
- **执行约束(J-019,已源码级定案)**:弹层副本的续体仅入口点驱动,UI 静止即冻结;子进程副作用会发生但流程不推进。弹层只写信号,主副本泵消费执行。
- **信号架构已落地**(commit 7f359bc4):三条信号链 + 120ms 快泵 + 消费分派。缺口:**信号是单向的、发后不管**——弹层关闭后无受理回执、无进行中状态、失败只有一闪而过的 toast(实例:worktree 创建的静默等待)。
- **基线(实测)**:裸 node ~150ms;CLI 调用 180-265ms(税占 70-90%);观测器每 1s 2 个子进程 ≈ 每天 172,800 次;worktree 端到端 3-4.5s。

## 1. 终态架构(双向信号)

```
弹层副本(菜单/输入层/confirm)
 │ 下行:写意图信号 {action, …, reqAt}          【提交后可保持打开,进入「进行中」态】
 │ 上行:render 读结果信号(reqAt 匹配)→ 关闭 / 显示错误  ← 新增(Phase 0)
 ▼
信号快泵(120ms,主副本)
 │ 消费意图信号(跳过 result)→ 主侧任务
 ▼
主副本任务(openNewSession / runWorktreeCreate / adopt / exit…)
 │ 写结果信号 {reqAt, ok, message} + notify(toast)  ← 新增(Phase 0)
 │ 数据读写走管道                                     ← 新增(Phase 2)
 ▼
CLI serve(常驻 node,SQLite WAL)
 │ JSONL 管道;空闲自退;崩溃自愈;一次性进程永久回退   ← 新增(Phase 2)
 ▼
SQLite(soloport-cli.db:projects / sessions)+ settings.json(独立 JSON)
```

设计原则(第一性推导的最终表述,评审标尺):
1. **副本无 await**——渲染是纯读快照,交互是纯写信号 + 受控的「进行中」等待;
2. **单一写者**——store 只被主副本任务经 serve/回退路径改;
3. **幂等消费**——信号带 at/reqAt,重复消费无害;
4. **视图 = f(快照, 库)**——render 纯函数;serve 下「库即真值」,无缓存一致性设计;
5. **事实不归应用**——终端/agent 对话归 herdr 与 agent,应用只登记与启动。

## 2. 实施分期

### Phase 0:结果回传与「创建中」态(约 0.5 天,先行——独立于 SQLite)

- **协议**:`worktreeSignal` 增加 result 形态:提交载荷带 `reqAt`(= 提交时刻 at);主侧任务收尾写 `{action:"result", reqAt, ok, message}`;快泵对 result 跳过执行(仅 UI 消费)。
- **交互**:提交后弹层不关闭,按钮转「创建中…」禁用;render 读结果信号,reqAt 匹配 → 成功关闭弹层(agent 菜单随后弹出)/ 失败弹层内常驻错误、按钮恢复可改可重试。
- **降级**:「创建中…」期间 Esc 强关弹层 → 主侧任务照常完成,toast 兜底(退化为纯 toast 反馈,无害)。
- **复用**:同款 reqAt 机制后续推广到 rename / confirm 等弹层。
- **验收**:提交即时出现「创建中…」;成功弹层关闭且 agent 菜单弹出;失败错误常驻在弹层内;Esc 中途关闭不产生半完成态 UI 歧义(toast 兜底可查)。

### Phase 1:SQLite 数据层(约 1 天)

- schema 对齐现有 JSON 字段:projects / sessions 两表;**settings 不入库,保持独立 JSON 文件**(settings.json 与库同目录,迁移时从 store.json 拆出);WAL + `busy_timeout=2000`;
- 一次性自动迁移:检测 store.json 且库空 → 事务导入 → 原 JSON 改名 `store.json.imported-<ts>` 留档;坏文件走既有损坏留档;
- 文件锁 `.lock` 退役,busy_timeout 承接;`engines` ≥22.5 + `SQLITE_UNAVAILABLE`;
- SOLOPORT_STORE 语义变为 sqlite 路径;安装器卸载段落同步。
- **验收**:迁移 fixture 回放(正常/损坏/部分写);`:memory:` 单测;导入对拍逐字段;命令封套零变化(mod 零改动)。

### Phase 2:CLI serve + mod 管道(约 1 天)

- serve:命名管道 JSONL(`{id, method, args}` → `{id, ok, data|error}`);按需拉起(spawn detached)、空闲 5 分钟自退、版本握手、崩溃自愈;一次性进程永久回退;
- mod `callCli` 三层:管道 → 重拉 → 一次性回退;出参封套不变,mod 零改动。
- **验收**:协议单测;杀进程自愈;双客户端并发;回退路径注入测试;bench 前后对比。

### Phase 3:观测器与泵切换(约 1 天)

- pump 每轮的 `session list` / `project list` 子进程删除 → serve 查询(<5ms);
- 动作经 serve 写;Phase 0 的 result 写也走 serve;
- 只读降级路径保留(serve 与回退皆不可用时)。
- **验收**:五类动作冒烟;diff 决策回归;10 分钟进程计数(1200 → 0);H1-H3 回归。

### Phase 4:复合命令与收尾(约 0.5 天)

- `worktree overview --project`(open 链 3 查 → 1);
- `session create --terminal`(claim/label 归入 CLI);
- bench 固化与全量前后对比。

### Phase 5:上游 feature(外部,不阻塞)

- mod `run` 回执 / `terminal.open` promise 版 → 落地后删除 awaitTab/uniqueName 反查机制(~100 行);
- 一并提请:shared 变更订阅 API(若开放,信号消费从轮询升级为事件,延迟归零)。

## 3. 收益汇总

| 维度 | 现状 | 终态 | 倍数 |
|---|---|---|---|
| 进程创建量 | ~172,800 次/天 | 常驻 1 个 + 兜底 | **>100 倍** |
| 单次数据调用 | 180-265ms | 5-20ms | 10-20 倍 |
| 观测器每轮数据成本 | ~400ms 子进程 | <5ms 查询 | ~100 倍 |
| worktree 端到端 | 3-4.5s | 0.6-1.2s(git ~300ms 地板) | 4-6 倍 |
| **操作反馈** | **静默 0.5-1s,失败一闪而过** | **即时「创建中」+ 结果常驻/可重试** | 质变 |

诚实结论:进程创建量与观测器成本超 100 倍;端到端含 git 写受地板约束 4-6 倍;**反馈缺失的消除是质变,与倍数无关**。

## 4. 风险(定稿)

1. `node:sqlite` experimental:store 层单模块收敛 + 版本门槛 + 检测,风险知情可控;
2. serve 生命周期:自愈/握手/自退设计已含,验收含杀进程与并发注入测试;
3. 迁移留档:原 JSON 不删,可人工回退;
4. Phase 0 的「创建中」等待期:用户 Esc 强关属安全降级(toast 兜底),不产生半完成态 UI 歧义。

## 5. 总量与顺序

Phase 0(0.5 天)→ Phase 1(1 天)→ Phase 2(1 天)→ Phase 3(1 天)→ Phase 4(0.5 天);Phase 5 外部并行。总量约 4 天;每期独立 commit、独立回退;mod 接口(出参封套)全程不变,UI 层在 Phase 0 后不再改动。
