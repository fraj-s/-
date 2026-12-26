@echo off
chcp 65001 >nul
title بوابة واتساب - نظام الزهرة
cd /d "%~dp0"

if not exist node_modules (
  echo [1/2] جاري تثبيت المكتبات لأول مرة...
  call npm install
  if errorlevel 1 (
    echo حدث خطأ أثناء التثبيت. تأكد من تثبيت Node.js والإنترنت.
    pause
    exit /b 1
  )
)

echo [2/2] جاري تشغيل بوابة واتساب على المنفذ 3000...
echo افتح المتصفح على: http://localhost:3000
node server.js
pause
