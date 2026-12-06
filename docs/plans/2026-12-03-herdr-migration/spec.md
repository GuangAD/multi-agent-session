# herdr 迁移 · 技术规格

> 输入:`brief.md` 第 4 节约束、第 5 节 88 条决策(其中 `[我]` 14 条不可推翻)、第 7 节验收(16 + 19 + 10)、第 9 节标「留给 spec」的 4 项。
> 上游事实来源:`herdr-migration-research.md`、本机 `~/.config/herdr-app/herdr.d.ts`(560 行)、`gpui-kit.d.ts`、`AGENTS.md`(1511 行)、出厂 mods 源码。

## 整体实现

**主干**:三个进程边界——herdr-app 画窗口、herdr-core 跑终端、独立 Node CLI 管数据;mod 只经 `exec` 调 CLI 取 JSON。

**数据怎么进**

- 用户加项目 → mod 调 `pickFolder()` 拿到目录 → `soloport-cli project add --path` 写记录文件。
- 用户在项目里新建会话 → mod 调 `knownAgents()` 取菜单 → `run("tab.new", {space, folder, argv})` 开终端;新 tab 反查到 terminal 后立刻写一条 shell 记录并绑定(J-014);观测器首次识别到 agent 时 `set-agent` 复用该记录,不新建。
- 用户在任何终端里手工跑起 agent → 观测器从 `panes()` / `terminals()` 看到 `app` 或 `program.agent` → `soloport-cli record ...` 落记录。
- 历史会话导入 → mod 调 `soloport-cli import --project --agent`,CLI 自己去读 agent 存储。
- agent 状态 → agent 自己发的 OSC 7501 → herdr-core → `panes()[].status`,mod 不解析屏幕。

**中间怎么处理**

1. 观测器每 1 秒并联采样 `panes()` 与 `terminals()`,按 tab 取第一个 pane,汇总成「tab → {terminal, cwd, branch, app, program, state}」。
2. 连续两次采样一致才提交 diff;与 CLI 里的记录对照,产出四类动作:新建、复用、标已退出、改归属。
3. 动作一律换算成 `soloport-cli` 命令与参数,一次一条,按序 `exec`,失败只影响该条并在界面提示。
4. 侧栏渲染只读 CLI 返回的快照(`session list`)+ 观测器的活终端表;点击行才做续接/聚焦。
5. 续接成功后挑文件:按「mtime ≥ 启动时间 + 该文件未被导入或认领过」选候选,把 id 写回记录;写回不因 id 已存在于别的记录而拒绝(同一对话的两个运行实例允许并存)。
6. 面板(Files/Changes)按 `location()` 取聚焦 pane 的 cwd,自行 `exec git`,与记录无关。

**从哪出 / 什么时候算结束**

- 一条命令 → 一个 JSON 写 stdout、退出码 0;失败走 stderr + 非 0,mod 按 `code` 显示中文提示。
- 会话结束 → 记录标 `exited`,不删;worktree 目录仍留,删会话才清。
- 应用关窗 → 终端交 core 保活;重开时观测器重新对账,`terminalId` 失效的记录靠标签与用户点击重建绑定。

```mermaid
flowchart LR
  subgraph herdr-app[herdr-app 0.1.20]
    Projects[projects]
    Agents[soloport-agents]
    Panels[soloport-panels]
    Settings[soloport-settings]
    Chrome[soloport-chrome]
    Toast[soloport-toast]
    Ctrl[soloport-controller]
  end
  subgraph core[herdr-core 0.1.23]
    Term[terminals / panes / labels]
  end
  CLI[soloport-cli: 机器上的 node]
  Store[(store.json)]
  AgentStore[(agent 自己的目录)]
  Git[(git 仓库)]

  Projects -->|exec + JSON| CLI
  Projects -->|panes / terminals| Term
  Projects -->|tab.new / terminal.show| Term
  Agents -->|panes| Term
  Panels -->|exec git| Git
  Panels -->|location 取 cwd| Term
  Settings -->|exec| CLI
  Chrome -->|window.close| Term
  Toast -->|closeOverlay| Toast
  Ctrl -->|setShared| Projects
  CLI --> Store
  CLI -->|只读扫描| AgentStore
  CLI -->|执行 git| Git
```

## 模块边界与依赖

