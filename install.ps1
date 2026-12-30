param(
  [string]$TargetDir = (Join-Path $env:USERPROFILE '.gemini\config\plugins\gemini-cat-pet')
)

$ErrorActionPreference = 'Stop'
$SourceDir = $PSScriptRoot

Write-Host '=== Installing Gemini Cat Pet for Antigravity ===' -ForegroundColor Cyan
Write-Host "Source: $SourceDir"
Write-Host "Target: $TargetDir"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js 20+ is required. Please install Node.js and re-run .\install.ps1.'
}
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  throw 'npm is required. Please install Node.js (includes npm) and re-run .\install.ps1.'
}

New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null

$excludeNames = @('.git', '.runtime', 'node_modules', 'install.ps1')
Get-ChildItem -Path $SourceDir -Force | Where-Object { $excludeNames -notcontains $_.Name } | ForEach-Object {
  $dest = Join-Path $TargetDir $_.Name
  if ($_.PSIsContainer) {
    Copy-Item -Path $_.FullName -Destination $dest -Recurse -Force
  } else {
    Copy-Item -Path $_.FullName -Destination $dest -Force
  }
}

foreach ($sub in @('server', 'overlay')) {
  $subPath = Join-Path $TargetDir $sub
  Write-Host "`n--- Installing dependencies in $sub ---" -ForegroundColor Cyan
  Push-Location $subPath
  try {
    $lockPath = Join-Path $subPath 'package-lock.json'
    if (Test-Path $lockPath) {
      npm ci --omit=dev
      if ($LASTEXITCODE -ne 0) {
        Write-Warning "npm ci failed in $sub, falling back to npm install --omit=dev..."
        npm install --omit=dev
        if ($LASTEXITCODE -ne 0) { throw "Failed to install dependencies in $sub." }
      }
    } else {
      npm install --omit=dev
      if ($LASTEXITCODE -ne 0) { throw "Failed to install dependencies in $sub." }
    }
  } finally {
    Pop-Location
  }
}

Write-Host "`n=== Installation Complete! ===" -ForegroundColor Green
Write-Host 'Next steps:'
Write-Host '  1. Restart Antigravity (or reload MCP plugins) so Gemini Cat Pet is discovered.'
Write-Host '  2. In Antigravity chat, say: "打开我的 Gemini 猫娘桌面贴边宠物" or "在右侧边栏打开 Gemini Cat Pet 宠物舞台".'
Write-Host '  3. Default mode: global standalone + hidden standby (~0.4% CPU). Right-click the pet or tray icon to customize!'
