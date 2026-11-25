@echo off
title Typora Rich Comments Installer
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
set "TRC_EXIT=%ERRORLEVEL%"
echo.
if not "%TRC_EXIT%"=="0" echo Installation failed. See the message above.
if "%TRC_EXIT%"=="0" echo Installation completed. Restart Typora to use the plugin.
pause
exit /b %TRC_EXIT%
