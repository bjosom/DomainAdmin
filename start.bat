@echo off
echo ============================================
echo   DomainAdmin - Starter servere
echo ============================================

:: Start backend
echo [1/2] Starter Python backend (port 8000)...
start "DomainAdmin Backend" cmd /k "cd /d %~dp0backend && pip install -r requirements.txt -q && python main.py"

:: Vent litt
timeout /t 3 /nobreak >nul

:: Start frontend
echo [2/2] Starter Vite frontend (port 5173)...
start "DomainAdmin Frontend" cmd /k "cd /d %~dp0frontend && npm run dev"

echo.
echo Serverne starter nå...
echo Backend: http://localhost:8000
echo Frontend: http://localhost:5173
echo API-docs: http://localhost:8000/docs
echo.
timeout /t 3 /nobreak >nul
start http://localhost:5173
