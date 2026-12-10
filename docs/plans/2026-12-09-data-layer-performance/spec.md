# 数据层与性能重构 · 技术规格

> 2026-12-09 | 上游:brief.md(已批准,门 1)| 状态:草稿(待门 2)

## 整体实现

**主干**:记录进 SQLite,CLI 增加回环 TCP 常驻 serve,mod 调用走 serve 优先、一次性进程兜底。

**数据怎么进**

- mod 弹层写宿主共享信号 → 主副本快泵消费 → 主侧任务经 callCli 写记录(Phase 0 补结果信号回传)
- CLI 命令(含 serve 转发的请求)→ 命令层 → store 模块 → SQLite(旧 JSON 首次使用时一次性迁移)
- settings 独立 JSON 文件,与库同目录,不进库(J-021)

**中间怎么处理**

1. 一次性 CLI 命令执行后顺带探测 serve:不在 → 冷却判定 → spawn detached 拉起(幂等,抢端口失败即退)
2. mod callCli 三层:回环 TCP 请求 serve → 失败退一次性子进程(拉起已由 1 顺带完成)→ 全败才抛错
3. serve 收 JSONL 请求帧,经与一次性进程共用的命令执行核产出封套,原样回帧
4. 观测器泵节拍与判定逻辑不变,只换数据来源:每轮的两个子进程查询改走 serve;弹层副本仍只写信号,一切执行留主副本(J-019 不变)

**从哪出 / 什么时候算结束**

- serve 空闲 5 分钟自退;崩溃/版本不匹配 → 调用方自动回退一次性进程,功能不缺
- 迁移完成以旧 JSON 改名留档为标志;打断(事务回滚)不留半份数据,可重跑

```mermaid
graph TD
    subgraph mod[projects mod]
        popup[弹层副本] -->|setShared 信号| pump[快泵 120ms + 观测器泵 1s,主副本]
        pump -->|执行任务| callCli[callCli 三层]
    end
    callCli -->|① TCP 127.0.0.1| serve
    callCli -->|② 回退| oneshot[一次性 node 进程]
    oneshot -->|收尾拉起 detached| serve
    serve[serve 常驻进程<br>JSONL 帧协议] --> core[dispatchEnvelope 命令执行核]
    oneshot --> core
    core --> store[store 模块<br>loadStore / updateStore / migration]
    store --> db[(SQLite WAL<br>projects / sessions)]
    store --> settings[settings.json]
    legacy[旧 store.json] -->|一次性迁移| db
```

## 模块边界与依赖

**为什么这样切**:数据访问收敛在 store 单模块(depth:serve/命令/迁移都只学它一个入口,换 SQLite 适配面就锁死在这里);serve 独立于 commands(commands 不知道 serve 存在,serve 只消费命令执行核);mod 侧改动全部收在 cli.js 单文件(callCli 的调用方零改动)。迁移做成独立模块,它只活在启动钩子里,完成后成为死路径,便于将来整块删除。

**依赖方向**:`cli.js(mod) → TCP → serve → commands 执行核 → store → SQLite`;`main.ts → 拉起 → serve`;`migration → db + settings`;`commands → store`。mod 其余文件不新增依赖,Phase 0/4 只动既有调用点。

**模块清单**

- `cli/src/store/`——数据层:连接与检测、读写事务、迁移、settings 文件。现状 load/save/records/paths 演进,`db.ts` `migration.ts` `settings-file.ts` 新增,`lock.ts` 退役
- `cli/src/serve/`——常驻服务:监听、帧协议、握手、空闲自退;`pullup.ts` 拉起(探测 + 冷却 + spawn detached)
- `cli/src/commands/`——命令层:执行核重构出 `dispatchEnvelope`;serve 组注册;worktree overview 与 session create --terminal 两个复合命令
- `home/mods/projects/cli.js`——mod 侧唯一改动面:callCli 三层 + TCP 客户端;其余 mod 文件只在 Phase 0/4 动既有调用点

