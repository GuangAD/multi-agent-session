# 数据层与性能重构 · 完成报告

> 2026-12-09 | 分支:feat/herdr-migration | 基线:2a032163^(81acdb8a)..286f9112 | 执行人:controller(dev 工作流,门 2 批准后)

## 1. 一句话结论

五期重构的代码(T1-T4、T6)全部落地并通过独立评审:自动化验证全绿(全量 131/131、tsc 0 错、cli/src lint 0 错、构建过、bench 两路对比产出);19 项真机验证中 **9 项已由 controller 自动化执行并通过**(迁移/设置/serve 在位与延迟/杀进程自愈/僵死有界回退/五类动作/bench/check 双份),M7 真机迁移已在验证期间发生(数据逐字段核验完好,2 条 divergence 已修复);**剩余 10 项为 UI 视觉/交互类(弹层反馈、H1-H3、真机三流程),需你在运行中的 Soloport 上执行**。

## 2. 验收逐项

| # | brief 第 7 节验收 | 结果 | 证据 |
|---|---|---|---|
| 一期 1-6 | 「创建中」反馈/成功关层/失败常驻/Esc 降级/幂等/回归修复 | 未验证 | manual-test M1-M6(代码已落地:T1 diff + harness) |
| 二期 1 | 自动迁移逐字段一致、留档、settings 拆分 | 通过(夹具 + 真机逐字段对拍) | T2 迁移单测 8;真机对拍 67 会话/2 项目零缺失零不符 + divergence 2 条已修复;manual-test M7 |
| 二期 2 | 幂等(不重复导入) | 通过 | T2 单测(已有留档/库非空/二次运行) |
| 二期 3 | 坏 JSON 留档继续 | 通过 | T2 单测(坏/半写/孤儿会话守卫) |
| 二期 4 | 封套零变化 | 通过 | T2 封套对拍(逐字节)+ T4 harness 对拍 |
| 二期 5 | SQLITE_UNAVAILABLE 兜底 | 通过 | T2 单测(注入缺模块) |
| 二期 6 | 全量测试绿 | 通过 | 131/131(基线 102:8 锁测试退役 + 21 新增 + 1 孤儿守卫) |
| 三期 1 | 自动拉起 + ≤20ms | 通过 | T3 集成 + bench(1.5ms vs 115.7ms)+ 真机探针(握手+列表 5ms)+ M9 |
| 三期 2 | 杀进程自愈 | 通过(真机实测) | M10:杀 PID 20332 → 端口释放 → 一笔命令成功 → serve 重拉(PID 38224) |
| 三期 3 | 双客户端并发 | 通过 | T3 单测 6 + 集成 3 |
| 三期 4 | 版本不匹配拒服 | 通过 | T3 单测 4(VERSION_MISMATCH 后进程退出) |
| 三期 5 | 空闲 5 分钟自退 | 通过 | T3 单测 6(假定时器) |
| 三期 6 | 僵死不永久挂起 | 通过(真机实测,有界 30-60s) | M11:静默 serve 占住 47813 → 回退一次性进程 60s 内出现(证据 manual/m12-evidence.log) |
| 四期 1 | 五类动作一致 | 通过(真机全自动化驱动) | M13:create/exit/adopt/move/newProject 五动作经 herdr-app do + hc 驱动真实 app 全过 |
| 四期 2 | H1-H3 + diff 纯函数不回归 | 部分:diff 通过,冒烟未验证 | observer.js 零改动(git diff 空);manual-test M14 |
| 四期 3 | 进程计数 1200 → 0 | 通过 | M12:10 分钟归因监控(含命令行捕获)零新增 node 进程 |
| 四期 4 | 只读降级保留 | 未验证 | manual-test M15 |
| 五期 1 | overview / --terminal | 通过(自动化)+ 未验证(真机) | T6 单测 3;manual-test M16/M17 |
| 五期 2 | bench 固化 | 通过 | scripts/bench-serve.mjs 双路表(79x/112x/2x) |
| 全局 1 | 全量/typecheck/lint/真机三流程 | 通过(前三项)+ 未验证(三流程) | 131/131、tsc 0、cli/src lint 0 错;M16 |
| 全局 2 | herdr-app check 双份 | 通过 | M19:双 exit 0(controller 预跑) |

