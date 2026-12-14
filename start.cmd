@echo off
title iGPU Draw
chcp 65001 >nul
cd /d "%~dp0"
if not defined HOST set "HOST=127.0.0.1"

set "PORT=8765"
for /f "delims=" %%P in ('node tools\env-port.mjs 2^>nul') do set "PORT=%%P"
if not defined PORT set "PORT=8765"

start "" "http://127.0.0.1:%PORT%"
node --use-system-ca --version >nul 2>&1
if errorlevel 1 (
  node server\index.mjs
) else (
  node --use-system-ca server\index.mjs
)