## 模块契约

| 接口 | 一句话 | 消费方 | 生产方 | seam | 有状态 |
|---|---|---|---|---|---|
| `callCli` | mod 调 CLI 唯一入口,三层:serve → 一次性 → 抛错 | main/menus/confirm-dialogs/new-session/worktree-dialog/space-resolve/open/backfill | cli.js | 是 | 否 |
| `serveCall`(cli.js 内部) | 单次 TCP 请求应答(connect/hello/请求,分级超时) | `callCli` | cli.js | 否 | 否 |
| `dispatchEnvelope` | 命令执行核:argv 进、封套出;serve 与一次性共用,封套一致性的锚 | runCli、serve | commands/index.ts | 是 | 否 |
| `serve.start` | 监听回环 TCP:握手、空闲自退、版本不匹配拒服并退 | serve start 命令 | serve/server.ts | 是 | 是(连接表、空闲计时;重用语义:同一进程服务多连接,空闲自退后全部作废) |
| `ensureServe` | 一次性命令收尾的按需拉起:探测 → 冷却戳 → spawn detached | main.ts | serve/pullup.ts | 否 | 否(冷却戳落盘文件) |
| `storePaths` | 返回 `{store, settings}` 两路径;lock 退役 | 全命令、store、migration | store/paths.ts | 是 | 否 |
| `openDb` | 打开库连接:动态 import 检测 → pragma → 建表;不可用抛 `SQLITE_UNAVAILABLE` | load/save/migration | store/db.ts | 是 | 是(按路径缓存单连接;进程生命周期内复用) |
| `loadStore` | 库 → Store 内存快照(归一语义与今一致:NULL=缺省,worktree 三项同有同无) | 命令读侧、updateStore、import | store/load.ts | 是 | 否 |
| `updateStore` / `updateStoreAsync` | IMMEDIATE 事务内「重读 → 改 → 整库写回」;异步版承接 import 的锁内扫描 | 命令写侧、import | store/save.ts | 是 | 是(进程内队列串行;同进程复用必须走队列) |
| `migrateIfNeeded` | 旧 JSON 一次性迁移:settings 拆分 → 记录事务导入 → 改名留档 | main.ts、serve 启动的库打开钩子 | store/migration.ts | 是 | 否 |
| `readSettings` / `writeSettings` | settings.json 读与原子写 | settings 命令、migration | store/settings-file.ts | 是 | 否 |
| `worktree overview` | 一次返回 project + isRoot + worktrees + branches | worktree-dialog、confirm-dialogs | commands/worktree.ts | 是 | 否 |
| `session create --terminal` | 建记录并在同一事务认领终端(claim 并入) | new-session.js registerShellSession | commands/session.ts | 是 | 否 |
| worktreeSignal 的 result 形态 | `{action:"result", projectId, reqAt, ok, message, at}`;快泵跳过执行 | worktree-dialog(render)、consumeWorktreeSignal | worktree-dialog 写、main.js 消费 | 是 | 否 |

实现期新增的导出必须回填此表。

## 数据结构

**DDL(定稿,取代 schema.sql 设计稿的 busy_timeout 值)**

