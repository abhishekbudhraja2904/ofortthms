@echo off
rem Stops the key-card helper and removes its automatic start.
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\OFORTT-key-helper.vbs" >nul 2>&1
taskkill /im KeyCardHelper.exe /f >nul 2>&1
echo The helper has been stopped and will no longer start by itself.
pause
