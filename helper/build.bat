@echo off
rem Builds KeyCardTest.exe and KeyCardHelper.exe (both 32-bit) with the C# compiler that comes with Windows. Nothing to install.
rem Keep this file, KeyCardTest.cs and KeyCardHelper.cs in the folder that holds proRFL.dll, d12.dll, d12c.dll and AESDIT.dll.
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
if errorlevel 1 goto failed
"%CSC%" /nologo /platform:x86 /target:exe /r:System.Web.Extensions.dll /out:KeyCardHelper.exe KeyCardHelper.cs
if errorlevel 1 goto failed
echo.
echo Built KeyCardTest.exe and KeyCardHelper.exe.
echo Next: double-click SetupHelper.bat once, then StartHelper.bat.
pause
exit /b 0
:failed
echo.
echo The build failed. Take a screenshot of the messages above and send it.
pause
exit /b 1
