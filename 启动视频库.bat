@echo off
setlocal
title ������Ƶ��
cd /d "%~dp0"
set PORT=8321
if not exist "server\node_modules\" goto NOINSTALL
echo ������Ƶ������У�http://localhost:%PORT%
echo ���������Ƿ����壬�ر�����ֹͣ����
start "" "http://localhost:%PORT%"
cd /d "%~dp0server"
node index.js
echo.
echo ������ֹͣ��������쳣�˳������ͼ���������ݷ�����
pause
exit /b 0

:NOINSTALL
echo ��⵽��δ��װ����������˫�����״ΰ�װ.bat����ɰ�װ��
pause
exit /b 1
