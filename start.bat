@echo off
title Hushline private chat
cd /d "%~dp0"
if exist "invite-link.txt" del /q "invite-link.txt"
start "Hushline server" /b node server.js
for /l %%I in (1,1,10) do (
  if exist "invite-link.txt" goto link_ready
  timeout /t 1 /nobreak >nul
)
echo Could not create the private invite link. Check that Node.js is installed.
pause
exit /b 1
:link_ready
set "HUSHLINE_LINK="
for /f "usebackq delims=" %%L in ("invite-link.txt") do set "HUSHLINE_LINK=%%L"
start "" "%HUSHLINE_LINK%"
echo Hushline is running at http://localhost:4173
echo Keep this window open while using the chat.
pause

