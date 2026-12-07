# herdr 迁移 · 人工测试清单

> 2026-12-07 | 执行人:用户 | 环境:Windows 11 x64,herdr-app 0.1.20 + herdr-core 0.1.23,Node v24.14.0,安装目录 `%LOCALAPPDATA%\Programs\Soloport` | 清单来源:T22 五项 + T1~T26 各任务「人工待实机」项

## 前置

- 启动:`双击桌面/开始菜单 Soloport`(快捷方式指向 `Soloport.cmd`,注入 `HERDR_APP_HOME` / `HC_SESSION=soloport` / `HERDR_RELEASES_URL=/` 并前置 `bin/` 到 PATH)
- 测试数据:`%APPDATA%\soloport-cli\store.json`(项目 1 / 会话 1);被测项目目录 `D:\test\agent-sessions`
- 清理:测完**不需要**恢复数据;若重跑 T22,先 `hc server stop` 再卸载,否则 `bin\` 残留(见 F1)

## 清单

### 已由实现方执行并留证(截图 / 命令输出)

- [x] **M1**　关联验收:T22 完成标准 1(干净首启)
  - 步骤:静默装 → `Soloport.cmd` 起窗口 → `herdr-app status` / `shot`
  - 预期:标题 `Soloport`、侧栏项目区(非出厂 spaces)、无 mod 报错、不被欢迎页挡
  - 实际:`status` 返回 `"layout":"soloport"`、`"errors":[]`;窗口标题 `Soloport`、自绘标题栏、侧栏「项目 0」+「+ 添加项目」+齿轮、中间 `No space open`;`shared.json` 已有 `frame.welcomed:"finished"`
  - 结论:通过
- [x] **M2**　关联验收:T22 完成标准 2(与已有 Herdr 并存)
  - 步骤:同一台机起我们的实例 → `hc server status` 与 `hc ls` 各看两份(带 / 不带 `HC_SESSION`)
  - 预期:两套窗口/终端/core 互不可见
  - 实际:我方 core `id=5112ae51…`、`pid=28832`、version 0.1.23、`hc ls` 只见 `t1`;默认实例独立 `hc ls` 只见用户原有 `t7`,两套 holders/pid 均不同
  - 结论:通过
- [x] **M3**　关联验收:T22 完成标准 2(自更新被禁用)
  - 步骤:`HERDR_RELEASES_URL=/` 启动,抓 stderr
  - 预期:更新检查失败、不下载替换
  - 实际:`WARN herdr_app::update: core update check: /core/latest.json: curl: (3) URL rejected: Malformed input to a URL function`
  - 结论:通过(与调研 §2.8 记录的形态同类)
- [x] **M4**　关联验收:T22 完成标准 3(关窗保活 + 重开恢复)
  - 步骤:`do window.close` → 查 `hc ls` → 重新 `Soloport.cmd`
  - 实际:窗口进程退出后 `t1` 仍 `state=live`;重开窗口后同一屏幕内容、space/tab 恢复
  - 结论:通过
- [x] **M5**　关联验收:T22 完成标准 3(关标签杀进程树)
  - 步骤:`space.new --argv '["ping","-t","127.0.0.1"]'` → `do tab.close --confirmed true`
  - 实际:`PING.EXE` 进程消失,`t2` 从 live 列表移除(`hidden_finished:1`),空 space 自动收起
  - 结论:通过
- [x] **M6**　关联验收:T22 完成标准 3(resize)
  - 步骤:`window.maximize` 前后读 `hc get t1` 的网格
  - 实际:`cols 77 / rows 36` → `cols 157 / rows 49`,无 mod 报错
  - 结论:通过
- [x] **M7**　关联验收:T22 完成标准 3(`Ctrl+N`)
  - 步骤:注入 `soloport.selectedProject` 后 `do soloport-controller.ctrl-n`
  - 实际:`status` 的 `overlays` 出现 `"projects"`,弹出「选择 agent」菜单(已装 6 家在前、未装灰显「未安装」、底部「按 1–9 直接选中,Esc 关闭」)
  - 结论:通过(见 F3:菜单下方「新建空终端 / worktree / 新建项目」被 popup 高度裁掉)
- [x] **M8**　关联验收:T22 完成标准 3(Files / Changes 面板)
  - 步骤:`layout.show --id panel` + `layout.select --stack panel-body --child changes`
  - 实际:Files 面板出文件树(header 显示目录名);Changes 面板出「4 个文件 / 分支 feat/herdr-migration」+ 列表 + 底部提交框
  - 结论:通过(见 F4:未跟踪文件计数显示 `+0 −0`)
- [x] **M9**　关联验收:T22 完成标准 4(卸载默认保留数据)
  - 步骤:`cmd /c "Uninstall.exe /S"`
  - 实际:安装目录清空、HKCU 卸载项与桌面/开始菜单快捷方式删除、`%APPDATA%\soloport-cli\store.json`(480B)保留
  - 结论:通过(**必须先 `hc server stop`,否则 `bin\` 残留**,见 F1)
- [x] **M10**　关联验收:T22 完成标准 4(重装后记录仍在)
  - 步骤:重装 → 起窗口
  - 实际:侧栏仍显示项目 `agent-sessions` 与其会话行;`store.json` 项目 1 / 会话 1
  - 结论:通过
- [x] **M11**　关联验收:T22 完成标准 5(没装 Node 的机器)
  - 步骤:以不含 Node 的 PATH 直接起 `herdr-app.exe`
  - 预期:给出「需要 Node ≥ 22」明确提示,侧栏不是空白
  - 实际:侧栏首行红字「无法启动 CLI(需要机器上有 Node ≥ 22):Error: …」,项目区仍渲染
  - 结论:通过(提示为单行省略,详见 F5 一并看)
- [x] **M12**　关联验收:调研 V2(自定义 terminal labels 跨重启)
  - 步骤:`hc label t1 soloport.session=<recordId>` → `hc server stop` → 再起
  - 预期:标签是否保留
  - 实际:**保留**(重启后 `hc get t1` 的 `labels` 原样含 `soloport.session`);同时 `state=live`、title 空、`status=null`、屏幕回到 `PS D:\test\agent-sessions>`
  - 结论:通过(顺带验完「重启回干净 shell」;副作用见 F6)

### 待用户点一下(鼠标/键盘交互,自动化不可行)

- [ ] **M13**　关联验收:T22 完成标准 3(关闭提示)
  - 步骤:点合并后顶栏最右的 `✕`(窗口按钮已随标题栏合并搬到 `soloport-tabs` 行尾)
  - 预期:弹确认「后台仍有 N 个终端在运行,重新打开可继续」;取消不关窗;确认后关窗且终端存活
  - 代码依据:`soloport-chrome/main.js` 按 `terminals()` 活数 + CLI `closePromptDismissed` 决定是否开 `confirm` 层,`command: { name: "window.close" }`
  - 为什么不能自动化:标题栏按钮是自绘 UI,`herdr-app do` 只能发命令、不能发鼠标点击
  - 实际:
  - 结论:待执行
- [ ] **M14**　关联验收:T25 / T26(右键菜单与弹层)
  - 步骤:右键项目行 → 看菜单项;右键会话行 → 看菜单项;点「移除项目…」「删除会话…」看二次确认;`Changes` 里点文件 → diff → 丢弃确认;分支栏 → 分支列表 / 新建分支
  - 预期:各项都能出层、文案中文、取消不动作
  - 为什么不能自动化:同 M13(mod 的右键菜单与 overlay 需真实指针事件)
  - 实际:
  - 结论:待执行
- [ ] **M15**　关联验收:T16 / D12(设置弹窗与 9 套主题)
  - 步骤:点项目区齿轮 → 设置弹窗 → 逐套点主题卡
  - 预期:9 套主题卡(5 色横条 + 名称)、选中即时生效并写 `settings.json`
  - 为什么不能自动化:弹窗内选卡是 UI 点击;主题写入后的视觉效果也只能人眼看
  - 实际:
  - 结论:待执行
- [ ] **M16**　关联验收:T13 / D10(Files 预览)
  - 步骤:Files 面板展开 `docs/` → 点一个 `.md` → 点一个图片 → 点「VS Code 打开」
  - 预期:markdown 富文本渲染、图片直接显示、VS Code 定位到文件
  - 为什么不能自动化:树节点点击 + `code` 拉起外部编辑器
  - 实际:
  - 结论:待执行
- [ ] **M17**　关联验收:D2(主题选择器与终端配色)
  - 步骤:herdr 原生 Settings(`Ctrl+,`)里切主题
  - 预期:终端与面板配色同源变化,无残留旧色
  - 为什么不能自动化:配色对比只能人眼判定
  - 实际:
  - 结论:待执行
- [ ] **M18**　关联验收:调研 §2.5(中文输入)
  - 步骤:在会话终端里用微软拼音输入「测试中文输入」并回删
  - 预期:完整上屏、无拼音残留、光标位置正确
  - 为什么不能自动化:IME 组合键需真实输入法
  - 实际:
  - 结论:待执行(旧机 0.1.18 已验,本次发行包需复核)
- [ ] **M19**　关联验收:T22 完成标准 3(快速切标签)
  - 步骤:连开 4~5 个标签,连续 `Ctrl+Tab` 快速切换,再 resize 窗口
  - 预期:无积压、TUI 不乱、无卡顿
  - 为什么不能自动化:需要人手节奏的连续交互
  - 实际:
  - 结论:待执行
- [x] **M21**　2026-12-07 新增:会话行 working 加载字符(推翻 11-22 裁决恢复)
  - 步骤:给任一会话发条消息让 agent 跑起来
  - 预期:该行 agent 图标后出现旋转 braille 字符(working 色),工作结束消失;其它行不受影响
  - 为什么不能自动化:帧动画的视觉节奏只能人眼确认
  - 实际:用户确认通过:agent 工作时该行图标后出现旋转 braille 字符
  - 结论:通过(2026-12-07 用户确认)
- [x] **M22**　2026-12-07 新增:右键菜单、删除/移除确认(确认框改「任务完成后再关层」后的回归)
  - 步骤:右键项目行 → 移除项目… → 确认(应见「已移除项目」toast 后弹层才关);同轮验删除会话确认、worktree 确认(如有)
  - 预期:动作生效 + toast 可见 + 弹层等任务完成才关(不再「点了没反应」)
  - 为什么不能自动化:确认框按钮是自绘 UI
  - 实际:用户确认通过:移除项目/删除会话确认后动作生效、toast 可见、弹层等任务完成才关
  - 结论:通过(2026-12-07 用户确认)
- [x] **M23**　2026-12-07 新增:通知分级(系统通知收窄)
  - 步骤:①做一个成功操作(如导入历史会话)②制造一个失败(如对一个非 git 项目建 worktree)③在另一窗口让 agent 完成
  - 预期:①②只弹窗口内 toast(Windows 通知中心无横幅);③error/agent 完成会进 Windows 系统通知
  - 为什么不能自动化:系统通知弹出与否要人眼看
  - 实际:用户确认通过:成功操作只有窗口内 toast;error 与 agent 提醒进 Windows 通知中心
  - 结论:通过(2026-12-07 用户确认)
- [x] **M24**　2026-12-07 新增:窗口内 toast 自然收回
  - 步骤:做任一产生 toast 的操作后不动鼠标
  - 预期:toast 停满倒计时才消失(不再闪一下就没);点击 toast 即时关闭且执行 action
  - 为什么不能自动化:倒计时时长是视觉感知
  - 实际:用户确认通过:toast 停满倒计时才消失,点击即时关
  - 结论:通过(2026-12-07 用户确认)
- [x] **M25**　2026-12-07 新增:产品图标与更新弹条
  - 步骤:①看桌面/开始菜单快捷方式与「应用和功能」里 Soloport 的图标②重启应用看右下角是否还弹「Updated to 0.1.20」
  - 预期:①显示产品 S 标(非 cmd/herdr 图标)②不弹(任务栏运行时图标仍是 herdr,N2 已接受)
  - 为什么不能自动化:图标显示与弹条出现都要人眼
  - 实际:用户确认通过:快捷方式/应用列表显示产品图标;重启不再弹「Updated to 0.1.20」
  - 结论:通过(2026-12-07 用户确认)
- [ ] **M20**　关联验收:F1 的「按 $INSTDIR 强清进程」这一步(沙箱内验不了)
  - 步骤:窗口开着 → 应用和功能里卸载 Soloport → 完成
  - 预期:安装目录**彻底消失**(含 `bin\`);记录目录仍在(**第二条:**「是否同时删除项目与会话记录」选默认「否」;真机弹窗只在**非静默**卸载时出现)
  - 为什么不能自动化:进程强清依赖调用方持有正常用户令牌;沙箱里的卸载器拿不到其它进程的 `Path`,这一步在测试环境恒为空转
  - 实际:
  - 结论:待执行

## 本次冒烟发现的缺陷 / 观察项

- **F1 卸载不停 core,`bin\` 残留**(已修,commit `dccf1d57`):卸载段现在先 `hc.exe server stop`(`HC_SESSION=soloport`)再删目录,并加一步「只杀 `$INSTDIR` 下的 herdr-app/hc 进程」兜住窗口没关的情况。**验证范围**:停 core 一步已实测(`stop-exit=0` + `{"stopped":true}`);按路径强清在沙箱内验不了——受限令牌下 `Get-Process` 的 `Path` 全为空(对照实验:同一句命令在普通 bash 里能列出路径、在 nsExec 子进程里为空),**留 M20 在真机卸载器里复验**。
- **F2 静默卸载会删掉记录目录**(缺陷,已定位并修复,commit `dccf1d57`):根因不是猜测——带日志的构建证明静默卸载落到了 `branch=remove` 分支,即 `MessageBox … /SD IDNO` 的静默默认值没按「否」生效。修法:在 MessageBox 之前显式 `IfSilent SoloportKeepData`。**验证**:app+core 都在跑时静默卸载,`%APPDATA%\soloport-cli\store.json` 保留(两次复验,一次数据 480B、一次 556B 均在)。
- **F3 agent 菜单没有「新建空终端」**(缺陷,已修,commit `12327e8b`):先前记成「popup 被裁切」是**误判**——逐行看渲染代码,菜单里根本没有这三项。「在 worktree 中新建 / 新建项目」实际落在项目行菜单与标题行「+」(`pickFolder`),可达;但**「新建空终端」(带记录、进侧栏的空 shell 会话)全产品无入口**,只能从 herdr 原厂 `+` 建,而那种终端按 D6 不进列表。修法:`openNewSession` 允许 `agent` 缺省(不传 `argv`),agent 菜单底部补一行「›_ 新建空终端」,高度按 +1 行 + 分隔线重算。**验证**:`herdr-app check` 通过、截图确认该行出现且页脚未被裁;`tab.new` 不带 `argv` 实测起干净 pwsh(功能面已验证到 herdr 层,点这一行本身留 M13~M19 同一批手点)。
- **F4 Changes 未跟踪文件计数为 `+0 −0`**(已修,commit `b2b022e5`):`git diff --numstat` 不含未跟踪文件,补一遍读文本数行(上限 20 个文件、单文件 400KB,读失败/二进制/超限保持 0)。截图复验:4 个未跟踪文件显示 `+30 / +81 / +48 / +34`,合计 `+260 −4`。
- **F5 无 Node 提示单行省略**(观察):文案被裁成「…Error: her-」,信息不完整但方向正确。
- **F6 core 重启后 `app` 残留**(观察,与 M5 兜底一致):kept pane 的 `panes()[].app` 仍是原 agent,侧栏显示该会话「运行中 · 状态未上报」,而屏幕已是干净 shell。D5 的「app 非空即该 agent」在此场景会略滞后于真实身份。
- **F7 旧 hook 残留文件常驻 Changes 面板**(观察):仓库根 `.agents/hooks.json`、`.claude/settings.json`、`.codex/hooks.json`、`.pi/extensions/soloport-state.ts` 是旧 Electron 版 hook 注入产物,未跟踪也未 ignore,Changes 面板每次都会列出。建议删除或加 `.gitignore`(需授权)。

## 为什么不能自动化(汇总)

- 鼠标/键盘交互:自绘标题栏、右键菜单、overlay 弹层、树节点点击 —— `herdr-app do` 只发命令,不能发指针事件。
- 外部程序拉起:VS Code(`code -g`)与系统通知需要真实桌面会话。
- 人眼判定:主题配色、markdown 排版、IME 上屏 —— 只能截图看,不能断言。

## 结果

- 已勾选 17 / 未勾选 8;未勾选里失败 0、未执行 8(M13~M20)。
- 失败项与遗留事项:F1~F7(见上),另 `plan.md` 末尾「挂起清单」与「挂起清单补记」未清。
- 结论:T22 的技术项全部通过;**M13~M20 需用户点一遍**才能勾完。F1/F2/F3/F4 已在本轮修掉(`dccf1d57` / `12327e8b` / `b2b022e5`),F5/F6/F7 是观察项,留给门 3 判。
