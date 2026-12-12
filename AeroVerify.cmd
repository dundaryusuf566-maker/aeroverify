@echo off
rem AeroVerify - double-click: installs what is missing, starts the app and opens the browser.
rem AeroVerify - cift tiklayin: eksikleri kurar, uygulamayi baslatir ve tarayiciyi acar.
setlocal
cd /d "%~dp0"
title AeroVerify

where node >nul 2>nul
if not errorlevel 1 goto :run

echo.
echo  Node.js not found. AeroVerify needs Node.js 20.6 or newer.
echo  Node.js bulunamadi. AeroVerify icin Node.js 20.6 veya ustu gerekiyor.
where winget >nul 2>nul
if errorlevel 1 goto :manual
choice /c YENH /m " Install Node.js now with winget? / Node.js simdi winget ile kurulsun mu? (Y/E = yes/evet, N/H = no/hayir)"
if errorlevel 3 goto :manual
winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
set "PATH=%ProgramFiles%\nodejs;%PATH%"
where node >nul 2>nul
if errorlevel 1 goto :manual

:run
node "%~dp0scripts\aeroverify.mjs" start %*
if errorlevel 1 (
  echo.
  echo  AeroVerify stopped with an error. Read the message above.
  echo  AeroVerify bir hata ile kapandi. Yukaridaki mesaji okuyun.
  pause
)
exit /b %errorlevel%

:manual
echo.
echo  Install Node.js LTS from https://nodejs.org, then run this file again.
echo  Node.js LTS surumunu https://nodejs.org adresinden kurun, sonra bu dosyayi tekrar calistirin.
pause
exit /b 1
