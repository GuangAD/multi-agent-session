# herdr 迁移 · 切片

> 2026-12-07 | 状态:执行中(T22 冒烟技术项 + M21~M25 已通过,剩 M13~M20 八项待人点;门 3 未开;换机或恢复先读同目录 `HANDOVER.md`)

## 切片理由

按 `spec.md` 的进程边界切三组,组内按「一次能拿到手、能独立演示的东西」切。

I1 先切骨架再切四块能力:骨架(T1)让后续每个任务的命令都能被机器读;存储(T2)是四块共享的地基,它的锁与损坏用例先能跑绿;插件与扫描(T3)只依赖骨架,可以和存储并行,但按串行纪律排在存储之后;导入(T4)的用例需要「扫描器 + 记录」两样都在,所以排在两者之后;续接(T5)只需要插件;worktree(T6)只依赖骨架,但它的脏检查用例要真跑 git,排最后单独一片;端到端(T7)收口。

I2 按 mod 切,一个 mod 一片。观测器(T8)排最前:树、续接、菜单都要读它的活终端表;顺序不能倒。编排层(T10~T12)依赖观测器给的会话视图;三个面板与两个小 mod 互不依赖,排在编排之后。

I3 先配置与布局(T19、T20),再打包与分发(T21),最后冒烟(T22)。布局必须在 mod 都能通过 `herdr-app check` 之后写,否则布局引用不存在的 mod,窗口直接空白。

## 任务

**I1 独立 CLI**

- [x] **T1 CLI 骨架与 JSON 封套**
      事项:I1
      交付:`soloport-cli` 能跑,未知命令给用法错误;`--help` 分行列出八组命令;任何成功/失败都按封套输出,退出码 0/1/2。
      主测层:模块内单测
      测试层:模块内单测 7 条 / 模块间集成 0 条 / E2E 0 条 / 人工 0 项
      挡谁:T2、T3、T4、T5、T6、T7

- [x] **T2 记录存储与记录操作**
      事项:I1
      交付:`project *`、`session *`、`record *` 三组可用;并发写不丢更新;坏文件留档后从空库重建。
      主测层:模块内单测
      测试层:模块内单测 23 条 / 模块间集成 0 条 / E2E 0 条 / 人工 0 项
      挡谁:T4、T7

- [x] **T3 agent 插件与五家扫描**
      事项:I1
      交付:五家扫描器与夹具迁入,`import --dry` 之外的扫描结果与旧实现逐字一致。
      主测层:模块内单测
      测试层:模块内单测 5 条 / 模块间集成 0 条 / E2E 0 条 / 人工 0 项
      挡谁:T4、T5

- [x] **T4 历史会话导入**
      事项:I1
      交付:`import --project --agent` 全量导入并去重,返回 `{imported, skipped}`,孤儿不拦路。
      主测层:模块内单测
      测试层:模块内单测 7 条 / 模块间集成 0 条 / E2E 0 条 / 人工 0 项
      挡谁:T7

- [x] **T5 续接参数**
      事项:I1
      交付:`resume` 出 `{program, args}`;未知 agent 原样返回调用方给的命令并带 `unsupportedResume`。
      主测层:模块内单测
      测试层:模块内单测 7 条 / 模块间集成 0 条 / E2E 0 条 / 人工 0 项
      挡谁:T7、T11

- [x] **T6 worktree 建删列**
      事项:I1
      交付:`worktree create/remove/list/is-root` 四命令可用;脏改动先拒、强删才删、孤儿目录只清项目内、空父目录回收。
      主测层:模块内单测
      测试层:模块内单测 10 条 / 模块间集成 0 条 / E2E 0 条 / 人工 0 项
      挡谁:T7、T12

- [x] **T7 CLI 端到端验收**
      事项:I1
      交付:临时目录里跑通全链路;失败封套、stdout 纯净、并发写、损坏恢复各一条;根工程仍全绿。
      主测层:模块间集成
      测试层:模块内单测 0 条 / 模块间集成 6 条 / E2E 0 条 / 人工 1 项
      挡谁:T8

**I2 herdr mod**

- [x] **T8 观测器与记录同步**
      事项:I2
      交付:终端里起 agent 会被登记为会话;退出标已退出;cd 换项目改归属;park 不误判;续接标签认领原记录。
      主测层:人工测试
      测试层:模块内单测 0 条 / 模块间集成 0 条 / E2E 0 条 / 人工 5 项
      挡谁:T9、T10、T11、T12

- [x] **T9 项目树与会话行**
      事项:I2
      交付:D4 的项目行/会话行可折叠、显示更多、rail、状态点;点会话聚焦终端。
      主测层:人工测试
      测试层:模块内单测 0 条 / 模块间集成 0 条 / E2E 0 条 / 人工 5 项
      挡谁:T10、T12

- [x] **T10 新建会话菜单与 space 复用**
      事项:I2
      交付:项目行「+」弹一层 agent 菜单,数字键可选,选中即在该项目目录开终端;同项目复用同一 space。
      主测层:人工测试
      测试层:模块内单测 0 条 / 模块间集成 0 条 / E2E 0 条 / 人工 5 项
      挡谁:T12

- [x] **T11 续接、聚焦与标签认领**
      事项:I2
      交付:点已退出/导入会话起终端并贴标签认领;点活终端只聚焦;worktree 目录缺失回退。
      主测层:人工测试
      测试层:模块内单测 0 条 / 模块间集成 0 条 / E2E 0 条 / 人工 4 项
      挡谁:T12

- [x] **T12 右键菜单与删除确认**
      事项:I2
      交付:两类右键菜单按 D4 出条目;删会话/删项目/导入/建 worktree 入口走 `confirm`,文案写明不动 agent 存储与磁盘。
      主测层:人工测试
      测试层:模块内单测 0 条 / 模块间集成 0 条 / E2E 0 条 / 人工 5 项
      挡谁:无

- [x] **T13 Files 面板**
      事项:I2
      交付:树可展开,点文件进预览(代码/markdown/图片),VS Code 打开,返回。
      主测层:人工测试
      测试层:模块内单测 0 条 / 模块间集成 0 条 / E2E 0 条 / 人工 4 项
      挡谁:无

- [x] **T14 Changes 面板**
      事项:I2
      交付:列表 → 全屏 diff;逐文件暂存/取消/丢弃;分支栏切换与新建;底部提交。
      主测层:人工测试
      测试层:模块内单测 0 条 / 模块间集成 0 条 / E2E 0 条 / 人工 4 项
      挡谁:无

- [x] **T15 Agents 区**
      事项:I2
      交付:自写 Agents 列表,状态点叠在图标右下角,可折叠,窄侧栏变图标列。
      主测层:人工测试
      测试层:模块内单测 0 条 / 模块间集成 0 条 / E2E 0 条 / 人工 2 项
      挡谁:无

- [x] **T16 设置弹窗**
      事项:I2
      交付:齿轮打开弹窗,9 套主题卡即时生效并持久,产品设置可改可存。
      主测层:人工测试
      测试层:模块内单测 0 条 / 模块间集成 0 条 / E2E 0 条 / 人工 2 项
      挡谁:无

- [x] **T17 命令接收器与自绘标题栏**
      事项:I2
      交付:零尺寸 controller 收到 `Ctrl+N` 转给侧栏;自绘窗口按钮,关闭前提示后台终端数并可「不再提示」。
      主测层:人工测试
      测试层:模块内单测 0 条 / 模块间集成 0 条 / E2E 0 条 / 人工 4 项
      挡谁:T21

- [x] **T18 通知呈现**
      事项:I2
      交付:通知转系统通知,失败回退窗口内;点窗口内 toast 执行 action 并关闭。
      主测层:人工测试
      测试层:模块内单测 0 条 / 模块间集成 0 条 / E2E 0 条 / 人工 2 项
      挡谁:无

**I3 布局与发行**

- [x] **T19 主题与随包 home 配置**
      事项:I3
      交付:9 套主题文件、`settings.json`、`shared.json`、`keys.json`(含 `Ctrl+N`)、`programs.json`(pi 保彩色)就位,并有脚本校验字段与引用。
      主测层:模块内单测
      测试层:模块内单测 3 条 / 模块间集成 0 条 / E2E 0 条 / 人工 1 项
      挡谁:T20

- [x] **T20 产品布局**
      事项:I3
      交付:`layouts/soloport.json` 从 0.1.20 `main.json` 派生,七个 mod 全部接上(另加出厂 `sheet-tabs` 的去按钮副本 `soloport-tabs`),被依赖的 id 一个不少;布局加载不报错。
      主测层:人工测试
      测试层:模块内单测 1 条 / 模块间集成 0 条 / E2E 0 条 / 人工 1 项
      挡谁:T21

- [x] **T21 CLI 单文件打包与分发组装**
      事项:I3
      交付:CLI 的 JS 产物随包(不打包 Node);分发脚本一次产出可启动的 Soloport 目录(二进制、home、布局、CLI、启动器);`makensis` 把该目录打成 `Soloport-Setup-<版本>.exe`,免管理员装完、能卸载。
      主测层:人工测试
      测试层:模块内单测 0 条 / 模块间集成 0 条 / E2E 0 条 / 人工 5 项
      挡谁:T22

- [ ] **T22 发行冒烟**
      事项:I3
      交付:安装器在干净环境与已有 Herdr 环境各装一次,隔离、更新禁用、core 路径、首启布局、通知、VS Code 打开、卸载询问全部成立。
      主测层:人工测试
      测试层:模块内单测 0 条 / 模块间集成 0 条 / E2E 0 条 / 人工 4 项
      挡谁:无
      进度(2026-12-07):技术项 12 条已实机通过(首启、并存隔离、自更新禁用、关窗保活、关标签杀进程树、resize、`Ctrl+N`、Files/Changes、卸载保数据、重装恢复、无 Node 提示、labels 跨重启);`M13~M20` 待用户点鼠标/键盘。清单见 `manual-test.md`
      子修复(2026-12-07,已提交):`dccf1d57` 卸载先停 core + 静默卸载不再删记录;`12327e8b` agent 菜单补「新建空终端」入口;`b2b022e5` Changes 未跟踪文件显示增行数
      结论(截至 2026-12-07):T22 **仍未勾选**——人工 8 项未执行;F1~F4 已修(F2 根因实测为 `MessageBox /SD IDNO` 静默默认值未生效,F3 原诊断「popup 裁切」是误判,真因是「新建空终端」全产品无入口),F5~F7 属观察项留门 3

