@echo off
rem Builds KeyCardTest.exe (32-bit) with the C# compiler that comes with Windows. Nothing to install.
rem Put this file and KeyCardTest.cs in the folder that holds proRFL.dll, d12.dll, d12c.dll and AESDIT.dll, then double-click it.
setlocal
cd /d "%~dp0"
set CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe
if not exist "%CSC%" (
  echo Could not find the Windows C# compiler at %CSC%
  pause
  exit /b 1
)
for %%F in (proRFL.dll d12.dll d12c.dll AESDIT.dll) do (
  if not exist "%%F" (
    echo Missing %%F in this folder. Copy it here from the lock maker's kit, then run this again.
    pause
    exit /b 1
  )
)
"%CSC%" /nologo /platform:x86 /target:exe /out:KeyCardTest.exe KeyCardTest.cs
if errorlevel 1 (
  echo.
  echo The build failed. Take a screenshot of the messages above and send it.
  pause
  exit /b 1
)
echo.
echo Built KeyCardTest.exe. Opening it now.
KeyCardTest.exe
pause
