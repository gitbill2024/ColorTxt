@echo off
setlocal
chcp 65001 >nul
title ColorTxt - Local Package
pushd "%~dp0"
if errorlevel 1 exit /b 1

set /p "REQUIRED_NODE_VERSION="<".node-version"
if defined NVM_HOME if exist "%NVM_HOME%\v%REQUIRED_NODE_VERSION%\node.exe" set "PATH=%NVM_HOME%\v%REQUIRED_NODE_VERSION%;%PATH%"
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Node.js %REQUIRED_NODE_VERSION% is required. Install it and run this script again.
  set "PACKAGE_EXIT=1"
  goto finish
)

node "scripts\package-local.mjs" %*
set "PACKAGE_EXIT=%errorlevel%"
if /i "%~1"=="--check" goto finish
if "%PACKAGE_EXIT%"=="0" start "" "%~dp0release"

:finish
popd
if /i not "%~1"=="--check" pause
exit /b %PACKAGE_EXIT%
