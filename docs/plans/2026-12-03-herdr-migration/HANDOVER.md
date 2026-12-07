# herdr 迁移 · 换机交接(HANDOVER)

> 2026-12-07 | 快照:本文件所在提交(查 `git log -- docs/plans/2026-12-03-herdr-migration/HANDOVER.md`);主线功能提交仍为 `a4918a6a`(T22 只改文档) | 状态:**T1~T26 已完成并提交;T22 技术项已真机通过、7 项鼠标/键盘项待人点;门 3 未开**
>
> 用途:这台机器不再继续时,在**另一台从未装过新版的机器**上从零接上。所有事实以本文件 + `plan.md`「开发记录」+ `DECISIONS.md` 为准,不依赖任何会话记忆。

## 0. 一眼看懂的现状

| 项 | 状态 |
|---|---|
| CLI(`cli/`) | 完成(T1~T7),单测 102 / 集成 6,`cli/dist` 由 `pnpm -C cli build` 产出 |
| 七个 mod + `soloport-tabs`(`home/mods/`) | 完成(T8~T18、T20、T25、T26),`herdr-app check` 全绿 |
| 随包 home(D19/D20/T23/T24) | 完成:`settings/shared/keys/programs.json` + 9 套主题 + `layouts/soloport.json`,并预置 `layout: "soloport"` |
| 分发与安装器(T21) | 完成:`scripts/dist.mjs`、`scripts/make-installer.mjs`、`installer/soloport.nsi`、`Soloport.cmd` |
| **发行冒烟(T22)** | **进行中**:技术项 12 条已真机通过(见 `manual-test.md` M1~M12);鼠标/键盘类 7 项(M13~M19)待人点;发现 F1~F7(`manual-test.md` 末节) |
| **门 3** | **未做**:全量验证 + `manual-test.md` + 整特性终审 + `completion-report.md` |

本机当前**装着新版 Soloport**(2026-12-07 静默装到 `%LOCALAPPDATA%\Programs\Soloport`,128 文件,窗口在跑);旧 Electron 版已卸载,旧数据 `%APPDATA%\soloport\store.json`(57KB,7 项目 78 会话)与其备份 `.tmp/t22-backup/` 均保留,新记录在 `%APPDATA%\soloport-cli`。`dist/` 里仍躺着旧 electron-builder 产物(`Soloport-0.1.0-setup.exe` 127MB、`win-unpacked`),新版产出是同目录下的 `dist/Soloport/` + `dist/Soloport-Setup-0.1.0.exe`,两者都在 `.gitignore` 内、未入库。

## 0.5 怎么把仓库带到新机器

**分支已推送**:`origin/feat/herdr-migration` 已与本地同步(2026-12-06 21:27 用户授权 push);最新提交就是本文件所在提交,用 `git log --oneline -1` 看。新机器最省事的一条路:

```bat
git clone https://github.com/GuangAD/multi-agent-session.git
cd multi-agent-session
git switch feat/herdr-migration
git log --oneline -1        :: 应是本文件所在提交
```

仓库自带 `.reference/`(39734 个文件,`.git` 约 133MB,工作树另占约 348MB),clone 会偏大但不再需要额外介质。

其它两条路(仍可用):

1. 直接拷整个工作目录:连同 `.git/`、`.reference/` 一起拷;再单独拷 `dist/Soloport-Setup-0.1.0.exe` 与 `.tmp/t22-backup/`(可选);
2. 旧机器 `git bundle create soloport.bundle --all`,新机器 `git clone soloport.bundle`。

**安装包不在仓库里**(`dist/` 被 ignore):要么在新机器上按 §2 重建,要么把 `dist/Soloport-Setup-0.1.0.exe` 单独拷过去。

不要用「重新初始化仓库」的方式拷(会丢掉 T1~T26 的逐个提交,回退协议就没有基线了)。

## 1. 什么在仓库里、什么不在

在仓库里(随 git 走):

- `cli/`(源码与测试)、`home/`(mods、layouts、themes、四个 json)、`scripts/`、`installer/`、`Soloport.cmd`
- 文档:`docs/plans/2026-12-03-herdr-migration/{brief,spec,plan}.md`、`tasks/T1~T22.md`、调研文档;`DECISIONS.md`(J-001~J-018);`docs/adr/`
- `.reference/`(Orca + herdr 快照,348MB;`.gitignore` 只排除其 `.gradle`)

**不在仓库里**(换机要重建或手动拷):

