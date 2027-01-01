@echo off
rem Starts Narad on Windows. See qa.js.
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install Node.js 20 or newer from https://nodejs.org, then run qa again.
  pause
  exit /b 1
)
node "%~dp0qa.js" %*