- [x] **T23 记录目录与旧版隔离**
      事项:I3
      交付:新 CLI 默认记录目录改为 `%APPDATA%\soloport-cli\`,旧 `%APPDATA%\soloport\` 不读不写;安装器卸载提问同路径。
      主测层:模块内单测
      测试层:模块内单测 1 条(既有用例改期望)/ 模块间集成 0 条 / E2E 0 条 / 人工 0 项
      挡谁:T22(必须在发行冒烟前落地)

- [x] **T24 首启布局与安装期 settings 转义修复**
      事项:I3
      交付:随包 `shared.json` 预置 `layout: "soloport"`(首启即产品布局);安装器改写 `settings.json` 的 `core` 时把 `$INSTDIR` 转成 JSON 双反斜杠形态;`validate-home` 增 `layout` 断言(1 条守卫)。
      主测层:模块内单测
      测试层:模块内单测 1 条(守卫,`validate.test.ts` 现共 10)/ 模块间集成 0 条 / E2E 0 条 / 人工 1 项(controller 实装验证)
      挡谁:无(T22 冒烟的前置修复)

- [x] **T25 projects 弹层改 openOverlay**
      事项:I3
      交付:`projects` mod 的六个弹层(agent 菜单、项目/会话菜单、确认框、重命名、建 worktree)全部从静默失效的 `window.open_dialog` 迁到 `openOverlay`,点项目行「+」「⋯」与右键真的出层。
      主测层:人工测试
      测试层:模块内单测 0 条 / 模块间集成 0 条 / E2E 0 条 / 人工 1 项(controller 真机探针 + 截图)
      挡谁:T26、T22
- [x] **T26 panels 弹层改 openOverlay + 弹层健壮性**
      事项:I3
      交付:`soloport-panels` 的丢弃确认 / 分支切换 / 新建分支三个弹层改 `openOverlay`;分支列表读不到时保留弹层并显示 git 原文;`location()` 在 init 期为空时重试。
      主测层:人工测试
      测试层:模块内单测 0 条 / 模块间集成 0 条 / E2E 0 条 / 人工 1 项(controller 真机探针 + 截图)
      挡谁:T22

## 依赖

事项内:`T1 → T2 → T3 → T4 → T5 → T6 → T7` 串行;`T8 → T9 → T10 → T11 → T12`,T13~T18 只依赖 T12 的菜单样式惯例,按串行纪律排在后面。

事项间:I2 依赖 I1 的全部命令(`T8` 起需要 `record` / `session` / `import` / `resume`);I3 依赖 I2 的七个 mod 存在(T20 布局要引用它们),且 T21 需要 T17 的自绘标题栏就位。

## 提交分组

| 事项 | 任务 | 提交内容 | 顺序约束 |
|---|---|---|---|
| I1 | T1~T7 | `cli/` 全部 + 根 `pnpm-workspace.yaml`、`vitest` 排除 | 每任务一提交;T1 的根工程改动先落 |
| I2 | T8~T18 | `home/mods/*` 各 mod 目录 | 每 mod 一提交;共用 `mod.json` 字段时先改者先提交 |
| I3 | T19~T22 | `home/*.json`、`home/layouts/`、`home/themes/`、`scripts/`、`installer/`、启动器 | 每任务一提交 |

## 遗留项

- `brief.md` 第 6 节第 1 条(产品设置的完整字段集):T16 落地时按需追加,追加后回填第 6 节。
- `brief.md` 第 6 节第 2 条(主题第 5/6/8 套色值):T19 手配,色值来源写在该主题文件的上行注释里。
- `CONTEXT.md` 的「标签页」与「回填」词条描述的是 Electron 实现,等 T8 与 T12 落地后按实况改写(不在本期任务里,做完 T12 补)。
- ADR-0007(hook 通道)的取代时机没有归属:旧 Electron 实现按非目标第 7 条冻结不删,hook 代码仍在 `src/`。取代动作与删旧实现同一件事,等本期交付后在「删除旧实现」的独立需求里做,届时 ADR-0007 标「已被 0011 取代」。
- 终端字体的产品默认值没有落点:旧应用的 14px / 字重 300 / 行高 1.0 / 默认回退链由 herdr 原生 Settings 承接,随包 `settings.json` 未预置。要定就先读 herdr `settings.json` 的真实键名(`font_family` 等),属观感层面,留到 T19 落地时一并决定。
- 「在 Changes 中查看」入口取消(T13 裁决):文件预览只提供「VS Code 打开」,Changes 侧由 T14 的「查看文件」承担,不再单独设入口。

## 开发记录

- 开工前接口预检 | 修订后通过(2026-12-04,HEAD 487b03bb;文档改动单独一提交,不改代码)
  - 生产/消费接口 | T1→T2~T6 | `ok`/`fail` 在 T1 生产清单里,却不在「函数 / 方法」节 → 补进函数节(T2 要用)
  - 生产/消费接口 | T1→T2~T6 | `--help` 的组数三处不一(完成标准「八组」/ 测试 5「七个组名」/ `CommandSpec.group` 注释七组缺 `scan`)→ 统一为八组
  - 生产/消费接口 | T1 | `assertNodeVersion()` 直读 `process.versions.node`,用例 7 要假版本 → 签名改 `assertNodeVersion(version?: string)`,用例传参
  - 生产/消费接口 | spec→T1 | spec 错误码集合缺 `NODE_TOO_OLD`(brief 第 9 节已要求、T1 完成标准 4 要用)→ spec 补
  - 生产/消费接口 | T3→T4 | T4 的 cwd 匹配靠 `matchProjectDir`,消费清单漏写 → 补
  - 生产/消费接口 | T3→T11 | spec 契约表有 `agents.scanCandidates`,T3 函数节缺该导出 → 补 `scanCandidates(p)`
  - 生产/消费接口 | T6 | 生产清单写 `worktreeService` 与 spec 的 `createWorktreeService` 不同名 → 统一
  - 生产/消费接口 | T8→T9~T12 | `cli.js` 被五个任务消费却无导出名与形状 → 定 `callCli(args, opts?)`,spec 契约表加 `projects.callCli` 行
  - 生产/消费接口 | T8→T9 | T8 生产写 `observer.pump`/`model.view`,函数节只有 `collectTabs`/`diffTabs`;`view()` 未定义且形状无出处 → 生产改为三行(collectTabs/diffTabs、view、callCli),`view` 的行形状以 T9 的 `ProjectRow`/`SessionRow` 为准
  - 数据结构 | spec/T8→T9 | 标题权威要靠活 agent 标题,`LiveTab` 无 `title` 字段 → spec 与 T8 都补 `title: string`
  - 生产/消费接口 | T10 / T11 | 两个 `openSession` 同名不同签名、同在 `mods/projects/` → T10 改名 `openNewSession`,T11 保留 `openSession`
  - 生产/消费接口 | T10 | 生产清单的 `openAgentMenu` 未进函数节;`addProject` 用 `pickFolder()` 未列消费 → 都补
  - 生产/消费接口 | T12 | `nextCommand()` 只回命令名(herdr.d.ts + 出厂 `confirm` 的 `run(name, args)` 不回传),`handleCommand(name, args)` 的 args 无来源 → 改为 `handleCommand(name)`,开 confirm 前把参数写进共享键 `projects.pendingCommand`
  - 生产/消费接口 | T14 | 消费清单写 `preview`,T13 的导出名是 `renderPreview`;生产清单有 `commit`、函数节缺 → 都补
  - 生产/消费接口 | T15 | 生产清单有 `renderAgents`、函数节缺 → 补
  - 文件落点 | T8~T12、T16、T17 | 目录名 `home/mods/soloport-projects/` 与 brief 第 5 节第 69、80 条的 `projects`、调研 D4 的 `content.mod: "projects"`、spec 自己的 `projects.*` 契约前缀都不一致 → 按「spec 与 brief 冲突以 brief 为准」统一为 `home/mods/projects/`,confirm 命令名改 `projects.*`(25 处)
  - 文件落点 | T8 / T9 | T9「修改 main.js」、T17 也改 `main.js`,但没有任何任务创建它 → T8 创建清单补 `main.js`
  - 文件落点 | T11 | 函数节有 `backfillExternal`、开发步骤 5 建 `backfill.js`,创建清单与生产清单都漏 → 都补
  - 文件落点 | T20 | 生产 `validateLayoutMods` 在 `cli/src/home-config/validate.ts`,落点却只写布局 JSON → 落点补该文件
  - 文件落点 | T2 | 第 10 步的 7 条 record 命令用例没有测试文件 → 补 `cli/src/commands/record.test.ts`
  - 测试命令 | T1 | 含测试基座创建动作(步骤 1~2:package/tsconfig/vitest 配置 + `pnpm -C cli install`),过滤器 `-- dispatch` 可解析
  - 测试命令 | T2 | `-- load`/`-- lock`/`-- records` 可解析;`-- record` 会连带命中 `records.test.ts` → 改 `-- commands/record`
  - 测试命令 | T3、T5、T6、T7、T19、T20 | 过滤器(`-- claude`/`-- agents`/`-- scan`、`-- resume`、`-- rules`/`-- service`、`-- e2e`、`-- validate`)与文件名一致,可解析
  - 测试条数 | T2 | 步骤合计 24 条对不上表 23 条与 `23 passed`(路径解析用例不在表内)→ 步骤 1 合并为 1 条,Expected 改 `1 failed`/`1 passed`/`6 passed`/`23 passed`
  - 测试条数 | T4 | 表 #1/#2(3 条命中、skipped 3)与开发步骤(5 条、跳过 5)与 spec 覆盖行(5 个同目录→5 入库)三处不一 → 统一到 spec
  - 测试条数 | T5 | 表 7 行、步骤 1+4+1=6、plan 7 三处不一 → 定 7 条:五家各 1 条 + 未知带/不带 command;已知无 `--external` 与 `resumeArgv` 返回 null 作为既有用例内的附加断言;CLI 层封套用例并入 T7 集成链路
  - 测试条数 | T19/T20 | 3 + 1 条,与 plan 一致
  - 测试条数 | T12 / T9 | plan 记 T12 人工 5 项、T9 人工 3 项,契约实为 3 项和 5 项(错位)→ plan 改 T9=5、T12 恢复成 5(补「删除会话确认」「建 worktree」两行);人工合计 51→53,spec 分布同步改
  - 生产/消费接口 | T6→T12 | spec 说「worktree 目录删会话才清」,T12 却写「由 CLI 在删记录时完成」,而 T2(在 T6 之前)拿不到 worktree 服务、T2 契约也无此行为 → T12 的删会话顺序改为 kill 终端 → `worktree remove` → `session remove`,消费清单补 `worktree remove`,Gap 按 brief 第 5 节第 12 条闭合
  - 结论 | 预检后 | 单测 63 / 集成 6 / 人工 53;无一项涉及 brief 的方向或验收口径,故不回门 1
- 变更登记 | 开工前接口预检改过四层文档:spec.md(错误码补 `NODE_TOO_OLD`、`LiveTab.title`、`projects.callCli` 行、模块清单目录名、分布改人工 53)、T1/T2/T3/T4/T5/T6/T8/T9/T10/T11/T12/T14/T15/T16/T17/T20 契约、本文件 T9 与 T12 的测试层数字;brief.md 未改(冲突按「以 brief 为准」处理)
- 变更登记 | 命令面组数两次变化都已在 brief 落定:spec 期为设置弹窗补了 `settings` 组,门 2 复核又为续接回填补回 `scan` 组;两次都改了 brief 第 5 节第 16、17 条并重过门 1,不是只在计划里登记
- 变更登记 | 模块契约表的接口名改为与各任务导出逐字一致(`cli.runCli`、`store.loadStore`、`import.runImport`、`resume.buildResume`、`homeConfig.validateHome` 等),原表用模块点号简称,自查第 2 条查出跨文档叫法不一致
- 变更登记 | 门 2 复核发现调研文档有 8 条未落地,已补:①`scan` 命令回到命令面(调研 T1 原本预留,spec 期误收),T3 交付、T11 消费于续接回填;②`record` 组(claim/bind-terminal/set-external/set-state/set-project/set-agent/touch)落到 T2;③「添加项目」入口落到 T10(`pickFolder` + `project add` + 查重);④`setWindowTitle("Soloport")` 落到 T17;⑤agent 身份三级判定(app > program.agent > shell)写进 spec 数据结构与 T8;⑥续接回填规则(mtime + 未认领 + 资格锁)落到 T11;⑦「agent 退出回 shell、终端保留」进 T8 人工用例;⑧worktree 删除「先停终端」进 T12、Changes「查看文件 / VS Code 带行号」进 T14
- 变更登记 | 随之调整的测试条数:T2 单测 16→23、T3 4→5、T8 人工 4→5、T10 3→4、T11 3→4、T17 3→4;spec 分布改为单测 62 / 集成 6 / 人工 45
- 变更登记 | 第二轮复核又发现 7 条,已补:①T11 的活会话判据从「终端 state 为 live」改成「该 tab 上仍有 agent」(重启后 kept pane 是干净 shell,原写法会让点会话去聚焦 shell);②T9 加「状态未上报」提示(M5 的 claude 探测兜底)与对应人工用例;③T11 回填的写回条件放宽为「允许同一对话两个运行实例并存」,只有挑文件用未认领;④T15 补「保留 helpers 子行」;⑤T18 写明系统通知首版不接点击回调;⑥T9 补齐 D4 的视觉常量与「项目行不显示分支」;⑦plan 遗留项登记 ADR-0007 的取代时机
- 变更登记 | 测试条数:T9 人工 3→4;spec 分布改为单测 62 / 集成 6 / 人工 46
- 复核留痕 | 调研文档 → spec/任务契约共四轮逐条比对:第 1 轮 8 条(scan、record 组、添加项目、setWindowTitle、身份判定、回填、退出回 shell、worktree 先停终端与 Changes 查看文件);第 2 轮 7 条(活会话判据、claude 探测兜底、回填写回与并存、helpers 子行、通知点击边界、D4 视觉常量、ADR-0007 归属);第 3 轮 5 条(去掉根工程的两处死改动、`hc run` 禁令、`HC_SESSION` 命名规则、孤儿强删需确认、改 mod 先 toggle);第 4 轮 3 条(标题权威显示规则、项目行「⋯」复用同一菜单、终端字体默认值)。结论:无 P1 遗留;第 4 轮剩的都是观感与接线级,继续比对已无收益,收官
- 变更登记 | 第 4 轮复核 3 条,已补:标题权威的显示规则(未改名跟随 agent 标题)写进 T8 生产与 T9 的 SessionRow 注释并加人工用例;项目行「⋯」按钮复用同一张项目菜单(T12);终端字体默认值进遗留项。T9 人工 4→5,spec 分布人工 46→47
- 变更登记 | 第 5、6 轮:调研文档侧只剩 1 条 P3(T19 的 `frame.welcomed` 键名)已补;第 6 轮改的是自查自己的文档——五份任务契约里的 `x.5` 半步编号(T3 / T10 / T11 / T12 / T17)全部改成连续 1..N,并用脚本验证「各契约开发步骤编号连续」;T11 完成标准 2 的措辞与 spec 第 5 步对齐(写回不因 id 已存在而拒绝)
- 变更登记 | 需求变更(用户新增):发行形态从「绿色目录」改为 Setup 安装器。brief 第 5 节新增第 85~88 条(NSIS + makensis、当前用户安装免管理员、卸载先问数据默认保留、cmd 启动器),第 4 节第 13 条扩为两个构建期依赖,第 7 节 I3 新增第 9、10 条验收,非目标第 8 条补「不做代码签名」;spec 增「安装器」模块与 `dist.makeInstaller`、技术选型补安装器行为;T21 增完成标准 4 与两条人工用例(人工 3→5),T22 人工 2→3;spec 分布人工 47→50。同时修掉 T7/T21 里「往根 package.json 加脚本」与 T1「不改根配置」的冲突:T7 改为不加脚本,T21 只加 devDependency 与两个构建脚本
- 变更登记 | 需求变更(用户新增):CLI 不再打包 Node 运行时,改为用机器上 PATH 里的 Node ≥ 22。brief 第 5 节第 26 条改写、第 4 节第 4 条降为 Node ≥ 22、第 13 条构建期依赖只剩 NSIS、第 7 节 I3 第 8 条改为「缺失或过低时明确提示」、第 9 节补一条 Node 版本风险;spec 技术选型「打包」改为「CLI 运行时」并删掉 SEA/postject,契约表去掉 `dist.packCli`;T1 增 Node 版本自检(完成标准 4 + `assertNodeVersion` + 用例 7,单测 6→7);T21 改为拷 JS 产物并在无 Node 环境提示,人工用例换掉 SEA 那条;T22 增「没装 Node 的机器」一条(人工 3→4)。分发体积从约 180 MB 降到约 92 MB

- T1 CLI 骨架与 JSON 封套 | 完成 | commit c5feeb29
  - 实现者:subagent(worker)| 上下文 12% → 24%(任务后读数)
  - 测试层:模块内单测 7/7 绿(契约测试规格 7 行,全在 `cli/src/commands/dispatch.test.ts` 的 seam `cli.runCli`)+ 评审守卫 10 条绿(两轮修复补入,不计入 63)| 模块间集成 无(本任务不涉)| E2E 无
  - 根工程:typecheck 与 build exit 0;`pnpm test` 417/420,红的 3 条在 `src/main/pty-registry.kill-tree.test.ts`(沙箱账户下 `tasklist` 报「拒绝访问」,既有环境限制,与本次改动无关);`pnpm lint` 的 20 条 error 全在冻结的 `src/` 旧实现,`cli/` 零告警
  - 基线:9e36c655
  - 评审:reviewer(独立)——Important 4 条已修(轮次 1/2,复审判「评审闭合」:双封套、`data` 缺省丢失、错误载体不校验、组名不校验);复审另点 4 条 P2(封套误判、`fail` 返回的退出码、无鉴别力的守卫用例、`--help` 词频断言),修复轮 2 全部收掉并各做反向验证;Minor 4 条已收(注释、21.x 边界、stdout 空断言、`--help` 断言写法),挂起 4 条:锁文件 `libc:` 噪声(pnpm 10 生成物,下次 install 重现)、注册表 reset seam(暂不需要,用例用互不相同的 group+action)、`project --help` 退 2(契约未要求分组帮助)、用例 2 硬锁 `STORE_IO`(契约允许 USAGE|STORE_IO 二选一,已按 STORE_IO 定案并在代码注释写明)
  - 裁决:`--help` 写纯文本 stdout 属 spec「stdout 只写封套」的例外(help 不是命令,已在代码注释落字);`ok`/`fail` 允许作为处理函数返回值,由 `runCli` 识别——成功封套必须带 `data` 字段、失败封套必须带 `error` 对象,其余一律当普通数据;返回的失败封套按 `code` 定退出码(`USAGE`/`NODE_TOO_OLD` → 2,其余 → 1)
  - 变更登记:改过 `tasks/T1.md`——完成标准 1 收窄为「八组各一行组说明,子命令说明随 T2~T6 注册补齐」,涉及文件去掉 `cli/src/output.test.ts`、加 `cli/tsconfig.build.json`,`开发步骤 3~5` 重写为 3 个红绿循环
  - 结论:
    1. T2~T6 注册命令:各自模块顶部 `import { defineCommand } from '../commands/index.js'` 调用一次,再由 `commands/index.ts` 副作用 import 拉进来,否则 build 后注册表为空;`group` 必须命中 `usage.ts` 的八组,否则 `defineCommand` 直接抛错
    2. 处理函数返回值即 `data`;要指定错误码/退出码/原文就 `throw Object.assign(new Error('给人看的一句话'), { code, exitCode: 1|2, detail })`,`runCli` 原样出封套;不带 `code` 的异常归一 `STORE_IO` + 堆栈进 detail
    3. pnpm 一律用 `corepack pnpm`(仓库 pin 10.17.1,PATH 上是 9.4.0);`pnpm-lock.yaml` 除 cli importer 外另有 14 行 `libc:` 元数据是 pnpm 10 重新生成的噪声,已在 commit 信息点名
- T2 记录存储与记录操作 | 完成 | commit e8db943a
  - 实现者:subagent(worker,原模型限流后由 magpie/zhipu/glm-5.3-flash 收尾)| 上下文 26% → 39%(任务后读数)
  - 测试层:模块内单测 23/23 绿(`load` 6 / `lock` 4 / `records` 6 / `commands/record` 7)| 评审守卫 8 条绿(原子写、mutate 抛错、读者持句柄 rename、僵尸锁 TOCTOU、stray flag、strict 三态×3)| 模块间集成 无(T7 承接)| E2E 无
  - 根工程:typecheck/build exit 0;`pnpm test` 417/420(与 T1 相同的 3 条 ConPTY 台架用例因沙箱账户 `tasklist` 拒绝访问失败);`pnpm lint` 20 error 全在冻结的 `src/` 旧实现,`cli/` 零告警
  - 基线:c5feeb29
  - 评审:reviewer(独立)——Important 3 条:I1 Windows rename 撞读者句柄丢改动已修(2s 有界重试 + 守卫),I2 出参形状写进 spec 与 T2 契约,I3 原子写/mutate 抛错两条守卫已补并做反向验证;Minor 收 3 条(僵尸锁抢占式改名、`--branch/--base` 必须配 `--worktree`、strict 三态),范围复审判「闭合」。挂起 Minor 7 条:pid 存而未用/15s 阈值误杀挂起活锁(契约常量所限,已在 `lock.ts` 注释写明)、BOM/空文件当损坏留档、quarantine 不持锁可吞新文件、`addProject` 不归一化库内旧路径、`--space ""` 守卫用 `hasOwn` 钉实现、锁用例用常量反推期望且两子进程未必真重叠、`set-external --title ""` 未定义
  - 裁决:命令注册点从 `commands/index.ts` 移到 `cli/src/main.ts`(前者 ESM 循环依赖 TDZ,且会让 T1 的 `dispatch.test.ts` 撞重复注册),T3~T6 各在 `main.ts` 补一行副作用 import;测试过滤器 `pnpm -C cli test -- x` 在 pnpm 10.17.1 下 `--` 原样传给 vitest 使过滤失效,已把 T1~T7/T19/T20 契约里的命令统一改为 `pnpm -C cli test x`;项目侧 5 个内存函数落进 `store/records.ts`(测试 #15 seam 要求);评审提议的 10×20ms rename 预算改为 2s(实测读者句柄 1.2s,10×20ms 不够)
  - 变更登记:改过 spec.md(新增「命令出参」表)、tasks/T1/T2/T3/T4/T5/T6/T7/T19/T20.md(测试过滤器),T2 契约补出参形状与 flag 名;brief.md 未改
  - 结论:
    1. T3~T6 注册命令在 `cli/src/main.ts` 补副作用 import;参数解析用 `commands/index.ts` 的 `parseCommandArgs(args, flags[])` + `requireFlag`,`--force` 这类布尔 flag 要自己 `parseArgs`
    2. 所有写命令经 `updateStore(storePaths(), store => …)`,mutate 必须同步且不得嵌套调用;失败原文件不动、锁在 finally 释放
    3. Windows rename 对读者打开的目标会 EPERM,已在 `saveStore` 内置 2s/20ms 有界重试;下游不要绕过 `saveStore` 直接 rename
- 变更登记(T3 中) | spec 命令面写 `scan --project --agent`,但 T1 的 runCli 强制两段(组+action),`scan --project X` 会退 2。裁决:单命令组(scan/import/resume)且 argv[1] 以 `-` 开头时省略 action,直接派发该组唯一命令;组内注册第二条命令后省略 action 退 2;`scan --project` 的值是项目目录绝对路径(T11 的 projectPath),`import --project` 是 store 里的项目 id(两者语义不同,已写进 spec 命令出参表)。改动落在 `cli/src/commands/index.ts` 与新增守卫用例,四层文档由主管同步,不回门 1(brief 第 5 节第 16、17 条只定八组,未定 action 令牌是否可省;属 spec 落点)
- T3 agent 插件与五家扫描 | 完成 | commit 2ea3f66a
  - 实现者:subagent(worker)| 上下文 24% → 41%(任务后读数)
  - 测试层:模块内单测契约 5 条按文件拆成 8 个 it() 全绿(fixture 回放 5 / 空 home / 坏 jsonl / codex 取舍 / scan 命令)| 裁决守卫 1 条(单命令组省略 action 的正反两面)| 模块间集成 无(T7 承接)| E2E 无
  - 根工程:typecheck/build exit 0;`pnpm test` 417/420(同 T1/T2,3 条 ConPTY 台架受沙箱 `tasklist` 限制);CLI 全量 57 passed
  - 基线:e8db943a
  - 评审:reviewer(独立)——Important 1 条:五家里 antigravity/pi/kimi 缺 fixture 回放,已补 3 条并各做反向验证(改坏 fixture 字段 → 转红 → 还原);Minor M1 补 `scan bogus` 退 2 的反向断言并验鉴别力;M2(`matchProjectDir` 零覆盖)挂起,T4 随件补。范围复审判「闭合」
  - 裁决:spec 命令面 `scan --project --agent` 与 T1 两级分发冲突,按 A 案在 `runCli` 加窄规则——已知组 + 组内恰好一个命令 + argv[1] 以 `-` 开头时省略 action,直接派发;`scan --project` 是项目目录绝对路径(T11 的 projectPath),`import --project` 是 store 项目 id,两者语义不同,已在 spec 命令出参表写明
  - 变更登记:spec.md 命令出参表补 scan/import/resume 三行与「单命令组省略 action」规则;本文件在 T2 块下登记了 T3 进行中的同名裁决(本次正式落账)
  - 结论:
    1. `scan --project <绝对路径> --agent <id>` 出 `{candidates}`,只读、不碰 store;T11 回填直接消费
    2. 五家插件清单在 `cli/src/agents/plugins/index.ts`,顺序 claude/codex/antigravity/pi/kimi;`agentById` 支持 kimi 别名 `kimi-code`
    3. 环境变量 `SOLOPORT_AGENT_HOME` 可把 agent home 指到临时目录,fixture 已逐字复制进 `cli/src/agents/plugins/*/__fixtures__/`;旧 `src/` 零改动
- 变更登记(T4 中) | T4 契约写「在 `store.updateStore` 的 mutate 内调用 runImport」,但 `runImport` 是 async、T2 的 mutate 必须同步(锁内重读 → 同步改 → await save),机械照做会在微任务里追加会话而落盘文件不含它们,命令却报成功条数。裁决:命令层手动 `acquireLock → loadStore → await runImport → await saveStore → finally release`,使用 T2 既有 seam、不改 T2 文件;代价是扫描期间持锁,大历史可能让其他写者在 5s 上限内等锁超时,本期接受。属 spec 落点,不回门 1
- T4 历史会话导入 | 完成 | commit 100ec07b
  - 实现者:subagent(worker)| 上下文 25% → 47%(任务后读数)
  - 测试层:模块内单测契约 7/7 绿(首次/重复导入、cwd 四形状、孤儿、同 agent 同 id 不同目录、不同 agent 同 id、无扫描器)+ 裁决守卫 1 条(命令层落盘真有导入记录)+ 评审守卫 2 条(kimi/kimi-code 别名往返、标题与 activityAt 缺省)| 模块间集成 无(T7 承接)| E2E 无
  - 根工程:typecheck/build exit 0;`pnpm test` 417/420、`pnpm lint` 20 error 均与 T1~T3 相同(冻结的旧实现与沙箱 ConPTY 限制),CLI 全量 67 passed
  - 基线:2ea3f66a
  - 评审:reviewer(独立)——Important 1 条:命令层传别名原串污染 agentId 与去重键,已改为传 `agent.id` 并加 kimi/kimi-code 往返守卫;Minor M1 导入态从 `live` 改 `exited`(spec「会话结束标 exited」+ brief 第 5 节第 36 条),M2 补标题兜底与 activityAt 缺省用例;三项均做反向验证,范围复审判「闭合」
  - 裁决:契约写「在 `updateStore` 的 mutate 内调用 runImport」与 T2「mutate 必须同步」冲突,命令层手动 `acquireLock → loadStore → await runImport → saveStore → finally release`,不改 T2 seam;代价是扫描期间持锁,大历史可能让其他写者 5s 等锁超时,本期接受;坏项目 + 未知 agent 组合按 `PROJECT_NOT_FOUND` 优先(只影响错误呈现,不影响数据)
  - 变更登记:本文件已登记 T4 进行中的 async mutate 裁决,本次为正式落账;四层文档其余部分未改
  - 结论:
    1. `import --project <项目id> --agent <id>` 出 `{imported, skipped}`;别名必须先经 `agentById` 解析成 `agent.id` 再入库,否则去重键按拼写分叉
    2. 导入记录 `origin:'imported'` / `state:'exited'`;无 externalTitle 时 title 取 agent.name,无 activityAt 时字段整个缺省
    3. 导入是唯一会跨扫描持锁的写命令;T7 的并发用例若暴露 5s 等锁超时,优先把扫描挪到锁外而不是放宽去重语义
- T5 续接参数 | 完成 | commit 97cdd0b2
  - 实现者:subagent(worker)| 上下文 27% → 48%(任务后读数)
  - 测试层:模块内单测契约 7/7 绿(五家 resumeArgv 逐字一致、未知带/不带 command、无 external、null 退化等内嵌断言)| 评审守卫 1 条(null 退化桩直测)| 模块间集成 无(T7 承接)| E2E 无
  - 根工程:typecheck/build exit 0;根 test/lint 与 T1~T4 同(ConPTY 沙箱限制 + 冻结 src 的既有 error);CLI 全量 75 passed
  - 基线:100ec07b
  - 评审:reviewer(独立)——Important 1 条:null 退化只内嵌断言无法直测,已用导出 `registerAgents` 登记唯一 id 桩插件补 1 条用例并反向验证;Minor M1 补 `kimi-code → program:'kimi'` 别名断言;范围复审判「闭合」。M2(组级 `resume --help` 退 USAGE 2)挂起,T7 集成时裁决
  - 裁决:契约「修改 commands/index.ts」按既有架构口径落为 `resume.ts` defineCommand + `main.ts` 一行副作用 import,`index.ts` 零改动;具名 action 取 `build`(对齐 `buildResume`);一次瞬时 8 skipped 无留档,但最终连续两轮(实现者 + reviewer)75/75 稳定绿,按 Windows 文件可见性竞态采信
  - 变更登记:仅本文件 T4 块下新增 T5 完成块;四层文档其余部分未改
  - 结论:
    1. `resume --agent <id> [--external <id>] [--command <cmd>]` 出 `{program, args, unsupportedResume}`,别名经 `agentById` 归一后取 `agent.id`
    2. 未知 agent 有 `--command` 时原样返回 program + `unsupportedResume:true`;无 command 抛 `AGENT_UNKNOWN`;五家 `resumeArgv` 与旧插件逐字一致
    3. 单命令组省略 action 已可用;具名 action 为 `build`,`--help` 会显示它
- T6 worktree 建删列 | 完成 | commit cd9094c2
  - 实现者:subagent(worker)| 上下文 27% → 49%(任务后读数)
  - 测试层:模块内单测契约 10/10 绿(纯函数 6 / 服务 4,真实 git 临时仓库 + 注入 runner)| 评审守卫 1 条(重试耗尽)| 模块间集成 无(T7 承接)| E2E 无
  - 根工程:typecheck/build exit 0;根 test/lint 与 T1~T5 同(ConPTY 沙箱限制 + 冻结 src 的既有 error);CLI 全量 86 passed
  - 基线:97cdd0b2
  - 评审:reviewer(独立)——Important 1 条:非仓库根 `is-root false` 无自动化覆盖,已折进 create 用例的正反断言;Minor M1 空父目录半边、M2 `--force` 只收裸 flag 注释、M3 重试耗尽侧均补守卫;四项做反向验证,范围复审判「闭合」。挂起 M4(exclude 条目写在 add 之前,失败留一条无害幂等条目)、M5(git-runner 把信号杀死/maxBuffer 超限归一为 GIT_MISSING,仅诊断措辞);P2 `--force=true` 无自动化断言,后续可补
  - 裁决:命令注册按既有机制落 `main.ts` 一行(`commands/index.ts` 零改动);孤儿清理 `{dirExists:true,registered:false}→prune` 按契约规格钉死(与旧实现有意不同);`list` 只出 `.worktree/` 管辖内条目;create 前置仓库根闸门防半成品(brief 第 8 节授权项 5);真实文件锁只能注入模拟(有界重试 1.2s + 孤儿判定已钉调用序列)
  - 变更登记:仅本文件新增 T6 完成块;四层文档其余部分未改
  - 结论:
    1. `worktree create|remove|list|is-root` 四 action 必填,组有多命令不会走省略 action 规则; `--project` 是 store 项目 id
    2. 删除安全链:name 白名单 → `<项目>/.worktree/` 前缀守卫 → 只删目标目录 → `rmdir` 空父目录(失败忽略);孤儿只清项目内路径
    3. git 一律 `execFile('git', args)`,stdout/stderr 同收;脏改动无 force 退 `WORKTREE_DIRTY` 并透 git 原文,强删后分支保留
- T7 CLI 端到端验收 | 完成 | commit 5d8b0606
  - 实现者:subagent(worker)| 上下文 28% → 51%(任务后读数)
  - 测试层:模块间集成 6/6 绿(真子进程黑盒:全链路、失败封套、stdout 纯净、并发写、损坏恢复、旧应用回归)| CLI 全量 92 passed| 人工 1 项(根 typecheck/test/build 由 controller 实跑)| E2E 无
  - 根工程:typecheck/build exit 0;`pnpm test` 420 总数与迁移前一致;implementer 那次 420/420,controller 与 reviewer 复跑 417/420——3 条 ConPTY 台架因沙箱账户 `tasklist` 拒绝访问失败(单独跑同文件必红,与 T1~T6 基线相同),按环境限制采信,不计 T7 缺陷
  - 基线:cd9094c2
  - 评审:reviewer(独立)——Critical 0 / Important 0 / Minor 3(进程密集用例显式 60s 超时、`GIT_MISSING` 防 skip 分支未真跑、claude 桶名简化编码器前提注释),均挂起不阻断;黑盒纪律、六条覆盖、并发真并行、损坏留档逐字一致均核实
  - 裁决:红阶段删 `cli/dist` 复现「脚本未构建」;`beforeAll` 在 `cli/` cwd 跑 `corepack pnpm -C cli build` 等价;`runCliProcess` 旁拆低层 `spawnCli` 只为断言失败路径 stdout 为空,不属于绕过进程边界
  - 变更登记:新增 `cli/README.md`(八组命令、封套、两环境变量、构建/测试命令);仅本文件新增 T7 完成块
  - 结论:
    1. I1 八组命令面与封套端到端闭合,可交付给 I2 mod 经 `exec("node", [cli/dist/main.js, ...])` 调用
    2. 根 `pnpm test` 的 3 条 ConPTY 失败是沙箱环境限制,换机正常账号可复核;不要为它改旧 `src/`
    3. `cli/dist` 由 `.gitignore` 覆盖,T21 分发时要重新 `pnpm -C cli build` 并拷 JS 产物
- 变更登记(T8 中) | T8 契约授权 `view()` 的 ProjectRow/SessionRow 形状逐字照 T9 契约,与「implementer 只读自己的契约」冲突 → 允许 T8 仅读 T9 的两个 typedef,不读实现要求;属任务边界澄清,不改 brief/spec。`callCli` 的 CLI 绝对路径 T1~T7 未定 → 定按序探测 `<appHome()>/../cli/dist/main.js`(仓库自持 home 与 T21 发行布局)与 `<appHome()>/cli/dist/main.js`(CLI 拷进 home 的布局),用 `readTextFile(path) === null` 探测、只缓存找到的路径、失败保持只读并中文提示;后续 mod 共用此入口,不回门 1
- T8 观测器与记录同步 | 完成 | commit f0338bf9
  - 实现者:subagent(worker)| 上下文 29% → 52%(任务后读数)
  - 测试层:无自动化基座,模块内单测/集成/E2E 均无(契约如此);临时 harness 25 项断言全绿(身份归一/降级只读/park 哨兵/exited 不借壳)| 静态门 `herdr-app check home/mods/projects` exit 0 无告警| 人工 5 项待用户验证
  - 基线:5d8b0606
  - 评审:reviewer(独立)——Critical 1 条:OSC `app` 原串直存 agentId 与 CLI 插件 id 断链(claude-code/agy/kimi-code 等),已在 `cli.js` 加只读归一表并让写记录、adopt、标题门全过它;Important 3 条:降级只读未真停写(已加 runQueue 双检)、park 空 cwd 触发 `newProject("")` 反复失败(已改 park 哨兵抑制 create/exit)、exited 记录借同终端活壳(已让 exited 行只用记录自身 title/state);Minor M2 的 `gpui-kit.d.ts` 已删(它是 `herdr-app check` 副产物,检查会再生,提交前清掉)。范围复审判「闭合」
  - 裁决:允许 T8 只读 `tasks/T9.md` 的两个 typedef(依 T8 契约函数节授权);`callCli` 按序探测 `<appHome()>/../cli/dist/main.js` 与 `<appHome()>/cli/dist/main.js`,只缓存找到的路径、失败保持只读并中文提示;app→CLI id 归一表是静态映射,不读写文件、不引 npm,CLI 侧别名表不动
  - 变更登记:本文件在 T7 块下登记了 T8 进行中的 Q1/Q2,本次为正式落账;四层文档其余部分未改
  - 结论:
    1. I2 的 mod 只经 `callCli` 拿数据;CLI 路径探测规则后续 T9~T12/T16/T17 共用,不要在各自文件里再解析
    2. app→CLI id 映射在 `cli.js` 的 `AGENT_APP_ALIASES`,新增 agent 时同时改这里与 CLI 插件 aliases;未知 app 原样保留
    3. 本地实机必须让 `HERDR_APP_HOME` 指向与 `cli/` 同级的 `home/`(仓库 `<repo>/home` 即满足),否则观测器只读并提示
  - 待裁决(M1) | brief 第 5 节第 34 条要求「终端创建即建 shell 记录」,T8/T10 契约写「全新会话不预建记录,交给观测器自然创建」,两者方向冲突;按回退协议须用户在 T10 开工前裁决(记录创建时机影响验收项 I2-10/11 与 I1-13)
  - 遗留事项 | `herdr-app check` 会在 mod 目录再生 `gpui-kit.d.ts`(829KB),提交前已删;要在 `.gitignore` 或 T21 分发时排除,避免误入库/随包发布
- T9 项目树与会话行 | 完成 | commit ae64ee8f
  - 实现者:subagent(worker)| 上下文 31% → 53%(任务后读数)
  - 测试层:无自动化基座(契约如此);临时 harness 86 项纯逻辑断言全绿(常量逐字、rail 160 边界、两独立共享键、stale 10s、图标 tint、⑂/提亮/无动画、锚点)| 静态门 `herdr-app check home/mods/projects` exit 0| 人工 5 项待用户验证
  - 基线:f0338bf9
  - 评审:reviewer(独立)——Critical 0 / Important 0 / Minor 4 挂起:rail 不做显示更多截断、`项目` 标题行缺「+」入口(T10 补)、`this.hover.session` 死字段、折叠箭头依赖出厂 `workspace-chrome/chevron-*.svg` 而仓库 home 暂无该目录(T19 validateHome 纳入校验)
  - 裁决:rail 模式不做「显示更多」截断(图标列无文字位点不开,截断会永久藏会话);不渲染无行为的「+」锚点,添加项目入口归 T10;T9 不重算标题,直接用 T8 view 的 title
  - 变更登记:本文件新增 T9 完成块;四层文档其余部分未改
  - 结论:
    1. D4 视觉常量逐字落在 `rows.js` / `rail.js` / `tree.js`,项目行不显示分支,worktree 分支前 `⑂`,working 只提亮无动画
    2. 折叠/展开是 `projects.collapsed` 与 `projects.expanded` 两个独立 shared 键,T9 不写文件
    3. 行内「+」/「⋯」/右键/点击只留锚点,内容分别由 T10/T11/T12 接;五个 SVG 与 `src/main/agents/plugins/<id>/icon.svg` 逐字节一致且源零改
- 变更登记 | 用户 2026-12-05 裁决 T8 评审 M1:brief 第 5 节第 34/35 条(建终端即建 shell 记录、agent 接管复用)与第 53 条(全新会话不预建记录)冲突,按 34/35 执行;新增 `DECISIONS.md` J-014 取代第 53 条,brief 本轮冻结不改、门 3 收尾统一修订。同步改 `spec.md`「数据怎么进」与覆盖分布(人工 53→54)、`tasks/T10.md`(完成标准 1、处理策略、接口消费、函数注释、开发步骤 4~8、人工第 5 条)与 plan T10 人工 4→5;不回门 1(用户裁决已覆盖该冲突)
- T10 新建会话菜单与 space 复用 | 完成 | commit d9b68e00
  - 实现者:subagent(worker)| 上下文 34% → 43%(任务后读数)
  - 测试层:无自动化基座(契约如此);证据 = `herdr-app check home/mods/projects` exit 0 + 全目录 tsc 差值(基线 61 条诊断 → 修复后 60,仅少 C1 的 `TS2304: Cannot find name 'run'`,零新增;`TS2304/TS2305` = 0)| 人工 5 项待用户验证
  - 基线:ed1c70c5
  - 评审:reviewer(独立)首轮 **BLOCK**:Critical 2(①`run` 未 import 使新建会话主链必然 ReferenceError 被自家 catch 吞掉;②`cx.open_dialog`/`cx.close_dialog` 属 `Window` 不在 `Context`,点「+」即 TypeError),Important 2(`tab.new` 的唯一名未清回会永久显示在标签栏;从弹层无 owner 地 spawn 可能随弹层释放被取消)。修复轮 1 全部收掉:C1 补 import、C2 改 `window.*` 且删假形参并补 `@param {Context}` 让回归可抓、I1 反查到 tab 后 `tab.rename {name:""}`、I2 改 `cx.spawn(..., {owner:null})` 先起任务再关弹层。**复审降级**:复派的 reviewer 两次超时未回(provider 侧),该轮改由 controller 自审(非独立)——已核 `run` 已 import、`window.*` 已用、`tab.rename` 在建设录之前、`owner:null` 存在、check exit 0、`TS2304/2305` = 0;独立性缺口留给门 3 终审补
  - 裁决:`cx.open_dialog` 无 anchor 能力,菜单用 gpui-kit 原生 dialog(居中、Esc/点外关闭),放弃「锚定行内弹层」;不改 `main.js` 走 openOverlay 泵版(超 T10 文件清单且会把开终端压到 1s 采样节拍);`resolveSpace`/`openNewSession`/`openAgentMenu` 多一个 `cx` 形参(cx 只在调用栈里用,不持有,符合红线)
  - 变更登记:本文件改 T10 人工 4→5(J-014 追加一条人工用例);`spec.md` 与 `tasks/T10.md` 已在上一提交(ed1c70c5)按 J-014 同步
  - 结论:
    1. `herdr-app check` 只加载与渲染视图,**不查未执行分支的标识符与 `Context` 成员**,不能当正确性证据;mod 侧核查口径 = 「临时 jsconfig + 两份 d.ts 跑 tsc,看目标类别是否 0、与基线比是否零新增」(构造方式见 `.review/T10-report.md`)
    2. `open_dialog`/`close_dialog` 属全局 `window`;`Context` 只有 notify/bind_keys/spawn/sleep/timer 等;弹层里 select 完要先起任务(`owner:null`)再关弹层
    3. 唯一名既要清回 space(`space.rename`),也要清回 tab(`tab.rename {name:""}`),否则标签栏永久显示 `soloport-new-…`
  - 挂起 Minor | `theme()` 返回 `Record<string,string>` 与 gpui-kit `Color = #${string}` 不兼容,全目录 14 条类型面噪音;`hc(["label"])` 不查退出码;cwd 反查命中未写回 `set-space`;`projects.newSession` 仍是死钩子(T17 接);数字键焦点需实机验