| 路径 | 内容 | 处理 |
|---|---|---|
| `dist/`、`cli/dist/` | 组装目录、`Setup.exe`、CLI 的 JS 产物 | 在新机器上重建(见 §2);或把 `dist/Soloport-Setup-0.1.0.exe` 手动拷过去直接用 |
| `node_modules/` | 根与 `cli/` 的依赖 | `corepack pnpm install`(见 §2 的坑) |
| `.review/` | 各任务实现/评审报告、截图证据 | 不入库;本文件的 §4 已把结论摘出 |
| `.tmp/t22-backup/` | 旧 Electron 版 `%APPDATA%\soloport\store.json` 备份(2026-12-06 19:58) | 不入库;旧机器上如果还要这份数据,自己拷走 |

运行期数据(不属于仓库):

- 记录文件:`%APPDATA%\soloport-cli\store.json`(J-017:与旧版 `%APPDATA%\soloport` 严格隔离)
- herdr 会话状态:`%LOCALAPPDATA%\herdr-core\soloport\`(`HC_SESSION=soloport`)
- 安装目录:`%LOCALAPPDATA%\Programs\Soloport`

## 2. 新机器从零开始(完整序列)

### 2.1 前置条件

| 需要 | 说明 |
|---|---|
| Windows 10/11 x64 | 目标平台;macOS/Linux 未验 |
| Node ≥ 22 | 产品运行期就靠机器上的 Node,缺了侧栏全空(`NODE_TOO_OLD` 提示);本机验证用 v24.13.0 |
| Corepack/pnpm | 仓库 pin pnpm 10.17.1;一律 `corepack pnpm`(PATH 上的 9.x 会与锁文件打架) |
| herdr-app 0.1.20 + herdr-core 0.1.23 | 安装路径**不假设固定**:本机是 `%LOCALAPPDATA%\Programs\{herdr-app,herdr-core}`;`hc.exe` 必须连同同级 `conpty/`、`THIRD-PARTY-NOTICES/` 一起随包 |
| NSIS 3.x 或本机缓存 | `pnpm make-installer` 需要真 `makensis`;npm 的 `makensis` 只是包装器。三条途径:`MAKENSIS_PATH=<makensis.exe>` / PATH 上的 `makensis` / electron-builder 缓存 `%LOCALAPPDATA%\electron-builder\Cache\nsis\nsis-*\makensis.exe` |
| Git | Changes 面板与 worktree 命令要真 git |

### 2.2 依赖安装(注意 node-pty)

根 `pnpm install` 会拉 electron 与 node-pty 的安装脚本,**没有 VS Build Tools + Python 3 会失败**,而产品构建并不需要它们:

```bat
corepack pnpm install --ignore-scripts
corepack pnpm -C cli install
```

根依赖只为 `makensis`(make-installer 的包装器)、`vitest`(根 `pnpm test` 跑旧 `src/` 的用例)和 lint 服务;不跑根测试时 `--ignore-scripts` 足够。

### 2.3 构建 CLI 与随包目录

```bat
corepack pnpm -C cli build
set HERDR_APP_DIR=C:\Users\<你>\AppData\Local\Programs\herdr-app
set HERDR_CORE_DIR=C:\Users\<你>\AppData\Local\Programs\herdr-core
corepack pnpm dist
```

期望:`dist/Soloport/` 127 个文件,`bin/` 里 `herdr-app.exe`、`hc.exe`、`conpty/`、`THIRD-PARTY-NOTICES/`;`home/` 里没有 `gpui-kit.d.ts` 与 `jsconfig.json`;`settings.json` 的 `core` 是**双反斜杠**的绝对路径。

### 2.4 打安装器

```bat
set MAKENSIS_PATH=C:\Users\<你>\AppData\Local\electron-builder\Cache\nsis\nsis-3.0.4.1\makensis.exe
corepack pnpm make-installer
```

期望:`dist/Soloport-Setup-0.1.0.exe`(约 28.2 MB);`7z l` 应为 131 条目;manifest 是 `asInvoker`(不弹 UAC)。

### 2.5 安装与首启

1. 双击 `dist\Soloport-Setup-0.1.0.exe`(中文向导:欢迎 → 目录 → 安装 → 完成),装到 `%LOCALAPPDATA%\Programs\Soloport`;
2. 桌面/开始菜单 `Soloport` 快捷方式 → 双击;
3. **首启应当看到**:窗口标题 `Soloport`(自绘标题栏,单组 `─ ▢ ✕`)、侧栏「项目 0」+「+ 添加项目」+ 齿轮、中间「No space open / Press Ctrl N to create a space.」、右上 Files / Changes、底部 Agents 占位;无 `home/settings.error` 文件;
4. 若看到的是 **herdr 出厂界面 + 窗口标题 herdr**,说明 `settings.json` 被拒收或 `shared.json` 的 `layout` 不是 `soloport` —— 去安装目录读 `home/settings.error`(T24 的坑,§4.1)。

### 2.6 快速自检(不用 GUI)

```bat
cd /d <安装目录>\Soloport
node cli\dist\main.js settings validate-home --dir home      :: 期望 {"ok":true}
node cli\dist\main.js project list                            :: 期望 {"ok":true,"data":{"projects":[]}}
cd bin && herdr-app.exe check ..\home\mods\projects            :: 期望 check passed
```

## 3. 新机器上的验证与续做

### 3.1 T22 发行冒烟清单(逐条勾,结果回填 `plan.md` T22 块)

1. 干净用户首启:标题 Soloport、侧栏项目区、无 mod 报错、不被欢迎页挡;
2. 与已有 Herdr 并存:两套窗口/终端/core 互不可见,各自 `hc ls` 只看自己;日志出现 `URL rejected: No host part in the URL`(自更新被禁用);
3. 关闭提示(后台终端数 + 不再提示)、关标签杀进程树、resize、快速切标签、Files/Changes、`Ctrl+N`;
4. 卸载:先问「是否同时删除项目与会话记录(`%APPDATA%\soloport-cli`)」默认「否」,选默认后安装目录清空、数据仍在;重装后项目还在;
5. 一台**没装 Node** 的机器:启动后侧栏给出「需要 Node ≥ 22」的明确提示,不是空白。

### 3.2 弹层真机验收配方(重要:check 与桩宿主都盖不住)

弹层问题的唯一可靠验收是「真机开 + 截图」:

```bat
:: 1) 拷一份组装目录当试验场,不要污染 dist
xcopy /E /I dist\Soloport C:\Temp\so-probe
:: 2) 往 C:\Temp\so-probe\home\mods\soloport-controller\main.js 的 init 里塞探针(在 if (checking()) return; 之后):
::    if (!checking()) cx.spawn(async () => { openOverlay({ mod: "projects", kind: "popup", frame: "none", width: 240, height: 340, props: { menu: "agent", projectId: "<store 里的项目 id>", path: "" } }); });
::    把 import 里补上 openOverlay
:: 3) 起窗口、截图
set HERDR_APP_HOME=C:\Temp\so-probe\home
set HC_SESSION=soloport
set PATH=C:\Temp\so-probe\bin;%PATH%
start "" C:\Temp\so-probe\bin\herdr-app.exe
herdr-app.exe status        :: overlays 里应有该 mod,errors 应为空
herdr-app.exe shot C:\Temp\shot.png
```

各弹层的 props 形状见 `plan.md` 的 T25/T26 块(agent/项目/会话菜单、confirm、rename、worktree、discard、branch、new-branch)。

### 3.3 恢复口令

```
/dev-resume docs/plans/2026-12-03-herdr-migration/plan.md
```

要读的三处:`plan.md`「开发记录」末尾 T1~T26 块(尤其每块「结论」)、`DECISIONS.md` J-001~J-018、`spec.md` 的「模块契约 / 数据结构 / 弹层唯一载体」。

### 3.4 门 3(等 T22 过了再做)

1. 全量:`corepack pnpm test`(旧 `src/` 420 条)、`corepack pnpm -C cli test`(102 条)、`corepack pnpm typecheck`、`corepack pnpm -C cli build`、`dist` + `make-installer`;
2. 写 `docs/plans/2026-12-03-herdr-migration/manual-test.md`(按 `dev/references/manual-test-template.md` 汇总各任务人工项 + T22);
3. 整特性终审(seam 导航包 + 挂起 Minor 清单,`plan.md` 末尾「挂起清单」与「挂起清单补记(T20/T21/T25/T26)」是现成输入);
4. 写 `completion-report.md`,门 3 呈报,停。

## 4. 这台机器上踩过并已修的坑(换机别重踩)

### 4.1 首启停在 herdr 出厂界面(T24,`28b8617f`)

- 症状:窗口标题 herdr、侧栏是出厂 spaces;安装目录有 `home/settings.error`:`settings.json was not applied: invalid escape at line 20 column 15`。
- 根因:安装器把 `$INSTDIR` 的**单反斜杠**原样写进 JSON;并且随包 `shared.json` 的 `layout` 是 `"main"`。
- 修法:`.nsi` 安装段先 `${StrRep} $5 "$INSTDIR" "\" "\\"` 再拼 `\\bin\\hc.exe`;`home/shared.json` 预置 `"layout": "soloport"`;`validate-home` 增 `layout` 断言。

