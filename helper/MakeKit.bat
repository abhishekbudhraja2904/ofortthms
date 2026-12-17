@echo off
rem Run this on a PC where KeyCardHelper.exe is built (build.bat done) and the four lock DLLs are in this folder.
rem It makes ofortt-key-helper.zip, the one file hotels download from the HMS. It never includes helper-config.txt (that holds one hotel's pairing code).
setlocal enabledelayedexpansion
cd /d "%~dp0"
set FILES=Install.bat InstallAutoStart.bat RemoveAutoStart.bat READ-ME-FIRST.txt KeyCardHelper.exe proRFL.dll d12.dll d12c.dll AESDIT.dll
for %%F in (%FILES%) do (
  if not exist "%%F" (
    echo Missing %%F in this folder.
    pause
    exit /b 1
  )
)
rem Old lock-maker runtime files some PCs need. Added when they are in this folder.
for %%F in (MFC42D.DLL MSVCRTD.DLL IC32.dll CTL3D32.DLL) do (
  if exist "%%F" (
    set FILES=!FILES! %%F
    echo Adding %%F
  )
)
if exist ofortt-key-helper.zip del ofortt-key-helper.zip
powershell -NoProfile -Command "Compress-Archive -Path !FILES: =,! -DestinationPath ofortt-key-helper.zip"
if errorlevel 1 (
  echo Could not make the zip.
  pause
  exit /b 1
)
echo.
echo Made ofortt-key-helper.zip. Send it to be added to the HMS.
pause
