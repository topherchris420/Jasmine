@echo off
rem Double-click to start Jasmine on Windows. scripts\start.ps1 says what it does.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start.ps1" %*
if errorlevel 1 if not defined CI pause