```sql
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;   -- 设计稿 2000 → 5000:import 持写锁跨扫描(秒级),
                              -- 与现文件锁 LOCK_WAIT_MS=5000 对齐,否则并发写命令误失败
PRAGMA foreign_keys = ON;

CREATE TABLE projects (
  id        TEXT PRIMARY KEY,
  path      TEXT NOT NULL,
  name      TEXT NOT NULL DEFAULT '',
  space_id  TEXT
);
CREATE UNIQUE INDEX idx_projects_path ON projects(path);

CREATE TABLE sessions (
  id                   TEXT PRIMARY KEY,
  project_id           TEXT NOT NULL REFERENCES projects(id),
  agent_id             TEXT,
  title                TEXT NOT NULL DEFAULT '',
  title_named          INTEGER,
  external_title       TEXT,
  created_at           TEXT NOT NULL,
  last_opened_at       TEXT,
  activity_at          TEXT,
  origin               TEXT NOT NULL DEFAULT 'created'
                       CHECK (origin IN ('created', 'imported', 'adopted')),
  external_session_id  TEXT,
  state                TEXT NOT NULL DEFAULT 'live' CHECK (state IN ('live', 'exited')),
  terminal_id          TEXT,
  worktree_path        TEXT,
  worktree_branch      TEXT,
  worktree_base_branch TEXT
);
CREATE INDEX idx_sessions_created ON sessions(created_at DESC, id);
CREATE INDEX idx_sessions_project_created ON sessions(project_id, created_at DESC, id);
CREATE INDEX idx_sessions_terminal ON sessions(terminal_id) WHERE terminal_id IS NOT NULL;
CREATE INDEX idx_sessions_external ON sessions(external_session_id) WHERE external_session_id IS NOT NULL;
CREATE INDEX idx_sessions_worktree ON sessions(project_id, worktree_path) WHERE worktree_path IS NOT NULL;

PRAGMA user_version = 1;
```

不变量:NULL = 「字段未设置」,与 JSON 的缺省同义;worktree 三项同有同无;时间戳 ISO TEXT。

**serve 协议(JSONL,每行一帧)**

```
请求  {"id": 1, "method": "session list", "args": ["--project", "<id>"]}
应答  {"id": 1, "ok": true, "data": {…}}    与一次性进程 stdout 封套同形
失败  {"id": 1, "ok": false, "error": {"code": "…", "message": "…", "detail": "…"}}
握手  请求 {"id": 1, "method": "hello"}
      应答 {"id": 1, "ok": true, "data": {"version": "<CLI 版本>"}}
      版本不一致:回 ok:false(code VERSION_MISMATCH)后服务进程退出
```

规则:method = `<group> <action>` 与 argv 同源;应答帧一律 ASCII 转义(非 ASCII 以 `\uXXXX` 输出)——mod 沙箱解码能力未证实,转义后帧内字节全为 ASCII,客户端按字节拼串即可;帧边界 `\n`(UTF-8 下安全)。
修订(T3 裁决②,plan.md 开发记录):hello 请求经 `args[0]` 携带调用方期望版本(`{"id":N,"method":"hello","args":["<CLI 版本>"]}`)——帧字面原无 version 字段,而「版本不一致拒服并退」要求服务端得知期望版本;客户端不带 args 时视为无期望,由客户端自行比对。

**worktreeSignal 载荷(现状 + 新增 result 形态)**

```
意图(现状) {action:"create", projectId, path, spaceId, name, base, at}
结果(新增) {action:"result", projectId, reqAt, ok:boolean, message:string, at}
```

不变量:reqAt = 提交时载荷的 at;快泵对 `action:"result"` 跳过执行,只供 UI 读;同一 at 只消费一次。

**settings.json**(与库同目录):`{ defaultAgentId?: string, closePromptDismissed?: boolean }`,缺省即不写键。

**端口**:默认 `127.0.0.1:47813`(常量,CLI 与 mod 两侧钉同一值);`SOLOPORT_SERVE_PORT` 可覆盖(CLI 侧,测试隔离用)。

**Store/Session/Project 内存形状**:与现状 load.ts 的类型完全一致,一字不改。

## 技术选型与约束