### 4.2 点项目行「+」「⋯」没反应(T25/T26,`a4918a6a`)

- 根因:`window.open_dialog` 在 mod 沙箱里**存在但静默无效**(不抛错、不画、`status` 无痕);桩宿主当年伪造了全局 `window` 把它掩盖了。
- 修法:全部弹层改成「自己的 mod 作为 overlay 副本」`openOverlay(...)` + `props` 分派 + `closeOverlay(props().overlay)`;popup 加 `frame: "none"`。**任何新弹层都别用 `window.open_dialog`**(J-018)。

### 4.3 记录目录与旧版撞车(T23,`c82d5bfb`)

- 旧 Electron 版的 userData 就是 `%APPDATA%\soloport`,里面同名 `store.json`;新 CLI 若沿用会读进旧数据并在首写时丢掉旧字段。
- 修法:新 CLI 默认 `%APPDATA%\soloport-cli`(J-017);安装器卸载提问同路径。

### 4.4 自更新没真被禁用(J-016,`d748e827` 后的修复)

- `set VAR=` 在 cmd 里是**删除变量**;herdr 读不到会回落内置发布地址。
- 修法:`Soloport.cmd` 用 `set HERDR_RELEASES_URL=/`(无主机 URL,更新检查以 `No host part in the URL` 失败)。

