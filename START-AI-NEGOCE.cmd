@echo off
title AI-NEGOCE
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 22 or newer is required: https://nodejs.org & pause & exit /b 1)
node scripts\launch.mjs %*
if errorlevel 1 pause
