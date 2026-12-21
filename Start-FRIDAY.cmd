@echo off
setlocal
cd /d "%~dp0"
title FRIDAY - Desktop Assistant
set "FRIDAY_CHECK_ONLY="
if /I "%~1"=="--check" set "FRIDAY_CHECK_ONLY=1"
if not exist "friday.py" (
    echo Extract the complete FRIDAY folder first, then run Start-FRIDAY.cmd.
    pause
    exit /b 1
)
where py >nul 2>&1
if not errorlevel 1 (
    py -3 -I -c "import sys;sys.exit(int(sys.version_info < (3,11)))" >nul 2>&1
    if not errorlevel 1 (
        py -3 -I -c "import sys,os,runpy;sys.path.insert(0,os.getcwd());runpy.run_path('friday.py',run_name='__main__')"
        if errorlevel 1 pause
        exit /b
    )
)
python -I -c "import sys;sys.exit(int(sys.version_info < (3,11)))" >nul 2>&1
if errorlevel 1 (
    echo FRIDAY needs Python 3.11 or newer. Install Python from https://www.python.org/downloads/ and try again.
    pause
    exit /b 1
)
python -I -c "import sys,os,runpy;sys.path.insert(0,os.getcwd());runpy.run_path('friday.py',run_name='__main__')"
if errorlevel 1 pause
