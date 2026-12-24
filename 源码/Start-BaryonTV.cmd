@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
title BaryonTV - Local web service
set "PYTHONUTF8=1"
if exist "runtime\win-x64\python\python.exe" (
    "runtime\win-x64\python\python.exe" -X utf8 -B canvas.py start --open
) else (
    where py.exe >nul 2>nul
    if errorlevel 1 (
        python.exe -X utf8 -B canvas.py start --open
    ) else (
        py.exe -3 -X utf8 -B canvas.py start --open
    )
)
if errorlevel 1 (
    echo BaryonTV could not start. Check the message above.
    echo Use the complete Windows web ZIP or install Python 3 and Node.js 24.
    pause
    popd
    exit /b 1
)
popd