- 暂停点 | 2026-12-06 首次暂停(完成 T19),T1~T19 全部完成,下一步 T20(产品布局):`home/layouts/soloport.json` 从 0.1.20 `main.json` 派生,七个 mod 全接上;开工前记得:①**T20 必须处理 herdr 内置 mod 引用**(tabs/pane 等不在 home/mods 下),否则 `validateHome` 的 `validateLayoutMods` 会转红;②T20 给 `soloport-chrome` 块补 `window_drag:true`(T17 seam);③mode 侧真实类型核查用「临时 jsconfig + 两份 d.ts 跑 tsc、比基线零新增」的口径(`herdr-app check` 不查未执行分支);④`herdr-app.exe` 全路径 `/c/Users/Lenovo/AppData/Local/Programs/herdr-app/herdr-app.exe`,check 会再生 `gpui-kit.d.ts`(已在 `.gitignore` 排除);⑤**实现者/评审模型统一 workbuddy/deepseek-v4.1-flash(用户 2026-12-06 指令);⑥弹层方法只在全局 `window`(`globalThis.window`),从 herdr 导入 `window` 会遮蔽它
- 挂起清单(门 3 汇总用) | T1:锁文件 libc 噪声、注册表 reset seam、`project --help` 退 2;T2:pid 存而未用/15s 阈值、BOM 与空文件当损坏、quarantine 不持锁、`addProject` 不归一化旧路径、锁用例用常量反推;T3:`matchProjectDir` 曾零覆盖(T4 已补用例);T6:exclude 条目写在 add 之前、git-runner 把信号杀死归一 GIT_MISSING、`--force=true` 无断言;T7:进程密集用例无显式超时、`GIT_MISSING` 防 skip 分支未跑;T9:rail 不做显示更多截断、标题行「+」由 T10 补、`hover.session` 死字段、折叠箭头依赖出厂 `workspace-chrome`;T10:`theme()` 与 gpui-kit `Color` 14 条类型噪音、`hc label` 不查退出码、cwd 反查命中未写回 set-space、`projects.newSession` 待 T17 接;T13:预览 `Editor` 点左键会夺焦点(宿主行为,实机判是否接受)、`MARKDOWN_EXT`/`PREVIEW_LIMIT` 导出无外部消费者、图片缓存会话内只增不减、WSL 下图片预览必失败;T14:弹层驱动的写不经部件写锁、未跟踪文件无「丢弃」也无 `+/−` 计数、纯暂存文件的「丢弃」是静默 no-op、`MM` 只出一个按钮、`anchorLine` 只定位首个改动行、无 HEAD 时「取消暂存」失败、弹层动作靠 500ms 定时器刷新、`palette`/`dialogs`/`dialogButton`/`closeSelf`/`errorText` 在两个新文件里重复;T15:`titleOf` 与 T9 会话行标题权威不同源、`agents.collapsed` 表只增不减、A↔B 互指 parent 会把两行都藏掉(病态数据,出厂蓝本环形保护都没有)、`renderAgentRow`/`statusDot` 只在本 mod 内消费;T16:rail 形态没有设置入口(空态与标题行各有一处)、`DEFAULT_THEME` 兜底会把 `github-dark` 卡画成已选中、5 色横条第 3/5 格同色(accent 即 ansi4,契约所定)、两控件并发写的回包可能闪一次旧值、自绘控件无 a11y 语义、`cli.js` 双副本有漂移风险;T17:T20 要给 `soloport-chrome` 块补 `window_drag:true`、Ctrl+N 消费走 1s 采样泵有延迟、`soloport.selectedProject` 只在添加/聚焦时写(点选既有项目行不更新)、macOS 系统三灯不走 T17 关闭确认(目标平台 Windows);T18:macOS AppleScript 正文换行未处理、系统通知退出码 0 不等于真的显示(AUMID/专注助手)
- 挂起清单补记(T20) | `soloport-tabs/main.js` 的 `// Why` 有一行悬在 selection 同步块上方(应挪到 `compact` 处)、`validate.ts` 的 `validateLayoutMods` docstring 未提固定值判据;`preview` 仍指 `mods/sheet-tabs/preview.svg`(分发包若无该目录则布局选择器缺缩略图,不影响加载);`SHIPPED_MODS` 与 0.1.20 绑定且 `existsSync` 把同名空目录也算存在;`props.bare` 去掉后是否「框套框」、克隆引用的出厂 svg 与根 `toast` 能否运行时生效、`herdr-app check` 盖不住的视觉项,全部留 T22 冒烟
- 挂起清单补记(T21) | `dist.mjs`:异常分支里再 `rm` 可能二次抛出、`home` 黑名单只认两个文件名(`layouts/`/`themes/` 只查存在性不查内容)、未检 `cli/dist` 是否过期(改了 CLI 源码没重 build 会打进旧产物)、`Rename` 未检错、`set` 未加引号(路径含 `&` 会断);`make-installer`:`VI_VERSION` 对预发布版本可能非法、`.nsi` 的 ANSI/1024 字符假设、`scripts/*.mjs` 触发 19 条 `explicit-function-return-type` error(建议单开 chore 给 `**/*.mjs` 关该规则);`Soloport.cmd` 的中文 `rem` 行在 GBK 代码页下是乱码(仅乱码、不改语义);**新安装器与旧 Electron 版装到同一 `%LOCALAPPDATA%\Programs\Soloport`、写同一 HKCU 卸载键**,T22 装之前必须先裁决「先卸旧版」还是「改安装目录」
- 挂起清单补记(T25/T26) | 每次启动右下角都会弹 herdr 自带的「Updated to 0.1.20 / What changed」更新说明 toast(`home/update-notes.json` 的 `presented` 一直为空),观感上像产品在自更新,要不要预置「已看过」标记待定;agent 菜单 popup 的高度按缓存行数算(`9*30+70`),缓存未填充时用满 9 行;弹层 `init` 期 `location()` 为空是**核心上报时机**问题(本轮用 10×100ms 重试绕过,根因未查);T25/T26 只有自审 + 真机截图,没有独立 reviewer(弹层全部重写,门 3 终审要看一眼);`openOverlay` 的 `modal` 对 Esc 无效(宿主仍允许 Esc 关闭提交中的弹层)
- T11 续接、聚焦与标签认领 | 完成 | commit 9b8bcac5
  - 实现者:subagent(worker)| 上下文 43% → 47%(任务后读数)
  - 测试层:无自动化基座(契约如此);证据 = `herdr-app check home/mods/projects` exit 0 + 全目录 tsc 与 T10 基线 60 条逐类相同(零新增、`TS2304/2305` = 0)+ 回填与认领的桩驱动断言(修复轮 19/19)
  - 基线:7d6f03f6
  - 评审:reviewer(独立)——首轮 0 Critical / 4 Important / 7 Minor,四条都收:①同一记录被两条 tab 贴同一标签会让观测器每轮交替 adopt、1Hz 写记录(实测复现),已加 `opening` in-flight 与「已有活终端/别的 tab 持标签则只 `terminal.show` 聚焦」;②回填资格锁命中即丢待办会漏回填甚至串写,已改按 `sessionId` 排队 + 并发上限等待 + `taken` 去重;③回填绕过 T8 降级只读,已加 `degraded` 门;④`activityAt` 全缺时「任取一条」会写错对话,已改为不写回只记日志。范围复审判「闭合」。挂起:P2 降级前已 spawn 的回填有 120s 尾巴、`taken` 只增不减、日志措辞过宽;Minor M1~M7 未动
  - 裁决:`scan --project` 用**实际续接目录**(worktree 会话才与项目目录不同);worktree 存在性用 `worktree list` 的 `dirExists` 而不是 `is-root`;`openSession` 扩参 `(s, ctx, cx)` 并返回 `{focused, folder, fallback}`,另加 `openSessionById` 给 `rows.js` 点击;回填任务由 `main.js` 泵 ownerless spawn(`backfill.js` 多 `queueBackfill`/`takeBackfillJobs` 两个导出);`tree.js` 未改(会话行点击在 `rows.js` 已够)
  - 变更登记:本文件新增 T11 完成块;四层文档其余部分未改
  - 结论:
    1. 活会话判据必须是「`terminalId` 仍在 `terminals()` 且该 tab 的 pane `app` 非空」,否则重启后的干净 shell 会被当成活会话
    2. 认领链固定顺序:反查 tab → `tab.rename {name:""}` 清唯一名 → `hc` 贴 `soloport.session=<id>` → `record claim`;贴标签前必须先查「是否已有别的活终端持有该标签」,否则观测器来回震荡
    3. 回填宁可不写也不写错:候选缺 `activityAt`、早于启动时间、已被别的记录认领、本轮已挑走,任一命中都不写回
