# 数据层与性能重构 · 实施交接(HANDOVER)

> 2026-12-08 | 目标读者:在新会话中接手实施本重构的 agent/开发者。本文件自包含:不依赖任何会话记忆,所有背景、机制、步骤、验证方法都在此文件与它引用的三个文件里。
>
> 配套文件(同目录):`plan.md`(最终方案 v3 定稿)、`schema.sql`(SQLite DDL 设计稿)。这两个文件**尚未 commit**,接手后建议先随 Phase 0 一起入库。

## 0. 一眼看懂的现状

| 项 | 状态 |
|---|---|
| 信号泵架构(J-019) | **已落地并提交**(commit `7f359bc4`,分支 `feat/herdr-migration`):三条信号链 + 120ms 快泵 + 主副本消费,探针已全部拆除 |
| 数据层 | **未改造**:store.json 全量 JSON + 文件锁 `.lock`;观测器每 1s 起 2 个 node 子进程(session list + project list) |
| 本方案 | **未实施**:Phase 0(结果回传)→ Phase 1(SQLite)→ Phase 2(serve)→ Phase 3(观测器切换)→ Phase 4(复合命令)→ Phase 5(上游,外部) |
| 用户已裁决 | store.json 舍弃换 SQLite;**settings 不入库,保持独立 JSON 文件**;确认层移除(J-020);`node:sqlite` experimental 与版本门槛 ≥22.5 已知情确认 |
| 安装目录 | `%LOCALAPPDATA%\Programs\Soloport`(mods 与 cli/dist 需与仓库同步后才对运行实例生效;**运行实例不热加载,改完必须重启 Soloport**) |

## 1. 背景与动机(为什么重构)

### 实测基线(2026-12-08,本机)

- 裸 node 启动 ~150ms;CLI 每次调用 180-265ms(**进程税占 70-90%**,部分命令内部还再起 git 子进程);
- 观测器泵每 1s 起 2 个 node 子进程 ≈ **每天 172,800 次进程创建**;
- worktree 端到端 3-4.5s(其中税 ~2.5-3.5s,git 真工作 ~300ms)。

### 第一性结论

延迟与资源的主体是「为 40ms 业务逻辑反复支付的进程创建税」,不是业务逻辑本身。解法:**数据层 SQLite(消灭全量 JSON 读写)+ CLI 常驻 serve(消灭每次进程税)+ 观测器走 serve 查询(消灭每秒子进程)**。进程创建量维度 >100 倍;含 git 写的端到端交互 4-6 倍封顶(git ~300ms 是真工作地板)。

## 2. 关键机制与源码出处(新会话必读,防止重踩)

### J-019:弹层副本里不能执行(已定案,详见 DECISIONS.md J-019)

- **机制**(gpui-kit scheduler,源码 `.reference/herdr-app-0.1.17/vendor/gpui-kit/crates/shell/src/engine/quickjs/scheduler.rs` 头注):QuickJS 的 promise 续体只在「脚本入口点」(click/change/timer/load/渲染帧尾)被 drain。**弹层副本的 UI 一静止,`await` 之后的流程即冻结**;子进程副作用会真实发生(线程是进程级的),但 JS 流程停在队列里——**半完成态**的根源(实例:`.worktree/test2`:目录建了、记录没建)。
- **推论**:弹层副本只写信号(`setShared`,宿主同步函数,立即生效),一切 exec 由主副本执行(主副本有观测器 timer = 永续入口点)。
- **herdr 原生 API 出处**(`.reference/herdr-app-0.1.17/src/mods.rs`):`shared`/`setShared`(:484-493,thread_local 快照 + shared.json 后台写线程 + Request::Refresh 广播重渲染)、`exec`(:1039,async_function → `exec_future`:独立线程跑 `run_blocking`(std::process::Command + EXEC_LIMIT 超时)→ async_channel 回传)、`hc`(exec 的特例)。
- **宿主通知 mod 的方式**:数据变化 → `mods::publish_terminals/panes/…` 更新快照(REVISIONS 逐键)→ `refresh_mods_matching(snapshot_changed)` 只重渲染相关副本 → 副本 `render()` 里读快照拿最新值。「宿主推渲染入口,mod 拉数据」;`setShared` 走 `Request::Refresh` → 全副本重渲染(`|_| true`)。
- **诊断通道**(历史,勿复用):shared 键 `wtprobe` 曾作落盘探针(M/F/C 前缀),已完成使命;若需再诊断,同模式可重建(副本 setShared 落盘,命令行读 `%LOCALAPPDATA%\Programs\Soloport\home\shared.json`)。

