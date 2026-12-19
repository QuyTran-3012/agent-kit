param(
  [string]$Version,
  [string]$Dir
)

$ErrorActionPreference = 'Stop'
if (-not $Dir) {
  if ($env:AGENT_KIT_HOME) { $Dir = $env:AGENT_KIT_HOME }
  else { $Dir = Join-Path $HOME '.agent-kit' }
}
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw 'git is required.' }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js 22 or later is required.' }
$nodeMajor = [int](& node -p 'Number(process.versions.node.split(".")[0])')
if ($nodeMajor -lt 22) { throw 'Node.js 22 or later is required.' }

$repoUrl = if ($env:AGENT_KIT_REPO_URL) { $env:AGENT_KIT_REPO_URL } else { 'https://github.com/QuyTran-3012/agent-kit.git' }
if (-not $Version) {
  $scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
  if ((Test-Path (Join-Path $scriptRoot '.git')) -and (Test-Path (Join-Path $scriptRoot 'VERSION'))) {
    $Version = 'v' + (Get-Content (Join-Path $scriptRoot 'VERSION') -Raw).Trim()
  } else { throw 'Version is required when installing from a downloaded script.' }
}
$expected = $Version -replace '^v', ''

if (Test-Path $Dir) {
  $actual = & git -C $Dir remote get-url origin 2>$null
  if ($LASTEXITCODE -ne 0) { throw 'Destination exists but is not a Git clone with an origin.' }
  if ($actual.Trim() -cne $repoUrl) { throw 'Destination origin does not match the requested repository.' }
} else {
  $parent = Split-Path -Parent $Dir
  New-Item -ItemType Directory -Force -Path $parent | Out-Null
  & git clone --branch $Version $repoUrl $Dir
  if ($LASTEXITCODE -ne 0) { throw 'Git clone failed.' }
}

$actualVersion = (Get-Content (Join-Path $Dir 'VERSION') -Raw).Trim()
if ($actualVersion -cne $expected) { throw "VERSION $actualVersion does not match tag $Version." }
$binDir = Join-Path $HOME '.local\bin'
New-Item -ItemType Directory -Force -Path $binDir | Out-Null
$shim = Join-Path $binDir 'agent-kit.cmd'
$cliPath = Join-Path $Dir 'cli\agent-kit.mjs'
Set-Content -Path $shim -Encoding ASCII -Value "@node `"$cliPath`" %*"
if (($env:PATH -split ';') -notcontains $binDir) { Write-Output "Add $binDir to your PATH to run agent-kit." }
