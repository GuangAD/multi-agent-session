@echo off
set HERDR_APP_HOME=%~dp0home
set HC_SESSION=soloport
rem cmd 无法设真正的空环境变量(set VAR= 是删除变量,读不到会回落内置发布地址,
rem 自更新随之复活)。无主机 URL 让更新检查失败,与调研 §2.8 实测同一形态。
set HERDR_RELEASES_URL=/
set PATH=%~dp0bin;%PATH%
start "" "%~dp0bin\herdr-app.exe"
