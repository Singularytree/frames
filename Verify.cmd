@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0" || (echo Extract the complete repository first. & pause & exit /b 1)
py -3 -I -B -X utf8 -c "import sys;sys.exit(sys.version_info[:2] < (3,10))" >nul 2>nul
if errorlevel 1 goto python
py -3 -I -B -X utf8 verify.py
goto check
:python
python -I -B -X utf8 -c "import sys;sys.exit(sys.version_info[:2] < (3,10))" >nul 2>nul
if errorlevel 1 goto fail
python -I -B -X utf8 verify.py
:check
if errorlevel 1 goto fail
echo See VERIFY.md for full research checks.
:done
popd
pause
exit /b 0
:fail
echo Verification stopped. See VERIFY.md for requirements and troubleshooting.
popd
pause
exit /b 1