1. `node:sqlite`(DatabaseSync,同步 API)。官方文档核实:模块 v22.5 引入,**免实验旗标的地板是 v22.13.0 / v23.4.0**,至今仍标 experimental。engines 定 `>=22.13.0`;22.5-22.12 与模块缺失统一由运行时检测抛 `SQLITE_UNAVAILABLE`(动态 import 捕获,不用静态导入——静态导入在缺模块环境直接崩进程)。每连接 pragma:WAL、busy_timeout 5000、foreign_keys ON。
2. 传输用回环 TCP,不用命名管道:mod 沙箱 `net.connect` 只实现 TcpStream(宿主源码 connect.rs 核实),命名管道从 mod 不可达;herdr 已给全部 mod 授 `NetworkGrant::Unrestricted`,无需改 mod.json。显式绑 127.0.0.1,不触防火墙弹窗。
3. 零第三方依赖:serve/socket/sqlite 全部 Node 内置;mod 侧只用 herdr 内置 `net` 模块。
4. 并发写串行化:跨进程靠 BEGIN IMMEDIATE + busy_timeout(语义与现文件锁对齐);同进程靠既有队列。import 的扫描持写锁跨 await(与现文件锁跨扫描一致)。
5. settings 并发写语义为「最后写赢」(低频配置,原子 rename 保证不半写)。
6. mod 纪律与 J-019 不变:弹层副本无 await、只写信号;`net.connect` 的 Promise 同样受入口点约束,不得在弹层副本发起 serve 调用。
7. 既有红线:出参封套零变化;`.reference/` 只读;不推送不发布。

## 测试策略与覆盖标准

档位:完整档

理由:迁移是「数据等价」状态机(逐字段、顺序、打断重跑);serve 是协议 + 生命周期(帧/握手/并发/自退/回退)的组合面;两者边界都是主要风险,抽样档盖不住。

分布:模块内单测 22 条 / 模块间集成 3 条 / E2E 0 条 / 人工 15 项。

E2E 为零的说明:mod 跑在 herdr QuickJS 沙箱,无测试基建(桩宿主覆盖不到弹层与真机行为,J-018/J-019 既有结论);真实用户流程全部落人工测试(真机),自动化集成在 Node 侧做到 serve 协议层为止。

### 模块内单测 · store(迁移 / 归一 / 事务)

| 维度 / 组合 | 代表输入 | 期望要点 | 落在哪 |
|---|---|---|---|
| 行↔对象 round-trip | 全字段会话 + 最小会话 | 可选字段缺省不出现;worktree 三项同有同无;titleNamed 0/1 ↔ boolean | T2 |
| 迁移 · 正常 | 满字段旧 JSON | 逐字段一致;session list 输出顺序一致(对拍) | T2 |
| 迁移 · 坏 JSON | 非法 JSON | 旧文件留档;空库继续;不拦命令 | T2 |
| 迁移 · 半写 JSON | 截断字节流 | 同坏 JSON 路径 | T2 |
| 迁移 · 已有留档 | `store.json.imported-*` 在、JSON 不在 | 不迁移不报错 | T2 |
| 迁移 · 库非空 | 库有行 + 旧 JSON 在 | 跳过迁移,JSON 原样 | T2 |
| 迁移 · 打断重跑 | 导入事务内注入抛错 | 库零行、JSON 未改名;重跑完整导入 | T2 |
| settings 拆分 | 旧 JSON 两键 | settings.json 两键;get/set 行为不变 | T2 |
| 事务回滚 | mutate 注入抛错 | 库不变,错误码正确 | T2 |
| 不可用检测 | 注入缺模块环境 | `SQLITE_UNAVAILABLE` 中文码,不半写 | T2 |
| 封套对拍 | 迁移前后跑同组命令 | project list / session list / record claim 出参逐字节一致 | T2 |

### 模块内单测 · serve(协议 / 生命周期 / 拉起)

| 维度 / 组合 | 代表输入 | 期望要点 | 落在哪 |
|---|---|---|---|
| 帧解析 | 合法/非法 JSON 行 | 合法出封套;非法回错误帧不崩 | T3 |
| 握手 | 版本一致 / 不一致 | 一致 ok;不一致 VERSION_MISMATCH 且进程退出 | T3 |
| 执行核 | USAGE 错 / 成功命令 | ok:false + 码;ok:true + data;与一次性进程封套一致 | T3 |
| 空闲自退 | 假定时器 5 分钟无请求 | 自退;进行中请求不退 | T3 |
| 并发 | 双连接交错请求 | 各 id 正确应答,互不串 | T3 |
| 端口被占 | 预占端口再启动 | 非零退出,stdout 无输出 | T3 |
| 拉起冷却 | 冷却戳新 / 旧 / 无 | 新不 spawn;旧/无 spawn 且盖戳 | T3 |
| 拉起禁用 | SOLOPORT_NO_SERVE=1 | 不探测不拉起 | T3 |

