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
  - 步骤:点自绘标题栏的 `✕`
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

## 本次冒烟发现的缺陷 / 观察项

- **F1 卸载不停 core,`bin\` 残留**(缺陷,建议 T22 修复):卸载脚本直接 `RMDir /r "$INSTDIR"`,不先 `hc server stop`;`hc.exe`/`herdr-core.exe` 仍在运行时被占,实测残留 `bin\hc.exe`、`bin\conpty\`,必须手动 `hc server stop` + 结束进程后才能删净。
- **F2 记录目录曾被删,单次复验不复现**(待确认):连续多次跑卸载后 `%APPDATA%\soloport-cli` 整个消失;随后干净单次静默卸载两次均保留数据。序列见 plan.md T22 块,门 3 据此复看 `.nsi` 的 `MessageBox … /SD IDNO` 分支。
- **F3 agent 菜单 popup 被高度裁切**(缺陷,与交接文档「已知未解决 2」同根):popup 高度按 `9*30+70` 写死,「新建空终端 / 在 worktree 中新建… / 新建项目…」落在可视区外。
- **F4 Changes 未跟踪文件计数为 `+0 −0`**(缺陷,轻微):4 个 `A` 状态文件应为 `+N −0`。
- **F5 无 Node 提示单行省略**(观察):文案被裁成「…Error: her-」,信息不完整但方向正确。
- **F6 core 重启后 `app` 残留**(观察,与 M5 兜底一致):kept pane 的 `panes()[].app` 仍是原 agent,侧栏显示该会话「运行中 · 状态未上报」,而屏幕已是干净 shell。D5 的「app 非空即该 agent」在此场景会略滞后于真实身份。
- **F7 旧 hook 残留文件常驻 Changes 面板**(观察):仓库根 `.agents/hooks.json`、`.claude/settings.json`、`.codex/hooks.json`、`.pi/extensions/soloport-state.ts` 是旧 Electron 版 hook 注入产物,未跟踪也未 ignore,Changes 面板每次都会列出。建议删除或加 `.gitignore`(需授权)。

## 为什么不能自动化(汇总)

- 鼠标/键盘交互:自绘标题栏、右键菜单、overlay 弹层、树节点点击 —— `herdr-app do` 只发命令,不能发指针事件。
- 外部程序拉起:VS Code(`code -g`)与系统通知需要真实桌面会话。
- 人眼判定:主题配色、markdown 排版、IME 上屏 —— 只能截图看,不能断言。

## 结果

- 已勾选 12 / 未勾选 7;未勾选里失败 0、未执行 7。
- 失败项与遗留事项:F1~F7(见上),另 `plan.md` 末尾「挂起清单」与「挂起清单补记」未清。
- 结论:T22 的技术项全部通过,**M13~M19 需用户点一遍**才能勾完;F1 建议作为 T22 的子修复(卸载前停 core)。
