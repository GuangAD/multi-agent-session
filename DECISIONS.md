# DECISIONS — 项目判断台账

> 判断的当前状态。历史不改写:被推翻的条目不删,只改状态行。

## J-001 设置全局一份

- 状态:有效 · 2026-11-24 · 来源:`docs/plans/2026-11-24-theme-style-settings/brief.md` 第 5 节
- 判断:设置全局一份(应用级),不做按项目覆盖;后续新增设置项一律沿用

## J-002 界面颜色只经语义 token 层

- 状态:有效 · 2026-11-24 · 来源:`docs/plans/2026-11-24-theme-style-settings/brief.md` 第 5 节
- 判断:渲染层界面颜色一律取语义 token(CSS 变量),组件不得新增硬编码调色板色
- 升格:ADR-0008

## J-003 设置里的数字输入一律草稿态提交

- 状态:有效 · 2026-11-24 · 来源:`docs/plans/2026-11-24-theme-style-settings/plan.md` 终审 P1-1 处置
- 判断:设置面板的数字项不得把 `value` 直连 store 并逐键 patch,须用草稿态(失焦/回车提交);否则主进程夹紧回写会改写输入中的值,并让每次按键触发重建类副作用
- 波及:后续任何带数值设置的特性(组件 `components/settings/NumberField.tsx` 可复用)

## J-004 设置类 store 变更不自动重放外观

- 状态:有效 · 2026-11-24 · 来源:`docs/plans/2026-11-24-theme-style-settings/plan.md` T6/T7 记账
- 判断:改设置只更新 store,不会自动触发界面/终端重绘;写手(`applyAppearance` / `applyTerminalAppearanceToAll`)的调用点必须**显式且唯一**,不得依赖 store setter 内的隐式副作用。2026-11-24 第二版修订:调用点从「每个外观控件的 `patchAppearance`」收敛到 App 层 `settings` 订阅 effect(`App.tsx`)+ 终端构造期取值——控件只发 patch,单一入口负责重放;字面表述已按实现更新(评审 M1)
- 波及:后续新增任何外观设置项;`docs/plans/2026-11-24-theme-style-settings/tasks/T-R4.md` 第 4 条

## J-005 界面主题单槽单色板,不跟随系统

- 状态:有效 · 2026-11-24 · 来源:`docs/plans/2026-11-24-theme-style-settings/brief.md` 第 5 节(第二版)
- 判断:主题为「一套 = 一组 token」的单槽直选,不设深浅双槽、不跟随系统;每套带 `isDark` 只用于 color-scheme 与原生控件着色
- 取代:ADR-0008 的「深浅双槽」结构部分(语义 token 层部分继续有效);本条目升格 ADR-0009

## J-006 第三方上游缺陷照搬 Orca 补丁重放

- 状态:有效 · 2026-11-25 · 来源:`docs/plans/2026-11-25-terminal-backpressure/brief.md` 第 5 节 · 2026-11-26 由重复编号的 J-003 改号为 J-006(判断内容一字未改)
- 判断:第三方包(xterm / node-pty 等)的上游缺陷,优先照搬 Orca `config/patches` 根级补丁,经 pnpm patchedDependencies 重放修复;不自研包装层绕过;升级依赖版本前须重新生成补丁
- 波及:终端背压特性全部补丁层任务;后续 addon-webgl 等补丁同策略

## J-007 续接原料只持久化 agent 侧会话 id

- 状态:有效 · 2026-11-26 · 来源:2026-11-23 用户裁决(pi 的 `--session` 接受完整/部分 id)+ 2026-11-26 死代码清理(commit `74f0c8c6`)
- 判断:会话记录只保存 `externalSessionId`(agent 侧会话 id)作为续接原料,五家 agent 的 `resumeArgv` 一律只用它;**不把转录文件路径写进会话记录**。扫描候选上的 `ImportCandidate.filePath` 属另一件事(回填 mtime 新鲜度判定、codex 明文与 `.zst` 取舍),不得因本条一并删除
- 波及:新增 agent 插件时只实现 `resumeArgv({ id })`;若某 agent 只能按文件路径续接,须先在本条上登记例外再改契约

## J-008 行内浮层用 fixed 定位,不挂在滚动容器内

