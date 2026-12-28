@echo off
setlocal
title 本地视频库 - 首次安装
cd /d "%~dp0"
echo ==========================================
echo   本地视频库 - 首次安装（约需 1~3 分钟）
echo ==========================================
echo.
where node >nul 2>nul
if errorlevel 1 goto NONODE
if not exist "server\" goto NOSERVER
cd /d "%~dp0server"
echo [1/2] 配置国内镜像加速...
set npm_config_registry=https://registry.npmmirror.com
set FFMPEG_BINARIES_URL=https://registry.npmmirror.com/-/binary/ffmpeg-static
set FFPROBE_BINARIES_URL=https://registry.npmmirror.com/-/binary/ffprobe-static
set npm_config_better_sqlite3_binary_host=https://registry.npmmirror.com/-/binary/better-sqlite3
echo [2/2] 正在安装依赖，请勿关闭窗口...
call npm install --no-audit --no-fund
if errorlevel 1 goto FAIL
if not exist "..\web\dist\index.html" goto NODIST
echo.
echo ==========================================
echo   安装完成！以后双击「启动视频库.bat」即可
echo ==========================================
pause
exit /b 0

:NONODE
echo [错误] 未检测到 Node.js。
echo 请先到 https://nodejs.org 下载 LTS 版安装（一路下一步），
echo 装完后重新双击本文件。
pause
exit /b 1

:NOSERVER
echo [错误] 找不到 server 文件夹。
echo 请确认你是先【解压整个压缩包到硬盘】，再双击本文件，
echo 不要在压缩软件里直接双击运行。
pause
exit /b 1

:NODIST
echo.
echo [错误] 找不到前端构建产物 web\dist\index.html。
echo 请确认仓库文件完整（git clone 或重新下载完整压缩包）。
pause
exit /b 1

:FAIL
echo.
echo [错误] 依赖安装失败，多为网络原因。
echo 方法一：重新双击本文件再试一次。
echo 方法二（手动）：进入 server 文件夹，在地址栏输入 cmd 回车，
echo         在黑窗口中执行：npm install --registry=https://registry.npmmirror.com
pause
exit /b 1