**为什么这样切**:三个进程边界是硬事实(app 是 Rust、mod 是 QuickJS、数据要能被单测),不是设计偏好。边界内部再按「会一起改的东西」合:CLI 里 store 与记录操作同属一份文件格式,合并;mod 里观测器与项目树共读同一份活终端表,合并;面板的 Files 与 Changes 共用一个 mod(出厂 `sheet-side` 同款 `props.part` 分发),因为二者共享目录判定与目录监听。

**唯一一处出厂 mod 副本**:标签行不沿用出厂 `sheet-tabs`——它在 `titlebar: "none"` 时会自画窗口按钮,既与 `soloport-chrome` 重复,关闭按钮又直接 `run("window.close")`,绕过 brief 第 5 节第 74 条的关闭确认。副本放在 `home/mods/soloport-tabs/`,文件头标 Ported 来源与 0.1.20 版本锁;除窗口按钮与只服务它的宽度计算外与出厂逐字一致,资产继续指向出厂 mods 目录。

**依赖方向**:

- `mods → CLI`:单向。mod 不读 agent 存储、不写记录文件(spec 与 brief 第 5 节第 68 条双重要求)。
- `mods → herdr API`:单向,只读活数据 + 发命令。
- `CLI → {记录文件, agent 存储(只读), git(只执行)}`:单向。
- `soloport-controller → projects`:经 `setShared` 单向传「要开新建菜单」。
- `soloport-toast → herdr notify`:单向。

**模块清单**:

| 模块 | 路径 | 职责 |
|---|---|---|
| 命令入口 | `cli/src/main.ts`、`cli/src/commands/` | argv 解析、分发、统一 JSON 与退出码 |
| 记录存储 | `cli/src/store/` | 文件格式、原子写、文件锁、损坏留档 |
| 记录操作 | `cli/src/store/records.ts` | 项目与会话的纯内存增删改 |
| agent 插件 | `cli/src/agents/` | 五家身份 + 扫描 + 续接参数,插件清单 |
| 导入 | `cli/src/import/` | 扫描 → cwd 匹配 → 去重 → 入库 |
| 续接 | `cli/src/resume/` | 由记录或入参产出程序与参数 |
| worktree | `cli/src/worktree/` | 名称校验、排除条目、porcelain 解析、建删列、脏检查 |
| 项目-会话侧栏 | `home/mods/projects/` | 项目树、会话行、观测器、续接、新建菜单、右键菜单 |
| Agents 区 | `home/mods/soloport-agents/` | 程序图标 + 状态点 + 分组 + 折叠 |
| 面板 | `home/mods/soloport-panels/` | `part=files` 与 `part=changes` 两个部件 |
| tab 行 | `home/mods/soloport-tabs/` | 出厂 `sheet-tabs` 的副本(已删窗口按钮):标签行、新建、Files/Changes 面板入口与 `panel` 联动 |
| 设置弹窗 | `home/mods/soloport-settings/` | 9 套主题卡 + 产品设置 |
| 命令接收器 | `home/mods/soloport-controller/` | 始终可见,转发 `Ctrl+N` |
| 标题栏 | `home/mods/soloport-chrome/` | 自绘窗口按钮 + 关闭提示 |
| 通知呈现 | `home/mods/soloport-toast/` | 转交系统通知,失败回退窗口内 |
| 随包配置 | `home/{settings,shared,keys,programs}.json`、`home/layouts/soloport.json`、`home/themes/*.json` | 产品默认值 |
| 分发组装 | `scripts/dist.mjs`、`Soloport.cmd` | 拷二进制与 CLI 的 JS 产物、写启动器与快捷方式 |
| 安装器 | `installer/soloport.nsi`、`scripts/make-installer.mjs` | NSIS 脚本与构建入口:当前用户安装、快捷方式、卸载询问 |

## 模块契约