- 状态:有效 · 2026-11-26 · 来源:侧栏「更多」面板裁剪修复(commit `95ad95fa`)
- 判断:锚定某一行的弹出层(dropdown / 小菜单)一律用 `position: fixed` + 按触发元素的 `getBoundingClientRect()` 现算坐标(下方不足则向上翻、边界夹取),不用 `absolute` 挂在滚动容器内部——祖先 `overflow` 的裁剪优先于 `z-index`。整仓布局链刻意不含 `transform`/`filter`/`backdrop-filter` 祖先,故 `fixed` 以视口为参照;若将来引入此类属性,浮层会退化为相对该祖先定位,须改用 portal
- 波及:侧栏、文件树、Git 面板将来任何行内浮层;不再新造 `overflow` 内的 `absolute` 浮层

## J-009 右侧面板跟随活动会话的目录

- 状态:有效 · 2026-11-26 · 来源:`docs/plans/2026-11-26-git-worktree/brief.md` 第 5 节
- 判断:右侧文件树面板、Git 面板与标题栏「在 VS Code 打开」一律显示**当前活动标签页那条会话的目录**(worktree 会话取其 worktree 路径,其余取其所属项目路径);无活动标签页时回落到侧栏选中项目。本条取代「面板只跟选中项目」的既有行为
- 波及:`FileTreePanel` / `GitPanel` 不再各自读 `selectedProjectId`,改由 App 层算出目录后下传;`App.tsx` 里「VS Code 打开」的目标与之同源

## J-010 删除会话连带删除应用自建的 worktree 目录

- 状态:有效 · 2026-11-26 · 来源:`docs/plans/2026-11-26-git-worktree/brief.md` 第 5 节
- 判断:删除带 worktree 的会话时,无未提交改动则连目录一起删;有未提交改动先拒并显示 git 原文,二次确认后才强删。分支与仓库其他内容不动;移除项目时不删磁盘上的 worktree 目录。这是「删除只删应用记录」(ADR-0003)的登记在案的例外——worktree 是应用自己创建的产物,不是 agent 存储
- 波及:会话删除编排;移除项目确认框的文案;将来任何涉及本地文件删除的语义

## J-011 worktree 依附项目,不注册为新项目

- 状态:有效 · 2026-11-26 · 来源:`docs/plans/2026-11-26-git-worktree/brief.md` 第 5 节
- 判断:worktree 目录固定为 `<项目>/.worktree/<名称>`,其会话挂在所属项目下并在会话记录里携带 worktree 三项(目录、分支、起点分支);不把 worktree 目录注册成项目,不扫描 `.worktree/` 导入
- 升格:ADR-0010
- 波及:将来任何 worktree 相关特性;`PLAN.md` 附录 A5 原列的「worktree 模型不搬」由本次需求取代

## J-012 迁往 herdr,业务逻辑下沉独立 CLI

- 状态:有效 · 2026-12-04 · 来源:`docs/plans/2026-12-03-herdr-migration/brief.md` 第 5 节第 1、16、20、22、23、68 条
- 判断:终端与界面改用 herdr(herdr-app 作窗口、herdr-core 管终端),不 fork Rust;mod 只经进程调用取 JSON,项目与会话记录、导入、续接、worktree 逻辑一律放在独立 Node CLI 里;mod 不读写 agent 存储、不自己存 JSON
- 升格:ADR-0011
- 波及:全部现有界面实现(PTY、xterm、hook 注入、主题 CSS)在迁移完成后退役;新增 agent 能力时先想 CLI 侧,再想 mod 侧

## J-013 迁移期间旧 Electron 实现冻结

- 状态:有效 · 2026-12-04 · 来源:`docs/plans/2026-12-03-herdr-migration/brief.md` 第 2 节非目标第 7 条、第 5 节第 2 条
- 判断:herdr 迁移的三件事(I1/I2/I3)落地期间,`src/` 的 Electron 实现不删、不改、不修 bug,只作回退参照;CLI 内的扫描器与夹具是独立副本,允许与旧实现短期并存
- 波及:迁移期间任何针对旧实现的功能请求一律挂起,登记到迁移完成后再判;两份扫描逻辑分叉的代价在删旧实现时一次收口

## J-014 建终端即建 shell 记录,agent 接管时复用