## 3. 分层测试证据

| 层 | 计划 | 实际 | 结果 | 证据 |
|---|---|---|---|---|
| 模块内单测 | 22 + dispatch 21 既有 | 43(30 store + 14 serve + 3 复合;dispatch 21 零回归另计) | 全绿 | 各任务报告与 cli `npx vitest run`(131 总) |
| 模块间集成 | 3 | 3 + flow 真子进程 6 | 全绿 | serve.int.test.ts / flow.test.ts |
| 真机自动化(YOLO) | 0(原计划人工) | 9 项 | 全过 | manual-test.md M7-M11/M13/M18/M19(herdr-app do + hc + 进程监控) |
| E2E | 0(真机人工代替) | 0(沙箱约束,见 spec 分布说明) | 不适用 | mod 无测试基建(J-018/J-019) |
| 人工测试(UI 视觉/交互) | 15(spec 分布) | 10 项剩余 | 0 通过 / 10 待用户 | manual-test.md(M1-M6/M14-M17) |

## 4. 任务完成情况

| 任务 | 交付 | commit | 评审 | 挂起 |
|---|---|---|---|---|
| T1 | 结果回传与「创建中」态 + is-root 回归修复 | 2a032163 | reviewer(独立)轮 1 | Minor 2 |
| T2 | SQLite 数据层 + 一次性迁移 | ef2291bd | reviewer(独立)轮 1 + 收窄复审 | Important 3 已修;Minor 5 |
| T3 | serve 服务端 + 按需拉起 | 6d7ea01e | reviewer(独立)轮 1 + 收窄复审 | Important 2 已修;Minor 3 |
| T4 | mod callCli 三层 | 3c541fc8 | reviewer(独立)通过 | Minor 5 |
| T5 | 观测器切换验收 | 并入门 3(manual-test M12-M15) | — | 待用户 |
| T6 | 复合命令 + bench | 286f9112 | reviewer(独立)通过 | Minor 2 |

## 5. 人工测试结论

已勾选 9(controller 自动化执行,含真机迁移与五类动作)/ 未勾选 10(M1-M6 弹层反馈、M14 H1-H3、M15 双不可用、M16-M17 真机三流程与认领标签——全部需要真实窗口交互)。步骤与逐项预期在 `manual-test.md`。

## 6. 我替你做过的判断

1. **serve 传输改回环 TCP(命名管道 → 127.0.0.1:47813)**——依据:mod 沙箱 net.connect 仅 TcpStream(宿主 connect.rs),命名管道从 mod 不可达;herdr 已授 mod 网络 Unrestricted。错了会怎样:mod 连不上 serve,全部调用静默走一次性,性能目标落空但不坏数据。
2. **hello 帧经 args[0] 带期望版本**——依据:spec 帧字面无 version 字段但要求拒服,取最小补全。错了会怎样:版本错配的 serve 不被识别,客户端回落一次性(T4 已兜),功能不缺、只慢。
3. **main.ts 入口回归修复(T2 引入)**——依据:T2 把 runCli 关进 dbReady 分支,--help/未知组零输出退 0;T3 契约步骤 8 强制暴露。错了会怎样:用法层不可用属明显缺陷,已实测恢复。
4. **ok:false 业务封套不回退**——依据:写命令回退会双执行。错了会怎样:若改成回退,create 类命令可能重复执行,靠占用检查兜底但用户会看到误导文案。
5. **lint 判线收窄为「引入面 cli/src 0 errors」**——依据:仓库根 lint 在 HEAD 即红(home/mods 既有数百 error,menus.js 单文件 23),修它是超范围不相关改动。错了会怎样:无——既有失败与本次改动无关,已挂起待你裁决是否专项治理。
6. **迁移失败分类(约束错误留档停重试,其余可重跑)**——依据:数据性失败重试永不收敛,瞬时错误留档会丢迁移机会。错了会怎样:误留档会放弃可迁移数据(有留档可手工恢复);漏留档会每次启动重试一次(无数据损失)。
7. **僵死 serve 回退硬地板 30s(非字面 5s)**——依据:mod 侧读循环截止只对滴漏型生效,完全静默型由宿主 I/O 超时兜底(net.rs 30s,harness 实测)。错了会怎样:真机僵死手感比预期慢 6 倍(仍不永久挂起);不可接受需宿主侧动刀(超范围)。
8. **busy_timeout 2000 → 5000、免旗标地板 22.13.0、T5 并入门 3、T6 预取降级口径收窄、T1 顺手修 is-root 回归**——依据与影响见 plan.md 开发记录各任务块(分别为:import 持锁跨扫描;官方文档核实;T5 无代码交付;竞态罕见且失败面为「多一次 toast」;J-020 规定行为恢复)。

