@echo off
rem AeroVerify - cift tiklayin: eksikleri kurar, uygulamayi baslatir ve tarayiciyi acar.
setlocal
cd /d "%~dp0"
title AeroVerify

where node >nul 2>nul
if not errorlevel 1 goto :run

echo.
echo  Node.js bulunamadi. AeroVerify icin Node.js 20.6 veya ustu gerekiyor.
where winget >nul 2>nul
if errorlevel 1 goto :manual
choice /c EH /m " Node.js simdi winget ile kurulsun mu (E=evet, H=hayir)"
if errorlevel 2 goto :manual
winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
set "PATH=%ProgramFiles%\nodejs;%PATH%"
where node >nul 2>nul
if errorlevel 1 goto :manual

:run
node "%~dp0scripts\aeroverify.mjs" start %*
if errorlevel 1 (
  echo.
  echo  AeroVerify bir hata ile kapandi. Yukaridaki mesaji okuyun.
  pause
)
exit /b %errorlevel%

:manual
echo.
echo  Node.js LTS surumunu https://nodejs.org adresinden kurun, sonra bu dosyayi tekrar calistirin.
pause
exit /b 1
