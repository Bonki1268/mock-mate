@echo off
set "SCRIPT=%~dp0create-admin.ps1"
powershell.exe -NoProfile -Command "Start-Process powershell.exe -Verb RunAs -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -File ' + [char]34 + $env:SCRIPT + [char]34)"