### 信号泵现状(已落地代码的位置)

- `home/mods/projects/main.js`:快泵注册(init 里 `cx.timer.every(SIGNAL_PUMP_MS, …)`)、`consumeSignals` / `consumeWorktreeSignal` / `consumeSessionStartSignal` / `consumeNewSession`(T17)、观测器 `pump`(1000ms,内含每轮 session list + project list 子进程——**Phase 3 要替换的对象**)。
- `home/mods/projects/new-session.js`:`startFromMenu` / `startEmptyFromMenu`(写 sessionStartSignal)、`openNewSession(p, cx)`(worktree 上下文已扩展:folder=工作副本、registerShellSession 带 --worktree/--branch/--base)、`openAgentMenu`/`createAgentMenu`(worktree 参数)。
- `home/mods/projects/worktree-dialog.js`:分支下拉(Popup,主侧预取下传)、`submit`(写 create 信号,弹层即关——**Phase 0 要改成「创建中」态**)、`runWorktreeCreate(payload, cx)`(建目录/分支 → openAgentMenu)。
- `home/mods/projects/confirm-dialogs.js`:`startWorktreeFlow`(export,is-root 复核 + 预取 + openWorktreeDialog)、确认层已删(J-020)。
- `home/mods/projects/menus.js`:菜单项写 open 信号。
- `home/mods/projects/space-resolve.js`:`LOOKUP_TIMEOUT_MS = 4000`(原 1500,test2 实测偶发不足;门 3 统一修订契约值)。

### 数据层现状(Phase 1 的改造对象)

- `cli/src/store/load.ts`:Store 形状与 normalize(`version:1`、projects、sessions、settings;可选字段语义 = 缺省不落盘)。
- `cli/src/store/lock.ts`:文件锁(Phase 1 退役)。
- `cli/src/store/paths.ts`:SOLOPORT_STORE 默认 `%APPDATA%\soloport-cli\store.json`(→ 改 `store.sqlite`)。
- 列表顺序:`session list` 按 `byCreatedDesc`(createdAt 倒序);`createdAt` 为 ISO 字符串。
- mod 视图消费的字段(单测/对拍要覆盖):activityAt、externalSessionId、externalTitle、lastOpenedAt、titleNamed(视图改名保护与排序)、terminalId、worktree 三项、state、agentId、projectId。

## 3. 分步实施(每步独立 commit、独立回退)

### Phase 0:结果回传与「创建中」态(约 0.5 天)——建议先做

- **协议**:`worktreeSignal` 载荷加 `reqAt`(= 提交时 at);主侧 `runWorktreeCreate` 收尾(成功/失败)写 `{action:"result", reqAt, ok, message}`;`consumeWorktreeSignal` 对 `action:"result"` **跳过执行**(结果信号只给 UI 读)。
- **交互**:worktree-dialog `submit` 校验通过后**不关闭弹层**,`state.busy=true`(按钮「创建中…」禁用);render 里读结果信号(`shared(WORKTREE_SIGNAL_KEY)`,reqAt 匹配自己提交的)→ 成功:延迟短展示后 `closeSelf`(agent 菜单由 runWorktreeCreate 已弹);失败:`state.error = message`、`state.busy=false`(可改可重试)。
- **降级**:等待期 Esc 强关弹层 → 主侧任务照常完成,notify toast 兜底。
- **验收**:提交即时「创建中…」;成功 → 弹层关 + agent 菜单弹出;失败(可用不存在的 base 分支构造)→ 错误常驻弹层;Esc 中途关 → toast 兜底、无 UI 歧义。
- 改动文件:`worktree-dialog.js`(submit/render/常量)、`main.js`(consumeWorktreeSignal 跳过 result)、`runWorktreeCreate` 收尾写结果信号。

### Phase 1:SQLite 数据层(约 1 天)