- 状态:已取代(被 J-022)· 2026-12-05 · 来源:用户裁决(T8 评审发现 brief 第 5 节第 34/35 条与第 53 条冲突)
- 判断:在项目目录新建终端后,先用唯一名反查到新 tab 的 terminal 地址,立刻经 CLI `session create --project <id>` 建一条 `agentId:null`、`state:live` 的 shell 记录,并 `record claim --id --terminal <terminal>` 绑定;观测器首次识别到 agent 时用 `record set-agent` / `set-external` 更新这条记录,不新建。项目外空终端仍按 brief 第 5 节第 38 条不显示。此判断取代 brief 第 5 节第 53 条「全新会话不登记记录,由观测器自然创建」。brief 本轮冻结不改,门 3 收尾时统一修订该条。
- 波及:T10 新建会话菜单与 T8 观测器的接管分支;I2 第 10/11 条与 I1 第 13 条验收;空终端会占用一条 shell 行,靠项目归属过滤与退出态收口,不引入保留上限。

## J-015 mod 侧图片预览先把文件拷进应用目录

- 状态:有效 · 2026-12-05 · 来源:T13 实现与评审(`.reference/herdr-app-0.1.17` 的 `vendor/gpui-kit/crates/shell/src/assets.rs`、`vendor/gpui-pre/src/elements/img.rs`)
- 判断:herdr 的 `image()` / `svg()` 只读**应用目录**(`appHome()`)内的资源,`AppAssets` 对绝对路径与 `..` 一律拒绝,Windows 盘符还会先被 `ImageSource::from` 当成 URI。要显示用户目录里的图片,必须先把它拷进 `appHome()` 下的缓存目录,再用相对路径渲染;缓存文件名带序号(gpui 的图片缓存以资源路径为键,同名会一直显示旧图),写盘前判 `checking()`,`herdr-app check` 里不写。缓存是应用自有产物:不清用户文件,不用它承载任何记录。
- 波及:Files 面板的图片预览与缓存目录 `soloport-preview/`(T13);将来任何要显示用户图片的 mod;T21 分发不得把该缓存目录打进包,`validateHome` 也不必校验它。

## J-016 自更新禁用用一个已定义的无主机 URL `/`

- 状态:有效 · 2026-12-06 · 来源:用户裁决(T21 修复轮 1 评审发现 `Soloport.cmd` 的 `set HERDR_RELEASES_URL=` 在 cmd 里是删除变量而不是设空值)
- 判断:启动器给的 `HERDR_RELEASES_URL` 必须是**已定义的无主机 URL `/`**,不能依赖「空值」。cmd 的 `set VAR=` 会删除变量,herdr-app 读不到会回落它编译期内置的发布地址,自更新随之复活;`/` 是合法赋值,更新检查以 `URL rejected: No host part in the URL` 失败,与调研 §2.8 实测的空值形态一致。本条取代 brief 第 5 节第 76 条「`HERDR_RELEASES_URL=` 空值」的措辞与 ADR-0011 第 2 条同一处的解释;brief 本轮冻结不改,门 3 收尾时统一修订。
- 波及:`Soloport.cmd`、T21/T22 的版本锁定验收(I3 第 3 条)、任何将来改启动器的场合;要真正的空环境变量只能换 PowerShell 一类能表达空的启动层。

## J-017 新 CLI 的记录目录与旧 Electron 版隔离

