@echo off
setlocal
set "HERE=%~dp0"
set "ELECTRON=%HERE%node_modules\electron\dist\electron.exe"
if not exist "%ELECTRON%" (
  echo Electron binary missing: %ELECTRON%
  exit /b 1
)
start "" "%ELECTRON%" "%HERE%." %*