- **DDL 以 `schema.sql` 为准**(projects / sessions 两表 + 五索引 + user_version=1;settings 不入库——用户裁决,走独立 `settings.json`,迁移时从 store.json 拆出)。
- **node:sqlite 要点**(本机 Node 24.14 已实测):`DatabaseSync` 同步 API;WAL(`PRAGMA journal_mode=WAL`)、`busy_timeout=2000`、`foreign_keys=ON` 每连接设置;实验特性——store 层收敛在单模块,适配面可控。
- **访问层重写**(`cli/src/store/`):load/save → sqlite 等价物;**行 ↔ JSON 对象互转必须复刻 normalize 的可选字段语义**(NULL = 缺省不出字段;worktree 三项全非 NULL 才组对象;title_named 0/1 输出、NULL 省略)。
- **迁移**:启动检测 store.json 且库空 → 事务导入 → 原 JSON 改名 `store.json.imported-<ts>`;settings 拆出写 settings.json;坏 JSON 走既有 quarantine。
- **门槛**:`engines` ≥22.5;运行时检测 `node:sqlite` 不可用 → `SQLITE_UNAVAILABLE`(中文提示,同 NODE_TOO_OLD 模式)。
- **验收**:迁移 fixture 回放(正常/损坏/部分写/已有 imported 留档);`:memory:` 单测;导入对拍(逐字段 + list 顺序 byCreatedDesc);命令封套零变化。

### Phase 2:CLI serve + mod 管道(约 1 天)

- serve:命名管道(与 store 同目录,如 `serve.sock`),JSONL 帧 `{id, method, args}` → `{id, ok, data|error}`;按需拉起(spawn detached)、空闲 5 分钟自退、版本握手不匹配拒服并退;
- mod `cli.js` 三层:管道 → 重拉 serve → 一次性进程(路径永久保留);
- **验收**:协议单测、杀进程自愈、双客户端并发、回退注入、bench(基线见 §1)。

### Phase 3:观测器与泵切换(约 1 天)

- `main.js` pump 每轮的 session list / project list 子进程删除 → serve 查询(records/projects,<5ms);
- 各动作与 Phase 0 的写全部走 serve;
- 只读降级保留;`PRAGMA data_version` 可选做外部直改检测。
- **验收**:五类动作冒烟;diff 回归(纯函数不动);10 分钟进程计数(1200 → 0);H1-H3 状态识别回归。

### Phase 4:复合命令与收尾(约 0.5 天)

- `worktree overview --project`(一次返回 project+isRoot+worktrees+branches);`session create --terminal`(claim+label 归入 CLI);
- bench 固化与全量前后对比;更新 CONTEXT.md「独立 CLI」词条(常驻服务 + 一次性回退——**A 阶段词条修订的用户裁决已隐含,落地时补登记**)。

### Phase 5:上游 feature(外部,不阻塞)

- 向 herdr 提:mod `run` 回执 / `terminal.open` promise 版(落地删 awaitTab ~100 行);shared 变更订阅(信号消费轮询→事件)。
- 佐证材料:控制通道有回执(实测 `herdr-app do tab.new` 返回 terminal 地址);副本续体入口点驱动源码出处(§2)。

## 4. 统一验证方法

1. **bench**:临时脚本(会话内已有原型:`t()` 函数,python 计时包装),对 `project list` / `worktree branches` / `is-root` / serve 管道往返各测 5 次取中位数;Phase 2 后新增管道往返测量。基线:§1 实测表。
2. **回归**:CLI 102 测试(全绿基线);`herdr-app check` 仓库版 + 安装版双跑;H1-H3 状态识别冒烟。
3. **端到端**:真机三流程(普通新建选 agent / worktree 建会话选 agent / 空终端)+ Phase 0 的失败路径(不存在 base 分支)。
4. **资源计量**:10 分钟进程创建计数(Phase 3 验收 1200 → 0)。

## 5. 风险与注意

- `node:sqlite` experimental(API 可能随版本变):store 层单模块收敛;分发场景 node 版本本机固定,风险可控但需知情;
- serve 是新增常驻组件:自愈/握手/自退验收不可省;
- 迁移留档不删原 JSON,可人工回退;
- **同步纪律**:每次改 mod 文件后必须 cp 到安装目录并跑 `herdr-app check` 双份(仓库版 + 安装版),运行实例不热加载——**验收一律重启 Soloport**;
- commit 规范:中文 + feat/fix/refactor 前缀,每 Phase 一 commit;先 commit 本目录三文件(HANDOVER/plan/schema)作为起点。
