@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
title BaryonTV - Local service
"runtime\win-x64\python\python.exe" -X utf8 -B windows_desktop.py
if errorlevel 1 (
    echo Could not open BaryonTV. Extract the entire Windows zip and try again.
    pause
    popd
    exit /b 1
)
popd