### 4.5 分支弹层「点了没反应」(T26 后续)

- 分支列表读失败时原实现直接关层;`init` 时 `location()` 可能还没拿到 spaces/panes(cwd=null),git 在应用目录跑报 `not a git repository`。
- 修法:读失败保留弹层并显示 git 原文;`location()` 为空时在任务里 10×100ms 重试,仍空则提示「未选择目录」。

### 4.6 安装到同一目录会覆盖旧 Electron 版

- 旧版安装器产出的 `Soloport-0.1.0-setup.exe` 与本项目 Setup 都会装到 `%LOCALAPPDATA%\Programs\Soloport`。**2026-12-07 已在本机执行「先卸旧版、再装新版」**:旧版静默卸载(目录、HKCU 卸载键、桌面/开始菜单快捷方式全部清掉,`%APPDATA%\soloport` 旧数据保留),随后新版静默安装成功。新机器若存在旧版,同样先卸载;卸载前先把 `%APPDATA%\soloport\store.json` 备份一份(旧版卸载器 `deleteAppDataOnUninstall:false`,但别依赖它)。

### 4.7 卸载不停 core 会残留 `bin\`,静默卸载还会删掉记录(T22 实测,已修 `dccf1d57`)

- 症状一:卸载后安装目录里还剩 `bin\hc.exe`、`bin\conpty\`;`RMDir /r "$INSTDIR"` 被运行中的 core 占住,连 `rm -rf` 都删不掉。
- 症状二(更严重):**静默卸载把 `%APPDATA%\soloport-cli` 删了**,而设计是默认「否」保留记录。
- 现因一:`installer/soloport.nsi` 的 Uninstall 段直接删目录,不先停 core;herdr-core 的设计就是「窗口关了终端还活着」(ADR-0002),用户卸载时 core 十有八九在跑。
- 实证(窗口日志):窗口开着时停 core 会立刻被重连——`lost the core; reconnecting` → `reconnected to the core`,所以只停 core 不足以释放 `bin\`,必须再按 `$INSTDIR` 强清。
- 现因二:静默卸载里 `MessageBox … /SD IDNO` 的默认真没生效——用带日志的构建证明它走到了 `branch=remove`。
- 修法:Uninstall 段先 `nsExec` 跑 `cmd /c set HC_SESSION=soloport&& "…\bin\hc.exe" server stop`,再按 `$INSTDIR` 路径强清残留进程(只杀自己目录下的,用户自装 Herdr 也叫同名 exe),删目录后若 `bin\` 仍在则弹中文提示;删数据前显式 `IfSilent SoloportKeepData`。
- 未验完的一步:「按 `$INSTDIR` 强清进程」在沙箱里恒为空转(受限令牌下 `Get-Process` 的 `Path` 全为空),依赖真机卸载器复验 → `manual-test.md` 的 M20。

## 5. 已知未解决 / 待定(门 3 汇总时判)

9. ~~卸载不先停 core → `bin\` 残留~~:已修 `dccf1d57`(见 §4.7);「按 `$INSTDIR` 强清」留 M20 真机复验;
10. ~~静默卸载会删掉记录目录~~:已定位并修复 `dccf1d57`(`MessageBox /SD` 静默默认值未生效 → 显式 `IfSilent`),两次复验记录目录都在;
11. ~~agent 菜单缺「新建空终端」~~:已修 `12327e8b`(原记的「popup 裁切」是误判;真缺口是空终端无入口)。「在 worktree 中新建 / 新建项目」在项目行菜单与标题行「+」,可达;
12. ~~Changes 未跟踪文件计数 `+0 −0`~~:已修 `b2b022e5`(读文本数行,上限 20 文件 / 400KB);
13. **无 Node 提示被单行省略**(T22 实测):文案截成「…Error: her-」,方向对但信息不全;
14. **core 重启后 `app` 残留**(T22 实测,与 M5 兜底一致):kept pane 的 `panes()[].app` 仍为原 agent,侧栏显示「运行中 · 状态未上报」而屏幕已回干净 shell;
15. **旧 hook 残留文件常驻 Changes 列表**:仓库根 `.agents/hooks.json`、`.claude/settings.json`、`.codex/hooks.json`、`.pi/extensions/soloport-state.ts` 是旧 Electron 版 hook 注入产物,未跟踪也未 ignore —— 要么删掉(需授权),要么加进 `.gitignore`。
16. ~~每次启动弹「Updated to 0.1.20 / What changed」~~:已修 `9089a218` —— 根因是首装时 `update-notes.json` 不存在(`last_run=None` → 视为刚更新过),随包预置 `{"last_run":"0.1.20","presented":["0.1.20"]}` 即不再弹;**升级 herdr 版本时要把 `last_run`/`presented` 同步改成新版本号**,否则升级首启会弹一次 What's new(可视作特性);同提交修复安装段不停 core 导致覆盖安装报「不能打开要写入的文件」(卸载段同款两步移到 `File /r` 之前);
17. 弹层 `init` 期 `location()` 为空是核心上报时机问题,现在靠重试绕过,根因未查;
18. `openOverlay` 的 `modal` 拦不住 Esc(提交中的弹层仍可被 Esc 关);
19. T25/T26 只有自审 + 截图,没有独立 reviewer;门 3 终审要看弹层这块;
20. `pnpm lint` 本就是红的(旧 `src/` 与出厂风格 `.js`,外加 `scripts/*.mjs` 的 19 条 TS 规则),要不要给 `**/*.mjs` 关规则单开 chore;
21. macOS 非目标:三灯区域、关闭确认、通知(AppleScript 换行)都没在 mac 上验;
22. `dist.mjs` / `make-installer.mjs` 的若干细项(异常分支二次 rm、`cli/dist` 是否过期、`VI_VERSION` 预发布版本)——见 `plan.md`「挂起清单补记(T21)」。
23. **删主题文件后布局可能应用失败**(2026-12-07 实测):herdr 把主题点击持久化在 `layouts/.state/<layout>.json` 的 `theme.light/dark` 双槽;若该槽指向的主题文件被删(随包主题收敛就会发生),启动报 `layouts/soloport.json was not applied: theme "…" is not one of …`,窗口回落出厂布局。清掉 `.state` 文件(或把槽值改回存在主题)重启即愈。防复发口径:动 `home/themes/` 时连同 `.state/` 一起清。
24. **随包主题已收敛为单套** `github-dark-hc`(2026-12-07 用户裁决):ANSI 用 Campbell 高饱和,边框/强调/选区/光标已压暗;settings.json 的 theme 双槽都指向它。`REQUIRED_THEMES`/validate 断言/102 条测试已同步。往后再加主题 = 放回 `home/themes/*.json` + 更新 `REQUIRED_THEMES` 与测试。

## 6. 提交指针(便于对账)

| 提交 | 内容 |
|---|---|
| `3823900d` | T19 随包 home 配置与主题校验 |
| `cc349cb8` | T20 产品布局 + 出厂 tabs 去按钮副本 |
| `d748e827` | T21 分发组装与 NSIS 安装器 |
| `c82d5bfb` | T23 记录目录与旧版隔离(J-017) |
| `28b8617f` | T24 首启布局与安装期 settings 转义 |
| `a4918a6a` | T25/T26 弹层改 openOverlay(J-018) |
| `736ec8d8` | 文档回填(本文件在同一系列提交里) |

对账口径:`git log --oneline --grep "^feat:\|^fix:"` 与 `plan.md` 开发记录块逐条比对;每块的 `commit` 行已回填哈希。
