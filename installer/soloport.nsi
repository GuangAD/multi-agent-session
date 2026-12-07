; Soloport 安装器(T21 分发)
; 契约:docs/plans/2026-12-03-herdr-migration/tasks/T21.md「开发步骤 7」;
; spec「技术选型与约束 / 安装器」;brief 第 5 节第 85~88 条。
;
; 版本与路径的注入方式:由 scripts/make-installer.mjs 用 makensis 的 -D 传入
;   VERSION   根 package.json 的 version(如 0.1.0)
;   VI_VERSION 四段式版本(如 0.1.0.0),NSIS 的 VIProductVersion 只收四段
;   APP_ROOT  待打包的 dist/Soloport 绝对路径
;   OUT_FILE  产物 Setup.exe 的绝对路径
; 所以本脚本不能脱离 make-installer.mjs 单独编译。

Unicode true

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "StrFunc.nsh"
${StrRep}

!ifndef VERSION
  !error "VERSION 未定义:请经 scripts/make-installer.mjs 编译"
!endif
!ifndef VI_VERSION
  !error "VI_VERSION 未定义:请经 scripts/make-installer.mjs 编译"
!endif
!ifndef APP_ROOT
  !error "APP_ROOT 未定义:请经 scripts/make-installer.mjs 编译"
!endif
!ifndef OUT_FILE
  !error "OUT_FILE 未定义:请经 scripts/make-installer.mjs 编译"
!endif
; 安装段要改写 settings.json 的 core:DEV_CORE 是组装机上的绝对路径(JSON 双反斜杠形态),
; 安装目录的值由 $INSTDIR 在安装时现算并同样转义(见下面的 StrRep)。
!ifndef DEV_CORE
  !error "DEV_CORE 未定义:请经 scripts/make-installer.mjs 编译"
!endif

Name "Soloport"
OutFile "${OUT_FILE}"
; 装进当前用户目录,不写 RequestExecutionLevel admin:双击不弹 UAC(brief 第 5 节第 86 条)。
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\Soloport"
InstallDirRegKey HKCU "Software\Soloport" "InstallDir"
ShowInstDetails show
ShowUninstDetails show

VIProductVersion "${VI_VERSION}"
VIAddVersionKey "ProductName" "Soloport"
VIAddVersionKey "FileDescription" "Soloport 安装程序"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"

!define MUI_ABORTWARNING
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Soloport"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"