### 模块内单测 · 复合命令

| 维度 / 组合 | 代表输入 | 期望要点 | 落在哪 |
|---|---|---|---|
| overview | 注入假 git 的 service | project+isRoot+worktrees+branches 一次返回 | T6 |
| create --terminal | --project --terminal | 返回 session.terminalId 已带(同事务) | T6 |
| 与 claim 等价 | create --terminal vs create+claim 两连调 | 终态逐字段一致 | T6 |

### 模块间集成

| 流程 | 输入 | 期望要点 | 落在哪 |
|---|---|---|---|
| serve 端到端 | 真实 serve 进程 + Node TCP 客户端 | hello + session list 应答与一次性进程出参一致 | T3 |
| 杀进程自愈 | 杀 serve 后客户端再调 | 连接失败 → 回退一次性 → 结果正确 | T3 |
| 跨进程并发写 | serve 与一次性进程同时写 | busy_timeout 内串行完成,库不损坏 | T3 |

### 人工测试

| 场景 | 期望 | 为什么不能自动化 | 落在哪 |
|---|---|---|---|
| 提交即「创建中…」,弹层不关 | 按钮禁用、状态可见 | 弹层渲染与副本冻结只在真机发生 | T1 |
| 成功:弹层关 + agent 菜单弹 | 会话照常建立 | 同上 | T1 |
| 失败(不存在 base 分支) | 错误常驻弹层,可改可重试 | 同上 | T1 |
| Esc 中途强关 | toast 兜底,无半完成歧义 | 同上 | T1 |
| 双击/回车重放 | 只建一份 | 同上 | T1 |
| is-root 回归修复 | 不再出现引用错误失败 | 同上 | T1 |
| 冷启动自拉起 + 泵切换 | 10 分钟进程计数 0;泵行为无异样 | 进程计量与真机行为 | T5 |
| H1-H3 状态识别 | 三条冒烟全过 | 真机 agent 状态 | T5 |
| 五类动作冒烟 | 与切换前一致 | 真机终端操作 | T5 |
| 真机三流程 + overview 弹层 | 三流程过;分支下拉照常 | 真机 UI | T6 |
| create --terminal 后认领标签 | 标签照贴、续接认领正常 | 真机终端 | T6 |
| serve 僵死(进程在但不响应) | callCli 单笔超时转一次性路径,调用不永久挂起 | 僵死进程构造与超时手感只在真机可验 | T4 |
| serve 在位/被杀后的接线冒烟 | 侧栏数据加载明显变快;杀 serve 后下轮自动恢复,无新错误 | mod 网络路径与回退只在真机可观察 | T4 |
| herdr-app check 双份 | 仓库版 + 安装版全绿 | 双目录校验 | T1/T4/T6 |
| serve 不可用降级 | 只读视图 + 中文提示,重开窗口恢复 | 真机降级路径 | T5 |

## Review Focus

| 隐含风险 | 落在哪个任务 |
|---|---|
| updateStore 改整库写回后的顺序/缺省语义漂移(records.ts 不动,漂移只可能出在 load/persist) | T2 |
| 迁移判定顺序:「库空」口径(两表零行)与改名时机(最后一步)配不对 → 半迁移态 | T2 |
| serve 与一次性进程同时写,busy_timeout 5s 是否覆盖 import 长扫描 | T3 |
| callCli 回退路径挂起:QuickJS socket read 无内建超时,须与 cx.sleep 竞速 | T4 |
| 端口被第三方占用 → serve 起不来,全部调用静默走一次性(不报错但性能目标落空)的静默退化 | T3/T5 |
