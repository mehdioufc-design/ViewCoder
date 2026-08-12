@echo off
setlocal
title ViewCoder Anonymous Analytics
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22.5 or newer is required.
  echo Download it from https://nodejs.org/
  pause
  exit /b 1
)

node -e "require('node:sqlite')" >nul 2>nul
if errorlevel 1 (
  echo Your Node.js version is too old for the analytics database.
  echo Install Node.js 22.5 or newer from https://nodejs.org/
  pause
  exit /b 1
)

node "%~dp0analytics-server\server.js"
if errorlevel 1 (
  echo.
  echo ViewCoder Analytics stopped because of an error.
  pause
)
