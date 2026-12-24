@echo off
setlocal
cd /d "%~dp0"
where py >nul 2>nul
if %errorlevel%==0 (
  py server.py %*
  goto :eof
)
where python >nul 2>nul
if %errorlevel%==0 (
  python server.py %*
  goto :eof
)
echo LeakedWiki.site needs Python 3. Install it from https://www.python.org/downloads/ and run start.bat again.
pause
