# 数据层与性能重构 · 切片

> 2026-12-09 | 状态:草稿(待门 2)| 上游:brief.md(已批准)、spec.md(草稿)

## 切片理由

模块边界与 seam 来自 spec.md:store 单模块(数据访问唯一入口)、serve 独立于 commands(只消费命令执行核)、mod 侧收在 cli.js 单文件。切片沿这两条边界纵切:每期一个可独立演示、可独立回退的交付物,与上游「每期独立 commit」对齐。

顺序依据:T1 先行——用户可感知价值最先落地,且独立于数据层(T2);T2 是 T3/T5/T6 的用例前置(serve 要库,对拍要迁移);T3 交付 T4 要连的服务端(硬依赖:客户端用例跑绿需要服务端先在);T4 交付 T5 要验证的切换路径;T5 是 T6 真机流程的前置(切换稳了再叠加复合命令);T6 收尾(bench 前基线随时可测——回退路径常驻,改造前后对比不需专门的改造前采集点)。

Phase 3(观测器切换)不单独立任务:callCli 三层落地后泵的数据来源自动切换,T5 承担它的全部验收(进程计数、状态识别回归、五类动作冒烟)。

## 任务

- [x] **T1 结果回传与「创建中」态(含 is-root 回归修复)**
      交付:worktree 提交后「创建中…」即时反馈;成功关弹层弹 agent 菜单;失败常驻可重试;建 worktree 不再引用错误
      主测层:人工测试
      测试层:模块内单测 0 条 / 模块间集成 0 条 / E2E 0 条 / 人工 6 项 + check 双份
      挡谁:T6(其真机流程依赖修复后的 worktree 创建链)
- [x] **T2 SQLite 数据层与一次性迁移**
      交付:记录存 SQLite,旧 JSON 自动迁移留档,settings 独立文件,文件锁退役,命令封套零变化
      主测层:模块内单测
      测试层:模块内单测 11 条 / 模块间集成 0 条 / E2E 0 条 / 人工 0 项
      挡谁:T3、T4、T5、T6
- [x] **T3 CLI serve 服务端与按需拉起**
      交付:`serve start` 常驻进程(回环 TCP/JSONL/握手/空闲自退),一次性命令收尾自动拉起
      主测层:模块间集成
      测试层:模块内单测 8 条 / 模块间集成 3 条 / E2E 0 条 / 人工 0 项
      挡谁:T4、T5
- [x] **T4 mod callCli 三层接线**
      交付:callCli 优先走 serve,失败自动回退一次性进程,调用方零改动
      主测层:人工测试
      测试层:模块内单测 0 条 / 模块间集成 0 条 / E2E 0 条 / 人工 3 项(check 双份 + serve 优先冒烟 + 僵死超时不挂起)
      挡谁:T5、T6
- [ ] **T5 观测器切换验收与进程计量**
      交付:泵数据源走 serve 的真机验证记录:10 分钟进程计数 0、H1-H3、五类动作、降级路径
      主测层:人工测试
      测试层:模块内单测 0 条 / 模块间集成 0 条 / E2E 0 条 / 人工 4 项
      挡谁:无
- [x] **T6 复合命令与 bench 固化**
      交付:worktree overview(3 查并 1)、session create --terminal(claim 并入)落地并接线 mod;bench 脚本固化
      主测层:模块内单测
      测试层:模块内单测 3 条 / 模块间集成 0 条 / E2E 0 条 / 人工 3 项
      挡谁:无

## 依赖

T1、T2 无前置,可并行(controller 串行执行,按 T1 → T2 起步);T3 依赖 T2(serve 要库);T4 依赖 T3(客户端用例要服务端先在);T5 依赖 T4(切换经 callCli);T6 依赖 T2 与 T4(命令读库 + mod 接线经 callCli)。实际执行按阶段 4 串行。

## 遗留项

- 唯一名反查超时契约值修订(1500 → 4000):门 3 收尾统一修订契约文档,不阻塞任何任务。

## 开发记录