- T12 右键菜单与删除确认 | 完成 | commit 4ac7ff54
  - 实现者:subagent(worker)| 上下文 44% → 51%(任务后读数)
  - 测试层:无自动化基座(契约如此);证据 = `herdr-app check home/mods/projects` exit 0 + 全目录 tsc 与 T11 基线 60 条逐类相同(零新增、`TS2304/2305` = 0)+ 桩自检 77/77(条目表、confirm 接线、删会话顺序、导入、改名、建 worktree 执行链、起点必填、空名拒绝)
  - 基线:9b8bcac5
  - 评审:reviewer(独立)首轮 **BLOCK**:Critical 2(①重命名必失败——出厂 `prompt` 提交时用 `run(name, {...args, name:text})` 带出文本,而 `nextCommand()` 只回命令名,于是 `renameProject(id, undefined)` 恒走「名称不能为空」;②「起点分支」留空必失败——弹层说不填默认 HEAD,CLI 侧 `--base` 必填,结果目录已建、终端已开、记录没建)、Important 2(①菜单先开弹层后取数据,`cx.notify()` 只重绘本视图、弹层不保证重绘;②移除项目不关终端,残留活终端会被观测器自动收养重建项目)。修复轮 1 全部收掉:重命名改自绘单输入弹层并新增 `rename-dialog.js`、命令面收回契约四条、起点分支改必填、菜单改「先取数据再开层」、移除项目先 kill 其下活终端;范围复审判「闭合」。P2 三项挂起(`state.loading` 在开层前恒 false、无按 id 关弹层的 API、别家弹层叠层时 `close_dialog` 会关最上层)
  - 裁决:获准破例改 `main.js` 两行(import + `startCommandLoop(cx)`,命令循环必须挂在 shown 副本的 `init()`),业务分支全在 `confirm-dialogs.js`;起点分支本轮在 T12 内改必填,CLI 缺省取 HEAD 留到门 3 评估(避免动 T2 已提交的 `--base` 必填用例);移除项目先关其下终端属 spec 落点裁决(不杀就会被第 39/40 条自动收养,用户会看到「删不掉」),confirm 文案末尾追加「该项目下正在运行的终端会被关闭。」;删会话遇脏改动中止时终端已停、记录仍在,文案按事实写
  - 变更登记:改 `tasks/T12.md`(创建清单加 `rename-dialog.js` 并注明理由;`CONFIRM_REMOVE_PROJECT_DETAIL` 同步追加终端一句);本文件勾选 T12 并加本块
  - 结论:
    1. `<mod>.<command>` 只回命令名,任何「需要用户输入文本」的流程都不能靠 confirm/prompt 回传,要么自绘弹层(见 `rename-dialog.js`)要么把文本写进 `shared(PENDING_KEY)` 后自己取
    2. 弹层必须「先取数据再 `window.open_dialog`」;`cx.notify()` 只重绘本视图,弹层不会跟着刷新
    3. 破坏性操作三条链固定:删会话 = kill → `worktree remove` → `session remove`;移除项目 = 先 kill 其下活终端 → `project remove`;建 worktree 会话 = `is-root` → 自绘对话框(名称与起点分支均必填)→ 创建中禁用 → `tab.new` + T11 认领链
