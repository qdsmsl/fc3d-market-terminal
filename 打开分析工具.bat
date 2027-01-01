@echo off
cd /d "%~dp0"

set "PS1=C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe"
if not exist "%PS1%" set "PS1=powershell.exe"

start "" /min "%PS1%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\open_tool.ps1"
