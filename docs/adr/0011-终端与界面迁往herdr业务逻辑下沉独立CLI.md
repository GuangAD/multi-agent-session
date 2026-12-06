# 0011 - 终端与界面迁往 herdr,业务逻辑下沉独立 CLI

日期:2026-12-04 | 状态:已采纳 | 取代:无

## 背景

现有实现是 2.1 万行 TypeScript 的 Electron 应用,自己维护整个终端层:node-pty + xterm + 六个稳定性 addon + 两个 pnpm 补丁,agent 运行状态靠 hook 注入(ADR-0007)维持。维护成本持续上升,而窗口一关终端就断。

调研(参考快照 `.reference/herdr-app-0.1.17`、`.reference/herdr-core-0.1.23`,加本机 0.1.20 实测,存档于 `docs/plans/2026-12-03-herdr-migration/herdr-migration-research.md`)确认 herdr 已经提供「终端归守护进程、窗口只是客户端」的成药:herdr-core 跑全部终端,herdr-app 是 GPUI 窗口客户端,界面层本身是 QuickJS 沙箱里的 mod。

## 决策

1. 不 fork Rust。以 `herdr-app 0.1.20` + `herdr-core 0.1.23` 为底座,产品功能全部做 mod。
2. 分发走「自带 home + 独立 core 实例」:启动器设 `HERDR_APP_HOME=<安装目录>/home`、`HC_SESSION=soloport`、`HERDR_RELEASES_URL=`(空值禁用自更新),`settings.json` 的 `core` 显式指向随包 `hc.exe`。
3. mod 没有 npm、单线程,不得承载业务逻辑。项目与会话记录、五家历史会话导入、续接参数、worktree 建删列,全部下沉到独立 Node CLI;mod 只经进程调用取 JSON。
4. mod 不直接读写 agent 存储,也不自己存 JSON——避免出现第二份真值。
5. agent 运行状态改由 agent 自报 OSC 7501;ADR-0007 的 hook 注入随本次迁移的 mod 落地一并退役。

## 为什么不 fork Rust

- 改 Rust 需 3–6 个月,还要背 7 个 GPUI patch 与 Zig 构建的 ghostty-sys,每个上游版本都要 rebase。
- herdr-app 的官方约束就是「核心保持小,一切皆 mod」,而本项目的需求(项目-会话侧栏、Files/Changes 面板、设置、通知)都能在 mod 层表达。

## 后果

- 好处:终端稳定性由 core 兜;关窗口终端继续跑;xterm 六个 addon 与两个补丁包退役;五家 agent 的运行状态零维护。
- 好处:业务逻辑变成可单测的纯 Node CLI,与界面解耦,将来换终端后端只换底座。
- 代价:必须跟随上游 API 演进(`herdr.d.ts` 随版本重写),版本要锁死,升级前必须回归。
- 代价:布局是 0.1.20 `main.json` 的快照派生,上游改版要人工比对。
- 代价:接受产品降级——中英混排、保留 Herdr 图标、失去 `scrollbackRows` 与光标样式与 shell 类型选择。
- 代价:分发体积增加(两个 Rust 二进制 + CLI exe)。

## 修订注

- 2026-12-06:决策 2 里 `HERDR_RELEASES_URL=` 的「空值」按 J-016 解释为**已定义的无主机 URL `/`**(cmd 的 `set VAR=` 是删除变量,读不到会回落内置发布地址)。决策本身不变:自更新仍被禁用。