| 接口 | 一句话 | 消费方 | 生产方 | seam | 有状态 |
|---|---|---|---|---|---|
| `cli.runCli` | 进程入口:argv → JSON + 退出码 | 全部 mod | 命令入口(T1) | 是 | 否 |
| `cli.defineCommand` | 注册一个子命令 | T2~T6 命令组 | 命令入口(T1) | 是 | 是:注册表,重复注册抛错 |
| `projects.callCli` | mod 侧调 CLI:argv 数组 → `data`、失败时抛带 `code` 的错 | 全部 mod | 侧栏 mod(T8) | 是 | 否 |
| `store.storePaths` | 记录文件与锁文件的绝对路径 | 全部写命令 | 记录存储(T2) | 是 | 否 |
| `store.loadStore` | 读文件 → 补默认 → 损坏留档派生空库 | 只读命令 | 记录存储(T2) | 是 | 否 |
| `store.updateStore` | 加锁读-改-写,失败不改原文件 | 写命令 | 记录存储(T2) | 是 | 是:进程内单例队列 |
| `sessionRecords.*` | 项目/会话的内存增删改查 | 命令层 | 记录操作(T2) | 是 | 否 |
| `agents.agentById` | 按 id 或别名取插件 | 导入、续接 | agent 插件(T3) | 是 | 否 |
| `agents.resolveAgentHome` | 扫描用的 agent home | 导入 | agent 插件(T3) | 是 | 否 |
| `agents.matchProjectDir` | 候选 cwd 是否就是项目目录 | 导入 | agent 插件(T3) | 是 | 否 |
| `agents.<id>.scan` | 某 agent 在某目录下的会话候选 | 导入、续接回填 | agent 插件(T3) | 是 | 否 |
| `agents.scanCandidates` | 命令层一次性扫描,按 id 取插件 | `scan` 命令、T11 回填 | agent 插件(T3) | 是 | 否 |
| `agents.<id>.resumeArgv` | 由 external id 出参数 | 续接 | agent 插件(T3、T5) | 是 | 否 |
| `import.runImport` | 全量导入 + 去重,返回条数 | 导入命令 | 导入(T4) | 是 | 否 |
| `import.dedupeKey` | 去重键构造 | 导入、端到端 | 导入(T4) | 是 | 否 |
| `resume.buildResume` | 出 `{program, args, unsupportedResume}` | 续接命令 | 续接(T5) | 是 | 否 |
| `worktree.validateWorktreeName` 等纯函数 | 名称、排除条目、porcelain、冲突、失败提示、删除动作 | worktree 服务与命令 | worktree(T6) | 是 | 否 |
| `worktree.createWorktreeService` | 建/删/列/判仓库根,git 经注入执行器 | worktree 命令 | worktree(T6) | 是 | 否 |
| `projects.collectTabs` | 采样归并成「tab → LiveTab」 | 侧栏 | 侧栏 mod(T8) | 是 | 否 |
| `projects.diffTabs` | 样本差 → 动作队列 | 侧栏 | 侧栏 mod(T8) | 是 | 否 |
| `projects.renderTree` | 项目树 + 会话行渲染 | 布局 | 侧栏 mod(T9) | 否 | 是:折叠与展开态 |
| `projects.projectMenu` | 右键与新建菜单的条目表 | 侧栏 | 侧栏 mod(T10、T12) | 否 | 否 |
| `projects.openSession` | 聚焦活终端或续接并贴认领标签 | 侧栏 | 侧栏 mod(T11) | 是 | 否 |
| `panels.location` | 聚焦 pane cwd → focused → space.folder | Files/Changes 两部件 | 面板 mod(T13) | 是 | 否 |
| `panels.renderPreview` | 文件内容按扩展名分流渲染 | Files 与 Changes 文件视图 | 面板 mod(T13) | 是 | 否 |
| `panels.primePreview` | 预览保留态预热(按路径 + 内容缓存) | Files 与 Changes 的文件视图 | 面板 mod(T13) | 是 | 是:模块级缓存 |
| `panels.refresh` / `panels.stageFile` | diff 列表刷新与逐文件操作 | Changes | 面板 mod(T14) | 是 | 否 |
| `panels.openInVSCode` | 用 VS Code 打开文件并定位到行列 | Files 与 Changes 的「VS Code 打开」 | 面板 mod(T13) | 是 | 否 |
| `agents.renderAgentRow` | 程序图标 + 叠加状态点 | 布局 | Agents mod(T15) | 否 | 否 |
| `agents.renderAgents` | 整区渲染(分组 / 折叠 / rail) | 布局 | Agents mod(T15) | 否 | 是:折叠态在 shared |
| `agents.statusDot` | 状态点(叠在图标右下角) | Agents 行 | Agents mod(T15) | 否 | 否 |
| `settings.renderThemeCard` | 主题卡与写入 `app.theme` | 设置弹窗 | 设置弹窗(T16) | 否 | 否 |
| `chrome.requestClose` | 关闭前查活终端数并确认 | 标题栏 | 标题栏(T17) | 是 | 否 |
| `controller.forwardNewSession` | `Ctrl+N` → `setShared("projects.newSession")` | 侧栏 | 命令接收器(T17) | 是 | 否 |
| `toast.deliver` | 通知 → 系统通知 → 失败回退 | herdr `notify` | 通知呈现(T18) | 是 | 否 |
| `homeConfig.validateHome` | 校验一整个 home(含布局引用) | 构建与冒烟 | 随包配置(T19、T20) | 是 | 否 |
| `dist.assemble` | 组装分发包(二进制 + CLI JS + home + 启动器) | 发行 | 分发脚本(T21) | 是 | 否 |
| `dist.makeInstaller` | 用 NSIS 把产物打成 Setup.exe | 发行 | 安装器脚本(T21) | 是 | 否 |

