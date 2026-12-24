@echo off
title Server toko
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js belum terpasang. Pasang versi LTS dari https://nodejs.org lalu coba lagi.
) else (
  node server\mulai.js
)
pause
