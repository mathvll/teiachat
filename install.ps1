# teiachat installer (Windows 10/11)
#
#   irm https://raw.githubusercontent.com/mathvll/teiachat/main/install.ps1 | iex
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/mathvll/teiachat/main/install.ps1))) -Uninstall
#
# Env: TEIACHAT_VERSION (default latest) · TEIACHAT_INSTALL_DIR · TEIACHAT_BASE_URL (mirror/tests)
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Repo    = 'mathvll/teiachat'
$Version = if ($env:TEIACHAT_VERSION) { $env:TEIACHAT_VERSION } else { 'latest' }
$Dir     = if ($env:TEIACHAT_INSTALL_DIR) { $env:TEIACHAT_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'teiachat\bin' }
$Asset   = 'teiachat-windows-x64.zip'

function Ok($m)  { Write-Host "  [ok] $m" -ForegroundColor Green }
# throw, not exit: through `irm | iex`, exit would close the person's PowerShell window before they read the error
function Die($m) { throw "teiachat: $m" }

function Remove-FromUserPath($p) {
  $cur = [Environment]::GetEnvironmentVariable('Path', 'User')
  if ($cur) { [Environment]::SetEnvironmentVariable('Path', (($cur -split ';') | Where-Object { $_ -and $_ -ne $p }) -join ';', 'User') }
}

if ($Uninstall -or $env:TEIACHAT_UNINSTALL) {
  $Exe = Join-Path $Dir 'teiachat.exe'
  Remove-Item -Force -ErrorAction SilentlyContinue $Exe, "$Exe.old"
  if (Test-Path $Exe) { Die 'o teiachat esta rodando - pare antes com: teiachat stop' }
  Remove-FromUserPath $Dir
  Ok "removido de $Dir (seus dados em data\ ficam onde voce rodou o teiachat)"
  return
}

if ($env:TEIACHAT_BASE_URL) { $Base = $env:TEIACHAT_BASE_URL.TrimEnd('/') }
else {
  if ($Repo.StartsWith('__OWN' + 'ER__')) { Die 'instalador ainda nao configurado (dono do repositorio pendente) - use TEIACHAT_BASE_URL' }
  $Base = if ($Version -eq 'latest') { "https://github.com/$Repo/releases/latest/download" }
          else { "https://github.com/$Repo/releases/download/v$($Version.TrimStart('v'))" }
}

$Tmp = Join-Path ([IO.Path]::GetTempPath()) ("teiachat-" + [Guid]::NewGuid())
New-Item -ItemType Directory -Force $Tmp | Out-Null
try {
  Write-Host "  teiachat - windows/x64 - $Version"
  Invoke-WebRequest -UseBasicParsing "$Base/$Asset" -OutFile (Join-Path $Tmp $Asset)
  Invoke-WebRequest -UseBasicParsing "$Base/SHA256SUMS" -OutFile (Join-Path $Tmp 'SHA256SUMS')

  $line = Get-Content (Join-Path $Tmp 'SHA256SUMS') | Where-Object { ($_ -split '\s+')[1] -eq $Asset } | Select-Object -First 1
  if (-not $line) { Die "$Asset nao esta em SHA256SUMS" }
  $expected = ($line -split '\s+')[0].ToLower()
  $actual = (Get-FileHash -Algorithm SHA256 (Join-Path $Tmp $Asset)).Hash.ToLower()
  if ($expected -ne $actual) { Die "checksum nao confere (esperado $expected, veio $actual)" }
  Ok 'download verificado (sha256)'

  Expand-Archive -Force (Join-Path $Tmp $Asset) $Tmp
  New-Item -ItemType Directory -Force $Dir | Out-Null
  $Exe = Join-Path $Dir 'teiachat.exe'
  # Windows can't overwrite a running .exe, but it can rename it: updating works with teiachat open
  Remove-Item -Force -ErrorAction SilentlyContinue "$Exe.old"
  if (Test-Path $Exe) { Move-Item -Force $Exe "$Exe.old" }
  Copy-Item -Force (Join-Path $Tmp 'teiachat.exe') $Exe
  Remove-Item -Force -ErrorAction SilentlyContinue "$Exe.old"
  Unblock-File $Exe

  $cur = [Environment]::GetEnvironmentVariable('Path', 'User')
  if (-not (($cur -split ';') -contains $Dir)) {
    [Environment]::SetEnvironmentVariable('Path', ($(if ($cur) { "$cur;" } else { '' }) + $Dir), 'User')
    $env:Path = "$env:Path;$Dir"
    Ok "adicionado ao PATH do usuario (abra um novo terminal)"
  }
  $v = & $Exe --version
  Ok "teiachat $v instalado em $Exe"
  Write-Host '  rode: teiachat   (na primeira vez, permita o acesso em redes privadas no Firewall)'
} finally {
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $Tmp
}