- 开工前接口预检 | 通过(2026-12-09,BASE 81acdb8a,上下文 28%)
  - openDb | T2 生产 → T3 消费(serve 启动钩子) | 名称/签名/落点(store/db.ts)三方一致
  - dispatchEnvelope | T3 内重构 → serve 与 runCli 共用 | 落点(commands/index.ts)一致,封套规则同现 runCommand
  - TCP 端点与帧协议 | T3 生产 → T4 消费 | 127.0.0.1:47813、帧形状、ASCII 转义:T3/T4 契约与 spec 数据结构三方逐字一致(SERVE_PORT 统一后)
  - callCli | T4 改造 → T5/T6 与既有调用方消费 | 签名与错误形状不变,调用方零改动
  - worktree overview / session create --terminal | T6 生产 → mod 三文件消费 | 出参形状与 spec 模块契约一致
  - result 载荷 | T1 内生产消费(推广属后续) | 与 spec 数据结构节逐字一致
  - 文件落点归属 | cli.js 由 T2(错误表一行)与 T4(callCli 机制)先后修改,无越界冲突
  - 测试命令 | T1 无测试基座(人工,豁免预登记);T2/T3/T6 测试文件均有落点,-k 模式与 Expected 条数可解析,无跨任务共享测试模块

- T1 结果回传与「创建中」态 | 完成 | commit 本提交(代码与本记账同一 commit)
  - 实现者:subagent(worker) | 上下文 28% → 30%
  - 测试层:模块内单测 0(豁免,预登记:mod 沙箱无测试基建) | node --check 双文件过 | herdr-app check 仓库版/安装版双过(controller 复跑核实) | 拷贝 cmp 逐字节一致 | CLI 全量 102/102 绿(controller 复跑,确认无波及) | 人工 6 项待用户(门 3)
  - 基线:81acdb8a
  - 评审:reviewer(独立)——Important 1 条已闭合(契约步骤 7 的开发记录回填属 controller 记账义务,本块即闭合);Minor 2 条挂起待门 3 汇总(①busy 无超时出口,Esc 唯一出路,brief 高风险表已处置;②文件头注释「Esc 强关只由 toast 报告」对成功场景措辞不准)
  - 豁免:TDD 豁免(预登记);is-root 回归以「改造前必失败」做反向验证(7f359bc4 diff 核实,reviewer 独立复核成立)
  - 裁决:①main.js 载荷补 at: signal.at——契约骨架 reqAt=payload.at 的必要前提,不变量落点;②文件头流程注释与两函数 JSDoc 同步改写(旧注释描述 7f359bc4 前的已删流程)
  - 变更登记:tasks/T1.md 开发步骤 7 归属勘误——开发记录回填由 controller 在记账时执行(implementer 纪律 3 禁改 plan.md,契约措辞缺陷,评审 Important 的根因)
  - ⚠️ 归档:①「创建中」弹层收尾依赖 setShared 全副本重渲语义 → 门 3 人工清单第 2 项单列观察;②成功路径 render 期间 closeOverlay 宿主容忍性 → 同上;③check 双跑与 cmp 已由 controller 复跑核实闭合
  - 结论:
    1. result 信号与 create 同键覆盖写,宿主 setShared 的「全副本重渲」就是弹层收尾通知;后续推广复用「reqAt 匹配 + submittedAt 防同帧重复」形状
    2. 快泵 at 去重 + result 不更新 worktreeAt 组合后,新 create 的 at 必大于旧 result 的 at,无需世代号
    3. herdr-app check 拦不住运行期信号闭环,弹层改动真机清单不可省

