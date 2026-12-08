# Builds dist\SkyrimRunnerHelper.exe (one windowless file) and proves it with --selftest.
# Works from any current directory. Never runs the exe without --selftest.
$ErrorActionPreference = 'Stop'
$helper = $PSScriptRoot
$py     = Join-Path $helper '.venv\Scripts\python.exe'
$dist   = Join-Path $helper 'dist'
$work   = Join-Path $helper 'build'
$exe    = Join-Path $dist 'SkyrimRunnerHelper.exe'

& $py -I -m PyInstaller --noconfirm --clean --onefile --noconsole `
    --name SkyrimRunnerHelper `
    --paths $helper `
    --distpath $dist --workpath $work --specpath $work `
    --collect-submodules bleak.backends.winrt `
    --collect-submodules winrt `
    --exclude-module tkinter `
    (Join-Path $helper 'srhelper\__main__.py')
if ($LASTEXITCODE -ne 0) { throw "PyInstaller failed ($LASTEXITCODE)" }
if (-not (Test-Path $exe)) { throw "missing $exe" }

# A windowed exe has no stdout: the exit code is the proof.
$p = Start-Process -FilePath $exe -ArgumentList '--selftest' -Wait -PassThru
if ($p.ExitCode -ne 0) { throw "selftest exit code $($p.ExitCode)" }
Write-Host "selftest exit code: $($p.ExitCode)"

$size = (Get-Item $exe).Length
Write-Host ("exe size: {0:N1} MB ({1} bytes)" -f ($size / 1MB), $size)

# PE Subsystem must be 2 (WINDOWS_GUI = no console window).
$b = [System.IO.File]::ReadAllBytes($exe)
$pe = [BitConverter]::ToInt32($b, 0x3C)
$sub = [BitConverter]::ToUInt16($b, $pe + 24 + 68)
Write-Host "PE subsystem: $sub"
if ($sub -ne 2) { throw "PE subsystem is $sub, expected 2 (GUI)" }
Write-Host "build ok"
