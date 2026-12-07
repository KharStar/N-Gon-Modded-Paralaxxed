@echo off
setlocal
cd /d "%~dp0"

echo ========================================
echo   Starting n-gon (Local Launcher)
echo ========================================

where node >nul 2>nul
if %errorlevel%==0 (
    if not exist "node_modules" (
        echo First-time setup: installing Node dependencies...
        call npm install
        if %errorlevel% neq 0 (
            echo [!] npm install failed. Falling back to static browser launch...
            goto :fallback
        )
    )
    echo Launching full server with multiplayer at http://localhost:3000
    start "" cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:3000"
    call npm run dev
    exit /b 0
)

:fallback
where py >nul 2>nul
if %errorlevel%==0 (
    echo Launching offline singleplayer via Python server at http://localhost:3000
    start "" cmd /c "timeout /t 1 /nobreak >nul && start http://localhost:3000"
    py -m http.server 3000
    exit /b 0
)

where python >nul 2>nul
if %errorlevel%==0 (
    echo Launching offline singleplayer via Python server at http://localhost:3000
    start "" cmd /c "timeout /t 1 /nobreak >nul && start http://localhost:3000"
    python -m http.server 3000
    exit /b 0
)

echo Opening index.html directly in your default browser (singleplayer)...
start "" "%~dp0index.html"
endlocal