**命令面**(八组,与 brief 第 5 节第 16、17 条一致):

```
project  list | add --path | remove --id | rename --id --name | set-space --id --space <id|"">
session  list [--project] | get --id | create --project [--agent] [--worktree <path> --branch --base]
         | rename --id --title | remove --id
record   claim --id --terminal | bind-terminal --id --terminal | set-external --id --external [--title]
         | set-state --id live|exited | set-project --id --project | set-agent --id --agent | touch --id
scan     --project --agent          # 只读:出候选数组,供续接后回填挑选
import   --project --agent
resume   --agent [--external] [--command]
worktree create --project --name [--base] | remove --project --name [--force]
         | list --project | is-root --project
settings get | set --key --value
```

## 数据结构

**记录文件**(单个 JSON,默认 `%APPDATA%/soloport-cli/store.json`(J-017:与旧 Electron 版的 `%APPDATA%/soloport` 隔离),环境变量 `SOLOPORT_STORE` 可覆盖):

```ts
type ProjectId = string   // uuid
type SessionId = string   // uuid

interface Project {
  id: ProjectId
  path: string            // 绝对路径,归一化(正斜杠、去尾斜杠)
  name: string            // 目录名,可被用户改
  spaceId?: string | null // herdr space id;null 与缺省同义,首次新建会话时写入
}

interface SessionWorktree { path: string; branch: string; baseBranch: string }

interface Session {
  id: SessionId
  projectId: ProjectId
  agentId: string | null        // null = shell 会话(终端还没跑 agent)
  title: string                 // 应用侧显示名
  titleNamed?: boolean          // 用户改过名,不被 agent 标题覆盖
  externalTitle?: string        // agent 侧原标题
  createdAt: string             // ISO
  lastOpenedAt?: string
  activityAt?: string           // 导入会话的最近活动时间
  origin: 'created' | 'imported' | 'adopted'
  externalSessionId?: string    // agent 侧对话 id;续接与去重的唯一原料
  state: 'live' | 'exited'
  terminalId?: string           // herdr terminal 地址;重启后可能失效
  worktree?: SessionWorktree
}

interface Store {
  version: 1
  projects: Project[]
  sessions: Session[]
  settings: { defaultAgentId?: string; closePromptDismissed?: boolean }
}
```

**JSON 封套**(所有命令):

```jsonc
// 成功,退出码 0
{ "ok": true, "data": { /* 各命令自己的载荷 */ } }
// 失败,退出码 1(运行失败)或 2(用法错误);stderr 只写这一行 JSON
{ "ok": false, "error": { "code": "WORKTREE_DIRTY", "message": "有未提交改动", "detail": "<git 原文>" } }
```

错误码固定集合(前缀按组):`USAGE`、`NODE_TOO_OLD`、`STORE_CORRUPT`、`STORE_LOCKED`、`STORE_IO`、`PROJECT_NOT_FOUND`、`PROJECT_EXISTS`、`SESSION_NOT_FOUND`、`AGENT_UNKNOWN`、`AGENT_NO_SCAN`、`IMPORT_FAILED`、`WORKTREE_NAME_INVALID`、`WORKTREE_EXISTS`、`WORKTREE_BRANCH_TAKEN`、`WORKTREE_DIRTY`、`WORKTREE_GIT`、`WORKTREE_PATH_OUTSIDE`、`GIT_MISSING`。

**命令出参**(封套 `data` 的键;由各任务在落地时把本组补进此表,消费方以本表为准):
```
project  list → {projects}      add|rename|set-space → {project}     remove → {projectId, sessionIds}
session  list → {sessions}      get|create|rename → {session}        remove → {sessionId}
record   claim|bind-terminal|set-external|set-state|set-project|set-agent|touch → {session}
settings get|set → {settings}
scan     → {candidates}           # 只读;--project 是项目目录绝对路径,不是项目 id
import   → {imported, skipped}    # --project 是 store 里的项目 id,与 scan 不同
resume   → {program, args, unsupportedResume}
```
单命令组(`scan` / `import` / `resume`)允许省略 action 令牌:`scan --project <path> --agent <id>` 直接派发该组唯一命令;组内注册了第二条命令后省略 action 退 2。多命令组仍必须写 action。
flag 名与命令面一致；`project set-space --space ""` 表示清空指针。

