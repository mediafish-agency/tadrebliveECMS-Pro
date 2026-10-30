@echo off
rem The Windows spike only: stands in for SSL.com's CodeSignTool, to prove the wiring around it. No eSigner call, no real certificate.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stub.ps1" %*
exit /b %ERRORLEVEL%
