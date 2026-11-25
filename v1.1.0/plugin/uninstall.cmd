@echo off
rem Keep this launcher ASCII-only for Windows code-page compatibility.
rem Delegate file changes to the adjacent PowerShell script.
title Typora Rich Comments Uninstaller
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0uninstall.ps1"
set "TRC_EXIT=%ERRORLEVEL%"
echo.
if not "%TRC_EXIT%"=="0" echo Uninstallation failed. See the message above.
if "%TRC_EXIT%"=="0" echo Uninstallation completed.
pause
exit /b %TRC_EXIT%