**CLI 侧 agent 定义**:

```ts
interface CliAgent {
  id: string                     // claude / codex / antigravity / pi / kimi
  name: string
  command: string                // 启动命令名,续接出参的 program
  aliases?: string[]
  scan?: (projectPath: string, ctx?: { homeDir?: string }) => Promise<ImportCandidate[]>
  resumeArgv?: (ref: { id?: string }) => string[] | null
}
interface ImportCandidate { externalSessionId: string; externalTitle?: string; filePath?: string; cwd: string; activityAt?: string }
```

**面板视图模型**(mod 内,不落盘;Files 与 Changes 共用):

```ts
interface PanelLocation { cwd: string | null; on: string | null; space: string | null }
interface Entry { name: string; dir: boolean }
interface ChangeFile { path: string; status: 'M' | 'A' | 'D' | 'U'; fresh: boolean; add: number; del: number; staged: boolean }
interface DiffRow { kind: '+' | '-' | '@' | ' ' | ''; number?: number; text: string }
// 不变量:一次最多保留 500 条/目录、5000 条总数;'.git' 永不列出;预览文本上限 400KB,超出截断并加一行说明
```

**观测器视图模型**(mod 内,不落盘):

```ts
interface LiveTab {
  tab: string; terminal: string; title: string; cwd: string; branch: string | null
  app: string | null; programKey: string; programName: string
  status: 'working' | 'blocked' | 'done' | 'idle' | null
  claimedSessionId?: string      // 读 terminals()[].labels["soloport.session"]
  // 身份判定(逐 tab,取第一个 pane):app 非空 → agent = app;否则 program.agent 为真 → agent = programKey;其余记 shell
  // 标题权威:记录 titleNamed 为真 → 显示记录 title;否则显示该 tab 的活 agent 标题;两者都无时退回记录 title
}
type TabAction =
  | { kind: 'create'; tab: LiveTab }
  | { kind: 'adopt'; tab: LiveTab; sessionId: SessionId }
  | { kind: 'exit'; sessionId: SessionId }
  | { kind: 'move'; sessionId: SessionId; projectId: ProjectId }
  | { kind: 'newProject'; path: string }
```

**Agents 区视图模型**(mod 内,不落盘;数据来自 `agents()` 与 `terminals()`):

```ts
interface AgentRowView {
  address: string; title: string; programName: string
  icon: string | null; tint: boolean
  status: 'working' | 'blocked' | 'done' | 'idle'
  focused: boolean; machine: string | null
}
// 不变量:排序权重 blocked 4 > done 3 > working 2 > idle 1;
// 状态点直径为图标尺寸的 0.45,锚在右下角,用 absolute 定位
```

常量:`RAIL_PX = 160`、`ICON_PX = 15`、`DOT_PX = 7`、`COLLAPSED_KEY = 'agents.collapsed'`。

**主题文件**(`home/themes/<name>.json`,9 套):

```json
{ "background": "#0d1117", "foreground": "#e6edf3", "selection": "#264f78", "cursor": "#e6edf3",
  "ansi": ["16 个色值"],
  "colors": { "chrome": "#010409", "surface": "#0d1117", "accent": "#2f81f7" } }
```

**共享键**(`shared()` / `setShared()`):

| 键 | 类型 | 谁写 | 谁读 |
|---|---|---|---|
| `soloport.selectedProject` | `string \| null` | 侧栏 | 侧栏、controller |
| `projects.collapsed` | `Record<string, boolean>` | 侧栏 | 侧栏 |
| `projects.expanded` | `Record<string, boolean>` | 侧栏 | 侧栏 |
| `projects.agents` | `KnownAgent[]` | 侧栏 | 侧栏(缓存先用旧值)、设置弹窗(仅作 `knownAgents()` 失败时的下拉回退) |
| `projects.newSession` | `{ projectId, at } \| null` | controller、侧栏 | 侧栏 |
| `layout` | `string` | 随包 `shared.json` 预置 `soloport` | herdr(启动时选布局) |
| `soloport.closePrompt` | `{ count, dismissed }` | 标题栏 | 标题栏 |
| `agents.collapsed` | `{ groups: Record<string, boolean>; helpers: Record<string, boolean> }` | Agents 区 | Agents 区 |

