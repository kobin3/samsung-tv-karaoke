<#
.SYNOPSIS
  Install a .wgt package on a Samsung TV that already has Developer Mode on.

.EXAMPLE
  .\scripts\install.ps1 -TvIp 192.168.1.42
#>
param(
  [Parameter(Mandatory = $true)][string]$TvIp,
  [string]$Wgt = "dist\tv-karaoke.wgt",
  [int]$SdbPort = 26101
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not (Test-Path $Wgt)) {
  throw "Package not found: $Wgt - run .\scripts\build.ps1 -Profile <name> first"
}

$sdb = Get-Command sdb -ErrorAction SilentlyContinue
$tizen = Get-Command tizen -ErrorAction SilentlyContinue

if (-not $sdb) {
  Write-Host "[!!] sdb not found in PATH" -ForegroundColor Yellow
  Write-Host "     Add Tizen Studio tools to PATH, or use Device Manager in Tizen Studio:"
  Write-Host "     Device Manager > Connect to TV > right click the .wgt > Install"
  exit 1
}

Write-Host "==> Connecting to TV $TvIp`:$SdbPort"
& sdb connect "$TvIp`:$SdbPort"

$devices = & sdb devices
$devices | ForEach-Object { Write-Host "    $_" }

$line = ($devices | Where-Object { $_ -match ":$SdbPort" } | Select-Object -First 1)
if (-not $line) {
  Write-Host "[!!] TV not found - check Developer Mode is on and this PC's IP is set on the TV" -ForegroundColor Red
  exit 1
}

$parts = $line -split "\s+"
$target = $parts[-1]
Write-Host "==> target: $target"

if (-not $tizen) {
  Write-Host "[!!] tizen CLI not found - use Device Manager in Tizen Studio instead" -ForegroundColor Yellow
  exit 1
}

& tizen install -n $Wgt -t $target

if ($LASTEXITCODE -eq 0) {
  Write-Host "[ok] installed - open 'TV Karaoke' from the TV Apps menu" -ForegroundColor Green
} else {
  Write-Host "[!!] Install failed (exit $LASTEXITCODE)" -ForegroundColor Red
}
