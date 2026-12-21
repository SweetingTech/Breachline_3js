# BREACHLINE quick install for Windows (PowerShell).
# Checks for Node.js, installs dependencies and optionally starts the game.
# Usage:  powershell -ExecutionPolicy Bypass -File .\install.ps1 [-Run]
param([switch]$Run)

$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot

Write-Host '== BREACHLINE installer ==' -ForegroundColor Cyan

# Node.js 20.19+ or 22.12+ is required (Vite 7).
$node = Get-Command node -ErrorAction SilentlyContinue
if ($null -eq $node) {
    Write-Host 'Node.js was not found.' -ForegroundColor Red
    Write-Host 'Install the LTS version from https://nodejs.org (or run: winget install OpenJS.NodeJS.LTS), then open a new terminal and run this script again.'
    exit 1
}
$version = (& node -v).TrimStart('v')
$parts = $version.Split('.')
$major = [int]$parts[0]
$minor = [int]$parts[1]
$ok = ($major -eq 20 -and $minor -ge 19) -or ($major -eq 22 -and $minor -ge 12) -or ($major -ge 23)
if (-not $ok) {
    Write-Host "Node.js $version is too old. BREACHLINE needs 20.19+ or 22.12+." -ForegroundColor Red
    Write-Host 'Update from https://nodejs.org, then run this script again.'
    exit 1
}
Write-Host "Node.js $version found." -ForegroundColor Green

Write-Host 'Installing dependencies (npm ci)...'
& npm ci
if ($LASTEXITCODE -ne 0) { Write-Host 'npm ci failed.' -ForegroundColor Red; exit $LASTEXITCODE }

Write-Host ''
Write-Host 'Installed. To play:' -ForegroundColor Green
Write-Host '  npm run dev      then open the address it prints (usually http://localhost:5173)'
Write-Host '  npm test         run the gameplay tests'
Write-Host '  npm run build    production build into dist/'

if ($Run) {
    Write-Host ''
    Write-Host 'Starting the game...' -ForegroundColor Cyan
    & npm run dev -- --open
}
