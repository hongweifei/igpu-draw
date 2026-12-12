@echo off
title iGPU Draw
cd /d "%~dp0"
start "" http://127.0.0.1:8765
node --use-system-ca --version >nul 2>&1
if errorlevel 1 (
  node server\index.mjs
) else (
  node --use-system-ca server\index.mjs
)