## 技术选型与约束

- **CLI 运行期零第三方依赖**:`node:fs`、`node:path`、`node:os`、`node:crypto`、`node:child_process`、`node:util`(仅 `parseArgs`)。不引 `simple-git`,git 一律 `execFile("git", args)` 并同时收 stdout/stderr。
- **CLI 运行时**:不打包 Node。产物是 `cli/dist/*.js`,由机器上 PATH 里的 `node` 执行;`engines` 声明 `>=22`;启动时自检 `process.versions.node`,低于阈值直接以 `NODE_TOO_OLD` 退出(退出码 2),mod 侧据此给出中文提示。不引入 `postject`,也没有 SEA 步骤。
- **安装器**:NSIS 脚本经 `makensis`(构建期 devDependency)编出 `Soloport-Setup-<版本>.exe`;安装到 `%LOCALAPPDATA%\Programs\Soloport`(免管理员)、写开始菜单与桌面快捷方式(指向 `Soloport.cmd`)、在「应用和功能」登记卸载项;安装段把 `home/settings.json` 的 `core` 从组装机绝对路径改写成 `$INSTDIR\bin\hc.exe`( `$INSTDIR` 先转成 JSON 双反斜杠形态,否则整份 settings 被拒收);卸载时先 `MessageBox` 问是否删除 `%APPDATA%\soloport-cli`,默认不删;不写任何用户级环境变量。
- **工作区**:`cli/` 作为 pnpm workspace 成员(根加 `pnpm-workspace.yaml`),单锁文件;根 vitest 的 `include` 只含 `src/**/*.test.ts`,不需要为 `cli/` 加排除项;CLI 自带 vitest 配置
- **记录并发**:写命令在文件锁内重读整文件再写;锁文件 `<store>.lock`,内容为 pid + 时间戳;等待上限与僵尸阈值在任务契约里定死常量,失败以 `STORE_LOCKED` 退出。
- **弹层唯一载体**:菜单与对话框一律 `openOverlay({ mod: <自己>, kind: "popup" | "dialog", width, height, frame?, modal?, props })`,关闭用 `closeOverlay(props().overlay)`;props 是弹层的状态入口,弹层副本在 `init` 建视图状态、`render` 按 props 分派。**`window.open_dialog` 在 mod 沙箱里存在但静默无效**(真机实测:调用不抛错、不画、`status` 的 `overlays` 与 `errors` 都空),禁止使用。
- **mod 侧纪律**(来自 `AGENTS.md`,不可违反):不持有 `cx`;`cx.timer` 只在 `init()`;不用 `setTimeout`;不做顶层 `await`;`run()` 无返回值,新建 tab 用唯一名 + 轮询反查;`<mod>.<command>` 只到可见副本;`setWindowTitle` 每次启动重设;`init()` 在 `herdr-app check` 里真跑,写文件前判 `checking()`;改 `soloport-*` 之前先 toggle 关闭它的副本(直接删目录会留下关不掉的空 overlay,只能重建同名 stub 再 toggle)。
- **mod 侧不引依赖**:`import` 仅 `gpui-kit`、`gpui-base`、`herdr` 与自身目录内相对路径;跨 mod 复用只能复制文件(herdr 不支持跨 mod 导入)。
- **不碰的**:`src/` 的 Electron 实现、`.reference/` 快照、`~/.config/herdr-app` 里的出厂 mod 与 `AGENTS.md`、`herdr.d.ts`。
- **新建会话只有一条路**:`run("tab.new", { space, folder, argv })`。不得用 `hc run` 起会话——它直接 exec,没有常驻 shell 包装,agent 退出后终端就没了(ADR-0004 的底座被拆掉)。
- **`HC_SESSION` 命名**:按字节计,上限是 `214 - 用户名长度`(Windows socket 路径 256 字节,扣掉 holder socket 的 16 字节);字符白名单是 `.`、`..`、控制字符与 `/\:*?"<>|` 之外的一切(连中文和空格都放行),所以由我们自己锁成短 ASCII:`soloport`。将来支持多实例时用短哈希(`sp-<6 位>`),不要用中文或长路径名。

## 测试策略与覆盖标准

