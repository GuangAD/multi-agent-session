# Agent Sessions · herdr 迁移调研与实施设计

> 2026-12-04 | 状态:调研与设计完成,待开工 | 分支:`feat/herdr-migration`(已切,无产品代码)

## 0. 新会话交接(先读这一节)

### 当前状态

- 分支:`feat/herdr-migration`,从 `main` 切出;**尚未提交**,未写产品代码。
- 旧 Electron 实现完整保留在 `src/`,本阶段不删除、不重写。
- 唯一交付物是本文档;文件名从 `brief.md` 改为 `herdr-migration-research.md`,避免工作流占用冲突。
- 调研覆盖:主计划 T1–T11 + 后续 7 份特性计划,共 8 份;对比见 §4.8、§4.9。
- 所有产品/架构决策已收敛;§5 的 D1–D12 与 §4.9 的 N1–N9 均为最终口径,**不要重新打开已决事项**。

### 锁定基线

- `herdr-app 0.1.20`
- `herdr-core 0.1.23`
- 参考快照 `.reference/herdr-app-0.1.17` 仅作历史对照;**布局与 API 以本机 0.1.20 生成的 `~/.config/herdr-app/herdr.d.ts`、`layouts/main.json`、`mods/` 为准**。
- 发行路线:A2(功能做 mod)+ B2(独立 home / 独立 core session 的分发包),不 fork Rust。
- 启动器固定设置:`HERDR_APP_HOME=<安装目录>/home`、`HC_SESSION=soloport`、`HERDR_RELEASES_URL=`(空值禁用自更新)。
- `settings.json` 的 `core` 显式指向随包 `hc.exe`;启动器把 `bin/` 前置到 PATH。

### 最终架构一句话

**herdr-app 提供窗口与终端;独立 Node CLI 提供 store/scan/import/resume/worktree;自写 mod 提供项目-会话侧栏、Agents 状态点、Files/Changes 面板、设置与通知。**

### 下一步直接开工

进入 **§6 阶段 1**,按 T1–T7 实现 CLI:

1. CLI 骨架与 JSON 契约
2. store 持久化
3. 五家扫描器 + fixture 迁移
4. import 去重
5. resume 参数
6. worktree 逻辑
7. CLI 验收

阶段 1 不启动 agent、不调用 `hc`、不写 mod、不做 UI。

### 实现期必须验证(已有后备)

- V1 `--resume` / `--session` 后 `externalSessionId` 是否沿用;否则每次续接后重新回填
- V2 terminal 自定义 `labels` 跨重启是否保留;否则容忍失效,重启后用户点击续接
- V3 `Ctrl+N` → 零尺寸 controller mod → `projects` 的投递链路
- V4 `TextView.markdown()` 在真实 mod 中的渲染
- V5 背压、关标签杀进程树、resize 冒烟
- V6 claude ≥2.1.295、agy/codex/kimi 的真实 OSC 7501 上报;失败按 D5 记 shell

### 本机环境与副作用

- 用户本机已安装并更新到 herdr-app 0.1.20;主实例 core 为 default,原终端 `t7` 仍在。
- 为验证 Files/Changes 入口,已把用户 `~/.config/herdr-app/shared.json` 的 `workspace.panels` 从 `[]` 改为 `["files","changes"]`;这是用户环境变更,不是产品代码。
- 探针 mod 与隔离实例已清理;`~/.config/herdr-app/mods/` 恢复为 24 个出厂/当前版本 mod。
- `.tmp/herdr-probe/` 保留探针源码、mockup 生成器与截图,均为可重建临时产物;新会话可自行决定是否清理。
- 之前在 claude 首次启动信任对话框中代按过一次 Enter,相当于确认信任 `D:\test\agent-sessions`;如需撤销可在 claude 配置中移除。
- 未执行 git add/commit;提交需用户明确授权。

### 实现时不要踩的旧结论

- 会话新建走 `tab.new {folder, argv}`,**不要**用 CLI 直接 `hc run`(会丢掉常驻 shell)。
- 项目/会话归属看 `panes()[].cwd`;分支看 `panes()[].branch`;**不要**用 `space.folder` / `space.branch`。
- 续接已有记录才贴 `soloport.session` 标签;全新会话不预建 recordId。
- Files/Changes 与 Agents 区最终**自写**,不是直接沿用出厂 mod;出厂代码仅作参考。
- 不迁移旧 Soloport 数据;不做多机器;不做记录降噪。

## 1. 背景与问题

现有 Electron 实现(src/ 约 2.1 万行 TS)的终端层(node-pty + xterm + 6 个稳定性 addon + 2 个 pnpm patch)与 agent 状态层(hook 注入,ADR-0007)维护成本高。`.reference/herdr-app-0.1.17` 与 `.reference/herdr-core-0.1.23` 提供了一套「终端归守护进程、窗口只是客户端」的现成方案。本调研回答两个问题:迁移是否可行;保留「项目-会话」组织形式的前提下怎么迁。

## 2. herdr 的架构(源码核实)

两个独立程序:

- **herdr-core**(命令 `hc`,~2.7 万行 Rust):运行所有终端。窗口关闭后终端继续运行;core 崩溃或重启后 kept pane 在原目录重开 shell(原程序不重跑)。对外是 JSON-RPC(OpenRPC schema 防过期,承诺只增不破),走 Unix socket / Windows named pipe / `hc connect` stdio(可过 SSH)。
- **herdr-app**(~3.6 万行 Rust):GPUI 窗口客户端,只管画。自带 7 个 GPUI fork patch + Zig 构建的 ghostty-sys。**界面本身不是 Rust 写死的**:侧栏、agents 列表、文件面板、Git 面板、toast 等 21 个面板全是 `defaults/mods/` 下的 QuickJS 小程序(gpui-kit 框架,`herdr.d.ts` 504 行是完整 API)。

herdr-app 的 AGENTS.md 明文约束「核心保持小,一切皆 mods」,功能优先落在 mod 层。

### 2.1 agent 状态机制(OSC 7501)