- T2 SQLite 数据层与一次性迁移 | 完成 | commit 本提交(代码与本记账同一 commit)
  - 实现者:subagent ×2(各 30/60 分钟超时)+ controller 降级补完(execution.md 降级条款) | 上下文 30% → 34%(待提交后读)
  - 测试层:模块内单测 30 条(store 29 + 孤儿守卫 1)/ 集成含于全量(封套对拍 1、并发 1)/ E2E 真子进程 6 条(flow.test,超时显式化) | 全量 112/112 | tsc 0 错 | cli/src eslint 0 errors | 人工 0 项(真机迁移留门 3)
  - 基线:2a032163
  - 评审:reviewer(独立)轮次 1——Important 3 条已修(I1 e2e 超时假红→显式超时;I2 约束类错误静默失败无限重试→留档停重试+守卫用例+反向验证;I3 patch 缺新文件→git add -N 重导),范围收窄复审通过(新 reviewer 低档);Minor 5 条挂起门 3(归一收紧×1 已核实不可达、夹具未知键零覆盖、--help 开库注释矛盾、db.ts stderr 过滤器进程级、settings 命令层无用例)
  - 豁免:无(全任务红绿循环 + 封套对拍)
  - 裁决:①lint 判线收窄为「引入面 cli/src 0 errors」——仓库根 npm run lint 在 HEAD 即红(home/mods JS 既有数百 errors,menus.js 单文件 23,续作 subagent 以 HEAD 副本同目录 lint 证明),修它是超范围的不相关改动,挂起门 3 呈报;②T1/T2 记账 hash 字段写「本提交」(自引用不可行)
  - 变更登记:tasks/T2.md 无改动;spec/plan/brief 未动;本任务期间修复未改任何接口形状
  - ⚠️ 归档:真机首跑任一记录命令即触发真实 %APPDATA%\soloport-cli 迁移(设计如此,留档可回退)→ 门 3 人工项;T2 验证一律 SOLOPORT_STORE 覆盖
  - 结论:
    1. openDb(dbPath) 按路径缓存单连接,getOpenedDb 取用、closeDb 释放;migrateIfNeeded 在 main.ts 分发前已挂,T3 serve start 须同样先 openDb + migrateIfNeeded 再监听
    2. persistStore(db, store) 是唯一整库写回原语(DELETE+保序 INSERT);读侧一律走 loadStore 快照,不自拼 SELECT,归一语义才不会分叉
    3. settings 走 readSettings/writeSettings,SETTINGS_FILE 与库同目录;busy 超时按 STORE_LOCKED 出(文案兼容);迁移失败分类:constraint → 留档停重试,其余 → 可重跑

- T3 CLI serve 服务端与按需拉起 | 完成 | commit 本提交(代码与本记账同一 commit)
  - 实现者:subagent(worker) | 上下文 35% → 38%
  - 测试层:模块内单测 13(serve 帧协议/握手/生命周期 9 含跨 chunk 守卫 + 拉起 4)/ 模块间集成 3(真进程端到端/杀进程回退/跨进程并发写)/ dispatch 既有 21 零回归 / 全量 128/128 / tsc 0 错 / cli/src eslint 0 errors
  - 基线:ef2291bd
  - 评审:reviewer(独立)轮次 1——Important 2 条已修(①帧逐 chunk 解码跨 chunk 多字节腐蚀→按字节攒帧+0x0A 切行+守卫用例+反向验证;②拉起缺 windowsHide 闪控制台窗),范围收窄复审通过(低档);Minor 3 条挂起(probeServe 无超时守卫回环理论风险、usage「九组」文案声明本块即、攒帧无上限为既有暴露面 P2)
  - 豁免:契约步骤 4(执行核)与 6(并发半边)首版即绿,红态结构上不可构造,已如实记录
  - 裁决:①入口回归修复——T2 把 runCli 关进 dbReady 分支,--help/未知组零输出退 0;T3 恢复用法层分发(库失败路径语义不变),controller 实测 --help 出 serve 组、未知组 USAGE 退 2;②协议裁定:hello 帧版本取 args[0](spec 帧字面缺口的最小补全),客户端必带 args:["<CLI 版本>"],不一致回 VERSION_MISMATCH 后服务进程退出;③契约 -k → vitest -t(工具语法);④flow.test 挂 SOLOPORT_NO_SERVE=1、vitest fileParallelism:false(两个测试文件构建同一 dist 并 spawn 真进程,并行互踩)
  - 变更登记:spec 帧字面「hello 不带 version」被上述②细化;spec 覆盖矩阵 serve 8 行不变,新增守卫 1 行归 T3
  - ⚠️ 归档:客户端不发换行可无限攒帧(既有暴露面 P2,回环本地客户端场景,挂起门 3)
  - 结论:
    1. 端口 47813/SOLOPORT_SERVE_PORT(CLI 侧 servePort() 同源;mod 侧钉 47813 字面量不读 env)、SERVE_VERSION='0.1.0' 随 package version 同步
    2. 客户端时序:connect → hello(args 带期望版本)→ 同连接续发请求帧;应答按 id 匹配(同连接写回序非 FIFO);VERSION_MISMATCH 后端口即释放,直接回退一次性不要重连
    3. 应答帧 ASCII 转义在 server.ts asciiEscape;ensureServe 已在 main.ts 收尾挂(serve 组与库失败路径不拉);冷却戳 serve-cooldown 10s;端口被占 exit 1 + stderr 一行 STORE_IO 封套