**测试策略**:CLI 是全部可测逻辑的载体,按模块内单测(纯函数 + 临时目录上的真实文件)+ 一个模块间集成(命令层端到端)覆盖;mod 与分发没有自动化基座,靠 `herdr-app check` 静态校验 + 人工测试。

**先例**:`src/main/session-store/*.test.ts` 用临时目录 + 真实 fs;`src/main/agents/plugins/*/*.test.ts` 用 fixture 回放;`src/main/git-worktree.test.ts` 用注入 runner 钉死规则。

档位:**完整档**。

理由:记录文件是并发读写的数据结构,导入是「去重键 × 孤儿 × 候选目录」的组合,worktree 是「名称 × 分支占用 × 脏改动 × 孤儿目录」的组合,观测器是状态机。四者组合边界都是主要风险;mod 侧则是单向渲染,抽样档够用但被人工层接住。

分布:模块内单测 63 条 / 模块间集成 6 条 / E2E 0 条 / 人工 54 项。

### 模块内单测 · `store.loadStore` + `store.updateStore`

| 维度 / 组合 | 代表输入 | 期望要点 | 落在哪 |
|---|---|---|---|
| 文件不存在 | 空目录 | 返回空库,不创建文件 | T2 |
| 损坏 JSON | 截断文件 | 留档 `*.corrupt-<ts>`,返回空库 | T2 |
| 合法但非对象 | `null` / `42` | 同上按损坏处理 | T2 |
| 缺字段 | 只有 projects | 补空数组与默认 settings | T2 |
| 未知多余字段 | 手写 `ignoreList` | 读入丢弃,不回写 | T2 |
| 原子写 | 写入后杀进程 | 目标文件不会半截 | T2 |
| 并发写 | 两个进程各加一个项目 | 两个都在,计数为 2 | T2 |
| 僵尸锁 | 残留锁超阈值 | 清锁后成功 | T2 |
| 锁等待超时 | 另一个进程持锁不释放 | 以 `STORE_LOCKED` 失败,不写坏文件 | T2 |
| 读取失败(权限) | 目录不可写 | 上抛 `STORE_IO`,不当作损坏 | T2 |

### 模块内单测 · `sessionRecords.*`

| 维度 / 组合 | 代表输入 | 期望要点 | 落在哪 |
|---|---|---|---|
| 建会话 | agent 为 null | 生 shell 记录,state=live | T2 |
| 改名 | titleNamed 为 false | 写 title 并置 titleNamed | T2 |
| 改名后再写回 | titleNamed 为 true | 回填不覆盖标题 | T2 |
| 删项目 | 项目下有 3 条会话 | 连带删 3 条,返回数量 | T2 |
| 移会话归属 | 目标项目不存在 | 拒绝,`PROJECT_NOT_FOUND` | T2 |
| space 指针 | 写回与清空 | 都如实落盘,缺失读作 null | T2 |
| 写回六态 | `claim` / `set-external` / `set-state` / `set-project` / `set-agent` / `touch` | 各字段如实落盘;未知 id 报 `SESSION_NOT_FOUND` | T2 |

### 模块内单测 · `agents.<id>.scan` + fixture 回放 + `agents.<id>.resumeArgv`

| 维度 / 组合 | 代表输入 | 期望要点 | 落在哪 |
|---|---|---|---|
| 五家扫描 | 现成 fixture 各一份 | 候选 id/标题/cwd/时间与旧实现一致 | T3 |
| 无存储目录 | home 指向空目录 | 返回空数组,不抛错 | T3 |
| 坏 jsonl 行 | 截断/非 JSON 行 | 跳过该行,其余照出 | T3 |
| codex 明文与 .zst | 两份同 id | 按既有取舍规则取一份 | T3 |
| 续接参数 | 五家各一条 | 参数与旧实现逐字一致 | T5 |
| 未知 agent 续接 | 传入 command | 原样返回该命令 + 标记 | T5 |

### 模块内单测 · `import.runImport`

| 维度 / 组合 | 代表输入 | 期望要点 | 落在哪 |
|---|---|---|---|
| 首次导入 | 5 个候选同目录 | 5 条入库,skipped 0 | T4 |
| 重复导入 | 同批再来一次 | imported 0,skipped 5 | T4 |
| 候选目录不匹配 | 子目录/别的目录 | 不计入 imported 也不计入 skipped | T4 |
| 孤儿记录 | 记录的 projectId 已不存在 | 不拦路,照样导入 | T4 |
| 同 agent 同 id 不同目录 | 两份候选 | 只按 cwd 匹配收本项目的 | T4 |
| 不同 agent 同 id 字符串 | claude 与 codex 各一条 | 都入库(键含 agent) | T4 |
| 无扫描器 | 未知 agent | 返回 0/0,不报错 | T4 |