- T13 Files 面板 | 完成 | commit 027e666f
  - 实现者:subagent(worker, magpie/workbuddy/deepseek-v4.1-flash)| 上下文 未记 → 19%(任务后读数)
  - 测试层:无自动化基座(契约如此);证据 = `herdr-app check home/mods/soloport-panels` exit 0 + 新目录 tsc 16 条诊断全为 `TS2345`(`theme()` 颜色类型噪音,`TS2304/2305` = 0,类别集与 projects 基线同)+ herdr 符号导入审计 clean | 人工 4 项待实机(T20 布局接入后才有面板入口)
  - 基线:b94dbef3
  - 评审:reviewer(独立)——Critical 0 / Important 1 / Minor 8。Important 1:`renderPreview` 的 Editor 保留态不能在渲染相位建(宿主 `refuse_creation_in_render`),原写法「未命中在 render 里补建」必然落空,而 T14 直接消费会静默丢语法高亮 → 处置:spec 契约表补 `panels.primePreview` 与 `panels.openInVSCode`,T13/T14 契约写明「首次渲染前必须预热」,`files-preview.js` 头部注释改成事实。Minor 收 6 条(上下文切换补 `watchFolder` 取消、列目录错误去掉 `Error:` 前缀、图片过大/拷贝失败改专属说明行、预览编辑器跟 `settings()` 的字号字体、`primePreview` 注释改指新契约、撤销「未命中补建」的说法);挂起 2 条见挂起清单
  - 裁决(controller 修复轮,在 implementer 报告之后):①herdr 的 `image()` 只读应用目录,本地图片先拷进 `appHome()/soloport-preview/` 再按相对路径渲染(登记 J-015),`renderPreview` 同时改为 error 优先于扩展名分流;②「在 Changes 中查看」不设入口(单独交付时是死按钮),Changes 侧由 T14 的「查看文件」承担;③`T13.md` 涉及文件补 `jsconfig.json` 与 4 个从出厂 `mods/files/` 拷入的 svg,spec 数据结构补「面板视图模型」4 个类型(原契约指向的 spec 节原先为空)
  - 变更登记:spec.md(模块契约表 +2 行、数据结构 +「面板视图模型」块)、tasks/T13.md(生产清单 +`primePreview`、函数节 +`primePreview`、涉及文件 +`jsconfig.json`/4 svg、步骤 5 收窄)、tasks/T14.md(消费清单与步骤 5 +`primePreview`)、DECISIONS.md(新增 J-015)、本文件;brief.md 未改
  - 结论:
    1. `image()` / `svg()` 只认应用目录内的相对路径(`AppAssets` 拒绝对路径与 `..`,Windows 盘符还会先被当成 URI);要显示用户图片必须先拷进 `appHome()`,且文件名带序号,gpui 的图片缓存以资源路径为键
    2. 预览保留态(`EditorState`)只能在任务里建:渲染相位建态被宿主抛掉,`primePreview` 已是契约接口,T14 首次渲染前必须先调它,否则静默退成无高亮纯文本
    3. 面板不夺终端键盘焦点靠「不建 Input / 不取 focus_handle」;`Editor` 预览点左键会聚焦(宿主行为,出厂 files 同款),实机判是否影响终端输入
- T14 Changes 面板 | 完成 | commit 6b364f39
  - 实现者:subagent(worker, magpie/workbuddy/deepseek-v4.1-flash)| 上下文 19% → 26%(任务后读数)
  - 测试层:无自动化基座(契约如此);证据 = `herdr-app check` exit 0 + 新目录 tsc 零诊断(目录内 16 条 `TS2345` 全在 T13 的 `files-preview.js`/`files-tree.js`,`TS2304/2305` = 0)+ herdr 符号导入审计 clean + 桩宿主 harness 58 条断言全绿(真实临时 git 仓库,controller 复跑)| 人工 4 项待实机(T20 布局接入后才有面板入口)
  - 基线:027e666f
  - 评审:reviewer(独立)——首轮 **BLOCK**:Critical 1(三个自绘弹层全部打不开:`dialogs()` 取的是 herdr 导出的 `window()` 读数函数,弹层方法实际挂在**全局** `window` 上,导入同名符号把全局遮蔽了;check 与桩宿主都盖不住)、Important 2(提交与暂存两个「忙」旗标互不相斥,会撞 `index.lock`;`refreshIfDue` 丢了 `busy` 守卫,写操作中会把半截状态刷上屏)。修复轮 1 全收:C1 改 `window as windowInfo` + `globalThis.window`(两个文件),I1/I2 补守卫,另收 Minor 4 条(watch 挂仓库根、`currentBranch` 失败返回 null 不再误判换分支、非仓库分支清 error、切目录重置 `busy`/`committing`、提交后清输入框加上下文守卫)。复审(新上下文,`:low`)判「八条全部 ADDRESSED / 无新增 Critical/Important / 可提交」,并点出 1 条新 Minor(旧上下文的 `finally` 会放掉新上下文的写锁)→ 修复轮 2 用 `this.context === context` 收掉
  - 反向验证:C1 的鉴别力靠改桩宿主取得——桩原先把 `open_dialog` 挂在 herdr 的 `window` 读数函数上(正是它掩盖了 C1);改挂 `globalThis.window` 后,代码未修时 harness 抛 `TypeError: dialogs(...).open_dialog is not a function`,修完 58 条全绿
  - 裁决:①三个弹层(丢弃确认 / 分支切换 / 新建分支)一律**自绘**,不用出厂 confirm/prompt(`nextCommand()` 不回参数,T12 已踩);②「查看文件」切内容视图前必须 `primePreview`(渲染相位建态被宿主拒绝);③Changes 内容视图里的图片复用 T13 的 `materializeImage`(`image()` 只读应用目录,见 J-015),为此把它从 `files-tree.js` 导出;④未跟踪文件的「丢弃」等于删文件,超出 `restore` 语义,不给入口;⑤弹层驱动的写不经部件的写锁,登记为挂起
  - 变更登记:改过 `tasks/T14.md`(涉及文件补 `files-tree.js` 的导出)、本文件;`spec.md` 未改(契约表 `panels.refresh` / `panels.stageFile` 一行已覆盖本任务写操作面,新增导出都是 mod 内共享)
  - 结论:
    1. 弹层方法只在**全局** `window` 上:从 herdr 导入 `window` 会遮蔽它——读数用别名 `windowInfo()`、弹层用 `globalThis.window`;桩宿主必须照宿主真实形状写,否则自检会放过这类错误
    2. 面板三类写操作(stage/unstage/commit)用 `busy`/`committing` 互斥,写操作期间定时器不发 `git status`;`git status --porcelain -z` + `diff --numstat -z` 覆盖 `MM`、纯暂存、`??`、无 HEAD 四种形状
    3. 未跟踪文件没有 `+/−` 计数(蓝本靠打开文件回写),纯暂存文件的「丢弃」是静默 no-op(`restore` 对索引区无动作)
- T15 Agents 区 | 完成 | commit b2d30af4
  - 实现者:subagent(worker, magpie/workbuddy/deepseek-v4.1-flash)| 上下文 26% → 待读
  - 测试层:无自动化基座(契约如此);证据 = `herdr-app check` exit 0 + 新目录 tsc **0 条诊断** + herdr 符号导入审计 clean + 桩宿主 harness 50 条断言全绿(controller 复跑)| 人工 2 项待实机(T20 布局接入后)
  - 基线:6b364f39
  - 评审:reviewer(独立)——规格符合 ✅ / 代码质量 **需修复**:Critical 1(`helpers` 布局默认折叠时「展开助手」是空操作——`writeCollapsed` 用 `delete` 表达展开,而读路径 `undefined` 就回落 `byDefault`,点了等于没点,`choice === false` 成死代码),另 Minor 5。修复轮 1 收掉 C1(始终落布尔)+ 3 条 Minor(自指 parent 的 `seen` 预置根、助手 `done` 按 idle 计权、`Program.icon` 基准注释);复审(新上下文 `:low`)判「P1 ADDRESSED、无新增 Critical/Important、可提交」,另点 5 条 P2 → 修复轮 2 收掉其中 3 条(JSDoc 与实现对齐、互指注释窄化、home 用词),`.gitignore` 加 `home/mods/*/gpui-kit.d.ts`(830KB 派生文件不入库),其余登记为挂起
  - 反向验证(C1):桩宿主断言改成「显式 false 且另一半保留」并补一条「布局默认折叠 + 点一下应真展开」;把 `writeCollapsed` 临时改回 `delete` 形式 → 3 条断言转红(含该症状本身);改回 `target[key] = folded` → 50 条全绿
  - 裁决:①折叠箭头用文本字形 `▸`/`▾`,不引入 svg 资产(资产归 T19/T20,T9 已登记该挂起);②分组四组中文(需要你/已完成/进行中/空闲),组内按权重 + `seq` 倒序,每次 render 调一次 `setAgentOrder`;③rail 的「»」在块底部(与出厂 `sheet-agents-expand` 同形),点击 `layout.resize {id:sidebar,px:268}`;④未移植出厂的 pinned(靠 `hc label`)、相对时长(需每秒重渲)、顶部标题行;⑤`jsconfig.json` 用与另两个 mod 一致的最小形态
  - 变更登记:改过 `spec.md`(契约表 +`agents.renderAgents`/`agents.statusDot` 两行、数据结构 +「Agents 区视图模型」、共享键 +`agents.collapsed`)、`tasks/T15.md`(涉及文件 +`jsconfig.json`、函数节 +`renderHelperRow`)、`.gitignore`(mod 内的 `gpui-kit.d.ts`)、本文件;brief.md 未改
  - 结论:
    1. 跨 mod 生产面只有整块 `View`:herdr 不支持跨 mod import,`renderAgentRow`/`statusDot` 只在本 mod 内消费(T20 只能挂载 View,不能 import)
    2. 折叠态一律写显式布尔(不删键):共享键里的「展开」必须是 `false`,删键会被布局默认值重新接管
    3. live 数据(agents/terminals/focus/shared)变化时宿主会重跑 `render`,不需要自己注册 timer 轮询
- T16 设置弹窗 | 完成 | commit 2519adef
  - 实现者:subagent(worker, magpie/workbuddy/deepseek-v4.1-flash)| 上下文 32% → 待读
  - 测试层:无自动化基座(契约如此);证据 = `herdr-app check` exit 0(settings 与 projects 两个 mod 各一次)+ 新目录 tsc **0 条诊断** + projects 全量仍是基线 60 条(类别集逐类相同)+ 桩宿主 harness 20 条断言全绿(controller 复跑)| 人工 2 项待实机(T19 的主题文件就位后)
  - 基线:b2d30af4
  - 评审:reviewer(独立)——规格符合 ✅ / 代码质量通过,但点出 2 条 Important:①**外观固定的窗口下 3 张浅色主题卡点了是静默空操作**(`app.theme` 只写当前外观那一半,出厂 UI 靠过滤规避)②设置入口只在「有项目且非 rail」时存在,空库首启没有入口(I3.1 的验收场景)。修复轮 1 全收:浅色卡按 `settings().dark` 灰显并挡点击、空态把齿轮与「+ 添加项目」放同一排;另收 3 条 Minor(单键回写避免另一控件的乐观值闪回、`knownAgents()` 失败且缓存为空时不再说「取自上次缓存」、持久化落点注释改对),spec 共享键 `projects.agents` 的「谁读」补上设置弹窗
  - 反向验证(Important ①):桩 harness 里「点主题卡」改成点明暗相符的卡,并新增「深色外观下点浅色卡不写 app.theme」断言;把判据临时改成取反(`light !== dark`)→ 3 条断言转红;改回 `light === dark` → 20 条全绿
  - 裁决:①**主题持久化只走 `run("app.theme")`,不写 CLI `settings set appTheme`**(CLI 只认两键,不改 `cli/`);②弹窗做成 overlay mod,`openOverlay({mod,kind:'dialog',width:520,height:420})`,关闭 `closeOverlay(props().overlay)`,Esc 归宿主;③齿轮落 `projects/tree.js` 的标题行 + 空态各一处(rail 形态没有标题行,登记为挂起);④`cli.js` 照 §check 的先例整份拷入并剪裁(跨 mod 不能 import);⑤下拉与开关自绘(与出厂自绘开关同视觉),不用 gpui-kit 的 `Select`/`Switch`
  - 变更登记:改过 `tasks/T16.md`(涉及文件 +`cli.js`/`jsconfig.json`、处理策略与不变量按裁决改写)、`spec.md`(共享键 `projects.agents` 的读方)、本文件;brief.md 未改(第 6 节第 1 条:本期未追加产品设置字段)
  - 结论:
    1. `app.theme` 按明暗分槽写:异明暗的主题卡必须灰显挡点击,否则是静默空操作;当前主题名读 `settings().theme`
    2. 产品设置只有两键(`defaultAgentId` / `closePromptDismissed`),写回只回写自己那一键,避免另一控件的乐观值被整份回包盖回去
    3. 入口可达性要看「最干净的场景」:空库首启、rail 形态、非仓库目录各走一遍,别只在有数据时验证