Section "Soloport" SecMain
  ; 快捷方式与卸载登记都落在当前用户下,不碰机器级设置。
  SetShellVarContext current
  ; 覆盖安装前先停旧版进程(T22 实测):窗口可以没开,但 core 按 ADR-0002 会一直在跑,
  ; File /r 覆盖 bin\hc.exe 时报「不能打开要写入的文件」。新装机时 hc.exe 不存在,两步都是空操作。
  nsExec::ExecToLog 'cmd /c set HC_SESSION=soloport&& $\"$INSTDIR\bin\hc.exe$\" server stop'
  Sleep 1200
  nsExec::ExecToLog 'powershell -NoProfile -Command "Get-Process herdr-app,hc -ErrorAction SilentlyContinue | Where-Object Path -Like \$\"$INSTDIR*\$\" | Stop-Process -Force -ErrorAction SilentlyContinue"'
  Sleep 800
  ; $LOCALAPPDATA\Programs\Soloport 在免管理员权限下可写,不需要提权。
  SetOutPath "$INSTDIR"
  File /r "${APP_ROOT}\*"

  ; 安装 = 搬家:dist/Soloport/home/settings.json 的 core 是组装时的绝对路径
  ; (组装目录 ≠ 安装目录),装完必须指向 $INSTDIR\bin\hc.exe,否则 herdr-app
  ; 会跑去开发目录找 hc.exe。这里逐行重写该文件;core 值在 JSON 里是双反斜杠形态,
  ; DEV_CORE / INSTALL_CORE 由 make-installer.mjs 预先用 JSON.stringify 转义好。
  ; settings.json 是纯 ASCII,FileRead/FileWrite 不涉及编码转换。
  ; $INSTDIR 是运行时值(单反斜杠),写进 JSON 前必须转成双反斜杠,否则 herdr 会以
  ; 「settings.json was not applied: invalid escape」整份拒收(T22 实测)。
  ${StrRep} $5 "$INSTDIR" "\" "\\"
  StrCpy $6 "$5\\bin\\hc.exe"

  StrCpy $3 0
  ClearErrors
  FileOpen $0 "$INSTDIR\home\settings.json" r
  ${If} ${Errors}
    MessageBox MB_ICONSTOP "分发产物不完整:缺 home\settings.json"
    Abort
  ${EndIf}
  FileOpen $1 "$INSTDIR\home\settings.json.new" w
  ${If} ${Errors}
    FileClose $0
    MessageBox MB_ICONSTOP "无法写入 $INSTDIR\home\settings.json"
    Abort
  ${EndIf}
  ${Do}
    ClearErrors
    FileRead $0 $2
    ${If} ${Errors}
      ${Break}
    ${EndIf}
    ; 行尾归写入端管,先剥掉再统一补 $\r$\n,FileRead 是否带回行尾都不影响结果。
    ${StrRep} $2 "$2" "$\r$\n" ""
    ${StrRep} $2 "$2" "$\n" ""
    StrCpy $4 "$2"
    ${StrRep} $2 "$2" "${DEV_CORE}" "$6"
    ${If} $2 != $4
      IntOp $3 $3 + 1
    ${EndIf}
    FileWrite $1 "$2$\r$\n"
  ${Loop}
  FileClose $0
  FileClose $1
  ${If} $3 == 0
    Delete "$INSTDIR\home\settings.json.new"
    ; 上面 make-installer 已断言 core 与本产物目录一致,走到这里说明 dist 被手工改过;此处只报错不清理,避免误删既有安装。
    MessageBox MB_ICONSTOP "settings.json 里没有预期的 core 路径,安装中止。请重跑 pnpm dist 再打包。"
    Abort
  ${EndIf}
  Delete "$INSTDIR\home\settings.json"
  Rename "$INSTDIR\home\settings.json.new" "$INSTDIR\home\settings.json"

  WriteRegStr HKCU "Software\Soloport" "InstallDir" "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  ; 快捷方式指向 Soloport.cmd:由它注入 HERDR_APP_HOME / HC_SESSION / HERDR_RELEASES_URL 与 PATH。
  CreateShortCut "$SMPROGRAMS\Soloport.lnk" "$INSTDIR\Soloport.cmd" "" "$INSTDIR\icon.ico"
  CreateShortCut "$DESKTOP\Soloport.lnk" "$INSTDIR\Soloport.cmd" "" "$INSTDIR\icon.ico"

  ; 「应用和功能」的卸载项(用户级,不写任何环境变量)。
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "Soloport"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "Soloport"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current

  ; 卸载前先把自己的进程停干净(T22 F1):herdr-core 的设计是「窗口关了终端还在」,用户点卸载时
  ; bin\hc.exe 的 connect / serve / hold 三件套通常还活着,RMDir /r 会被它们占住,残留 bin\。
  ; 两步:先让我们的 session 优雅停(终端不留孤儿),再按 $INSTDIR 路径强清 —— 不能按进程名一刀切,
  ; 用户自己装的 Herdr 也叫 herdr-app.exe / hc.exe。
  nsExec::ExecToStack 'cmd /c set HC_SESSION=soloport&& $\"$INSTDIR\bin\hc.exe$\" server stop'
  Pop $0
  Pop $1
  Sleep 1200
  ; 强清:只杀 $INSTDIR 下的进程 —— 用户自己装的 Herdr 也叫 herdr-app.exe / hc.exe,绝不能按进程名一刀切。
  ; 内层引号必须是 \"(PowerShell -Command 的参数解析),NSIS 里写成 \$\"。
  nsExec::ExecToStack 'powershell -NoProfile -Command "Get-Process herdr-app,hc -ErrorAction SilentlyContinue | Where-Object Path -Like \$\"$INSTDIR*\$\" | Stop-Process -Force -ErrorAction SilentlyContinue"'
  Pop $0
  Pop $1
  Sleep 800

  ; 先问数据,再删程序:默认「否」只删安装目录,保留 %APPDATA%\soloport-cli(brief 第 5 节第 87 条;J-017:与旧 Electron 版目录隔离)。
  ; 静默卸载不依赖 MessageBox 的 /SD 语义(T22 F2:实测静默时落到了「删除数据」分支),显式 IfSilent 先跳「保留」。
  IfSilent SoloportKeepData
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 \
    "是否同时删除项目与会话记录($APPDATA\soloport-cli)?$\r$\n$\r$\n选「否」将保留记录,下次安装还能看到原有项目。agent 对话与磁盘文件不受影响。" \
    IDYES SoloportRemoveData IDNO SoloportKeepData

  SoloportRemoveData:
    RMDir /r "$APPDATA\soloport-cli"
    Goto SoloportRemoveFiles

  SoloportKeepData:
    Goto SoloportRemoveFiles

  SoloportRemoveFiles:
    Delete "$DESKTOP\Soloport.lnk"
    Delete "$SMPROGRAMS\Soloport.lnk"
    DeleteRegKey HKCU "${UNINSTALL_KEY}"
    DeleteRegKey HKCU "Software\Soloport"
    Delete "$INSTDIR\Uninstall.exe"
    RMDir /r "$INSTDIR"
    ; 还有进程活着时 RMDir 会静默留下锁住的文件(沙箱外由上面那步强清兜住,这里只提示结果)。
    IfFileExists "$INSTDIR\bin\*.*" 0 +2
    MessageBox MB_ICONINFORMATION "安装目录里还有文件($INSTDIR)没删掉,重启后手动删一下即可。项目与会话记录不受影响。"
SectionEnd

Function .onInit
  SetShellVarContext current
FunctionEnd

Function un.onInit
  SetShellVarContext current
FunctionEnd