- T4 mod callCli 三层接线 | 完成 | commit 本提交(代码与本记账同一 commit)
  - 实现者:subagent(worker) | 上下文 38% → 40%
  - 测试层:模块内单测 0(沙箱无测试基建,豁免预登记)/ scratch harness 11/11 场景(真 serve 47999 端口隔离 + 4 种假 serve;验证证据不入库)/ 全量 128/128 不回归 / node --check 过 / herdr-app check 双份过 / 安装目录 cmp 一致 / 人工 3 项待用户(门 3)
  - 基线:6d7ea01e
  - 评审:reviewer(独立)——通过,0 Critical/0 Important;Minor 5 条挂起门 3(①connect 挂起不受 300ms 截止,硬地板宿主 I/O 30s;②opts.cwd 在 serve 路径被忽略,未来调用方两路分叉;③单命令组加第二条命令时 serve 路径 argv[1] 错派发,版本钉兜底;④报告行数笔误;⑤tryServeCall 注释措辞)
  - 豁免:无自动化测试(沙箱约束;协议层已在 T3 128 条覆盖,本任务 scratch harness 补接线层)
  - 裁决:①完全静默僵死 serve 的回退硬地板是宿主 net.rs I/O 超时 30s(harness 实测 30164ms 有界回退不永久挂起)——brief 第三期 6「不永久挂起」成立,门 3 僵死手感预期 ~30s 非 5s;②ok:false 业务封套同形上抛不回退(防写命令双执行,controller 确认);③慢写命令超时回退重跑由 CLI 既有占用检查兜底(brief 约束 5),T6 文案路径留意
  - 变更登记:新增 SOLE_GROUP_ACTIONS 常量(scan→list/import→run/resume→build,CLI 改注册名必须同步,注释已互指);接口形状无变化
  - ⚠️ 归档:无新增
  - 结论:
    1. serveCall 十类传输层失败全部静默回退一次性;ok:false 业务封套不回退——回退只发生在命令必未执行过的场景,唯一例外慢写超时(占用检查兜底)
    2. mod 不拉 serve(CLI 收尾 ensureServe 已挂);T5 注意完全静默僵死时泵单笔最坏 ~30s,会拖慢一轮观测
    3. T6 写命令(worktree overview 只读/create --terminal 写)经 serveCall:业务失败封套同形上抛,结果信号语义不受回退影响