### 模块内单测 · `worktree.*` 纯函数 + `worktree.createWorktreeService`

| 维度 / 组合 | 代表输入 | 期望要点 | 落在哪 |
|---|---|---|---|
| 名称校验 | 空 / 含空格 / `..` / 首尾点 / `.lock` 结尾 | 逐条给中文理由 | T6 |
| 排除条目 | 空文件 / 已含 `.worktree/` | 幂等追加,只写这一条 | T6 |
| porcelain 解析 | 主仓 + 两条 worktree / detached | branch 为空串,路径正确 | T6 |
| 分支占用判定 | 目标分支已存在 | 给可执行提示,不建目录 | T6 |
| 脏检查 | 有未提交改动且无 force | `WORKTREE_DIRTY` + git 原文 | T6 |
| 强删 | 有脏改动且 force | 目录消失,登记消失,分支保留 | T6 |
| 目录不在登记 | git 无记录但目录在 | 仅 `<项目>/.worktree/` 下允许清理 | T6 |
| 项目外路径 | 指向项目外的目录 | `WORKTREE_PATH_OUTSIDE` 拒绝 | T6 |
| 空父目录 | 删最后一个 | 尝试删 `.worktree`,失败忽略 | T6 |
| 非仓库根 | 项目在仓库子目录 | `is-root` 返回 false | T6 |

### 模块间集成 · 命令层

| 流程 | 输入 | 期望要点 | 落在哪 |
|---|---|---|---|
| 全链路 | 临时目录 + 空 store | project add → session create → import → resume → worktree create → remove 全绿 | T7 |
| 失败封套 | 未知 id / 坏参数 | stderr 一行 JSON,退出码 1 / 2 | T7 |
| stdout 纯净 | 任一成功命令 | stdout 只有一个 JSON 对象 | T7 |
| 并发命令 | 两条写命令同时跑 | 无丢更新,无写坏 | T7 |
| 损坏恢复 | 塞坏文件再跑写命令 | 留档 + 从空库重建 | T7 |
| 旧应用不受影响 | 根工程 typecheck + vitest | 仍全绿 | T7 |

### 人工测试

| 场景 | 期望 | 为什么不能自动化 | 落在哪 |
|---|---|---|---|
| mod 加载 | 七个 mod 都 `herdr-app check` 通过 | 需要真 herdr 进程 | T8~T18 |
| 项目树视觉 | D4 的行高/头像/强调条/状态点 | 视觉与像素 | T9 |
| 观测器实机 | 手起 agent 被收养、cd 改归属、park 不误判 | 需要真实 agent 与 core | T8 |
| 新建与续接 | 菜单开终端、点已退出会话续接复用记录 | 需要真实终端 | T10、T11 |
| 布局装配 | 切到 soloport 布局:无 mod 报错、侧栏是项目区、Files/Changes 按钮在、窗口按钮只有一组(自绘) | 需要真 herdr 加载布局 | T20 |
| 面板 | markdown/图片预览、drill-down diff、暂存、分支切换 | gpui 渲染 | T13、T14 |
| 设置与通知 | 主题即时生效、系统通知到达 | 桌面环境 | T16、T18 |
| 关闭与共存 | 关闭提示、后台保活、两实例隔离 | 需要安装包与窗口 | T22 |
| 安装与卸载 | 免管理员装完、快捷方式可启动、卸载先问数据、默认保留 | 需要真实安装器与 UAC 行为 | T21、T22 |

## Review Focus

| 隐含风险 | 落在哪个任务 |
|---|---|
| 记录文件写失败时 mod 会静默丢动作(exec 失败只 toast) | T2 的锁/IO 用例 + T8 的动作队列重试用例 |
| `panes()` 不含 park 终端,只看 panes 会把会话标成已退出 | T8 的 park 用例 |
| 分屏时「会话取第一 pane、面板跟聚焦 pane」的错位被误当 bug 修掉 | T9 显式用第 5 节第 28 条钉住,不做统一 |
| worktree 删除遇残留文件锁(先摘登记再报拒绝) | T6 的有界重试 + 孤儿判定用例 |
| `Ctrl+N` 只到可见 mod,controller 布局被裁掉即失效 | T17 的转发用例 + T20 布局 id 校验 |
