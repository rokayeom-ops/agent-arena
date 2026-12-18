@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================
echo   AGENT ARENA v3.5 (3D AI Agent Battle)
echo   http://127.0.0.1:4173
echo ============================================
node server.mjs --open
pause
