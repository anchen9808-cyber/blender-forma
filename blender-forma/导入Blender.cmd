@echo off
setlocal DisableDelayedExpansion
set "APP=%BLENDER_BIN%"
if defined APP if exist "%APP%\blender.exe" set "APP=%APP%\blender.exe"
if defined APP if not exist "%APP%" set "APP="
if not defined APP for %%B in (blender.exe) do set "APP=%%~$PATH:B"
if not defined APP for /d %%V in ("%ProgramFiles%\Blender Foundation\Blender *") do if exist "%%~fV\blender.exe" set "APP=%%~fV\blender.exe"
if not defined APP for %%D in (C D E F G H I J K) do for /d %%V in ("%%D:\Program Files\Blender Foundation\Blender *") do if exist "%%~fV\blender.exe" set "APP=%%~fV\blender.exe"
if not defined APP set /p "APP=Drag blender.exe here and press Enter: "
if not defined APP exit /b 1
set "APP=%APP:"=%"
if not exist "%APP%" goto failed
"%APP%" -b --factory-startup --disable-autoexec --python-exit-code 1 -P "%~dp0scripts\open_project.py" -- %*
if errorlevel 1 goto failed
exit /b 0
:failed
echo.
echo Could not open the model. Check Blender and file locations, or export GLB and open index.html.
if not defined FORMA_QUIET pause
exit /b 1
