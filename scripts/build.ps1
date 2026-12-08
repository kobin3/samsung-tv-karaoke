<#
.SYNOPSIS
  Package the Tizen TV app (app/) into a .wgt file.

.DESCRIPTION
  - Always produces dist/tv-karaoke-unsigned.wgt (usable with TizenBrew resigning).
  - If tizen CLI exists and -Profile is given, also produces a signed .wgt
    that can be installed on the TV.

  NOTE: the zip is written manually with forward-slash entry names.
  Compress-Archive on Windows writes "vendor\file.js" which Tizen rejects.

.EXAMPLE
  .\scripts\build.ps1
  .\scripts\build.ps1 -Profile MyTV
#>
param(
  [string]$Profile = "",
  [string]$Out = "dist"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$required = @(
  "app\config.xml",
  "app\index.html",
  "app\app.js",
  "app\app.css",
  "app\config.js",
  "app\icon.png",
  "app\vendor\peerjs.min.js",
  "app\vendor\qrcode.js"
)

foreach ($file in $required) {
  if (-not (Test-Path $file)) { throw "Missing required file: $file" }
}

if (Test-Path $Out) { Remove-Item $Out -Recurse -Force }
New-Item -ItemType Directory -Path $Out | Out-Null

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$appDir = (Resolve-Path "app").Path
$wgtPath = Join-Path $Out "tv-karaoke-unsigned.wgt"

$fileStream = [System.IO.File]::Open($wgtPath, [System.IO.FileMode]::Create)
$archive = New-Object System.IO.Compression.ZipArchive(
  $fileStream,
  [System.IO.Compression.ZipArchiveMode]::Create,
  $false
)

$count = 0
Get-ChildItem -Path $appDir -Recurse -File | ForEach-Object {
  # ต้องเป็น forward slash เท่านั้น
  $relative = $_.FullName.Substring($appDir.Length + 1).Replace('\', '/')
  $entry = $archive.CreateEntry($relative, [System.IO.Compression.CompressionLevel]::Optimal)
  $entryStream = $entry.Open()
  $source = [System.IO.File]::OpenRead($_.FullName)
  $source.CopyTo($entryStream)
  $source.Dispose()
  $entryStream.Dispose()
  $count += 1
}

$archive.Dispose()
$fileStream.Dispose()

$size = [math]::Round((Get-Item $wgtPath).Length / 1KB, 1)
Write-Host "[ok] unsigned package: $wgtPath ($size KB, $count files)" -ForegroundColor Green

$tizen = Get-Command tizen -ErrorAction SilentlyContinue
if (-not $tizen) {
  Write-Host "[!!] tizen CLI not found in PATH" -ForegroundColor Yellow
  Write-Host "     - Use Tizen Studio: right click project > Build > Package"
  Write-Host "     - Or install Tizen SDK and run this script again"
  exit 0
}

if (-not $Profile) {
  Write-Host "[!!] No -Profile given, skipping signing" -ForegroundColor Yellow
  Write-Host "     Example: .\scripts\build.ps1 -Profile MyTV"
  exit 0
}

Write-Host "==> Signing with profile: $Profile"
& tizen package -t wgt -s $Profile -o $Out -- app

if ($LASTEXITCODE -eq 0) {
  Write-Host "[ok] signed package ready in $Out" -ForegroundColor Green
  Write-Host "     Next: .\scripts\install.ps1 -TvIp <TV_IP>"
} else {
  Write-Host "[!!] Signing failed (exit $LASTEXITCODE)" -ForegroundColor Red
  Write-Host "     Check that the Certificate Profile exists in Tizen Studio."
}