- T17 命令接收器与自绘标题栏 | 完成 | commit 9a0028e6
  - 实现者:subagent(worker, 会话模型)| 上下文 30% → 待读 —— 这是「改用会话模型」口径生效的第一个任务(原 `magpie/workbuddy/deepseek-v4.1-flash` 限流)
  - 测试层:无自动化基座(契约如此);证据 = 三个 `herdr-app check`(controller / chrome / projects)全 exit 0 + 两个新目录 tsc 各 0 条诊断 + projects 全量改动前后均 60 条(类别集一致,零新增)| 人工 4 项待实机(T20/T22)
  - 基线:2519adef
  - 评审:reviewer(独立)——规格符合 ✅ / 代码质量通过 / **Critical 0 / Important 0 / Minor 4**(T20 拖动属性单点依赖、Ctrl+N 走 1s 采样泵有延迟、`soloport.selectedProject` 写入面窄、macOS 关闭确认天然缺位),全部挂起不阻断;关窗链已用出厂 confirm 的 `run(p.command.name)` 与 `commands.rs` 的 `window.close` 坐实
  - 裁决:①controller 收 `ctrl-n`(防御别名 `new-session`)只 `setShared("projects.newSession",{projectId,at})`,projectId 取 `shared("soloport.selectedProject")`,空则不写不闪错,projects 侧靠 `at` 去重后调 `openAgentMenu` 且启动时记下旧 at(持久化信号不误弹);②关窗确认用**出厂 confirm**(`command:{name:"window.close"}`,全局命令不经 nextCommand),「不再提示」由 T16 设置弹窗预写 CLI store、chrome 只预读;`dismissed||count===0` 直接关窗;③活终端计数取 `terminals().filter(state==='live').length`,取不到按 0,设置读失败按未勾;④拖动靠 T20 布局块的 `window_drag:true`,herdr 无 window drag 命令,mod 不臆造
  - 变更登记:仅本文件勾选 + 完成块;四个新文件/目录均为计划内,契约与 spec 未改
  - 跨任务 seam(留给 T19/T20/T22):①T19 的 `keys.json` 必须把 `global.ctrl-n` 绑到 `soloport-controller.ctrl-n` 或 `.new-session`,否则 `nextCommand()` 回名不在集合内静默无动作;②T20 给 `soloport-chrome` 块补 `window_drag:true`(契约 T20 只写了 sidebar-top),否则标题栏显示正常但拖不动
  - 结论:
    1. 出厂 confirm 的 `yes()` 是 `run(p.command.name, p.command.args)`,关窗这种无参命令可以放心交给它;`nextCommand()` 只回命令名的坑只影响「需要回传文本/参数」的流程
    2. `setWindowTitle("Soloport")` 只在 `init()` 且非 `checking()` 时调一次,render 不调,全 home 无第二处争用
    3. Ctrl+N 的消费挂在 1s 采样泵上(`SAMPLE_MS`),按键到弹菜单最多约 1 秒,属可接受手感;唯一写入面是 `soloport.selectedProject`,点选既有项目行不更新它(T9/T10 既有 seam)
- T18 通知呈现 | 完成 | commit 232ff5a5
  - 实现者:subagent(worker, 会话模型)| 上下文 34% → 待读
  - 测试层:无自动化基座(契约如此);证据 = `herdr-app check` exit 0 + 新目录 tsc 0 条诊断 + 桩宿主 harness 10 条断言全绿(controller 复跑)| 人工 2 项待实机(T20/T22)
  - 基线:9a0028e6
  - 评审:reviewer(独立)——规格符合 ❌ / 代码质量需修复 / Critical 0 / **Important 1** / Minor 3。Important:`psQuote` 正则 `/['‘’‚‛]/g` 把四种弯引号也双写,会使含 `’` 的会话名显示成 `’’`,违反「不改写通知内容/标题含会话名」→ 修复:正则收窄为 `/'/g`,注释同步改为「只有 ASCII ' 是定界符需双写,弯引号是普通字符」;反向验证:harness 断言改成「弯引号原样」,临时改回旧正则 → exit 1(断言转红),改回 → 10/10 全绿。复审(新上下文)判 ADDRESSED / 无新增 → 可提交。Minor 3 挂起(macOS `appleString` 未处理换行、`closeOverlay` 异常并入失败判定无害、`jsconfig.json` 无害补件)
  - 裁决:①「正在看该会话时不打扰」由 herdr 的 `notify()` 前置判断保证,本 mod 不再二次判断、无法从 props 反查聚焦会话;②窗口内 toast 与系统通知互斥:init 里 `deliver(p)` 成功即 `closeOverlay`,失败保留窗口内 toast 并置 failed 显示「系统通知不可用」,渲染始终先画窗口内 toast 避免空窗;③Windows PowerShell 走 `Windows.UI.Notifications`(ToastText02,title 进 Item0、body 进 Item1),`exec` 带 5s 超时,mac `osascript`、Linux `notify-send`,平台不明/失败返回 false 不重试;④窗口内点击先 `run(action)` 再 `closeOverlay`(无 action 也关层),图标缺失用 level 对应主题色方块兜底
  - 变更登记:仅本文件勾选 + 完成块;五个新文件均为计划内,契约与 spec 未改
  - 结论:
    1. PowerShell 单引号串只有 ASCII `'`(U+0027) 是定界符;弯引号 `‘’‚‛` 是普通字符,双写会凭空多一个字符改写通知内容
    2. 系统通知成功与否靠 `exec` 退出码(0=成功),但 AUMID/专注助手可能抑制真实显示——退出码 0 不等于用户一定看见,实机要确认
    3. 窗口内 toast 与系统通知互斥是「转交成功即关覆盖层」;首版系统通知不接点击回调,只有窗口内 toast 能执行 action
- T19 主题与随包 home 配置 | 完成 | commit 3823900d
  - 实现者:subagent(worker, 会话模型)| 上下文 37% → 48%(任务后读数)
  - 测试层:模块内单测 **5/5 绿**(契约 3 条 + 修复守卫 2 条,`cli/src/home-config/validate.test.ts`)| 模块间集成 无 | E2E 无 | 人工 1 项待实机(T20/T22 看外观)
  - 证据:`corepack pnpm -C cli test validate` 5 passed;`pnpm -C cli build` exit 0;`node cli/dist/main.js settings validate-home --dir home` → `{"ok":true,...}` exit 0;`pnpm typecheck` exit 0;根 `pnpm test` **420/420**(本次沙箱未复现 3 条 ConPTY 失败)
  - 基线:232ff5a5
  - 评审:reviewer(独立)——规格符合 ❌ / 代码质量需修复 / Critical 1 / Important 0 / Minor 5。Critical:`github-dark` 只是 T16 卡片高亮兜底,herdr 的 `Person.theme` 缺省落到 `DEFAULT_DARK=graphite`,`home/settings.json` 缺 `theme` 键、validate 又不校验 → `validate-home` 假绿、完成标准 3 未落地。修复:settings.json 顶层加 `"theme": "github-dark"`,checkSettings 加同名断言,新增第 4 条测试(缺 theme → 失败且 field=theme);另收 Minor 4 条(布局 walk 环防护补数组分支、`workspace.panels` 判定加长度、core 相对路径只按 home 解析、测试改精确 file/field 断言并补第 5 条布局引用用例)。复审(新上下文)判 Critical 与 Minor 1/2/3 ADDRESSED、无新增 Critical/Important、可提交
  - 反向验证(Critical):删掉 settings.json 的 theme 键 → `validate-home` exit 1、detail 含 `settings.json theme: 固定为 github-dark`;还原 → exit 0
  - 裁决:①布局校验只在存在 `layouts/` 时做(T19 无布局,T20 生效),`validateLayoutMods` 已就位供 T20 用,不放宽判据——T20 派生布局时必须处理 herdr 内置 mod 引用(tabs/pane 等),否则 T20 会转红;②主题来源注释记在 `home/themes/README.md`(herdr `ThemeFile` 带 `deny_unknown_fields`,json 不能加 `//source` 键);③`settings.json` 的 core 用 `${HC}` 占位(T21 替换),validate 把占位当合法特例
  - 变更登记:改过 `cli/src/commands/settings.ts`(加 validate-home)、新增 `cli/src/home-config/{validate.ts,validate.test.ts}`、`home/*.json` 与 `home/themes/*`;`cli/src/commands/index.ts` 与 `cli/src/main.ts` **不需要改**(settings 组已注册、已副作用 import);T19 契约测试条数 3 条不变,新增 2 条为修复守卫
  - 结论:
    1. herdr 的默认主题是它自己的 `DEFAULT_DARK=graphite`;要用随包 `github-dark` 必须在 settings.json 显式写 `theme`(裸字符串走 `ThemeChoice::One`),否则卡片高亮与实际显示会不一致
    2. `validateHome` 只读、不抛、所有问题进 `errors`(带 file/field),失败命令走 `STORE_IO` + exit 1;布局校验用 `visited` 做环防护(数组与对象都登记)
    3. 随包主题 JSON 必须纯净(不能带注释键),来源写 README;`${HC}` 由 T21 分发脚本替换成真实 hc.exe 路径
- T20 产品布局 | 完成 | commit cc349cb8
  - 实现者:subagent(worker, 会话模型)| 上下文 12% → 21%(任务后读数);修复轮 1 另起一个新上下文 implementer(会话不可 resume)
  - 测试层:模块内单测 9/9 绿(`cli/src/home-config/validate.test.ts`:T19 既有 5 条 + 本契约 1 条 + 守卫 4 条)| 模块间集成 无(T21/T22 承接)| E2E 无 | 人工 1 项待实机(切 soloport 布局,留 T22 冒烟)
  - 证据:`corepack pnpm -C cli test validate` 9 passed;`corepack pnpm -C cli test` 101 passed;`corepack pnpm -C cli build` exit 0;`node cli/dist/main.js settings validate-home --dir home` → `{"ok":true}` exit 0;`herdr-app check home/mods/soloport-tabs` exit 0 零告警(再生的 `gpui-kit.d.ts` 已删);`corepack pnpm typecheck` exit 0;根 `corepack pnpm test` 420 passed;`corepack pnpm lint` 仍是既有基线红(全仓 21347 problems,新 mod 与既有 `home/mods/*.js` 同属出厂风格告警类,非本任务引入)
  - 基线:2e74d4b2
  - 评审:reviewer(独立)——规格符合 ✅ / 代码质量需修复 / Critical 0 / Important 1 / Minor 5。Important:克隆删了窗口按钮却漏收只服务它的 `lightsPadding`,侧栏隐藏时 tab 行空出 76px 左内距、`compact` 阈值偏 76px → 修复轮 1 删掉 `lightsPadding`/`w`/`window` 导入并把 `compact`/`left` 收敛回出厂等价式;同时收掉两条 Minor(根 `toast` 由「有字符串才校验」改成固定值 `soloport-toast` 且缺失即报错、测试夹具补 `panel-body` stack 层)。复审(新上下文,轮次 1/2)判三条 ADDRESSED、无新增 Critical/Important、可提交
  - 反向验证:白名单失效 → 3 条守卫红;toast 判据短路 → 2 条红;删 `validateLayoutIds` 调用 → 1 条红;三次还原后均 9 passed
  - 裁决:
    1. 用户 2026-12-06 裁决:出厂 `sheet-tabs` 在 `window().buttons` 为真时自画三个窗口按钮(与 `soloport-chrome` 重复,且关闭直接 `run("window.close")` 绕过 brief 第 74 条)→ 克隆为 `home/mods/soloport-tabs/` 删掉按钮,`tabs` 块 id 保持、`content.mod` 指向副本。不选「留双排按钮」与「放弃自绘标题栏」:前者把可绕过的关闭入口带进发行版,后者推翻 brief 第 74/75 条
    2. 契约「加 `validateLayoutMods` + Expected `4 passed`」已过期(T19 提前落地,当前 5 条绿)→ 改为「补出厂白名单 + 必需 id + 根 toast 固定值」,Expected 记 `9 passed`
    3. `soloport-chrome` 放 `work` 列最上(开发步骤 3 更具体;按「`work` 上方」字面读会插成 root 的第三列);`soloport-controller` 置根节点最后一个子节点
    4. 出厂 mod 资产不拷:克隆继续引用 `mods/{sheet-tabs,workspace-chrome,pane,files,changes}` 下的 svg(与 T9 折叠箭头同一做法),运行期由 herdr-app 自己解包到 `home/mods/`
  - 变更登记:改过 `spec.md`(模块清单 +tab 行一行、模块边界 +出厂 mod 副本一段、人工测试表 +布局装配一行)、`tasks/T20.md`(完成标准 1 补 tabs 块、涉及文件加 `soloport-tabs` 与 jsconfig、处理策略与开发步骤 3~4 重写、函数节 +`validateLayoutIds`/三个常量、测试规格 +4 条守卫说明);`brief.md` 未改(裁决落在已批准的第 74/75 条内)
  - 结论:
    1. 布局里的出厂 mod 引用只剩 `sheet-side`(sidebar-top/footer)与 `sheet-pane`(pane header);`SHIPPED_MODS` 与 herdr-app 0.1.20 安装包逐项绑定,升版本要重抄该表并复跑 `settings validate-home`
    2. 分发时 home 必须同时有随包七个 mod + T20 新增的 `soloport-tabs`;窗口控件今后只放 `soloport-chrome`,tab 行不再画(新增 tab 行代码时别把按钮加回去)
    3. `validate-home` 现覆盖四类布局缺陷(mod 引用含根 `toast`、必需 id、必需主题、settings/shared/keys/programs 字段),T21 拷完 home 可直接拿它当门
- T21 CLI 单文件打包与分发组装 | 完成 | commit d748e827
  - 实现者:subagent(worker, 会话模型)| 上下文 21% → 28%(任务后读数);修复轮 1 另起新上下文 implementer(会话不可 resume)
  - 测试层:模块内单测 无(契约如此,分发链没有自动化基座)| 模块间集成 无 | E2E 无 | 人工 5 项中 1 项已由脚本覆盖(环境变量指错 → 列缺项退 1 且不毁旧产物),4 项待用户实机
  - 证据:`corepack pnpm dist`(HERDR_APP_DIR / HERDR_CORE_DIR 指向本机安装)exit 0、127 文件 / 78MB,无 `node_modules`、无 `gpui-kit.d.ts` / `jsconfig.json`;`dist/Soloport/` 内 `--help`、`project list`、`settings validate-home` 全 exit 0;`settings.core` = 产物目录绝对路径且文件存在;不设两个变量 → exit 1 且旧产物 127 文件未动;无 NSIS 时 `make-installer` exit 1(ENOENT + 三条途径)、旧 Setup.exe md5 不变、无 `.tmp`;`MAKENSIS_PATH=<electron-builder 缓存 nsis-3.0.4.1>` → exit 0,`dist/Soloport-Setup-0.1.0.exe` 29,571,315 B(131 entries、manifest `asInvoker`)
  - 基线:eb0fa225
  - 评审:reviewer(独立)——Critical 0 / Important 2 / Minor 12;复审新增 Important 1(契约文本与 brief 里的「空值」未同步)。I1:`StrRep` 命中 0 的 `Abort` 在 `File /r` 之后会留半个安装 → 修复轮 1 在 `make-installer` 编译前断言 core 与产物目录一致(正常流程下命中 0 分支不可达),`.nsi` 保持只报错不清理。I2:`Soloport.cmd` 的 `set HERDR_RELEASES_URL=` 在 cmd 里是删除变量 → 用户裁决改无主机 URL `/`(J-016),同步 `tasks/T21.md`、`DECISIONS.md`、ADR-0011 修订注。复审判两条 ADDRESSED、无新增 Critical、可提交
  - 裁决:
    1. 两个二进制不在同一目录(`herdr-app` / `herdr-core`),契约的 `HERDR_INSTALL_DIR` 拆成 `HERDR_APP_DIR` + `HERDR_CORE_DIR`;`hc.exe` 连同 `conpty/` 与 `THIRD-PARTY-NOTICES/` 一起拷
    2. 安装器本身就是一次搬家 → 裁决 A:安装段用 `StrFunc.nsh` 的 `${StrRep}` 把 `$INSTDIR\home\settings.json` 的 `core` 改写成 `$INSTDIR\bin\hc.exe`(编译期 `-DDEV_CORE`);`dist/Soloport/` 自身保持组装目录形态
    3. 保留 `MAKENSIS_PATH` 逃生口(npm 的 `makensis` 只是包装器、不捆绑 NSIS);干净环境需自备 NSIS 3.x,T22 按本机 electron-builder 缓存的 `nsis-3.0.4.1` 跑
    4. brief 第 5 节第 76 条「空值」措辞由 J-016 取代;brief 冻结不改,门 3 统一修订
  - 变更登记:改过 `tasks/T21.md`(完成标准 3、bat 模板、不变量措辞)、`DECISIONS.md`(+J-016)、`docs/adr/0011-*.md`(尾部修订注,决策未改);`brief.md` 未改
  - 结论:
    1. T22 首启冒烟直接拿 `dist/Soloport/` 当被测对象(`HERDR_APP_HOME=dist/Soloport/home`、PATH 前置 `dist/Soloport/bin`),与安装后形状一致;直接搬目录要重跑 `pnpm dist`,经安装器安装则 `core` 由 NSIS 改写
    2. 本机 `%LOCALAPPDATA%\Programs\Soloport` 已装着旧 Electron 版,而新安装器装到同一路径、写同一 HKCU 卸载键 → T22 装之前必须先决定「先卸旧版」还是「改安装目录」,否则两个产品互相覆盖
    3. `make-installer` 在干净环境需要 NSIS 3.x(`winget install NSIS.NSIS`,或 `MAKENSIS_PATH`);要「一条命令出包」得另开任务加下载步骤
