@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Знание в коробке / Қораптағы білім / Knowledge in a Box
echo.
echo  ==========================================================
echo    ЗНАНИЕ В КОРОБКЕ  /  ҚОРАПТАҒЫ БІЛІМ  /  KNOWLEDGE IN A BOX
echo    Установка и запуск в один клик
echo  ==========================================================
echo.
set "PY="
where py >nul 2>nul && (py -3 -c "import sys; sys.exit(0 if sys.version_info>=(3,10) else 1)" >nul 2>nul && set "PY=py -3")
if not defined PY (where python >nul 2>nul && (python -c "import sys; sys.exit(0 if sys.version_info>=(3,10) else 1)" >nul 2>nul && set "PY=python"))
if defined PY goto run

echo  Python не найден.  /  Python табылмады.  /  Python is not installed.
where winget >nul 2>nul
if errorlevel 1 goto manual
echo.
choice /c YN /n /m " Установить Python автоматически? Нужен интернет. / Орнату керек пе? / Install now? [Y/N] "
if errorlevel 2 goto manual
winget install -e --id Python.Python.3.12 --scope user --accept-package-agreements --accept-source-agreements
echo.
echo  Python установлен. Запустите этот файл ещё раз.
echo  Python орнатылды. Осы файлды қайта іске қосыңыз.
echo  Python is installed. Run this file again.
pause
exit /b 0

:manual
echo  Скачайте Python 3.10+ с https://www.python.org/downloads/ (галочка «Add Python to PATH»).
echo  Python 3.10+ нұсқасын https://www.python.org/downloads/ сайтынан жүктеңіз.
echo  Download Python 3.10+ from https://www.python.org/downloads/ ("Add Python to PATH").
pause
exit /b 1

:run
%PY% scripts\launcher.py %*
echo.
pause
