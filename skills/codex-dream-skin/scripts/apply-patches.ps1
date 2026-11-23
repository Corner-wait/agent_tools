[CmdletBinding()]
param(
  [string]$EngineRoot = (Join-Path $env:LOCALAPPDATA 'CodexDreamSkin\engine'),
  [string]$InstallDir = '',
  [switch]$Restore
)

$ErrorActionPreference = 'Stop'

$SkillRoot = Split-Path -Parent $PSScriptRoot
$SourceAssets = Join-Path $SkillRoot 'assets'
$PatchedFiles = @('dream-skin.css', 'renderer-inject.js', 'selectors.json')

function Sync-PatchDirectory {
  param(
    [Parameter(Mandatory = $true)][string]$TargetAssetsDir,
    [Parameter(Mandatory = $true)][bool]$IsRestore
  )

  if (-not (Test-Path -LiteralPath $TargetAssetsDir -PathType Container)) {
    throw "Target assets directory not found: $TargetAssetsDir"
  }

  $backupDir = Join-Path $TargetAssetsDir '.backup-upstream'
  if ($IsRestore) {
    if (-not (Test-Path -LiteralPath $backupDir -PathType Container)) {
      throw "No upstream backup found at: $backupDir"
    }
    foreach ($name in $PatchedFiles) {
      $bak = Join-Path $backupDir $name
      $dst = Join-Path $TargetAssetsDir $name
      if (Test-Path -LiteralPath $bak -PathType Leaf) {
        Copy-Item -LiteralPath $bak -Destination $dst -Force
        Write-Host "[Restored] $dst"
      } else {
        Write-Warning "Backup missing for $name at $bak"
      }
    }
    return
  }

  if (-not (Test-Path -LiteralPath $backupDir -PathType Container)) {
    New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
  }

  foreach ($name in $PatchedFiles) {
    $src = Join-Path $SourceAssets $name
    $dst = Join-Path $TargetAssetsDir $name
    $bak = Join-Path $backupDir $name
    if (-not (Test-Path -LiteralPath $src -PathType Leaf)) {
      throw "Patched source asset missing: $src"
    }
    if ((Test-Path -LiteralPath $dst -PathType Leaf) -and -not (Test-Path -LiteralPath $bak -PathType Leaf)) {
      Copy-Item -LiteralPath $dst -Destination $bak -Force
      Write-Host "[Backup]   $bak"
    }
    Copy-Item -LiteralPath $src -Destination $dst -Force
    Unblock-File -LiteralPath $dst -ErrorAction SilentlyContinue
    Write-Host "[Patched]  $dst"
  }
}

$patchedTargets = 0
$engineAssets = Join-Path $EngineRoot 'assets'
if (Test-Path -LiteralPath $engineAssets -PathType Container) {
  Sync-PatchDirectory -TargetAssetsDir $engineAssets -IsRestore ([bool]$Restore)
  $patchedTargets += 1
}

if (-not [string]::IsNullOrWhiteSpace($InstallDir)) {
  $installAssets = Join-Path $InstallDir 'payload\assets'
  if (-not (Test-Path -LiteralPath $installAssets -PathType Container)) {
    $installAssets = Join-Path $InstallDir 'assets'
  }
  Sync-PatchDirectory -TargetAssetsDir $installAssets -IsRestore ([bool]$Restore)
  $patchedTargets += 1
}

if ($patchedTargets -eq 0) {
  throw "Codex Dream Skin runtime not found at '$engineAssets'. Install official CodexDreamSkin v1.5.21 first, or run scripts\install-dream-skin.ps1 for source mode, or pass -InstallDir."
}

if ($Restore) {
  Write-Host "`nDone. Upstream assets restored. Restart Codex Dream Skin (or reapply theme) to take effect."
} else {
  Write-Host "`nDone. Corner-wait customizations applied. Restart Codex Dream Skin (or switch/reapply theme in tray) to reload injected assets."
}
