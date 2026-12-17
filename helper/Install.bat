@echo off
rem One double-click: setup (once), then make the helper start by itself, hidden, every time this Windows user signs in.
setlocal
cd /d "%~dp0"
echo %~dp0 | find /i "\Temp\" >nul
if not errorlevel 1 (
  echo This looks like it is still inside the zip file. Right-click the zip, choose Extract All, then run Install.bat from the new folder.
  pause
  exit /b 1
)
echo OFORTT key-card helper: install
rem Files from a downloaded zip are marked as blocked by Windows. Unblock them so the lock DLLs can load.
powershell -NoProfile -Command "Get-ChildItem -LiteralPath . | Unblock-File" >nul 2>&1
echo.
for %%F in (KeyCardHelper.exe proRFL.dll d12.dll d12c.dll AESDIT.dll MFC42D.DLL MSVCRTD.DLL InstallAutoStart.bat) do (
  if not exist "%%F" (
    echo Missing %%F in this folder. Extract the whole zip and run Install.bat from the extracted folder.
    pause
    exit /b 1
  )
)
if exist helper-config.txt (
  echo Setup was already done on this PC. Skipping it.
) else (
  echo Step 1 of 2: one-time setup. Plug in the encoder first.
  KeyCardHelper.exe setup
  if errorlevel 1 (
    echo.
    echo Setup did not finish. Read the message above, fix it, then run Install.bat again.
    pause
    exit /b 1
  )
)
echo.
echo Step 2 of 2: starting the helper in the background and making it start by itself.
call InstallAutoStart.bat