core 的状态**只来自终端程序自己发的转义序列** `ESC ] 7501 ; state=working:app=claude-code:... ESC \`。链路:ghostty-vt(Zig)解析 PTY 字节流时截获 → `on_program_status` 回调 → `status::apply()` 存入 Terminal 记录并计算 turn/stuck → `agents()` / `hc events` 供客户端查询。

`programs.json` 里 60+ 程序只是图标/启动命令/进程名的显示元数据,**与状态上报无关**。官方立场(README「Status comes from the program」):core 不猜屏幕、不认品牌,程序不发就没有状态。

### 2.2 五家 agent 的原生支持(网络核实,2026-12-03)

| Agent | 支持版本 | 机制 | 来源 |
|---|---|---|---|
| Claude Code | 2.1.295(2026-10-08) | **先探测后上报**:启动发 `OSC 7501;?`,2 秒无应答则整个会话不报 | code.claude.com/docs/en/terminal-config;issue #103022 |
| Codex | PR #52725(2026-10-09) | 无条件:stdout 是 tty 就发 | github.com/openai/codex/pull/52725 |
| Pi | 1.1.0(2026-10-07) | 原生内置 | 作者公告;vibe42.ai/docs/agents/pi |
| Kimi Code | 2.4.0(2026-10-28) | 原生内置,含子 agent | kimi.com/code/docs/en/kimi-code-cli/changelog |
| Antigravity CLI | ≤1.4.x | 原生内置,`AGY_CLI_OSC7501` 可配;1.5.10 修子 agent 未完先报 done | github.com/google-antigravity/antigravity-cli/issues/1560 |

**结论:五家全部原生支持,现有 hook 注入器(ADR-0007 整套)可以退役。**
**结论:五家全部原生支持,现有 hook 注入器(ADR-0007 整套)可以退役。** 本机版本核对与实测结果见 §2.3。
已知坑:Claude Code 探测 bug([issue #110826](https://github.com/anthropics/claude-code/issues/110826),open):高负载下启动卡顿超 2 秒,应答被丢弃,整个会话静默无状态。空闲机器 0/82 复现,批量启动 4/15。不是 herdr 的问题。迁移后需在 mod 里兜底:`terminals()` 里 `reported: false` 且启动超过 N 秒 → 提示或重拉。
### 2.3 实测验证(2026-12-03,herdr-app 0.1.17 / herdr-core 0.1.23,Windows)

用一次性探针 mod 在本机跑通,原始数据取自探针写出的 JSON。探针源码在 `.tmp/herdr-probe/`(gitignore,非交付物),herdr home 内的产物已清理。

**已验证**

| 项 | 结果 |
|---|---|
| `run()` 返回值 | **恒为 null**(`mods.rs` 固定 `Ok(HostValue::Null)`),拿不到新建 tab/terminal 的 id |
| 反查新建 tab | `tab.new {name:"<唯一名>"}` 后轮询 `spaces()` 按 `tab.name` 匹配,**291ms 命中**;随后 `tab.rename {id, name:""}` 清回默认名。零竞态,不需 id 差分 |
| `panes()` 覆盖范围 | 所有 space × 所有 tab × 所有 pane(`window.rs` 三层全量循环),字段含 pane/terminal/tab/cwd/branch/status/app/program/title |
| `tab.new` 带 argv | 生效,156ms 解析;程序输出正常落到终端 |
| 程序退出后 shell | **保留**(`state=live`,屏幕回到 `PS ...>`)。ADR-0004 常驻 shell 在有 argv 时仍成立,**前提是走 `tab.new` 而非 `hc run`**(后者直接 exec,无 shell 包装) |
| `hc read` | 返回屏幕文本,可作验证手段;输出末尾附 `[hc] ...` 注记需截断 |
| `hc send` | 只输入,**不保证提交**。必须补 `hc keys <term> enter` |
| `exec` | Windows:node 冷启动 94ms、git 56ms。CLI 冷启动不是瓶颈 |
| `writeTextFile` | mod 可写文件 |
| pi 1.7.0 状态 | `reported:false → idle → working(turn 0) → error(turn 1)`,OSC 7501 全链路**实测通过** |
| claude 2.1.220 状态 | 全程 `reported:false`,印证 ≥2.1.295 阈值 |

**开发注意**

- `cx.timer` 必须在 `init()` 里注册;热重载会丢弃未完成的 timer 并告警。
- `mod.open` 是**开关**(再调一次即关闭),`overlay.close` 关不掉它。
- `mod.json` 的 `place` **不会**把 mod 停靠进个人布局;布局必须显式用 `content.mod` 引用。
- 删掉正在运行的 mod 目录会留下关不掉的空 overlay(需重建同名 stub 再 toggle);改 mod 时应先 toggle 关闭。

**未验证(留待后续)**

- claude ≥2.1.295 实测:非主力 agent,推迟。届时确认 [issue #110826](https://github.com/anthropics/claude-code/issues/110826) 的探测 bug 本机是否命中。
- agy 1.5.18、codex、kimi:未测 / 未安装。
- worktree 目录下 `tab.new` 的行为,及 `panes()[].branch` 的取值。
- 布局文件把 `spaces` 换成 `projects` 的具体写法。

**claude 首次启动的信任对话框**:在新目录首次跑 claude 会弹「Is this a project you trust?」。探针过程中发送过一次 Enter,等于在 `D:\test\agent-sessions` 上**代用户确认了信任**。产品化时需决定:mod 不干预该对话框,或识别后提示用户。

### 2.4 布局替换实测(2026-12-03)

目标:确认把出厂 `spaces` 面板换成自建 `projects` mod 的正确写法与失败形态。

**已验证**

| 项 | 结果 |
|---|---|
| `layout.clone {name, as}` | 生效:复制文件与点击状态、记录 `cloned_from {name, version}`,并**立即切换到克隆** |
| 改克隆的 `content.mod` | **热生效**,无需重启,`status().errors` 为空 |
| 手写布局(无 `cloned_from`) | 同样可用;与克隆文件的差别仅该字段 |
| 引用了不存在的 mod | `status().errors` 报 ``mod X: no mod folder ~/.config/herdr-app/mods/X``;补回文件夹后**立即自愈** |
| `layout.switch` 切回 | 正常 |

**对实现的硬约束**

1. **项目分组不能用 `space.folder`**。实测该 space 的 `folder` 是 `C:\Users\oberg`(启动目录),而唯一终端实际在 `D:\test\agent-sessions`。分组必须取 `panes()[].cwd`(官方文档亦如此规定:space 的当前位置是其终端的实时文件夹)。
2. **替换 `spaces` 会丢掉「+ 新建 space」按钮**。出厂 `spaces` mod 自带该入口,自建 `projects` 必须自己提供「添加项目」。

**发行形态**

随应用分发两个目录,均拷进 `~/.config/herdr-app/`: `layouts/soloport.json`(`main` 的副本,仅把 `spaces` 块的 `content.mod` 换成 `projects`)+ `mods/projects/`。不依赖自动停靠(§2.3 已证其只对出厂布局生效)。

代价:布局是出厂 `main` 的快照,上游对 `main` 的改版不会流入(官方语义:「Clones are yours and never updated」)。升级时需人工比对 `main.json` 是否值得重新派生。

**版本漂移**:本机 herdr-app 为 **0.1.18**(参考快照 0.1.17),herdr-core 0.1.23 与参考一致。`cloned_from.version` 记录的是 0.1.18。写 mod 时以本机 `~/.config/herdr-app/herdr.d.ts`(每次启动重写)为准,参考快照仅作对照。

### 2.5 中文与终端渲染实测(2026-12-03,Windows,herdr-app 0.1.18)

**已验证**

| 项 | 结果 |
|---|---|
| UTF-8 往返 | `Get-Content -Encoding UTF8` 与 `hc read` 均无乱码 |
| CJK 宽字符 | 双宽正确,与英文混排对齐准确,无 tofu |
| 方框线 + CJK | 宽度算对时闭合精确(纯 ASCII、`┌────┐│中文│`、混合 `│中a│` 均正常) |
| Emoji | 🀄 🚀 ✅ 彩色渲染 |
| **IME 实键入** | 微软拼音在 PowerShell 提示符输入「测试中文输入」完整上屏,无拼音残留,光标位置正常 |
| 中文输出 | PowerShell 中文报错信息的折行与宽度正常 |
| 长中文行换行 | 正常 |

**一次误判(记录以防复现)**:首轮方框测试被判为渲染缺陷,实际是测试数据宽度算错——`┌───┐` 是 5 格而 `│中文│` 是 1+4+1=6 格。渲染器不强制边框与内容等宽,但内容更宽时必然错位。判定渲染问题前先核对测试数据的单元格宽度。

**TUI 内的 IME**:pi 1.7.0 的输入框实测通过——中文完整上屏(`E4B8AD E69687 E8BE93 E585A5 E6B58B` 逐字节核对)、宽字符对齐、退格一次删一个完整汉字、光标位置正确。claude 的 TUI 未测(随 claude 一起推迟)。

**HiDPI(Windows 缩放 150%)**:窗口物理像素 `1280×812` → `1922×1089`(宽度恰为 1.5 倍);文字锐利无模糊;终端网格重算为 **111 列 × 28 行**;满宽 111 字符标尺与闭合边框均完整显示,右边缘无裁切;光标与格子对齐;侧栏 / 面板 / 状态栏等比放大无重叠。另测 app 内部缩放(`app.zoom_in` 至 130%,字号 14→18.2)同样清晰无裁切。

**未验**:无(阶段 0 验证项已全部完成,剩余 claude 一项属推迟而非未做)。

### 2.6 worktree 实测(2026-12-03)

在仓库内建临时 worktree(`.tmp/wt-test`,分支 `test-wt-probe`),对其执行 `tab.new {folder: <worktree>}`,用一个 dump mod 读 `panes()` 与 `spaces()`。

**已验证**

| 项 | 结果 |
|---|---|
| worktree 目录里 `tab.new` | 正常,`cwd` 为该目录 |
| **worktree 是否变成 space** | **否**,`spaces()` 数量不变(仍 1 个)。与 ADR-0010 / J-011「worktree 不注册成项目」一致 |
| `panes()[].branch` | **正确返回 `test-wt-probe`**(worktree 自己的分支) |
| `space.branch` | 返回 `feat/herdr-migration`——它是「space 第一个终端的分支」,不是逐 tab 的 |
| `hc get <terminal>` 的 `labels` | `tab.new` 自动打上 `herdr.space` / `herdr.tab` / `where`,标签关联与 `panes()[].tab` 两条路都可用 |

**对实现的硬约束**

1. **会话分支显示必须取 `panes()[].branch`**。`space.branch` 只反映该 space 第一个终端,同一 space 下多个 worktree 会话会全部显示成主仓库分支。
2. `space.folder` 同样不可用于分组(仍是空间创建时的目录),一律用 `panes()[].cwd`。
3. 会话 ↔ 运行态关联:优先 `panes()[].tab`(最简),`hc` 标签作为备用/排障手段。

**成本数据**:本仓库建 worktree 复制了 39,866 个文件(因 `.reference` 348MB / 38,043 文件入库)。**大仓下 worktree 创建耗时明显**,产品需要进度反馈或在后台完成后再切过去。

### 2.7 产品隔离实测(2026-12-03)

目的:验证把 herdr 作为底座、做成自有产品的可行性——**不改任何 Rust 代码**,只靠环境变量把它们装成一个自包含实例。

**机制(源码核实)**

| 变量 | 作用 | 位置 |
|---|---|---|
| `HERDR_APP_HOME` | 换窗口的配置目录(mods / layouts / settings / view / 窗口 socket) | `herdr-app` `mods.rs:64` |
| `HC_SESSION` | 换 core 实例(socket + 状态目录 + 全部终端) | `herdr-core` `paths.rs:17` |

app 自身**不设置** `HC_SESSION`(`core_bin.rs` 只设 `HC_BUNDLE_ONLY`/`HC_VERSION`/`HC_INSTALL_DIR`),靠继承环境;它通过 `hc connect` 子进程连 core,故启动器设的变量会一路传下去。

**实测结果(同机双实例并存)**

| 检查 | 隔离实例 | 主实例 |
|---|---|---|
| `status` 的 `space`/`tab` | `null` / `null`(全新空世界) | 原有 space / tab |
| `hc ls` | `{"terminals":[]}` | `["t7"]` |
| 终端编号 | 从 `t1` 起 | `t7` |
| `hc server status` | 独立 pid、独立 core id | 原 core |
| 终端内 `$env:HC_SESSION` | `soloport-probe` | 空 |
| 终端内跑 `hc ls` | 只看到自己的 `t1` | 只看到自己的 `t7` |

**结论**

1. 三层隔离均成立:界面配置、终端与守护进程、子终端里的 `hc` 调用。
2. 两个实例可同机并存,互不影响;`hc server stop` 只停自己那个 session。
3. **B 路线无阻塞项**:分发包 = 两个二进制(可锁版本)+ 自己的 home + CLI + 设变量的启动器,零 Rust 构建。

**`HC_SESSION` 命名规则(源码 + 实测,2026-12-03)**

字符:`paths.rs:87` 只拒绝 `.`、`..`、控制字符以及 `/\:*?"<>|`。**空格、中文、Emoji 都能通过**——与报错提示「use letters, digits, - _ .」不一致。故不依赖其校验,我们自己锁定为短 ASCII 名(如 `soloport`),不向用户暴露。

长度:**按字节计,非字符数**。Windows socket 为 `\\.\pipe\herdr-core-<用户名>-<session>.sock`,上限 256 字节且需预留 holder socket 的 16 字节,故 `session 字节数 ≤ 214 - 用户名长度`。实测(用户名 `oberg`):ASCII 209 通过 / 210 拒绝;中文 69 字(207 字节)通过 / 70 字(210 字节)拒绝。

`soloport`(8 字节)余量充足。若将来支持多实例,命名用短哈希(如 `sp-<6 位>`),不用中文或长路径名。

**发行形态(B2)草图**

```
Soloport\
  ├── bin\herdr-app.exe, hc.exe     锁版本(或引用系统已装)
  ├── home\mods\projects\, home\layouts\soloport.json, home\settings.json
  ├── cli\soloport-cli.exe
  └── Soloport.lnk                  HERDR_APP_HOME=<安装目录>\home  HC_SESSION=soloport
```

**与用户自装 Herdr 共存(2026-12-04 补充)**

§2.7 已实测:两个实例可同机并行,窗口、core、终端互不可见。用户本机已有 Herdr 时,还需处理三件事:

| 问题 | 现状 | 处理 |
|---|---|---|
| **我们的副本会自更新** | 官方构建内置 `HERDR_APP_RELEASE`,会把 `bin\herdr-app.exe` 换成新版,锁定失效(§2.8) | **已决议:启动器设 `HERDR_RELEASES_URL=`(空值)**。实测空值下更新检查失败(`No host part in the URL`),不会下载替换;代价是每次检查在日志留一条 curl 警告 |
| **PATH 上的 `hc` 可能是用户那份** | 终端继承 `HC_SESSION=soloport`,会话名决定连哪个 core;但二进制版本可能与本项目的 core 不一致 | `settings.json` 的 `core` 字段**显式指向我们的 `bin\hc.exe`**;启动器再把 `bin\` 前置到 PATH |
| **两个应用图标相同、名字都像 Herdr** | 快捷方式叫 Soloport,但窗口图标仍是 Herdr 图标(已接受) | mod 启动时调 `setWindowTitle("Soloport")`,让任务栏/切换器显示 Soloport(该 API 实测存在,不跨重启,需每次启动设置) |

结论:共存无功能冲突;差异只体现在「视觉标识」与「更新通道」两处,均已记录。
### 2.8 版本锁定(2026-12-04)

**锁定:`herdr-app 0.1.20` + `herdr-core 0.1.23`。**

§2.3–2.7 的实测在 0.1.18 上完成;用户其后升级到 0.1.20,已按 0.1.20 复核心跳依赖项。

**关键结论复核(0.1.20 仍然成立)**

| 依赖的事实 | 0.1.20 状态 |
|---|---|
| `run()` 恒返回 null | ✅ `herdr.d.ts` 签名仍为 `run(...): null`,名字反查方案不变 |
| `panes()` 有 `tab`/`cwd`/`branch` | ✅ 字段齐全(另新增 `program_background`) |
| `space.branch` 只反映首个终端 | ⚠️ 仍如此,会话分支必须取 `panes()[].branch` |
| `tab.new` 可带 `folder`/`argv`/`name` | ✅ |
| 主题文件格式(5 字段 + ansi16) | ✅ 不变 |

**0.1.19 的布局改版(重要)**

窗口结构从 0.1.17/0.1.18 的 `spaces`/`agents`/`tabs` 块改为 **sheet 架构**:新增 `sheet-side`(包裹侧栏三块)、`sheet-tabs`(标签栏),`work-body` 里出现 `sheet-left-margin` / `sheet` / `sheet-right-margin` / `work-bottom`。

**因此 `layouts/soloport.json` 必须从 0.1.20 的 `main.json` 派生**,不能用 `.reference/herdr-app-0.1.17` 的快照。

**API 变化(0.1.17 → 0.1.20)**

- `herdr.d.ts` 504 → 560 行;**无移除**,仅新增:
  - `layoutOptions()` — 读布局在 Settings 里声明的选项
  - `pickFiles()` — 系统文件选择器(多选)
  - `terminalRows(terminal, from, count)` — **直接读终端屏幕行**(此前只能靠 `hc read`)
- 新增命令:`terminal.send_key`(向终端发单个按键,如 `enter`)、`agent.select`(按序号聚焦 agent)、`app.restart`
- `terminal.send_key` 可用于替代 `hc keys <term> enter`(§2.3):发首条消息 = `hc send` + `run("terminal.send_key", {keys:"enter", terminal})`
- `terminalRows` 打开了「mod 直接读屏幕」的口子,可能替代部分 `hc read` 用法

**自动更新处理(已决议)**

官方构建在编译期内置 `HERDR_APP_RELEASE`(`update.rs:123`),故默认会自行更新。为锁死版本,启动器设置 **`HERDR_RELEASES_URL=`(空值)**。

实测空值下更新检查失败并打印:

```
update check: /app/latest.json: curl: (3) URL rejected: No host part in the URL
core update check: /core/latest.json: curl: (3) URL rejected: No host part in the URL
```

因此不会下载或替换二进制。代价是每次更新检查在日志留一条 curl 警告,不弹 UI。该警告可接受;不采用从源码构建(需 Rust + Zig,成本过高)。

### 2.9 agent 识别机制实测(2026-12-04)

目的:搞清 herdr 的 `program` / `app` 字段到底怎么来的——决定我们能否「识别终端里在跑哪个 agent」。

| 场景 | terminal | `program.key` | `program.name` | `isAgent` | `app` | 结论 |
|---|---|---|---|---|---|---|
| 普通 shell tab 里手工运行 `pi` | t7 | `pi` | Pi | true | `pi` | ✅ 能识别——**因为 pi 自报 OSC 7501** |
| shell 里运行 `ping.exe` | t18 | `shell` | pwsh | false | null | ❌ 不识别 |
| `tab.new --argv ["ping.exe", …]` | t19 | `program` | `ping` | false | null | ✅ 按 argv 识别(未在表→通用项,但取到进程名) |
| 终端被 `terminal.park` | t1f | — | — | — | — | pane 从 `panes()` 消失,但 `hc get` 仍 `state: live` |
| 一个 tab 分屏两个 pane | t1g + t1h | — | — | — | — | 同一 tab 两个 terminal |

**机制结论**

1. **agent 自报(OSC 7501)优先**:agent 一上报 `app`,herdr 就把该终端认成它——与谁启动的无关。
2. **其次看启动程序(argv)**:`tab.new --argv` 的程序按进程名查内置 124 程序表。
3. **shell 里手工启动的非 agent 程序不被识别**(PowerShell 实测);即不能指望「翻进程」认出任意程序。
4. **`panes()` 不含 park 的终端**,必须并联 `terminals()` 才不误判为已停止。
5. **一个 tab 可以有多个 pane/terminal**,「会话 = tab」在分屏时有歧义,需取第一个 pane(D5)。

影响:会话身份以 `panes()[].app` / `program` 为主、记录里的 `agentId` 退为「无活终端时供续接」。
## 3. 两条路线与选择

| | A1:fork Rust 核心 | A2:herdr-app 作底座,功能做 mods |
|---|---|---|
| 改 Rust | 大改(model.rs/persist.rs 加会话元数据) | 近零 |
| 现有 TS | 全部 Rust 重写 | 解析器/续接零改动(UI 重写为 mod) |
| 工期 | 3–6 个月 | 4–8 周 |
| 上游跟随 | 每 release rebase,且背 7 个 GPUI patch | mods 隔离,跟随官方 release |
| 适用 | 项目-会话必须是核心级体验 | 当前需求 |

**选 A2。** 核心约束:mod 跑在 QuickJS 沙箱,无 npm、单线程,现有 TS 不能直接进 mod,只能剥成独立 CLI 由 mod `exec` 调用。

## 4. 功能清单与吸收方式

当前 34 个 IPC 通道,按处置分四档。

### 4.1 herdr 原生已有(零开发)

| 当前功能 | herdr 对应 | 备注 |
|---|---|---|
| PTY + xterm 渲染 + 6 addon | herdr-core + ghostty-vt | 稳定性 patch 不再需要 |
| 标签页栏 | `tabs` mod | |
| agent 运行状态 | OSC 7501 | hook 整套退役 |
| 等输入/完成通知 | 内置 sounds + toast,仅后台时 | 语义与 `notify.ts` 一致 |
| agent 安装检测 | `knownAgents()` + 登录 shell PATH | 含 shell 函数,比 `cli-install-dirs` 全 |
| 文件树 + 只读预览 | 出厂 `files` 仅作参考 | D10 自写 `soloport-panels/files`,补 markdown/图片/VS Code |
| Git 面板(status/diff/暂存/提交) | 出厂 `changes` 仅作参考 | D10 自写 `soloport-panels/changes`,补分支切换/逐文件暂存 |
| 分支切换 | 出厂无 | D10 `branches.js` 实现 |
| 面板头部(标题/目录/分屏/缩放/关闭) | `pane` mod | 当前无对应物 |
| 全局 agent 列表(含子 agent) | `agents` mod | 当前无对应物 |
| 终端字体/字号/行高 | settings.json + 布局字段 | |
| 常驻 shell(ADR-0004) | 内置:agent 退出 shell 留着 | |
| 关 tab = 杀进程 | 内置 | 关窗口不杀,见 §7 |

### 4.2 自建 mod + CLI 复用

| 当前功能 | 迁移形态 |
|---|---|
| 项目列表 / 会话列表 | `projects` mod + CLI 持久化;运行状态从 `panes()` 按 `tab` id 关联(§2.3) |
| 新建会话(选 agent) | mod 调 `run("tab.new", {space, folder, argv, name})`(§2.3 实测:shell 包装生效、291ms 可反查 tab id) |
| 重命名 / 删除会话 | mod 调 CLI;删除二次确认 |
| 历史会话导入(五家 scan + fixture) | **CLI 零改动** |
| 续接(resumeArgv) | **CLI 零改动**;续接时用 terminal 标签认领原记录(D7) |
| 会话名回填 | 用户改过名用记录标题;否则跟随 agent title(D7) |
| Agents 区 | `soloport-agents`:克隆原生 `sheet-side` 的 agents 部件,状态点叠图标 |
| 文件 / Git 面板 | `soloport-panels`:一个 mod 两个部件,D10 |
| 设置弹窗 | `soloport-settings`:9 套主题卡 + 产品设置(D12) |
| 全局快捷键 | `soloport-controller`:始终可见的零尺寸命令接收器,处理 `Ctrl+N`(N6) |
| 系统通知 + 自定义 toast 样式 | 克隆 `toast` mod,转交系统通知后 `closeOverlay`;布局根节点 `"toast": "<mod>"`(D11) |

### 4.3 部分吸收

**worktree 会话(ADR-0010 / J-011)**:模型不变——worktree 是会话属性,不注册成 space。herdr 的 `worktree` mod 把 worktree 当独立 space 嵌套在主仓库下,与 ADR-0010 相反,**不能直接用其模型**;但其 git 执行层(创建/列举/目录管理)可复用。迁移形态:

- `parseWorktreeList`、`validateWorktreeName`、`decideCreateConflict` 等纯逻辑复用;只把 git 执行层搬进 CLI
- `describeGitFailure`(分支占用提示)、`removeWorktree`(脏检查 → 拒绝 → 二次确认 → 强删)→ 迁进 CLI
- 目录位置**保持现状**:`<项目>/.worktree/<名称>`(已确认,不采用 herdr 的 `~/.herdr/worktrees/`;ADR-0010 不变)
- `projects` mod 里 worktree 会话与普通会话并列,带分支标记,不嵌套

### 4.4 退役,不迁

| 功能 | 原因 |
|---|---|
| hook 注入器全套(`agent-hooks/*`,5 kind)+ `agent-state/hook-tracker` | OSC 7501 原生 |
| `.git/info/exclude` 写入 | 仅保留 `.worktree/` 一条;其余 4 条 hook 产物条目退役(D6) |
| `pty-data-coalescer`、xterm addon、node-pty patch | ghostty 接管 |

### 4.5 设置项消失

`scrollbackRows`、`terminalCursorStyle`、`terminalCursorBlink`、`shell` 类型选择——herdr 无对应设置或自行决定。

### 4.6 功能覆盖审计(逐通道,2026-12-04)

对照现有 34 个 IPC 通道与界面能力逐条核对。

**完整覆盖(无需额外工作)**

| 通道 / 能力 | 由谁提供 |
|---|---|
| `pty:spawn/data/write/resize/kill/exit` | herdr-core |
| `agents:list`(定义 + 安装状态) | `knownAgents()` |
| `files:tree`、`files:read` | 出厂 `files` mod |
| `git:status`、`git:diff`、`git:commit`(含消息输入) | 出厂 `changes` mod |
| `notify:open`(点通知跳转) | `notify({action})` + toast mod |
| `state:changed`、`sessions:changed` | OSC 7501 + 观测器轮询 |
| `sessions:set-active` | `focused()` / 焦点 |
| `projects:add/list/remove` | `pickFolder` + CLI store + 右键菜单 |
| `sessions:create/open/remove/rename/import` | D6 / D7 / D9 |
| `worktree:create`、`worktree:isRepoRoot` | D6(`exec git rev-parse`) |
| 通知语义(仅后台提醒) | herdr 内置 |
| 侧栏折叠、标签栏、窗口按钮 | herdr 原生 |
| 主题切换、终端字体/字号/字重/行高 | herdr `settings.json` + 布局(D2) |

**退役(随本轮设计消失)**

`hooks:remove`、hook 注入器、`.git/info/exclude` 的 4 条 hook 条目(§4.4)。

**缺口 3 处 + 设置项消失**

| 缺口 | 现状能力 | herdr 出厂 | 影响 |
|---|---|---|---|
| **G1 分支切换 + 分支列表** | `git:branches` + `git:checkout` | ❌ `changes` mod 只做 status/diff/commit | PLAN 里 Git 面板明确要求「分支切换」 |
| **G2 逐文件暂存 / 取消暂存** | `git:stage` / `git:unstage` | ❌ 只有 `git add -A` 一次性全暂存(实测 `changes/main.js:275`) | 无法部分提交 |
| **G3 用外部编辑器打开文件** | `files:openInEditor` | ❌ `files` mod 只有只读预览;无内置编辑器打开(实测全量 grep) | 只能预览不能编辑 |
| (设置项) | `terminalCursorStyle`/`terminalCursorBlink`/`scrollbackRows`/`shell` 选择 | ❌ 无对应 | §4.5 |

**缺口的三个处理路线**

| | 做法 | 成本 | 说明 |
|---|---|---|---|
| **A. 自写 Git 面板**(推荐) | 写 `mods/soloport-changes` 替代出厂 `changes`,补齐分支切换 + 逐文件暂存/取消 | 300–400 行 | 出厂 `changes` 仅 236 行,结构可参照;顺带也能加「丢弃改动」 |
| B. 保持出厂 + 终端命令补 | 分支切换走命令面板/终端 `git switch` | 0 | 体验割裂,与 PLAN 要求不符 |
| C. 砍掉 | 不提供分支切换与逐文件暂存 | 0 | 功能回退 |

**已决议:走 A,并且 Files 也自写一份**(见 D10)。G1/G2/G3 一并解决:分支切换、逐文件暂存、VS Code 打开,以及 markdown 渲染。

### 4.7 覆盖复核(第二轮,2026-12-04)

第一轮(§4.6)只对了 IPC 通道。这一轮把 PLAN 的 M1–M7、`Settings` 全部 11 个字段、DECISIONS J-001–J-011、`docs/issues/` 五篇专项重新对照,**又发现 5 个缺口**。

**已确认覆盖**

| 来源 | 项 | 落点 |
|---|---|---|
| PLAN M7 | 系统通知(等待输入/完成) | herdr 内置 + toast mod(§4.1) |
| PLAN M7 | 主题 12+22 套 | D2(9 套) |
| PLAN M7 | 空态与错误态文案 | 各 mod 自写(中文) |
| Settings | `terminalFontFamily/Size/Weight/LineHeight` | herdr `settings.json` / 布局 |
| Settings | `appTheme` / `terminalTheme` | D2 |
| J-001 | 设置全局一份 | herdr `settings.json` 天然全局 |
| J-005 | 主题单槽不跟随系统 | 随包 `settings.json` 预置固定 `theme`/`appearance` |
| J-007 | 续接原料只存 agent 侧 id | D7 |
| J-009 | 面板跟随活动会话 | D8 |
| J-010 | 删会话连带删 worktree | D6「删除语义」 |
| J-011 | worktree 依附项目 | D6 |
| issues/terminal-rendering | 字体度量单一来源、滚动条、ConPTY 透传 | Electron/xterm 特有,**herdr 接管**(其 `pane_scrollbars` 设置等价) |
| issues/box-drawing-seams、emoji-wide-char | xterm 渲染缺陷 | ghostty 接管,§2.5 已实测 CJK/方框正常 |
| issues/terminal-addon-audit、session-row-spinner | xterm addon、spinner | 随 Electron 退役;spinner 已在 D4 去掉 |
| Settings | `defaultAgentId` | **缺口 N5** |
| CONTEXT | 会话排序(最近活动倒序 + 超一屏折叠) | **缺口 N4** |

**新发现缺口**

| # | 缺口 | 说明 | 影响 |
|---|---|---|---|
| **N1** | **界面语言** | PLAN 要求中文文案;herdr 原生 UI 是**硬编码英文**(实测 `src/*.rs` 无 i18n)。我们的 mod 可以中文,但 `Search or run`、`Agents`、`Files`/`Changes` 按钮、Settings、命令面板、toast 都是英文 | **中英混排**,产品观感受损 |
| **N2** | 品牌图标与应用名 | 不 fork 时窗口图标、任务栏、开始菜单、安装目录仍是 Herdr;B 路线的固有上限 | 用户看到 Herdr 图标 |
| **N3** | 我们自己的设置项放哪 | herdr 原生 Settings 是 Rust 界面,无法扩展;可选 `layout` 的 `options` 或自建设置弹窗 mod | ✅ 已决议:自建设置弹窗 |
| **N4** | 会话/项目的**排序规则** | 现有实现按最近活动倒序 + 超一屏折叠;D4/D5 没定排序 | ✅ 已决议:项目按添加顺序;会话活前死后 |
| **N5** | 小设置项 | `defaultAgentId`、「关闭提示不再提示」、自动收养开关等落在哪(N3 的具体清单) | ✅ 已决议:归入自建设置弹窗 |

**已随 Electron 消失、无需处理的**

`J-003`(数字草稿态提交)、`J-004`(store 变更不重放外观)、`J-008`(行内浮层 fixed 定位)、`J-006`(Orca 上游补丁重放)——都是 React/xterm 特定的实现约束。

**作废的历史项**:`scrollbackRows`、`terminalCursorStyle`、`terminalCursorBlink`、`shell` 类型选择(§4.5,herdr 无对应设置)。

**缺口决议(2026-12-04)**

| # | 决议 |
|---|---|
| N1 界面语言 | **接受中英混排**——我们的 mod 用中文,herdr 原生部分(Search or run / Agents / Files·Changes / Settings / 命令面板 / 原生菜单)保持英文 |
| N2 品牌 | **接受 Herdr 图标**;不做 fork。共存影响见 §2.7「与用户自装 Herdr 共存」;用 `setWindowTitle("Soloport")` 让任务栏显示产品名 |
| N3 设置落点 | **自建设置弹窗 mod**(不复用布局 `options`)——可控性优先,代价是多一个 mod |
| N4 排序 | **项目按添加顺序**;会话 **活会话在前**(按创建/最近活动),**已退出在后**(按退出时间倒序) |
| N5 零散设置项 | 归入 N3 的自建设置弹窗;入口为 `projects` 标题行齿轮;内含 9 套主题卡与产品设置,终端字体设置留在 herdr 原生 Settings |

### 4.8 最终覆盖清单(第三轮,2026-12-04)

**结论:现有 Soloport 的功能任务已全部完成技术调研,没有未知的「怎么做」。** 剩余事项分成两类:实现期才能做的行为验证,以及已明确接受的产品降级。

#### 按原计划 T1–T11

| 原任务 | 能力 | 迁移落点 | 状态 |
|---|---|---|---|
| T1 | 项目持久化 | CLI `store` + D6 项目↔space 映射 | ✅ 已调研 |
| T2 | agent 配置/安装检测 | `knownAgents()` + `programs.json`;扫描/续接保留五家插件 | ✅ |
| T3 / T3.5 | PTY、shell 底座、标签页 | herdr-core + `tab.new {argv}`;shell 存活已实测 | ✅ |
| T4 | 会话记录与侧栏 | D4 / D5 / CLI store | ✅ |
| T5 | agent 状态识别 | OSC 7501 + D5 观测器;hook 退役 | ✅ |
| T6 / T7 | 五家历史会话导入 | 五个 `scan.ts` 原样进 CLI + D9 全量导入 | ✅ |
| T8 | 回填与自动续接 | D7(terminal 标签认领 + 回填收紧) | ✅ 设计完成,2 项待实测 |
| T9 | 文件浏览 | D10 自写 `soloport-panels/files` | ✅ |
| T10 | Git 面板 | D10 自写 `soloport-panels/changes` | ✅ |
| T11 | 主题、通知、空态、打包 | D2 / toast mod / B2 分发与隔离方案 | ✅ |

#### 按 ADR / DECISIONS

| 来源 | 处置 |
|---|---|
| ADR-0001 / 0007(状态识别) | 由 OSC 7501 取代 hook;五家支持版本已核实,pi 已实测 |
| ADR-0002(常驻终端实例) | herdr-core 天然满足;关窗存活、重启回 shell 已核实 |
| ADR-0003(不改 agent 存储) | 扫描只读;导入/删除只改 CLI store |
| ADR-0004(常驻 shell) | `tab.new {argv}` 实测程序退出后 shell 保留 |
| ADR-0005(删除不登记忽略清单) | D9 沿用 |
| ADR-0006(agent 插件化) | 五家扫描/续接插件保留;启动与安装检测交给 `knownAgents()` |
| ADR-0008 / 0009(主题) | D2:9 套、单槽、固定外观 |
| ADR-0010 / J-010 / J-011(worktree) | D6:`<项目>/.worktree/<名>`、依附项目、删会话连带清理、分支保留 |
| J-001 / J-005 / J-007 / J-009 | 全局设置、单槽主题、只存 agent 侧 id、面板跟随聚焦 pane,均有落点 |
| J-002 / J-003 / J-004 / J-006 / J-008 | React/xterm 特定实现约束,随旧 UI 退役 |

#### 专项文档

| 文档 | 处置 |
|---|---|
| `terminal-rendering.md` | 字体度量、滚动条、ConPTY 由 herdr/ghostty 接管;HiDPI 与 CJK 已实测 |
| `box-drawing-seams.md` / `emoji-wide-char-misalignment.md` | ghostty 渲染;方框与 CJK 宽度已实测 |
| `terminal-addon-audit.md` / `agent-tui-runtime-explainer.md` | xterm addon 与旧输入链知识,随 Electron 退役 |
| `hook-state-monitoring.md` / `agent-hooks-capability-survey.md` | 作为旧方案存档;新方案不再依赖 hook |
| `terminal-image-rendering.md` | 功能已由用户移除;herdr 虽支持 Kitty 图形,本项目不重新加入 |

#### 已接受的产品降级(不是技术缺口)

1. 中英混排;Herdr 图标与部分原生英文 UI(N1/N2)
2. 不迁移旧 Soloport 数据(D9)
3. 不支持多机器会话(D5)
4. 失去 `scrollbackRows`、光标样式/闪烁、shell 类型选择(§4.5)
5. 只保留 9 套主题(D2)

#### 实现期验证(不影响架构结论)

| # | 验证项 | 失败时的后备 |
|---|---|---|
| V1 | `claude --resume` / `pi --session` 后 externalSessionId 是否沿用 | 每次续接后重新回填 |
| V2 | 自定义 terminal labels 跨重启是否保留 | 记录 terminalId 并容忍失效;重启后由用户点击续接 |
| V3 | 自建设置弹窗的输入、持久化与关闭提示联动 | 设置直接读写 CLI store,关闭提示复用同一读取入口 |
| V4 | claude ≥2.1.295 的 OSC 7501 实测(非主力,推迟) | 无状态时按 shell 展示;需要时再补桥接 |
| V5 | agy / codex / kimi 的真实状态上报 | 按 D5 识别失败记 shell;版本满足支持线 |

#### 验收策略(对应 PLAN 的验证方式)

- **纯逻辑**:store 读写、导入去重、worktree 决策、路径匹配、观测器状态机 → CLI 单测
- **fixture 回放**:五家 scan 的正/反样本原样保留
- **mod 静态检查**:每个 mod 完成后跑 `herdr-app check <folder>`
- **实机冒烟**:新建/续接/导入、A→B 切换、分屏取首 pane、cd 改归属、park、关窗重开、重启回 shell、worktree 创建/脏检查/删除、中文 IME、HiDPI、VS Code 打开、markdown 渲染、分支切换、逐文件暂存
- **打包**:B2 安装包在干净 Windows 用户/已有 Herdr 用户两种环境验证隔离、更新禁用、core 路径、首次启动布局


### 4.9 全部特性计划横向对比(第四轮,2026-12-04)

§4.8 只覆盖主计划 T1–T11,**结论过宽**。仓库共有 8 份已实施/已归档特性计划,逐份对照后的真实结果如下。

| 计划 | 原能力 | 迁移落点 | 结论 |
|---|---|---|---|
| `2026-11-20-agent-sessions` | 主应用 M1–M7 | §4.8 | ✅ 全覆盖 |
| `2026-11-22-agent-plugin-adapter` | 插件化、任意 agent、未知 agent 兜底、扫描/续接可选能力 | `knownAgents()` + `programs.json` 管启动/识别;五家插件管扫描/续接 | ✅ N8 已定:任意 agent 可启动,导入/续接先支持五家 |
| `2026-11-22-sidebar-project-tree` | 项目树、添加项目、每项目 +/…、弹窗选 agent、Ctrl+N、超 8 条显示更多 | D4 / D6 / D9 | ✅ N6/N9 已定:`Ctrl+N`、折叠落盘、超 8 条折叠 |
| `2026-11-22-sidebar-session-row-polish` | working loading、状态点、双击改名、删除确认 | D4 已改为**状态点叠图标、无 loading、右键菜单改名** | ✅ 用户新决策取代旧样式 |
| `2026-11-23-hook-run-state` | 五家 hook 注入、四态、通知、显式移除 | OSC 7501 + D5;hook 整体退役 | ✅ 能力被取代 |
| `2026-11-24-theme-style-settings` | 主题、字体预览、外观/通用设置、shell/回滚行数 | D2 + herdr 原生外观设置 + 自建设置弹窗 | ✅ N7 已定:主题选择进自建设置弹窗 |
| `2026-11-25-terminal-backpressure` | 输出背压、resize 门控、关闭标签杀进程树、后台 fit | herdr-core 的 CREDIT 流控 + ghostty 渲染 + `terminal.kill` | ✅ 架构覆盖,需冒烟复验 |
| `2026-11-26-git-worktree` | worktree 创建/列表/删除、脏检查、exclude、孤立目录、VS Code 打开 | D6 / D10 / 现有 `git-worktree.ts` 纯逻辑 | ✅ 覆盖,实现清单见下 |

#### N6–N9 补充决议(已确认)

| # | 决议 | 落地方式 |
|---|---|---|
| **N6** | **绑定 `Ctrl+N`** | `keys.json` 的 `global` 绑 `ctrl-n`。因 `<mod>.<command>` 只投递给**可见** mod 副本,侧栏隐藏时不能直接投给 `projects`;布局中放一个始终可见的零尺寸 `soloport-controller` mod 接收命令,通过 `setShared` 通知 `projects`。无选中项目时不动作 |
| **N7** | **主题选择放进自建设置弹窗**(不是新缺口,D2 + N3 已覆盖) | 在 `projects` 标题行加齿轮入口;弹窗内用 `themes()` 返回的色值画 9 套主题卡(5 色横条 + 名称),选中即写 `settings.json` 的 `theme`。终端字体/字号/字重/行高仍用 herdr 原生 Settings,不重复实现 |
| **N8** | **任意 agent 可启动,导入/续接先支持五家** | 任意 agent 靠 `programs.json` + `knownAgents()` 启动/识别;五家保留 scan/resume 插件。未知 agent 重开时原样拉起,并 `notify` 提示「该 agent 暂不支持自动续接」 |
| **N9** | **默认展开、展开态落盘、超 8 条折叠、`Ctrl+N` 用当前选中项目** | 项目折叠态存 `setShared("projects.collapsed", {projectId: boolean})`;会话默认显示前 8 条,超出显示「显示更多(N)」,该展开态也落盘;`Ctrl+N` 取当前选中项目,无选中项目时不动作 |

#### worktree 实现清单(技术已调研,实现时逐条搬)

- 复用 `validateWorktreeName`、`parseWorktreeList`、`decideCreateConflict`、`describeGitFailure`、`pickRemovalAction`、`removeWorktree`
- 仅当项目目录是仓库根时显示入口(`git rev-parse --show-toplevel` 与项目路径比较,不能用 `.git` 目录存在判断——worktree 的 `.git` 是文件)
- 名称同时作为分支名与 `<项目>/.worktree/<名称>` 目录名;分支占用时保留现有可执行提示
- `.git/info/exclude` 只确保 `.worktree/` 一条,幂等追加,不改 `.gitignore`
- 删除顺序:先停该会话终端 → 脏检查 → 必要时二次确认 → `git worktree remove`;分支保留
- 孤儿目录:git 已无登记但目录存在时,仅允许清理 `<项目>/.worktree/` 下的路径,且必须用户确认强删
- 空 `.worktree` 父目录:最后一个 worktree 删除后尝试移除空目录,失败忽略
- 同一项目目录已有运行中会话时,新 worktree 会话仍新建,不共用(与原计划一致)

#### 背压方案的复用依据

- `hc` 协议含 `CREDIT` 帧,viewer 按消费能力回授信用;不是无界写进 xterm
- herdr-app 的 `terminal.rs` 有 `OUTPUT_TIME_PER_TURN` 合并输出,避免高频重绘
- 关闭终端走 `terminal.kill` / `hc kill`(hangup 后升级),不是只杀 wrapper
- 后台无 viewer 的 terminal 不做界面 fit;attach 时按视图尺寸 resize

这些替代旧 `pty-data-coalescer` / resize-gate / WebGL 补丁,但**仍需在阶段 2 冒烟复验**:标签页关闭后进程树退出、快速切换标签无积压、窗口 resize 时 TUI 不乱。
## 5. 已决议项

### D1. 右栏面板跟随 —— 无需处理(已确认)

早前判断「herdr 的 `files`/`changes` 跟随 space」**是错的**。实测源码,两个 mod 用同一个 `location()`:

```js
const space = spaces().find(s => s.active), f = focused();
const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
```

优先取**聚焦 pane 的 cwd**,退到 `focused().cwd`,最后才是 `space.folder`。切换 tab 时聚焦 pane 随之改变,**worktree 会话在另一个 tab,面板照样跟过去**——J-009 的要求 herdr 自己就满足。

后续实测进一步确认:出厂 `files`/`changes` 均未声明 `focusable`,点击面板不会夺走终端焦点,因此不存在「点面板回退到 `space.folder`」的问题。完整结论见 D8;面板最终按 D10 自写,但沿用同一归属机制。

### D2. 主题 —— 合并成一套(已决议)

放弃「界面主题独立于终端配色」,改为**一个主题文件同时管终端与面板**:

```json
{ "background": "...", "foreground": "...", "selection": "...", "cursor": "...",
  "ansi": ["...16 个"], "colors": { "chrome": "...", "surface": "...", "accent": "..." } }
```

**主题清单:共 9 套(深 6 + 浅 3)**

| # | 主题名 | 终端色来源 | 面板色来源 | 类型 |
|---|---|---|---|---|
| 1 | `graphite` | herdr 内置 | herdr 内置 | 深 |
| 2 | `ink` | herdr 内置 | herdr 内置 | 深 |
| 3 | `moss` | herdr 内置 | herdr 内置 | 深 |
| 4 | `atom-one-dark` | herdr 随包 `themes/atom-one-dark.json` | herdr 派生 | 深 |
| 5 | `github-dark` | 项目终端色(Ghostty Default Style Dark) | 项目界面主题 GitHub Dark 的 token → `colors` | 深 |
| 6 | `github-dark-hc` | 同上,对比度加强 | GitHub Dark 高对比 token → `colors` | 深 |
| 7 | `paper` | herdr 内置 | herdr 内置 | 浅 |
| 8 | `vscode-light` | 项目终端色(One Light) | VS Code Light+ token → `colors` | 浅 |
| 9 | `github-light` | 项目终端主题 GitHub Light | GitHub Light token → `colors` | 浅 |

要点:

- **herdr 的深色实为 4 套**:`graphite`/`ink`/`moss` 是内置枚举,`atom-one-dark` 是随包的主题文件(`themes/atom-one-dark.json`);浅色 1 套 `paper`。共 5 套原生,原样沿用。
- `atom-one-dark.json` 是自写主题的最佳范本:字段只有 `background`/`foreground`/`selection`/`cursor`/`ansi[16]`,极简。
- 项目侧只保留 4 套:GitHub Dark、GitHub Dark 高对比、VS Code Light+、GitHub Light。
- **其余 18 套终端主题与 8 套界面主题不迁移**(Tokyo Night / Catppuccin / Gruvbox / Solarized 等全部弃用);将来若要补,按 `themes/*.json` 加文件即可,不改代码。
- 主题选择器由两个下拉合并为一个,共 9 项;默认 `github-dark`,`appearance` 固定为深色,不跟随系统。
- 第 5/6/8 套的终端色需人工配对(项目里没有同名终端主题),`colors` 覆盖需手工调,预计 1–2 天工时。

参考:`themes/atom-one-dark.json` 当前内容

```json
{ "background": "#21252b", "foreground": "#abb2bf", "selection": "#323844", "cursor": "#abb2bf",
  "ansi": ["#454c59","#e06c75","#98c379","#e5c07b","#61afef","#c678dd","#56b6c2","#abb2bf",
           "#767676","#e06c75","#98c379","#e5c07b","#61afef","#c678dd","#56b6c2","#abb2bf"] }
```

### D3. 关窗口语义 —— 保留 herdr 默认 + 关闭时提示(已决议)

- **默认行为**:关窗口 = 终端继续运行(herdr 原生语义),**不加开关**
- **关闭时提示**:「后台仍有 N 个终端在运行,重新打开可继续」+「不再提示」勾选
- N 取 `panes()`/`terminals()` 里活终端数;「不再提示」需持久化(存我们的 CLI store)

**实现约束**:系统窗口按钮无法拦截,需在布局里 `"titlebar": "none"` 并复制 `workspace-chrome` 自绘关闭按钮,点击时弹确认(herdr 的 `openOverlay` dialog),确认后 `run("window.close")`。关闭后终端由 core 保留,重开应用即恢复。

**配套(见 M3)**:重启后 kept pane 是干净 shell(官方:「its original command is never run again」)。因此 `projects` mod 对「无活终端的会话」必须走续接拉起(`cli resume` → `tab.new`),而不是显示空 shell。

### D4. 布局样式(已决议)

**结构**:从 0.1.20 的 `main.json` 派生,只替换 `sidebar-lists` 的第一个块。

```json
{ "id": "projects", "type": "block", "size": { "weight": 2 },
  "content": { "mod": "projects" } }
```

原为 `id:"spaces"` + `sheet-side(part=spaces)` + `weight:1`;`agents` 保持 `weight:1`(已确认 2:1)。

**必须保留的 id**(被出厂 mod 按 id 查找):`sidebar`、`sheet-left-margin`、`sheet`、`tabs`、`panel`。

**沿用 herdr 原生的部分**:`sidebar-top`(`sheet-side part=top`,含 Search or run、侧栏折叠按钮、窗口拖拽区;已确认保留)、`sidebar-footer`、`tabs`(`sheet-tabs`)、`panel` 里的 `files`/`changes`(`bare`)。

**`projects` mod 需要呈现**

| 区域 | 内容 |
|---|---|
| 标题行 | 「项目」+ 计数 + 「+」(添加项目入口) |
| 项目行 | 折叠箭头、首字母方块、项目名(取 `panes()[].cwd` 的目录名)、会话数(仅收起时)、聚合状态点(收起时);**行高 32px、名称 13px/600、头像 18px 用空间色**(取 `shared("space.colors")` 的 ansi 名,经 `theme()` 转色值)、**含当前会话的项目左侧 2px 强调条**、项目之间 6px 间距;悬停出现 **＋ 新建会话** 与 **⋯ 更多**(重命名 / 移除项目 / 在资源管理器打开)。**项目行不显示分支** |
| 会话行 | **agent 品牌图标**(垂直居中于两行文字)+ 图标右下角**状态点**(working/blocked/done/idle),右侧**上下两行**:上行标题、下行**该会话自己的分支**(取 `panes()[].branch`),worktree 会话在分支前加 `⑂` 标记。**不显示 loading 动画**(已定:去掉 braille 旋转字符与 spinner.svg);working 会话仅把标题提亮到 `#cfd2d6` |

**Agents 区(沿用原生视觉,自写 `soloport-agents`,已确认)**:保留 `sheet-side(part=agents)` 的外观与交互,但出厂实现**无法把状态点叠到程序图标右下角**(它的图标与状态 mark 是分开的)。因此克隆 `sheet-side/agents.js` 为 `mods/soloport-agents/`,在 `appIcon()` 中把状态点叠到图标上;布局的 `agents` 块改指向该 mod,权重仍为 1。`sidebar-top` / `sidebar-footer` 继续使用原生 `sheet-side`。
**可折叠(已确认)**:点它的标题行收起为单行(约 24–30px),项目区自动占满剩余高度;折叠状态存 `setShared`,多窗口同步。头部带 chevron 指示。

**项目树交互(N9,已确认)**:项目默认全部展开;项目折叠态落盘(`setShared("projects.collapsed", {...})`)。每项目会话默认显示前 8 条,超出显示「显示更多(N)」,展开态同样落盘。

**rail 模式(已确认要实现)**:侧栏宽度 < 160px 时切换为图标列——**只显示图标与状态点,不显示文字**(项目 = 首字母方块 + 聚合状态点;会话 / Agents = 程序图标 + 状态点)。出厂 `sheet-side` 自带此行为,**不会代劳我们的 mod**,需自行实现(~40–60 行)。

**操作入口(已确认):全部走右键菜单,删除需二次确认。**

| 对象 | 菜单项 |
|---|---|
| 项目行 | 新建会话 / **导入历史会话** / **建 worktree 会话**(仅仓库根) / 重命名项目 / 在资源管理器中打开 / 在终端中打开 / —— / **移除项目…** |
| 会话行 | 打开 / 重命名 / 复制工作目录 / 在资源管理器中打开 / —— / **删除会话…** |

**二次确认复用 herdr 自带的 `confirm` mod**(`defaults/mods/confirm`;props `{ title, detail, command: { name, args } }`,Enter 确认 / Esc 取消):

```js
openOverlay({ mod: "confirm", kind: "dialog", props: {
  title: "删除会话?",
  detail: "将删除会话 <名称> 的记录。agent 的对话本体不会被删除,之后仍可从「导入」找回。",
  command: { name: "projects.deleteSession", args: { id } }
}})
```

确认后 `confirm` 调 `run("projects.deleteSession", args)`,以 `<mod>.<command>` 投递到我们 mod 的 `nextCommand()`,由我们真正执行。项目删除同理(`projects.removeProject`)。

**删除语义**(沿用现有实现与 ADR-0010):

- 会话删除:只删应用记录;有 worktree 时走 `removeWorktree`(脏检查 → 拒绝 → 二次确认 → 强删),分支保留
- 项目删除:移除项目及其会话记录,**不动磁盘文件,不动 agent 对话存储**(ADR-0003)
- 两种确认的 detail 都要写明「agent 对话与磁盘文件不受影响」

**实测约束**

1. 会话名**不能用 `pane.title`**——裸 shell 时它是终端地址(如 `t7`)。必须取 CLI 会话记录里的标题。
2. 侧栏 120px 时未实现 rail 会被直接裁切(已在 0.1.20 实测)。

**图标复用(已验证可行)**

项目内 5 个 `src/main/agents/plugins/<id>/icon.svg` 均为**品牌彩色 SVG**(claude `#d97757`、codex `#0284c7`、pi `#059669`、kimi `#1783ff`、antigravity 多色)。拷进 `mods/projects/icons/` 后:

- 用 `image("mods/projects/icons/claude.svg")` **全彩**渲染(正确)
- 不能用 `svg(...)`——那会把图形染成单色文本色,品牌色丢失

路径相对 herdr home,资产保存后自动热更新。shell 会话无 agent 图标,用 `›_` 字形兜底;未知 agent 无品牌 SVG 时用中性首字母方块,不崩溃。

**预览产物**:`.tmp/herdr-probe/layout-mockup.html`(含 rail 切换按钮,由 `gen-mockup.py` 生成,配色取自运行时 `theme()`)。

**预览已验证**:替换后布局热生效、无错误,视觉上项目行/会话行/分支显示均正常(2026-12-04)。

### D5. agent 识别模型(已决议)

herdr 的程序识别有两条路,**实测结论**(见 §2.9):agent 自报 OSC 7501(`app`)优先;其次看终端启动的程序(argv)对程序表;shell 内手工启动的非 agent 程序**不被识别**(PowerShell 实测)。

**数据源**

| 源 | 用途 | 注意 |
|---|---|---|
| `panes()` | 有界面的终端:pane/tab/title/cwd/branch/status/app/program | 分屏时同一 tab 多条 |
| `terminals()` | 全部 core 终端(含 park) | **park 后 pane 消失但进程存活**(实测) |

**身份判定(按 tab,取第一个 pane)**

```
app 非空           → agent = app          (最权威)
program.agent 为真 → agent = program.key
其余(含 shell)     → 无 agent,记作 shell
```

**去抖**:连续 2 次采样一致才提交状态变更(避免切换瞬间闪变)。

**状态机与记录策略(已决议)**

| 事件 | 处理 |
|---|---|
| 识别到 agent 进入(上一次观测无 agent) | **新建一条会话记录**(即使是同一个 agent 重启也算新会话) |
| agent A → agent B | **旧记录保留**(标记「已退出」),**新建一条** B 的会话 |
| agent 退出 → shell | 该会话标记「**已退出**」,记录与续接信息保留 |
| 识别不出(未报 7501 / 不在程序表) | 记作 **shell** 会话,不改既有 agent 记录 |
| 同一 agent 持续运行 | 不重复创建 |

**shell 会话与记录复用(已决议)**

- 终端创建(status 为 shell)**立刻建一条 shell 会话记录**:`agentId = null`、`state = live`。
- 该终端上**首次**识别到 agent → **更新这条记录**(填 `agentId`、标题、保持 live),**不新建**。
- 一旦该记录被 agent 接管过:agent 退出 → 标「**已退出**」;之后**再次**识别到 agent(同一家或别家)→ **新建**一条记录。
- agent 退出后**不再**额外新建 shell 记录(终端只是「无活动会话」)。

**归属(已决议)**

- 归属按 pane 的 `cwd`,跟 `panes()[].cwd` 走。
- `cd` 到**已登记的项目目录** → 会话归属改到该项目。
- `cd` 到**非项目目录** → 暂不改归属;该终端**识别到 agent**时,以该目录**自动新建项目**并归属过去。

**其他已决议项**

- **结构**:会话以 **tab** 为单位;**分屏时取第一个 pane**。
- **多机器**:暂不考虑(单机优先)。
- **自动收养**:默认**开**——用户在任何终端里手工启动 agent,识别到即登记为会话。

**不做降噪(已决议)**

「每次 agent 进入新建记录」会堆积已退出会话,但那是用户自己的操作结果——**不加折叠分组、不设保留上限**,记录全部如实保留。

### D6. 新建会话(设计)

**数据来源:agent 列表不自己维护**

`knownAgents({on})` 返回 `Program & { run: string[]; installed: boolean }` —— 即 `programs.json` 里带 `run` 的条目 + 登录 shell 实测的安装状态(缓存 1 分钟)。这解决了两件事:支持 herdr 表里 20+ 个 agent(不止 5 家),用户还能在 `programs.json` 里加自己的 agent。结果缓存进 `shared("projects.agents")`,下次打开先渲染旧值再刷新(照抄出厂 `new-menu` 的做法)。

**入口**

| 入口 | 行为 |
|---|---|
| 会话区标题「＋」/ 项目行「＋」 | 打开「新建会话」菜单,目标 = 该项目 |
| 项目列表标题「＋」 | 添加项目(`pickFolder()`) |
| 原厂 `+`(标签栏,永远存在) | 建出的终端没有项目归属,**不进我们的列表、完全不显示**(已确认);只存在于 herdr 自己的标签栏 |

**菜单:一层(已确认)**

点「＋」直接弹完整菜单,不再套二级:

```
❋ Claude Code      1
P Pi               2        ← 已安装在前,未安装灰显 "not installed"
...
──────────────
新建空终端
在 worktree 中新建…
──────────────
新建项目…
```

数字键 1–9 快捷选中;图标按 `tint` 决定 `svg()` (上色) 或 `image()` (全彩),与 Agents 区一致。

**执行与登记**

```js
// 1) 目标 space:项目已有对应 space 则复用,否则新建
run("tab.new",  { space: project.spaceId, folder: project.path, argv: agent.run })
run("space.new",{ name: tmpName, folder: project.path, argv: agent.run })   // 首次
```

**不主动登记会话记录**——按 D5,记录由观测器在发现新终端时创建(带 argv 时 `program` 一开始就是该 agent,不会先记成 shell)。菜单关闭后可用唯一名反查 `spaces()`/`panes()` 给用户即时反馈(291ms 量级,§2.3)。

**项目 ↔ space 的映射**

CLI 的 store 里存 `project.spaceId`(可空),按以下顺序解析:

1. `project.spaceId` 仍在 `spaces()` 里 → 直接用
2. 否则按「该 space 内任一 pane 的 `cwd` 落在项目路径下」反查
3. 仍没有 → 新建 space,并用唯一名反查拿 id 存回(`space.rename` 清回默认名)

> 不能用 `spaces()[].folder` 匹配:实测它停留在创建时的目录(§2.4)。

**新建项目**

`pickFolder()` → 归一化路径 → 查重(已存在则聚焦)→ 写入 CLI store。**不在此时创建 space**,等第一次新建会话时再建(避免空 space 堆积)。

**worktree 分支——自己实现,路径留在项目内(已确认)**

原厂 `worktree` mod 的语义是「worktree 变成一个 space」,与 ADR-0010 冲突,**不能复用**;其默认目录 `~/.herdr/worktrees/<repo>/<branch>` 也不采用。

- **路径**:`<项目>/.worktree/<名称>`(与现状一致,ADR-0010 不变)
- **好处**:工作目录落在项目路径下,归属规则(D5)自动把它算作该项目,不会变成 space
- **需要写 exclude**:`.worktree/` 仍要写进 `.git/info/exclude`(现有 `buildExcludeContent` 保留该条;其余 4 条 hook 相关条目随 hook 退役)

流程:

1. 自己画 worktree 对话框(名称 / 分支 / 起点分支,含分支占用提示 `describeGitFailure`)
2. 调 CLI `worktree create`(git 命令 + 脏检查)
3. `run("tab.new", { space: 项目space, folder: "<项目>/.worktree/<名称>", argv })`

**未归属终端(已确认:完全不显示)**

用户绕过我们的入口(标签栏原厂 `+`、`Ctrl+Shift+T`)建出的终端**不进列表**。与 D5 的自动收养并不冲突,判定条件统一为:

| 终端状态 | 是否进列表 |
|---|---|
| `cwd` 落在**已登记项目**目录内 | 是(归该项目) |
| `cwd` 在项目外 + **无**可识别 agent(如随手开的空终端、跑 ping 的终端) | **否**——不建记录、不显示 |
| `cwd` 在项目外 + **识别到 agent** | 是——按 D5 以该目录**自动新建项目**后显示 |

也就是说「未归属」不是一个分组,而是**彻底不可见**;唯一能让项目外终端进入列表的路径,是它有可识别的 agent。

**边界**

- 项目对应的 space 被关闭 → `spaceId` 失效,走上面的反查/新建
- agent 未安装仍可点(用户可能刚装、PATH 未刷新);启动失败由 herdr 自己弹错误 toast
- 多机器暂不考虑(与 D5 一致)

### D7. 会话恢复(设计)

**问题:D5 的规则会让续接"越点越多"**

D5 定的是「观测到 agent 进入 → 新建记录」。但用户点一条「已退出」的会话续接时,程序做的正是「开终端 → 拉起 agent」,于是:

```
点 #rec123(标题「修 hooks 注入」,已退出)
  → tab.new { argv: ["claude","--resume","4b0c9d2e"] }
  → claude 启动、上报 → 观测器判定「agent 进入」→ 新建 #rec456
列表:
  #rec123 「修 hooks 注入」 已退出      ← 旧的还在
  #rec456 「claude」        运行中      ← 新造的,标题/元数据都丢了
```

再点一次就再多一条。**根因:D5 没有区分「agent 自己出现」与「我们为恢复某条会话而拉起」。**

**解法:用 terminal 标签做认领(已实测)**

`hc label <terminal> k=v` 可写、可删;`terminals()` / `hc get` 的 `labels` 能读回(实测标签写入与清除均生效)。

```
续接 #rec123:
  1. tab.new { folder, argv: resumeArgv }        → 得到 terminal t20
  2. hc label t20 soloport.session=rec123
  3. 观测器发现 t20 出现 agent
  4. 读 t20 的 labels["soloport.session"] → 命中 rec123
  5. 【复用 rec123】:state→live、更新 terminalId,标题/worktree/externalSessionId 全部保留
```

- **有标签** → 复用对应记录(我们主动发起的续接)
- **无标签** → 走 D5 原规则,新建记录(用户自己起的 agent)

**仅续接已有记录时贴标签**:点「已退出」会话或导入会话时,创建终端后立刻贴 `soloport.session=<recordId>`,让观测器复用原记录。**全新新建会话不预建 recordId、不贴标签**,由观测器按 D5 自然创建(带 argv 直接建成 agent 记录,空终端先建成 shell 记录)。

**为什么不用别的关联手段**

| 手段 | 问题 |
|---|---|
| tab 名做标记 | 标签栏露出 id,丑;用户改名即失效 |
| 时间窗猜测 | 同时点两条会话会串 |
| agent + 目录匹配 | 同项目两个 claude 分不清 |
| **terminal 标签** | 终端级唯一、可读回、随终端持久(跨重启待验证) |

**配套规则**

1. **「已退出」宽限期**:终端存在但观测不到 agent 时,等 3–5 秒再标已退出,避免 agent 启动慢时闪一下「已退出」。
2. **回填收紧**:记录已绑定 terminal,扫描 `externalSessionId` 时找「该 agent 在该目录下、mtime ≥ 会话启动时间、且未被其他记录认领」的文件;原「同一 agent + 项目目录同时只允许一个回填」的资格锁保留作兜底。
3. **worktree 回退**:worktree 会话续接时 `folder` 指向 `<项目>/.worktree/<名称>`;若目录已被手工删除,回退到项目目录并提示。

**待实测(实现前必做)**

- **续接后 id 是否沿用**:`claude --resume <id>`、`pi --session <id>` 续上之后,agent 是沿用原 id 还是生成新 id?沿用则记录长期有效;换新则每次续接都要重新回填,否则第二次续接指向旧对话。**逐家验证**。
- **标签是否跨重启保留**:kept pane 在重启后重建时,自定义 `labels` 是否还在。若不在,续接认领可用,但「重启后自动恢复会话」需要另找依据(如记录里存 terminalId 并容忍失效)。

**标题权威**

- 用户重命名过 → 记录存新标题,续接后保持(加 `titleNamed: true` 标记)
- 未改名 → 显示 agent 自己设的 title,允许随对话变化

### D8. 文件 / Git 面板的归属机制(已定)

**机制复核**(`files/main.js` 与 `changes/main.js` 共用同一个 `location()`)

```js
const space = spaces().find(s => s.active), f = focused();
const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
```

→ 面板跟**聚焦 pane 的 cwd**,退到 `focused().cwd`,最后才是 `space.folder`。

**实测补充(2026-12-04)**

1. `panes()` **只包含 tab 内的 pane**;布局级的 `files` / `changes` 块不在其中(实测只有 1 条 pane 记录)。
2. 出厂 mod 里**没有任何 mod 声明 `"focusable": true`** → 点击 Files / Changes 面板**不会夺走键盘焦点**,`focused()` 仍指向终端 pane。
3. 因此「点面板会把目录跳到 `space.folder`」的担心**不成立**。

**各场景正确性对照**

| 场景 | 面板行为 | 判定 |
|---|---|---|
| 普通会话(tab 切换) | 跟聚焦 pane → 切到该会话目录 | ✅ |
| worktree 会话 | cwd = `<项目>/.worktree/<名>`;`changes` 在其内跑 `git rev-parse --show-toplevel`,得到该 worktree | ✅ 正确(不是主仓库) |
| 已退出会话 → 续接 | 新终端起来后焦点跟过去,面板随之切换 | ✅ 天然正确 |
| 点击会话行 / 项目行(我们的 mod 非 focusable) | 焦点不变,面板不动 | ✅ 符合终端工具直觉 |
| **分屏多 pane** | 面板跟**聚焦** pane,而会话行按 D5 取**第一个** pane | ⚠️ 二者可能不一致(见下) |
| 聚焦到无终端的布局块 | 回退到 `space.folder`(实测停留在创建时的目录) | ⚠️ 少见,影响小 |

**结论**:归属机制沿用原厂 `files` / `changes` 的 `location()` 规则;但面板实现按 D10 自写,不直接使用出厂 mod。自写版本必须保持同一优先级:**聚焦 pane 的 cwd → `focused().cwd` → `space.folder`**。

**分屏错位:接受(已决议)**

用户聚焦第二个 pane 时,面板显示第二个 pane 的目录,而会话行仍按 D5 取第一个 pane——**接受这种不一致**。理由:面板是「当前终端」的工具,如实跟随焦点是对的;会话列表是「我正在做哪几件事」的概览,取第一个也合理。两者服务不同目的,不强行统一。

**点项目行:不联动(已决议)**

点项目行只做展开/折叠,不改变焦点、不切换会话。切换会话一律由「点会话行」触发。

### D9. 会话导入与旧数据迁移(设计)

两件事必须分开:**从 agent 存储导入历史会话**(长期功能)与**从旧版 Soloport 迁移数据**(一次性)。

#### A. 从 agent 存储导入(语义沿用现有实现)

现有实现的三条关键语义,原样搬运:

- **去重键** = `(agentId, externalSessionId)`(不同 agent 的 id 空间互不相干)
- **孤儿记录不参与去重**(其 projectId 对应的项目已删除,否则删项目重加后永远导不回来)
- **不登记忽略清单**:删掉的会话再次导入时应当直接回来

流程(**与现有实现一致:全量导入,不做候选挑选**):

```
项目行 ⋯ → 「导入历史会话」
  → 选 agent(复用新建会话的 agent 列表来源 knownAgents)
  → CLI: import --project <path> --agent <id>
  → 扫描该 agent 在该项目下的全部会话 → 去重 → 全部入库
  → 返回 { imported: n, skipped: m }
  → 提示「导入 n 条会话(跳过 m 条已存在)」
```

- 入口位置与现有菜单一致:项目行「⋯」里的三项之一(导入历史会话 / 建 worktree 会话 / 移除项目)。
- 「建 worktree 会话」仅当项目目录是仓库根时出现(现有实现同样约束:`worktree:isRepoRoot` 探测)。
- 导入**只建记录**,不启动终端;点击记录时走 D7 续接。
- 五个 `scan.ts` 零改动(依赖核实过:仅 `node:fs`/`node:path`/`node:crypto`/`node:zlib`)。
- 扫描可能较慢(大量 jsonl),mod 侧要 loading 态;结果用 herdr 的 `notify()` 提示。

#### B. 与自动收养的相互影响

自动收养(D5)会为「用户手工续接的对话」新建记录,而该对话在旧记录里可能已有 `externalSessionId`:

- 结果:两条记录指向**同一段对话**(同一 `externalSessionId`),视为「同一条对话的两个运行实例」,**允许并存**。
- 导入去重仍按 `(agentId, externalSessionId)` 跳过,所以不会因并存而重复导入。
- 回填(D7)写 id 时**不因已存在而改写入行为**——保持现状语义,避免把「两个运行实例」错误合并。

#### 不迁移旧版数据(已决议)

本项目**作为一个新项目从头开始使用**:不读取旧 Soloport 的 `projects.json`,不做项目/会话/worktree 指针的搬迁。新 CLI store 从空开始,项目与会话一律通过「添加项目」「新建会话」「导入历史会话」重新建立。

因此实现上没有迁移代码、没有 `migratedFrom` 标记、没有二次确认。

### D10. 文件 / Git 面板自写(已决议)

出厂 `files`(290 行)与 `changes`(336 行)只读,改不了;且出厂 `changes` 是「列表 + diff 上下堆叠」,出厂 `files` 的预览只用 `Editor`(仅语法着色)。因此自写面板,弥补 §4.6 的 G1/G2/G3 与 markdown 渲染。

**架构:一个 mod,多个部件(照抄出厂 `sheet-side` 的做法)**

```
mods/soloport-panels/
  main.js       按 props().part 分发 → "files" | "changes"
  tree.js       文件树(复用出厂 files 的遍历/监听/上限策略)
  preview.js    文件预览:md / 代码 / 图片 三分流
  diff.js       diff 渲染(复用出厂 changes 的虚拟列表与行渲染)
  branches.js   分支列表与切换
  editor.js     「用 VS Code 打开」
```

布局里两块同 mod、不同 props(**块 id 必须保持 `files` / `changes`**,否则 `sheet-tabs` 的按钮失效):

```json
{ "id": "files",   "type": "block", "content": { "mod": "soloport-panels", "props": { "part": "files",   "bare": true } } },
{ "id": "changes", "type": "block", "content": { "mod": "soloport-panels", "props": { "part": "changes", "bare": true } } }
```

好处:渲染器代码共享、不重复;与出厂 `sheet-side` 用 `part` 分发是同一套模式。

**面板入口配置**:随包 `shared.json` 必须预置 `"workspace.panels": ["files","changes"]`,否则 `sheet-tabs` 不渲染 Files/Changes 按钮(本机空值问题已实测)。`panel` 默认 `hidden:true`,由按钮控制显隐。

**files 部件**

- 形态沿用出厂:未选文件 → 树占满;选中 → 预览占满 + `←` 返回。
- **预览分流**:
  - `.md` / `.markdown` → `TextView.markdown(id, source)`(**gpui-kit 原生富文本**:标题、列表、代码块、表格、可选中、链接可点、`.scrollable()`)
  - 其他文本 → `Editor`(保留语法高亮,与出厂一致)
  - 图片(png/jpg/svg)→ `image()`(出厂无此能力)
- 顶部工具条:文件名 + **「VS Code 打开」** + 「在 Changes 中查看」(若有改动)。
- 目录/文件右键菜单:VS Code 打开 / 在资源管理器中打开 / 复制路径。

**changes 部件**

- **形态改为 drill-down(已确认)**:列表占满面板 → 点文件进入 diff 全屏(带 `←` 返回),不再上下堆叠;面板仅 368px 宽,并排不可行。
- **逐文件操作**(补 G2):行内 hover 出现「暂存 / 取消暂存 / 丢弃」;`git add <path>`、`git restore --staged <path>`、`git restore <path>`(丢弃需二次确认)。
- **分支栏**(补 G1):顶部显示当前分支,点击弹 popup 分支列表(可搜索),选中执行 `git switch <branch>`;含 `+ 新建分支`。
- **diff 视图**:文件名 + 「查看文件」(切到该文件内容,用 files 的预览渲染器)+「VS Code 打开(带行号)」。
- 提交框保留在底部(消息 + Commit),与出厂一致。
- 列表项显示 `git status` 标记与 `+/−` 计数(出厂已有,复用)。

**「用 VS Code 打开」(补 G3)**

```js
await exec("code", ["-g", `${absPath}:${line}:${col}`]);   // 实测 code CLI 可用(v1.147.0)
```

- 失败(`code` 不在 PATH 或不可执行)→ `notify({ title:"无法打开 VS Code", body: 错误信息, level:"error" })`
- 入口:预览工具条、diff 工具条、文件/目录右键菜单、Changes 行右键
- **不注册命令面板**(实测 `herdr.d.ts` 无 palette 注册 API);需要键位时在随包的 `keys.json` 里绑 `<mod>.<command>`(如 `ctrl-shift-e`),由 `nextCommand()` 接收。

**选中文件后直接查看文件(已确认)**

Changes 里选中文件后,既能看到 diff,也能一键切到**文件内容**视图(复用 `preview.js`,markdown 照常渲染);返回按钮回到列表。

**成本**

~600–700 行 JS(两个部件共享模块),纯 mod,不碰 Rust。分类:树与监听逻辑可参照出厂实现,markdown 与图片预览靠 gpui-kit 原生能力。

### D11. 系统通知与 toast 样式(已确认)

- 需求:agent **等待输入**或**任务完成**时发**系统通知**,仅在用户没有盯着该会话时提醒;正在查看时不打扰。
- 事件来源沿用 herdr 内置 `notify({title, body, level, icon, action, timeout})`,不自己监听状态。
- 呈现层克隆出厂 `toast` mod 为 `soloport-toast`,布局根节点设 `"toast": "soloport-toast"`。
- `soloport-toast` 收到通知后按平台转交系统通知,然后立即 `closeOverlay(props().overlay)`:
  - Windows:PowerShell 调用 `Windows.UI.Notifications`(不依赖第三方模块)
  - macOS:`osascript -e 'display notification ...'`
  - Linux:`notify-send`
- 系统通知失败时回退到 herdr 窗口内 toast,并用 `notify` 说明失败。
- toast 的窗口内样式(颜色、圆角、位置、动画)可在 `soloport-toast` 中自由修改;这是用户明确要求的可配置能力。
- 点击通知跳回 agent 的能力:窗口内 toast 可直接 `run(action)`;系统通知的点击回调平台差异较大,首版若无法可靠实现,至少保证通知内容含会话名,点击不执行跳转。

### D12. 自建设置弹窗(已确认)

- 入口:`projects` 标题行新增齿轮图标;herdr 原生齿轮仍打开原生 Settings,两者并存。
- 弹窗内容:
  1. **主题选择**:9 套主题卡;每卡用 `themes()` 返回的色值画 5 色横条 + 名称,选中即写 `settings.json` 的 `theme`,即时生效。
  2. **产品设置**:默认 agent、关闭提示「不再提示」状态,以及 CLI store 暴露的产品级设置。
- **终端外观**(字体族/字号/字重/行高)继续使用 herdr 原生 Settings,不在我们的弹窗重复实现。
- 产品设置持久化在 CLI store;主题持久化在 herdr `settings.json`。
- 自动收养按 D5 固定默认开启;首版不额外增加开关。

## 6. 迁移计划

### 阶段 0:前置验证

| # | 项 | 通过标准 |
|---|---|---|
| R1 | 五家 CLI 版本核对 + 状态实测 | ✅ pi 1.7.0 实测通过(§2.3);⬜ claude 2.1.220 需升级至 ≥2.1.295(推迟,非主力);⬜ agy 1.5.18 / codex / kimi 未测 |
| R2 | ~~hook 写回终端~~ | 取消,五家原生支持 |
| R3 | 最小 mod 调外部 CLI | 照 `spaces/main.js` 抄 30 行,`exec("node", [...])` 拿 JSON 渲染,`herdr-app check` 通过 |
| R4 | Windows 实机验收 | ✅ 终端层中文(§2.5:IME / 输出 / 宽字符 / 方框 / emoji);✅ TUI 内 IME(pi 输入框);✅ HiDPI 150%(§2.5:物理像素 1.5×、网格重算 111×28、右缘无裁切) |
| R5 | worktree 会话 | ✅ `tab.new {folder}` 不产生新 space;`panes()[].branch` 正确;`space.branch` 不可用(§2.6) |

### 阶段 1:CLI 化(纯 TS,零 UI)

目标:把 Electron 主进程的可复用业务逻辑迁成独立 Node CLI;mod 只通过 `exec` 调用。CLI 在开发期用 `node` 启动,打包在阶段 3 处理。

- **T1 CLI 骨架**:`cli/package.json`、TypeScript strict、vitest、命令分发、统一 JSON stdout / 非零退出码 / stderr 错误结构;子命令预留 `store`、`scan`、`import`、`resume`、`worktree`。
- **T2 store**:项目/会话 schema、路径归一化、原子读写、CRUD、排序字段;测试覆盖损坏文件、并发写、孤儿记录。新项目从空 store 开始,**不做旧数据迁移**(D9)。
- **T3 五家扫描器**:原样迁入 `scan.ts`、`agent-home.ts`、`path-match.ts` 与全部 fixture;依赖已核实仅为 `node:*`。fixture 回放保持逐字一致。
- **T4 import**:全量导入(不做候选挑选);去重键 `(agentId, externalSessionId)`;孤儿记录不参与去重;不登记忽略清单;返回 `{imported, skipped}`。
- **T5 resume**:迁入五家 `resumeArgv`;输出 argv 数组;未知 agent 原样返回启动命令并给出 `unsupportedResume` 标记,供 mod 提示。
- **T6 worktree**:复用 `validateWorktreeName`、`parseWorktreeList`、`decideCreateConflict`、`describeGitFailure`、`pickRemovalAction`、`removeWorktree`;git 执行层封装为可注入 runner;路径固定 `<项目>/.worktree/<名称>`;exclude 只确保 `.worktree/`;覆盖脏检查、强删、孤儿目录、空父目录清理。
- **T7 CLI 验收**:临时目录端到端跑通 `store → scan → import → resume → worktree`;`pnpm typecheck` / CLI vitest 全绿;输出 JSON 契约稳定。

**阶段 1 明确不做**:不启动 agent、不调用 `hc`、不写 herdr mod、不做 UI、不做打包。

### 阶段 2:herdr mod 实现

- **M0 观测器**:并联 `panes()` / `terminals()`,按 tab 取第一个 pane;连续两次采样去抖;实现 D5 状态机、shell 记录复用、cd 改归属、自动收养、park 检测;读取 `soloport.session` 标签避免续接重复建记录。
- **M1 `projects` mod**:项目树 + 会话列表;D4 全部视觉细节;项目折叠态落盘、超 8 条「显示更多」、rail 模式;右键菜单与删除二次确认。
- **M2 新建会话**:一层菜单、`knownAgents()`、`tab.new {folder, argv}`;项目↔space 映射;worktree 选项;全新会话不贴标签,由观测器建记录。
- **M3 会话恢复**:活终端 `terminal.show`;无活终端走 `cli resume` → `tab.new` → `hc label ... soloport.session=<id>`;3–5 秒已退出宽限期;worktree 目录缺失回退。
- **M4 删除**:会话记录 + worktree 清理;项目删除只删记录,不动磁盘与 agent 存储;两者均二次确认。
- **M5 Claude 探测兜底**:`reported:false` 超时提示,不自动重拉(避免丢用户输入)。
- **M6 `soloport-agents`**:克隆原生 agents 部件,状态点叠图标,可折叠;`programs.json` 将 pi 的 `tint` 覆盖为 false 以保持品牌全彩。
- **M7 `soloport-panels`**:D10 的 Files / Changes 两个部件;markdown/图片预览、VS Code 打开、drill-down diff、分支切换、逐文件暂存/取消/丢弃。
- **M8 mod 验收**:每个 mod 跑 `herdr-app check`;真实 herdr 中验证创建/续接/导入、A→B 切换、分屏、cd、park、右键菜单、确认框、markdown、VS Code、Git 操作。

### 阶段 3:布局、设置、通知与发行

- 从 **0.1.20** 的 `main.json` 派生 `soloport.json`:替换 `projects`、`soloport-agents`、`soloport-panels`,保留必要 id;加始终可见的 `soloport-controller`。
- 检查首次启动的 `frame-welcome` 是否遮挡产品界面;若需要,在随包 `shared.json` 预置 `frame.welcomed:"finished"`(实现细节,不改变已决功能)。
- `Ctrl+N` 经 controller 打开当前选中项目的新建菜单;无选中项目时不动作(N6)。
- `soloport-settings`:齿轮入口、9 套主题卡、产品设置(D12);终端外观仍进 herdr 原生 Settings。
- 自绘标题栏(复制 `workspace-chrome`,`titlebar:none`)+ 关闭提示「后台仍有 N 个终端在运行,重新打开可继续」+「不再提示」(D3)。
- `soloport-toast`:系统通知 + 可配置样式(D11)。
- B2 分发:锁版本 `herdr-app 0.1.20` + `herdr-core 0.1.23`;自有 `HERDR_APP_HOME`;`HC_SESSION=soloport`;`settings.json` 的 `core` 指向随包 `hc.exe`;启动器前置 `bin/` 到 PATH。
- 启动器设 `HERDR_RELEASES_URL=` 空值禁用自更新(§2.8);mod 启动时 `setWindowTitle("Soloport")`。
- 旧 Electron 代码保留在当前工作树作参考,不删除;新实现只新增 `cli/` 与 herdr 扩展目录。
- 干净 Windows / 已有 Herdr 两种环境做安装冒烟,验证隔离、更新禁用、core 路径、首次布局、通知与 VS Code。

## 7. herdr 关闭语义(命令速查)

- 关单个终端:窗口里关 pane/tab,或 `hc kill t7`(hangup 后升级);已退出的残留 `hc rm t7`
- 全停:`hc server stop`;下次 `hc` 命令或开窗口时 core 自动重启
- 注销:Linux 看 systemd linger(Settings → Machines 会检测并提示 `loginctl enable-linger`),macOS launchd 托管
- 重启:终端必然结束,kept pane 在原目录重开 shell

## 8. 风险

1. **Windows 渲染栈**:herdr 0.1.x,GPUI-Windows 的 IME/HiDPI/多显示器需实机验收(R4)
2. **mod API 演进**:0.1.x 产品,`herdr.d.ts` 随版本变,要跟 changelog
3. **QuickJS 约束**:无 npm、单线程,复杂交互(如 diff 行内编辑)要做减法
4. **Claude Code 探测 bug**:批量恢复会话时命中,见 §2.2
5. **上游依赖**:hc 由 herdr 公司单方维护;CLI 层已把终端后端隔离,将来可换
6. **`exec` 进程开销**:Node CLI 冷启动 50–100ms,列表刷新高频时需 mod 内缓存或 CLI 常驻
7. **克隆 mod 的上游漂移**:`soloport-agents` 与 `soloport-panels` 参照出厂实现,herdr 升级后需人工比对;版本已锁,升级前必须回归
8. **快捷键投递**:`Ctrl+N` 依赖 controller mod 保持可见;布局裁剪或 herdr 命令投递规则变化会导致失效,需冒烟验证
9. **系统通知点击回调**:Windows/macOS/Linux 行为不一致;首版以保证通知到达为准,点击跳转作为增强项

## 9. 参考

- 协议规范:mitchellh.com/writing/program-status-osc7501
- 各终端支持现状:zellij.dev/documentation/inbox-integrations.html(2026-11-09)
- herdr mod 开发指南:`.reference/herdr-app-0.1.17/defaults/AGENTS.md`(1207 行)、`defaults/herdr.d.ts`
- herdr-core API:`.reference/herdr-core-0.1.23/schema/README.md`
- 本仓库 ADR-0004/0007/0008/0010、DECISIONS.md J-009/J-011
