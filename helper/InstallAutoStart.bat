@echo off
rem Makes the key-card helper start by itself, hidden, every time this Windows user signs in. Run once.
setlocal
cd /d "%~dp0"
if not exist KeyCardHelper.exe (
  echo KeyCardHelper.exe is not in this folder. Run build.bat first.
  pause
  exit /b 1
)
if not exist helper-config.txt (
  echo Setup has not been done yet. Run SetupHelper.bat first.
  pause
  exit /b 1
)
set "VBS=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\OFORTT-key-helper.vbs"
> "%VBS%" echo Set sh = CreateObject("WScript.Shell")
>> "%VBS%" echo sh.CurrentDirectory = "%~dp0"
>> "%VBS%" echo sh.Run """%~dp0KeyCardHelper.exe""", 0, False
taskkill /im KeyCardHelper.exe /f >nul 2>&1
wscript "%VBS%"
echo Done. The helper is running now (hidden) and will start by itself whenever you sign in to Windows.
echo To stop it and remove the automatic start, run RemoveAutoStart.bat.
pause