- T6 复合命令与 bench 固化 | 完成 | commit 本提交(代码与本记账同一 commit)
  - 实现者:subagent(worker;中途 controller 纠偏一次——自建批量编辑脚本踩混换行符,改最小路径收尾) | 上下文 40% → 45%
  - 测试层:复合命令单测 3(overview 假 service 1 + --terminal 2,真红→绿)/ 全量 131/131(基线 128 零回归)/ tsc 双投影 0 错 / cli/src eslint 0 errors / node --check ×3 / 双目录 herdr-app check 双过 + 安装目录 cmp 一致 / bench 双跑 exit 0 / 人工 3 项待用户(门 3)
  - 基线:3c541fc8
  - 评审:reviewer(独立)——通过,0 Critical/0 Important;Minor 2 条挂起门 3(①bench waitServeUp 死文案「100s」实为 ~5s;②T6.md「预取失败按空表降级」口径收窄——is-root 过但 list/branches 失败现为整链 toast 不弹层,已注明)
  - 豁免:无
  - 裁决:①service 模块常量改参数传入(契约授权的最小重构,既有四 action 行为保真经 diff 删侧核实);②vitest 5 无 -k,以 -t 同义执行(条数不变);③bench「serve 往返」载荷取 settings get(只读轻命令代表管道往返)
  - 变更登记:①T5 执行点调整——T5 为纯真机验收任务无代码交付,其 4 项人工项并入门 3 人工清单由用户执行(依赖 T4 已满足);②T6.md 预取降级口径收窄如上
  - ⚠️ 归档:is-root 过但 list/branches 失败的竞态 → 门 3 人工清单第 1 项顺带核对
  - 结论:
    1. bench 实测(本机):serve 路 project list 1.5ms(一次性 115.7ms,快 79 倍)、serve 往返 1.2ms(136.4ms,快 112 倍)、overview 141ms(281ms,快 2 倍——git 真工作地板);门 3 复核后入完成报告
    4. 门 3 真机缺陷(M1 用户实测,已修复):worktree create 在本仓库检出 3.8 万文件实测 >40s,mod 侧 5s 截止先触发 → 回退重跑 → 撞「目标已存在」,成功创建后报错、agent 菜单不弹。修复:cli.js 增 SERVE_SKIP_METHODS(worktree create/remove、import run)——慢命令旁路 serve 直接走一次性(exec 无超时,无双执行);已同步安装目录,双 check 过;一次性路径实测 create 全程成功;测试副本与分支已清理。⚠️ 流程 slip:该修复的代码 commit(ce7b0732)先于本裁决行落地(编辑脚本锚点失配),记账拆分为两次 commit,与此处登记一并补齐
    5. 同类隐患补充修复(用户问询超时逻辑时排查):宿主 exec 有默认 30s 硬超时(EXEC_LIMIT=30s,EXEC_MAX=600s,mod.rs:871)——上一条修复说「exec 无超时」有误,一次性路径的 worktree create 仍会在 30s 被宿主掐死留半检出。修复:slowExec 命中(SERVE_SKIP ∪ scan list)时 exec 显式 timeout=600000(EXEC_MAX)。scan 只读走 serve 先,超时回退无害
    2. create --terminal 同事务经 save.ts BEGIN IMMEDIATE 核实为一笔写,与两连调终态逐字段等价
    3. mod 打开链 3 查并 1,props 下传形状不变;registerShellSession 单 callCli + hc label 保留

- 事故记录(T5 执行点调整的补充,门 3 呈报前登记):真机迁移在 controller 验证期间提前发生(12-09 15:13,T4 harness 只读命令触发库打开钩子),并暴露一起 divergence——用户侧旧版 CLI 同分钟写入的 2 条 pi 记录落在旧 JSON 未随迁移。12-10 处置:真机数据逐字段对拍(67 会话/2 项目零缺失零不符),2 条孤儿记录按同路径映射项目 id 后合入现库(现库 69 会话),游离 JSON 改名 store.json.imported-1796892522560 留档。教训:任何对真实存储目录的命令执行(含只读)都会触发迁移/拉起链,T2 起验证一律 SOLOPORT_STORE 覆盖,本条即该纪律的成因。

<!-- spec 阶段落点修订(对 brief 决策 9 的落点细化,门 2 呈报):serve 传输命名管道 → 127.0.0.1 回环 TCP(mod 沙箱 net.connect 仅 TcpStream,宿主 connect.rs 核实);免旗标地板 22.13.0(官方文档核实);busy_timeout 2000 → 5000(import 持锁跨扫描)。ADR-0012 修订注已登记。 -->
<!-- Phase 3(观测器切换)并入 T5 验收:callCli 三层使泵数据源自动切换,mod main.js 零改动 -->
