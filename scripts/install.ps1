[CmdletBinding()]
param(
  [ValidateSet('codex', 'claude', 'antigravity', 'workbuddy', 'agents')]
  [string]$Target = 'codex',
  [string]$DestPath = '',
  [string[]]$Skills = @('hzau-thesis-format', 'hzau-thesis-guidance'),
  [switch]$AllSkills
)

$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$SkillsSourceRoot = Join-Path $RepoRoot 'skills'

if ($AllSkills) {
  $Skills = @(
    'hzau-thesis-format',
    'hzau-thesis-guidance',
    'codex-dream-skin',
    'anonbuddy-skin'
  )
}

if ([string]::IsNullOrWhiteSpace($DestPath)) {
  $DestPath = switch ($Target) {
    'codex' {
      if (-not [string]::IsNullOrWhiteSpace($env:CODEX_HOME)) {
        Join-Path $env:CODEX_HOME 'skills'
      } else {
        Join-Path $HOME '.codex\skills'
      }
    }
    'claude'      { Join-Path $HOME '.claude\skills' }
    'antigravity' { Join-Path $HOME '.gemini\antigravity\skills' }
    'workbuddy'   { Join-Path $HOME '.workbuddy\skills' }
    'agents'      { Join-Path (Get-Location).Path '.agents\skills' }
  }
}

if (-not (Test-Path -LiteralPath $DestPath -PathType Container)) {
  New-Item -ItemType Directory -Path $DestPath -Force | Out-Null
}

foreach ($name in $Skills) {
  $src = Join-Path $SkillsSourceRoot $name
  if (-not (Test-Path -LiteralPath $src -PathType Container)) {
    throw "Unknown skill '$name'. Expected folder at: $src"
  }
  $dst = Join-Path $DestPath $name
  if (Test-Path -LiteralPath $dst) {
    Remove-Item -LiteralPath $dst -Recurse -Force
  }
  Copy-Item -LiteralPath $src -Destination $DestPath -Recurse -Force
  Write-Host "[Installed] $name -> $dst"
}

Write-Host "`nSkill registration complete in: $DestPath"
if ($Skills -contains 'codex-dream-skin') {
  Write-Host "`n[Next Step - codex-dream-skin]"
  Write-Host "  - Official v1.5.21 already installed: powershell -ExecutionPolicy Bypass -File `"$DestPath\codex-dream-skin\scripts\apply-patches.ps1`""
  Write-Host "  - Source mode (requires Node 22+):    powershell -ExecutionPolicy Bypass -File `"$DestPath\codex-dream-skin\scripts\install-dream-skin.ps1`""
}
if ($Skills -contains 'anonbuddy-skin') {
  Write-Host "`n[Next Step - anonbuddy-skin]"
  Write-Host "  - China edition (WorkBuddy.exe):      run `"$DestPath\anonbuddy-skin\一键换肤.vbs`" (or 一键换肤.bat)"
  Write-Host "  - Intl edition (WorkBuddyAI.exe):     node `"$DestPath\anonbuddy-skin\scripts\launch-and-skin.mjs`" --prefer intl --theme last --setup"
}