- 环境操作 | 2026-12-06 卸载旧 Electron 版 Soloport(用户裁决「先卸旧版」):安装目录、桌面与开始菜单快捷方式、HKCU 卸载项 `{08304069-…}` 全部清空;`%APPDATA%\soloport` 原样保留,`store.json` 与其 `.bak` 另备份到 `.tmp/t22-backup/`(19:58)
- T23 记录目录与旧版隔离 | 完成 | commit c82d5bfb
  - 实现者:controller 自己写(微改动:一个路径常量 + 既有用例改期望 + 安装器文案 + 四层文档同步;先红后绿)
  - 测试层:模块内单测 6/6 绿(`corepack pnpm -C cli test load`:改期望后 1 failed → 改 `PRODUCT_DIR` → 6 passed)| 模块间集成 无 | E2E 无 | 人工 0
  - 证据:`corepack pnpm -C cli test` 101 passed;根 `corepack pnpm test` 420 passed;`corepack pnpm typecheck` exit 0;`corepack pnpm -C cli build` exit 0;`corepack pnpm dist` exit 0(127 文件);`MAKENSIS_PATH=<electron-builder 缓存 nsis-3.0.4.1> corepack pnpm make-installer` exit 0(Setup.exe 重建)
  - 基线:e037fe83
  - 评审:自审(非独立)——单常量 + 文案,不改跨模块接口、无新 seam;按 `code-review` 分级属纯文案/常量类,由 T22 冒烟兜底
  - 裁决:
    1. 用户 2026-12-06 裁决:新 CLI 记录目录用 `%APPDATA%\soloport-cli`(J-017),旧目录不读、不写、不迁移,遵守 brief 非目标第 2 条
    2. brief 第 5 节第 87 条写死的 `%APPDATA%\soloport` 与 J-017 冲突;brief 冻结不改,门 3 统一修订
  - 变更登记:改过 `cli/src/store/paths.ts`、`cli/src/store/load.test.ts`、`installer/soloport.nsi`(卸载文案与删除路径)、`spec.md`(记录文件默认 + 安装器段)、`tasks/T21.md`、`tasks/T22.md`、`DECISIONS.md`(+J-017);`brief.md` 未改
  - 结论:
    1. 旧版数据与 Electron 缓存原样留在 `%APPDATA%\soloport`(另有 `.tmp/t22-backup/` 备份);新 CLI 与安装器一切路径以 `%APPDATA%\soloport-cli` 为准
    2. 将来若要「迁移旧数据」必须单开任务做显式转换:两边共用同一个 `store.json` 会互相覆盖字段(旧版有 `externalFilePath` 与整组 Electron 设置,新 CLI 写回时会丢掉)
- T24 首启布局与安装期 settings 转义修复 | 完成 | commit 28b8617f
  - 实现者:controller 自己写(缺陷修复:两处根因 + 一条守卫用例,先红后绿)
  - 症状(用户 2026-12-06 实测):装完启动显示 herdr 出厂界面与出厂布局,窗口标题仍是 herdr
  - 根因 1:安装器改写 `home/settings.json` 的 `core` 时把 `$INSTDIR` 的**单反斜杠**原样写进 JSON(字面 `\\bin\\` 仍是双反斜杠),文件因此含非法转义 `\U`;herdr 整份拒收并写下 `home/settings.error`:`settings.json was not applied: invalid escape at line 20 column 15` → `core`/`theme`/`zoom` 全部未生效
  - 根因 2:herdr 的布局缺省固定为出厂 `main`,随包 `shared.json` 里写的是 `"layout": "main"`,产品布局 `soloport.json` 从未被选中 → 侧栏是出厂 spaces
  - 修复:`.nsi` 安装段先用 `${StrRep} $5 "$INSTDIR" "\" "\\"` 把安装路径转成 JSON 双反斜杠再拼 `\\bin\\hc.exe`(删掉编译期 `INSTALL_CORE`);`home/shared.json` 改 `"layout": "soloport"`;`validate.ts` 的 `checkShared` 增 `layout` 必须为 `soloport` 的断言,并加 1 条守卫用例(改期望后 1 failed → 加断言 → 10 passed)
  - 证据:`corepack pnpm -C cli test` 102 passed;根 `corepack pnpm test` 420 passed;`pnpm typecheck` exit 0;`settings validate-home --dir home` exit 0;重建 dist + Setup.exe 后**静默实装到** `C:\Temp\soloport-smoke`:`home/settings.json` 的 `core` = `C:\\Temp\\soloport-smoke\\bin\\hc.exe`(JSON 可解析、文件存在)、`shared.json` 的 `layout` = `soloport`、对安装副本跑 `settings validate-home` exit 0、无 `settings.error`;启动后 `herdr-app status` 输出 `"layout": "soloport"`、`errors: []`,截图确认自绘标题栏「Soloport」、侧栏项目空态(「添加项目」+ 齿轮)、只有一组窗口按钮、Files/Changes 与底部 Agents 占位都对;验完卸载临时安装并清掉用户机上那份坏安装(残留的 `hc.exe` 核心进程先 kill 再删目录),`%APPDATA%\soloport` 与用户自己的 Herdr 会话未受影响
  - 基线:c82d5bfb
  - 评审:自审(非独立)——两处安装期/首启缺陷 + 1 条守卫;派 reviewer 的成本高于本改动,但要按 T22 实装结果兜底
  - 变更登记:改过 `installer/soloport.nsi`、`scripts/make-installer.mjs`(去掉 `INSTALL_CORE` 传参)、`home/shared.json`、`cli/src/home-config/validate.ts`、`cli/src/home-config/validate.test.ts`、`spec.md`(安装器段 + 共享键表 `layout` 行)、`tasks/T19.md`(shared.json 预置项)、`tasks/T21.md`(不变量补转义要求并修正错挂的 J-016 引用);`brief.md` 未改
  - 结论:
    1. herdr 的布局只在 `shared("layout")` 里选,缺省是出厂 `main`;任何「首启即产品布局」都靠随包 `shared.json` 预置,别再试着覆盖 `layouts/main.json`(出厂布局每次启动被重写)
    2. 往 `settings.json` 里写 Windows 路径一律要 JSON 双反斜杠;安装器侧的路径来自 `$INSTDIR` 运行时值,必须先转义。`validate-home` 只能查已落盘的文件,安装期产物要用「装到临时目录再校验」这条路验
    3. 校验口径补齐后,`settings.error` 是否出现是安装冒烟最灵敏的信号(herdr 会把被拒收的原因写在该文件里)
- T25 projects 弹层改 openOverlay | 完成 | commit a4918a6a
  - 症状(用户 2026-12-06 真机):点项目行「+」「⋯」与右键菜单没有任何反应
  - 根因(真机探针证实):`window.open_dialog` 在 mod 沙箱里是**存在但不生效**的函数——调用不抛错、不画任何东西、`herdr-app status` 的 `overlays` 与 `errors` 都空;同一探针里 `openOverlay({ mod: "soloport-settings", ... })` 立刻渲染出设置弹窗。T10/T12 的弹层因此全部是死入口
  - 修复:六个弹层改为「自己的 mod 作为 overlay」——`main.js` 的 `init(props, cx)` 按 `props().menu` / `props().dialog` 分派建视图状态,`render` 按 props 分派渲染;菜单 `kind:"popup"` + `frame:"none"`(不让宿主框与自绘框叠两层),确认/重命名/建 worktree `kind:"dialog"` + `modal:true`;关闭只关自己那层
  - 证据:`grep open_dialog` 在 `home/mods/projects/*.js` 归零;`herdr-app check home/mods/projects` exit 0 零告警;目录 tsc 与基线 60 条逐条一致(`TS2304/2305` = 0);controller 真机探针逐张截图:agent 菜单(9 行、已装在前带数字键、未装灰显)、项目菜单(7 项 + 分隔线 + 移除项目)、删除确认(标题/说明/取消/确认)、重命名(预填并全选)全部正常
  - 基线:c82d5bfb(工作区)
  - 评审:自审(非独立) + 真机截图验收(实现由 implementer subagent 完成,报告 `.review/T25-report.md`)
- T26 panels 弹层改 openOverlay + 弹层健壮性 | 完成 | commit a4918a6a
  - 修复:`soloport-panels` 的丢弃确认 / 分支切换 / 新建分支三处弹层同样改 `openOverlay`(props:`{dialog:"discard",path}` / `{dialog:"branch",current}` / `{dialog:"new-branch"}`),`open_dialog` 归零
  - 真机探针发现并修掉两个新问题:①分支列表读失败时原实现直接关层(表现为"点了没反应"),改成保留弹层并在列表区显示 git 原文;②弹层 `init` 里 `location()` 可能还没拿到 spaces/panes(cwd 为 null),git 于是在应用目录里跑并报 `not a git repository` → 改成在任务里重试到有目录为止,仍为空则提示「未选择目录」
  - 证据:截图确认新建分支(输入框 + 取消/新建)、分支切换(搜索框 + 分支列表,当前分支标「当前」)正常;`herdr-app check home/mods/soloport-panels` exit 0;`corepack pnpm -C cli test` 102 passed、根 `pnpm test` 420 passed、`pnpm typecheck` exit 0;重打 `dist/Soloport-Setup-0.1.0.exe`
  - 评审:自审(非独立) + 真机截图验收(implementer 报告 `.review/T26-report.md`,后两个健壮性问题由 controller 微改动收掉)
  - 结论:
    1. mod 弹层的唯一载体是 `openOverlay`;`window.open_dialog` 永远静默失败,别再写回去(已写进 spec「弹层唯一载体」)
    2. 弹层副本的 `props()` 是唯一状态入口,弹层里做的事不要在 init 期读全局活数据(spaces/panes 可能还没上报),要么重试要么在动作时现读
    3. 真机验收弹层靠「controller 用探针 openOverlay + `herdr-app shot` 截图」这条路,比桩宿主可靠(桩当初伪造了 global window,把这类问题全掩盖了)