- 状态:有效 · 2026-12-06 · 来源:用户裁决(装新版前发现 `%APPDATA%\soloport` 同时是旧 Electron 版的 userData,里面就有同名的 `store.json`)
- 判断:新 CLI 的记录目录用 `%APPDATA%\soloport-cli\`,不用 `%APPDATA%\soloport\`。旧目录原样留给旧版数据与 Electron 缓存,不读、不写、不迁移(brief 非目标第 2 条「不迁移旧 Soloport 数据,从空开始」)。安装器卸载提问的路径随之改为 `%APPDATA%\soloport-cli`。brief 第 5 节第 87 条里写死的 `%APPDATA%\soloport` 与本条冲突,本轮 brief 冻结不改,门 3 收尾统一修订。
- 波及:CLI 的 `storePaths` 默认路径、spec 的记录文件与安装器两段、安装器卸载文案、T21/T22 的卸载验收;将来若要与旧版合并数据,必须单开任务做显式迁移,不能靠共用文件。

## J-018 mod 弹层唯一载体是 openOverlay

- 状态:有效 · 2026-12-06 · 来源:真机实测(T25/T26 修复;`window.open_dialog` 在 mod 沙箱里存在但静默无效,桩宿主曾伪造 global window 掩盖了它)
- 判断:mod 里的菜单与对话框一律 `openOverlay({ mod: <自己>, kind: "popup" | "dialog", width, height, frame?, modal?, props })`,内容由**自己这个 mod 作为 overlay 副本**渲染(`init(props, cx)` 按 props 建状态、`render` 按 props 分派),关闭 `closeOverlay(props().overlay)`,Esc 归宿主。`window.open_dialog` / `close_dialog` 一律不用。popup 加 `frame: "none"`,否则宿主框与自绘框叠两层。
- 波及:任何新弹层;`herdr-app check` 与桩宿主都覆盖不到这条(它们不跑真窗口),验收只能真机 + 截图。

## J-019 弹层副本不执行:续体靠入口点驱动,子进程操作一律主侧或信号化

- 状态:有效 · 2026-12-08 · 来源:落盘探针真机实测 + gpui-kit scheduler 源码核读(worktree 分支下拉,plan.md 2026-12-08 变更登记;上承 2026-12-07 实验的「根因未锁定」)
- 判断:QuickJS 的 promise 续体只在「脚本入口点」(click/change/timer/load/渲染帧尾)被排空——**弹层副本的 UI 一静止,副本里 `await` 之后的流程即冻结**。副本里发起的子进程**会真实执行**(副作用落盘),但 JS 流程停在 job 队列里不再推进,表现为「挂死/半完成」;主副本有观测器 timer(自带入口点)永不冻结。因此:①弹层需要的数据由主副本预取、经 openOverlay props 下传(如 `openWorktreeDialog` 预取 worktree list + branches);②弹层发起的操作只写 shared 信号,主副本泵消费后在主侧执行(`projects.worktreeSignal` / `projects.sessionStartSignal`,参考 `main.js` 的 consumeWorktreeSignal / consumeSessionStartSignal;120ms 快泵补偿轮询延迟)。UI 组件内覆盖(gpui-kit `Popup`)在弹层里渲染正常,与独立开层是两回事。
- 波及:任何要在弹层里读记录/起子进程的新特性(先想 props 带什么、信号带什么,而不是弹层自己 exec);`herdr-app check` 与桩宿主覆盖不到(静止副本只在真机发生),验收必须真机;排查「副作用已落盘但流程断裂」的半完成态先查入口点(实例:worktree/test2)。

## J-022 会话创建单一入口:新建即定身份,观测器只跟踪不创建

- 状态:有效 · 2026-12-10 · 来源:`docs/plans/2026-12-10-session-simplify/brief.md` 第 5 节
- 判断:①会话记录只由应用菜单新建产生——选 agent 直接 `agentId=<agent>`(不再先建 shell 记录等接管,取代 J-014 的两段式);空终端建 shell 记录。②观测器降级为跟踪者:删除 create/newProject 动作(项目外跑 agent 不再自动登记项目与记录),保留终端实况镜像(agent 进/退/换 → agentId 跟随;终端死 → exited)。③导入功能整体移除(菜单项、导入函数、CLI import 命令组);scan 保留(backfill 依赖);存量 imported 记录作数据保留,origin 枚举不变。
- 取代:J-014(「建终端即建 shell 记录,agent 接管时复用」的两段式被「新建即定身份」取代)
- 波及:observer.js diffTabs(create/newProject/fresh/shellRecord 分支删除)、main.js 动作执行、new-session.js(记录直接带 agentId)、menus.js 与 confirm-dialogs.js(导入入口删除)、CLI commands/import 与 run-import 删除、usage/dispatch/e2e 测试同步

## J-020 建 worktree 会话不经确认层

- 状态:有效 · 2026-12-08 · 来源:用户裁决(输入层已含名称与分支,确认层信息冗余)
- 判断:项目菜单「建 worktree 会话…」直接进输入层;`startWorktreeFlow` 里的 `worktree is-root` CLI 复核保留(菜单显示条件是行模型缓存的 isRepoRoot,可能过期)。confirm-dialogs 的 createWorktree action、文案常量与确认框函数已删;破坏性拦截(分支占用、脏改动)由 CLI 侧既有规则承担。
- 波及:将来任何「确认层」回归须先推翻本条。

## J-021 设置不入库,保持独立 JSON 文件

- 状态:有效 · 2026-12-09 · 来源:`docs/plans/2026-12-09-data-layer-performance/brief.md` 第 5 节
- 判断:记录存储换 SQLite 时,settings 不随之入库,保持独立 JSON 文件(与库同目录);理由:配置型小状态、读写极低频、与「记录」性质不同,独立文件便于查看与备份。后续新增设置项一律沿用独立 JSON,不进库
- 波及:CLI 的 settings 组命令、迁移(设置对象从旧 JSON 拆出搬运);升格 ADR-0012 第 1 条
