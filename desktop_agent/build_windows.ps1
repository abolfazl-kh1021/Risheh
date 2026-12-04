$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

Write-Host "Installing Python dependencies..." -ForegroundColor Cyan
python -m pip install --upgrade pip
python -m pip install -r desktop_agent/requirements.txt
python -m pip install pyinstaller

Write-Host "Building RishehImageStudio.exe..." -ForegroundColor Cyan
python -m PyInstaller --noconfirm --clean --onedir --windowed --name RishehImageStudio --collect-all rembg --collect-all onnxruntime --collect-all keyring --collect-all PIL --collect-all certifi --paths . --hidden-import keyring.backends.Windows --hidden-import onnxruntime.capi.onnxruntime_pybind11_state desktop_agent/app.py

$ExePath = Join-Path $RepoRoot "dist\RishehImageStudio\RishehImageStudio.exe"
if (-not (Test-Path $ExePath)) { throw "Build finished but executable was not found at: $ExePath" }

Write-Host ""
Write-Host "Build successful:" -ForegroundColor Green
Write-Host $ExePath -ForegroundColor Green
Write-Host "Distribute the whole dist\RishehImageStudio folder, not only the EXE." -ForegroundColor Yellow