- T22 发行冒烟 | 进行中(技术项通过,人工 7 项待人点)
  - 环境:本机 Windows 11 x64;herdr-app 0.1.20 + herdr-core 0.1.23;Node v24.14.0;`%LOCALAPPDATA%\Programs\Soloport`;用户本机**装着旧 Electron 版**(与交接文档「已卸载」不符)
  - 用户裁决(2026-12-07):先卸载旧 Electron 版、新版装默认目录;`%APPDATA%\soloport\store.json` 先备份(已备份到 `.tmp/t22-backup/`,57KB)
  - 重建:`corepack pnpm -C cli install --ignore-scripts` → `pnpm -C cli build` → `pnpm dist`(127 文件、`settings.json` core 为组装目录绝对路径)→ `pnpm make-installer`(28.2MB)
  - 卸载旧版:`Uninstall Soloport.exe /currentuser /S` → 目录清空、HKCU 键与快捷方式删除、旧数据 `%APPDATA%\soloport` 保留
  - 测试层:无自动化基座(契约如此);证据 = 12 张真机截图 + `hc`/CLI/注册表命令输出,逐条回填 `manual-test.md`
  - 通过:首启布局(标题 Soloport、项目区、`errors:[]`、`frame.welcomed:finished` 不挡)、与已有 Herdr 并存(core id/pid/holders 全不同、`hc ls` 各见 t1 / t7)、自更新禁用(`HERDR_RELEASES_URL=/` → `URL rejected`)、关窗保活 + 重开恢复、关标签杀进程树(`ping.exe` 消失)、resize(77×36 → 157×49)、`Ctrl+N`(`overlays:["projects"]`)、Files/Changes 面板、静默卸载保数据、重装恢复项目、无 Node 提示、**labels 跨重启保留(调研 V2 结案)**
  - 缺陷:F1 卸载不停 core → `bin\hc.exe`/`bin\conpty\` 残留(需先 `hc server stop`);F2 连续多次卸载后 `%APPDATA%\soloport-cli` 曾整体消失、干净单次两次复验均保留(待确认,门 3 复看 `.nsi` 的 `/SD IDNO` 分支);F3 agent 菜单 popup 按 `9*30+70` 写死高度、下方「新建空终端 / worktree / 新建项目」被裁;F4 Changes 未跟踪文件计数显示 `+0 −0`
  - 观察:F5 无 Node 提示被单行省略;F6 core 重启后 kept pane 的 `app` 仍为原 agent(侧栏「运行中 · 状态未上报」而屏幕已回 shell,与 M5 兜底一致);F7 仓库根 4 个旧 hook 残留文件常驻 Changes 列表
  - 结论:
    1. 发行包的技术链路(隔离 / 保活 / 进程树 / resize / 布局 / 记录隔离 / 更新禁用)在真机全部成立,`manual-test.md` 的 12 条可勾
    2. T22 不能勾:鼠标/键盘类 7 项(M13~M19)必须用户点;F1 建议作为 T22 子修复(卸载段先 `hc server stop`)
    3. `herdr-app do <命令>` 可路由 `<mod>.<command>`,`openOverlay` 的 `overlays` 会在 `status` 里现身——这是本机唯一可自动化的弹层/命令验证路径;鼠标点击不可自动化
    4. 冒烟发现的 4 个缺陷当天修完并复验(F1/F2 在 `installer/soloport.nsi`,F3 在 `projects/new-session.js`,F4 在 `soloport-panels/changes-diff.js`):
       - F2 用「带日志的构建」定位,不靠猜:静默卸载实际走了 `branch=remove`,即 `MessageBox … /SD IDNO` 的静默默认值没生效 → 改显式 `IfSilent SoloportKeepData`,复验两次记录目录都在
       - F1 的停 core 已实测(`{"stopped":true}`);按 `$INSTDIR` 强清进程在沙箱里恒为空转——受限令牌下 `Get-Process` 的 `Path` 全为空(对照:同一句命令在普通 bash 里能列出路径,在 nsExec 子进程里为空),故留 M20 在真机卸载器复验
       - F3 原诊断错误:菜单里根本没有那三项(不是被裁),「新建空终端」全产品无入口才是真缺口;修法是让 `openNewSession` 接受 `agent` 缺省 + 菜单补一行
       - F4 靠读文本数行补 `+N`(上限 20 文件 / 400KB),截图复验 4 个未跟踪文件 `+30 +81 +48 +34`
- 变更登记 | 2026-12-07 用户要求按 `.tmp/herdr-probe/` 三份 D4 设计稿回归 UI:改 `home/mods/projects/{rows,icons,rail}.js` 的会话行数值(行高 36→40、标题 13px/600→12.5px 常规、分支 11→9.5、状态点 7+1px→6+1.5px、定位 →right/bottom -2、working 提亮 `theme().foreground`→`#cfd2d6`),同步改 `tasks/T9.md` 完成标准 5 消除契约矛盾(原写 foreground,与 D4 决议及设计稿不符)。设计稿是 12-04 的产物,这次是实现向设计稿回归,非新需求;未动已验收的项目行 32/13px600/18px/6px 与 rail 阈值 160
- 变更登记 | 2026-12-07 用户要求「把下面一栏内容移到上面,下面一栏不要」:合并标题栏与标签栏为一行。`home/layouts/soloport.json` 的 `work` 删掉 `soloport-chrome` 块(34px),`tabs` 块(46px,`window_drag:true`)独立成顶栏;`soloport-tabs/` 新增 `cli.js`(从 chrome 拷)、`window-controls.js`(窗口按钮 + 带终端数确认的关闭链),`main.js` 的 `init()` 加 `setWindowTitle("Soloport")`、render 行尾加 `windowControls()`。`soloport-chrome/` 保留但布局不再引用(回滚方便),其关闭语义(J-001/D3)原样搬到 tabs。tabs check 绿、类型诊断 0、真机截图确认顶栏一行且 `errors:[]`
- 变更登记 | 2026-12-07 用户报设置弹窗三个问题并逐项裁决:①浅色主题(paper/github-light/vscode-light)在深色外观下被灰显禁点 —— 改为全部可点,点浅色卡时 `run("app.theme")` 后再写 herdr settings.json 的 `appearance:"light"`+`theme`,toast 提示重启;用户选「点了自动切浅色外观」。②无字体字号控件 —— 新增 `font-settings.js` 的 6 个 ± 控件(zoom/font_size/font_weight/terminal_line_height/terminal_cell_width/terminal_scroll_speed),写 herdr settings.json,重启生效;用户选「在自建设置里加控件写 settings.json」。③滚动条压内容 —— `overflow_y_scrollbar().mode("hover")` 改 `overflow_y_scroll()` + 兄弟节点 `Scrollbar.vertical("settings-scroll")`,内容 `pr(8)`。新增 `herdr-settings.js`(CAS 写文件,失败不抛)。弹窗高度 420→620。check 绿、类型诊断 0、真机截图三问题全验证;浅色写入另用「直接改 settings.json+重启」证明 appearance+theme 组合确实切浅色
- 已知遗留 | 620px 弹窗下最后一行「终端滚动速度」需滚动才看全(截图可见),滚动条已独立成列不压内容,故判可用;若用户要首屏全显可再加高到 700(已试,占满 812 窗口 86%,放弃)
- 变更登记 | 2026-12-07 用户圈出 pane 头部与终端内容之间的空白带询问成因:排查确认是布局根节点 `terminal_padding:[6,18]`(上下 18px),**继承自出厂 main.json**(herdr 原产品值,非我们引入;`layout.switch` 切回 main 对照截图同样存在);用户裁决收窄为 `[6,8]`,已改 `home/layouts/soloport.json`,热生效验证空白明显收窄、`errors:[]`
- 变更登记 | 2026-12-07 用户对头部空隙继续收窄(「尝试 2」):`sheet-right-margin` 8→2px(右缘边条)、`main` 块 `pane.header.height` 32→26px(头部行自身高度,空带来自 32px 容器与约 20px 内容之差)。两处均热生效验证、`errors:[]`
- 变更登记 | 2026-12-07 用户报「点项目 + → 新建空终端没反应」,toast 探针真机定位(两层递进:先 5 针、再细分到 R 系列):真实根因是**我此前插探针时误删了 `openNewSession` 的 `let project;` 声明**,strict mode 下赋值即 ReferenceError;而「没反应」的呈现层根因是 **closeSelf 在点击处立即关弹层,把任务里的错误 toast 一起带走**(owner:null 任务本身没被杀)。修法:补回声明(探针全部清净)、`startEmptyFromMenu` 的 closeSelf 挪到任务尾部 + try/catch 兜底 notify;`startFromMenu`(agent 行)结构不受影响未改。用户真机复验通过:新标签页出现 + 侧栏新增 shell 会话(t6,store 双记录核对)。教训登记:①「点了没反应」优先怀疑错误呈现被弹层关闭吞掉,不是任务没跑;②hashline replace 整行替换会吞相邻行,插探针后必须 diff 自检
- 变更登记 | 2026-12-07 用户两次收窄设置弹窗(最终形态):第一次删字体字号区(保留主题卡 + 产品两项,删 `font-settings.js`,高度 620→480);第二次**主题卡也删**(只留「默认 agent」「关闭窗口时不再提示」,删 `theme-cards.js` 与 `herdr-settings.js`,高度→360)。主题/外观/字体字号全部走 herdr 原生 Settings(`Ctrl+,`);随包 settings.json 仍预置 `theme:"github-dark"`+`appearance` 未写(默认跟随逻辑),首次启动外观即产品预期。check 绿、类型诊断 0、真机截图确认;`settings.renderThemeCard` 契约面随删除作废,门 3 终审时同步 spec
- 变更登记 | 2026-12-07 用户问「侧栏 π - agent-sessions 与标签栏 Pi 为何不同」:数据源不同——侧栏借活终端 OSC 7501 标题(`panes()[].title`),底部标签栏是出厂 tabs 逻辑显示 `program.name`(T15 挂起项「titleOf 不同源」的实例);裁决倾向未强改(两处语义不同:会话记录名 vs herdr tab 名),维持现状留门 3 判。同轮新增**当前会话高亮**:`renderSessionRow` 增 `focused`(聚焦终端绑定的活记录 → 常驻 `t.selected` 底 + 前景色标题),`renderProject` 把已有 `focusedSessionId` 下传;用户真机截图确认高亮生效。期间一次 hashline 范围替换多出一个 `}`,check「return not in a function」定位后收掉
- 变更登记 | 2026-12-07 两项:①用户报「移除项目确认后无变化」,探针定位与「新建空终端」**同一根因**——`confirmAndRun` 确认即 `closeOverlay`,把 owner:null 任务里发起的 `exec` 回执一起带走(callCli 永不返回、成败 toast 全被吞);修法同款:closeOverlay 挪进任务尾部,**该修复同时覆盖同走 confirmAndRun 的删除会话/worktree 确认**;用户真机复验通过(项目被移除、store 清空)。②空态布局按用户裁决:去掉两行说明文字,「+ 添加项目」与齿轮一行两端对齐(`justify_between`)。教训:确认类弹层一律「任务完成后再关层」,已沉淀为模式
- 变更登记 | 2026-12-07 通知呈现两项用户裁决落地(`soloport-toast/main.js`):①窗口内 toast 不再被投递成功的 `closeOverlay` 截断,由 herdr 按 `notify` 的 `timeout` 倒计时自然收回(此前「toast 闪一下就没了」即此因);②系统通知收窄到两类 —— `level:"error"`(操作失败 + herdr 的 blocked「needs you」同为 error 级)与 `action.name === "agent.focus"`(herdr 的 done「finished」,D11 原始需求),success/warning/无 action 的 info 只留窗口内 toast。判据源自 herdr 源码(window.rs:agent 提醒恒带 `agent.focus` action)。check 绿、热重载验证 `errors:[]`,用户真机确认
- 变更登记 | 2026-12-07 **推翻 2026-11-22 会话行裁决**:用户要求恢复 working 加载字符(braille 帧)。`rows.js` 加 SPINNER_FRAMES(10 帧/80ms,与旧 Electron SessionRow 同形)与模块级帧计数,`renderSessionRow` 在 agent 图标后渲染当前帧(working 色);`startSpinnerLoop(cx, view)` 只由布局副本 init 注册(timer.every),**有 working 会话才推帧 + notify**,弹层副本共享帧不起循环。这是本特性第一次显式推翻既有用户裁决,门 3 终审时把 brief/spec 的「无转圈动画」表述一并改掉
- 变更登记 | 2026-12-07 终端配色两项用户裁决:①`minimum_contrast` 1→**1.2**(随包 settings.json 与安装目录同步,重启生效)——低对比正文按背景自动提亮;②六套深色主题(graphite/ink/moss/atom-one-dark/github-dark/github-dark-hc)的 `ansi` 16 色统一换 **Windows Terminal 默认 Campbell 高饱和色板**,背景/前景/selection/cursor 与 `colors` 面板 token 保持各主题原值(「深底 + 高饱和 ANSI」;浅色三套不动)。根因:GitHub Dark 等柔色 ANSI 饱和度/明度低于经典终端色板,非渲染问题。`validate-home` 绿、CLI 102 测试全绿、热重载真机截图确认。主题色值来源表(`home/themes/README.md`)已补裁决与 Campbell 十六色原值
- 变更登记 | 2026-12-07 **主题收敛为单套**:用户裁决只留 `github-dark-hc`(其余 8 套删除,文件、`REQUIRED_THEMES` 白名单、validate 断言、102 条测试同步收窄),settings.json 的 theme 双槽(light/dark)都指向它且 `appearance:"dark"` 显式化 —— 原生 Settings 只会看到这一套;hc 的亮色收敛:border/input `#7a828e`→`#30363d`、hover→`#21262d`、accent/ring→`#1f6feb`、selection 白→`#264f78`、cursor 亮蓝→前景白(ANSI Campbell 不变)。**新坑**:herdr 把主题点击写在 `layouts/.state/<layout>.json` 的 theme 双槽,删主题文件后布局应用失败(`layouts/soloport.json was not applied`),清 `.state` 文件重启即愈 —— HANDOVER 已记。validate 绿、102 测试全绿、真机 `errors:[]`
- 变更登记 | 2026-12-07 **界面字号可配**(用户裁决):`uiFontSize` 进 CLI store(`Settings` 类型/normalize/`settings set` 三处扩,10..24 越界拒绝,102 测试全绿);设置弹窗产品区加第三行「界面字号(重启生效)」± 0.5 控件 —— 写 CLI 后转写 herdr settings.json 的 `ui_font_size`(herdr 无此字段的命令面,`Look` 也不含它,文件写入是唯一通道;`herdr-settings.js` 以精简版重建只留 patch)。背景:herdr 界面字号=常量 13×zoom,原生 Settings 无此项,布局 Look 无 `ui_font_size` 覆盖 —— 唯一通道是 settings.json。随包与安装目录已预置 14(用户确认的大小)。check 绿、诊断 0、真机截图确认控件与值
- 变更登记 | 2026-12-07 **界面字号可配方案撤销,写死 16**(用户裁决「算了,去掉配置,写死16」):回退 `8c2ca6d2` 的三处扩键(CLI `Settings`/normalize/`settings set`、弹窗 ± 控件、`herdr-settings.js` 删除),`home/settings.json` 预置 `ui_font_size: 16`(从 14 改)。回退中复现并确认一条宿主规则:`cx.spawn` 任务体里用外层点击帧的 `cx`(cx.sleep/notify)会在帧结束后抛 `cx is no longer valid`,必须用 spawn 回调的 acx —— 该错误曾让「保存后自动重启」链在 sleep 处中断(store 已存、重启未跑),用户截图红色报错即此。最终形态:16px 写死随包,弹窗回到两项,CLI 键集回 defaultAgentId/closePromptDismissed。validate 绿、102 测试全绿、真机 `errors:[]`
- 变更登记 | 2026-12-07 **产品图标接入**(用户要求用 `resources/` 的图标处理「没有图标」):`dist.mjs` 把 `resources/icon.ico` 拷进包根(缺失报组装错误);`.nsi` 三处改指向它 —— 桌面/开始菜单快捷方式补 `IconLocation` 参数、「应用和功能」的 `DisplayIcon` 从 `bin\herdr-app.exe`(herdr 图标)改为随包 ico。实测重装:ico 在位、注册表与快捷方式 IconLocation 均指向它、`errors:[]`。**范围说明**:任务栏/窗口运行时图标来自 herdr-app.exe 内嵌资源,不改 Rust 换不掉(N2 裁决已接受),属 exe 资源替换(如 Resource Hacker)的后续可选项,每次升级 herdr 都要重做。提交 `4f812e48`
- 变更登记 | 2026-12-07 **worktree 起点分支下拉实验失败并回退**(用户裁决「解决不了,把关于 worktree 的代码回退」):三轮尝试(弹窗内嵌下拉 → 独立 popup)在真机上始终渲染成完整侧栏副本。**已知事实**(shared 落盘探针):弹层副本 init 的 propsArg=undefined,`props()` 里有 menu;`overlayProps` 应回落 host 命中路由,但实际走了布局路径。**根因未锁定**——探针环境有污染源(shared.json 持久化导致部分读数可能是残留;herdr 自己的 new-menu / 原生 Settings 字体选择器都在同 mod 上开层成功,说明该形态本身可行),不能据此下「herdr 不支持」的结论。回退:worktree-dialog 恢复手填版(高度按内容收紧),保留两项无 UI 依赖的产出:①CLI `worktree branches` 子命令(node 子进程跑 git,当前分支在前,实测返回正确);②`soloport-confirm` 中文确认克隆。将来重试的切入点:先在干净环境用探针锁定「overlay 之上叠同 mod overlay」时 props 的真实送达路径,再对比 agent 菜单(单层)与该场景的差异
- 变更登记 | 2026-12-08 **分支下拉复现成功,上条实验的根因锁定**:gpui-kit `Popup`(组件内覆盖,非 openOverlay)在 dialog 弹层里渲染正常,「渲染成完整侧栏副本」不复现;真正的坑在**弹层副本的 init 任务里 `exec`(子进程)挂死**——落盘探针(shared `wtprobe` 键)实测:同一任务里 `resolveCliMain`(纯文件读)完成、`exec("node",["-v"])` 永不返回,而主副本同调用毫秒级完成(observer/rail 同通道一直正常)。取数因此全部移到主侧:`openWorktreeDialog`(async)预取 `worktree list` 与 `worktree branches`,经 props 下传弹层,弹层零取数、零任务。分支下拉(筛选 + 点选 + HEAD「当前」标记)与占用提示(worktrees 同改 props)真机通过。约束登记为 DECISIONS J-019;探针代码已拆除。
- 变更登记 | 2026-12-08 **弹层全量信号化 + 快泵 + worktree 确认层移除(用户裁决)**:①根因机制修正——「exec 挂死」实为 QuickJS 续体仅入口点驱动(gpui-kit scheduler 源码核实):副本 UI 静止时 `await` 后流程冻结,但子进程副作用**真实发生**(test2 半完成态实例),机制入 J-019;②agent 菜单与 worktree 输入层只写 shared 信号(`projects.sessionStartSignal` / `projects.worktreeSignal`),主副本泵消费后在主侧执行 openNewSession / runWorktreeCreate,覆盖全部副本 exec 场景(含最初「选 agent 无响应」);③openNewSession 扩展 worktree 上下文(folder=工作副本目录,session create --worktree/--branch/--base),worktree 建好后自动弹 agent 菜单(用户诉求:选 agent);④确认层移除(J-020),is-root 复核保留;⑤120ms 信号快泵(SIGNAL_PUMP_MS)补偿轮询延迟,loadProject/is-root 与 worktree list/branches 两组只读 CLI 并行化;⑥awaitTab 反查上限 1500→4000ms(test2 实测 1.5s 偶发不足;门 3 统一修订契约值)。真机通过:分支下拉选 agent、worktree 创建、终端落工作副本目录。诊断探针已全部拆除。
- 暂停点 | 2026-12-07(T22 技术项冒烟 + UI 回归后):
  1. 已完成并提交:T1~T26;T22 技术项通过、未勾选;门 3 未开
  2. 换机交接文档:`HANDOVER.md`(已按本机实况更正:旧 Electron 版仍在装、备份曾丢失、`dist/` 是旧的)
  3. 下一步:用户点 `manual-test.md` 的 M13~M20 → 勾 T22 → 门 3(全量验证 + 整特性终审 + `completion-report.md`)
  4. 本机现状:新版已装到 `%LOCALAPPDATA%\Programs\Soloport`(128 文件)、窗口在运行、`%APPDATA%\soloport-cli` 有 1 项目 1 会话;旧 Electron 版已卸载,旧数据 `%APPDATA%\soloport` 与其备份 `.tmp/t22-backup/` 均保留
  5. UI 回归三个 mod check 全绿、`projects` tsc 无新增诊断;待重新 `pnpm dist` + `make-installer` + 重装截图确认