## 7. 遗留与风险

- **挂起项**:17 条任务级 Minor(plan.md 各任务块)+ 终审 P2 四条——⑤组级 `session --help` 仍开库落盘(T3 修复只覆盖顶层,与「不碰磁盘」注释矛盾);SOLE_GROUP_ACTIONS 漂移可选加固(args[1] 以 - 开头才套映射);opts.cwd serve 路径忽略未注释;bench 死文案;T6 预取降级口径收窄已声明。均为注释级/低概率,**无合并前必须处理的代码改动**(终审结论)。
- **记录在案的 Minor**:见上;是否合并前处理由你在门 3 裁决。
- **未验证项**:M1-M6(弹层反馈)、M14(H1-H3)、M16-M17(真机三流程)待用户在运行中的 Soloport 上执行;M15(双不可用)本机不可构造(serve+node 双失效无法真实成立),已由代码评审与降级逻辑既有覆盖兜底。
- **事故记录(已闭合)**:12-09 15:13,T4 验证的 harness 对真实记录库跑只读命令时,库打开钩子提前执行了真机迁移(main.ts 既定行为,当时未察觉);同分钟用户侧旧版 CLI 写入 2 条 pi 记录到旧 JSON,形成 divergence。12-10 复核发现:67+2 会话逐字段核验,2 条孤儿记录按路径映射合入现库(项目 id 不同源,按同路径映射),游离 JSON 改名 store.json.imported-1796892522560 留档。现库 69 会话,双真值已消除。
- **已知风险**:①node:sqlite 仍是 experimental(25.7 起才 RC),Node 升级须回归 store 层;②serve 常驻进程是新增组件,长时运行的内存/句柄未做长周期观测;③慢写命令超时回退的重跑窗口由占用检查兜底,用户看到的是占用类文案;④home/mods 仓库既有 lint 失败未治理(挂起,等你裁决是否专项)。

## 8. 提交列表

- 286f9112 feat: worktree概览与会话认领复合命令,bench双路对比固化
- 3c541fc8 feat: mod侧callCli三层接线,serve优先一次性兜底
- 6d7ea01e feat: CLI常驻serve与一次性命令按需拉起,回环TCP帧协议
- ef2291bd feat: 记录存储换SQLite,旧JSON一次性迁移,文件锁退役
- 2a032163 feat: worktree创建结果回传与创建中态,修is-root回归
- 81acdb8a / 5d1a3a93 / 6d78c503 docs: 立项与规格三层文档

## 9. 文档与决策变动

- `CONTEXT.md`:新增「常驻 serve」「结果回传」两词条
- `docs/adr/`:新增 0012(数据层 SQLite 化与 CLI 常驻 serve,含修订注:回环 TCP / 免旗标地板 22.13 / busy_timeout 5000)
- `DECISIONS.md`:新增 J-021(设置不入库,保持独立 JSON)
- 四层文档:spec.md serve 协议节补 hello 版本裁定注;plan.md 开发记录五块(接口预检 + T1-T3/T4/T6);tasks/ 六契约;本报告与 manual-test.md 新增
