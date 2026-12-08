# Builds the whole mod and packs it into dist\SkyrimRunner-<version>.zip for Vortex.
#   1. configures and builds the plugin (Release) and runs its unit tests
#   2. builds the helper exe (helper\build.ps1, which proves it with --selftest)
#   3. zips exactly two files:
#        SKSE/Plugins/SkyrimRunner.dll
#        SKSE/Plugins/SkyrimRunner/SkyrimRunnerHelper.exe
# Works from any current directory. Any failure stops the script and leaves no zip.
# Never runs the helper exe except through helper\build.ps1's --selftest step.
$ErrorActionPreference = 'Stop'

$mod    = $PSScriptRoot
$plugin = Join-Path $mod 'plugin'
$helper = Join-Path $mod 'helper'
$dist   = Join-Path $mod 'dist'

function Invoke-Step([string]$what, [scriptblock]$cmd) {
    Write-Host "== $what"
    & $cmd
    if ($LASTEXITCODE -ne 0) { throw "$what failed (exit code $LASTEXITCODE)" }
}

# The version lives in one place: project(SkyrimRunner VERSION x.y.z) in CMakeLists.txt.
$cml = Get-Content -Raw -LiteralPath (Join-Path $plugin 'CMakeLists.txt')
if ($cml -notmatch 'project\(\s*SkyrimRunner\s+VERSION\s+(\d+(\.\d+)+)') {
    throw 'could not read the project version from mod\plugin\CMakeLists.txt'
}
$version = $Matches[1]
$zip = Join-Path $dist "SkyrimRunner-$version.zip"
$tmp = "$zip.partial"

# Tools: vcpkg and CMake/Ninja live under %USERPROFILE%\tools unless already set up.
if (-not $env:VCPKG_ROOT) { $env:VCPKG_ROOT = Join-Path $env:USERPROFILE 'tools\vcpkg' }
if (-not (Test-Path -LiteralPath $env:VCPKG_ROOT)) { throw "VCPKG_ROOT not found: $env:VCPKG_ROOT" }
$cmakeBin = Join-Path $env:USERPROFILE 'tools\cmake-venv\Scripts'
if (Test-Path -LiteralPath $cmakeBin) { $env:PATH = "$cmakeBin;$env:PATH" }
if (-not (Get-Command cmake -ErrorAction SilentlyContinue)) { throw 'cmake not found (expected in %USERPROFILE%\tools\cmake-venv\Scripts)' }

# Remove stale outputs first so a failure can never leave an old zip that looks fresh.
Remove-Item -LiteralPath $zip, $tmp -Force -ErrorAction SilentlyContinue

Push-Location $plugin
try {
    Invoke-Step 'plugin configure' { cmake --preset vr }
    Invoke-Step 'plugin build (Release)' { cmake --build --preset vr-release -j 8 }
    $tests = Join-Path $plugin 'build\Release\SkyrimRunnerTests.exe'
    if (-not (Test-Path -LiteralPath $tests)) { throw "missing $tests" }
    Invoke-Step 'plugin unit tests' { & $tests }
} finally { Pop-Location }

$dll = Join-Path $plugin 'build\Release\SkyrimRunner.dll'
if (-not (Test-Path -LiteralPath $dll)) { throw "missing $dll" }

Write-Host '== helper build'
$helperExe = Join-Path $helper 'dist\SkyrimRunnerHelper.exe'
Remove-Item -LiteralPath $helperExe -Force -ErrorAction SilentlyContinue
& (Join-Path $helper 'build.ps1')
if (-not (Test-Path -LiteralPath $helperExe)) { throw "missing $helperExe" }

Write-Host '== package'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
New-Item -ItemType Directory -Force -Path $dist | Out-Null
$entries = [ordered]@{
    'SKSE/Plugins/SkyrimRunner.dll'                          = $dll
    'SKSE/Plugins/SkyrimRunner/SkyrimRunnerHelper.exe'       = $helperExe
}
try {
    $fs = [System.IO.File]::Open($tmp, 'CreateNew')
    try {
        $za = New-Object System.IO.Compression.ZipArchive($fs, [System.IO.Compression.ZipArchiveMode]::Create)
        try {
            foreach ($name in $entries.Keys) {
                $e = $za.CreateEntry($name, [System.IO.Compression.CompressionLevel]::Optimal)
                $in = [System.IO.File]::OpenRead($entries[$name])
                $out = $e.Open()
                try { $in.CopyTo($out) } finally { $out.Dispose(); $in.Dispose() }
            }
        } finally { $za.Dispose() }
    } finally { $fs.Dispose() }
    Move-Item -LiteralPath $tmp -Destination $zip
} catch {
    Remove-Item -LiteralPath $tmp, $zip -Force -ErrorAction SilentlyContinue
    throw
}

Write-Host "built $zip"
$zr = [System.IO.Compression.ZipFile]::OpenRead($zip)
try { $zr.Entries | ForEach-Object { Write-Host ("  {0}  {1:N0} bytes" -f $_.FullName, $_.Length) } } finally { $zr.Dispose() }
Write-Host ("sha256 {0}" -f (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLower())
