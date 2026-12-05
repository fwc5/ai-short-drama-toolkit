@echo off
chcp 65001 >nul
title 分镜拼板 - 本地连接器
cd /d "%~dp0connector"
set PORT=%1
if "%PORT%"=="" set PORT=8787

set PY=
where py >nul 2>nul && set PY=py -3
if "%PY%"=="" where python >nul 2>nul && set PY=python
if "%PY%"=="" (
  echo.
  echo  没找到 Python。连接器需要 Python 3.8 以上（免费）：
  echo    1. 打开 https://www.python.org/downloads/ 下载安装，安装时勾选 "Add python.exe to PATH"
  echo    2. 或在命令行运行：winget install Python.Python.3.12
  echo  装好后重新双击本文件。
  echo.
  pause
  exit /b 1
)

echo 正在启动连接器（端口 %PORT%）…… 启动后会自动打开分镜拼板窗口。
%PY% sb_bridge.py serve --port %PORT% --open
echo.
echo 连接器已停止。
pause
