@echo off
rem Double-click to start the agent dashboard and open it in your browser.
rem Close this window (or press Ctrl+C) to stop it.
rem Options are passed on, e.g.  run_dashboard.bat -Demo   or   run_dashboard.bat -Port 8080
title Agent dashboard
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run_dashboard.ps1" %*
if errorlevel 1 (
    echo.
    echo The dashboard did not start, or it stopped with an error. See the message above.
    pause
)
