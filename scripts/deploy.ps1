<#
.SYNOPSIS
  Deploys the school-saas API to Cloudflare Workers, with Neon behind Hyperdrive.

.DESCRIPTION
  Run it yourself, in Windows PowerShell 5.1 or PowerShell 7, from any folder:

      powershell -ExecutionPolicy Bypass -File C:\Users\ahors\school_saas\backend\scripts\deploy.ps1

  Check first without changing anything:

      powershell -ExecutionPolicy Bypass -File C:\Users\ahors\school_saas\backend\scripts\deploy.ps1 -DryRun

  Steps (each is skipped when it is already done, so the script is safe to re-run):
    1. Checks Node, the Neon CLI and the cf CLI, and that both CLIs are signed in.
    2. Puts the Neon owner connection (DIRECT_URL, direct endpoint) into backend\.env if empty.
    3. Applies Prisma migrations with the pinned Prisma 7.10.1 (prisma migrate deploy).
    4. If there is no Hyperdrive config named school-saas yet: generates a new app_api password,
       sets it on Neon, creates the Hyperdrive config with it (as app_api, ARC-04), then copies
       the password to your clipboard so you can save it. It is never printed.
    5. Turns Hyperdrive query caching off. Required: row-level security filters by school inside
       the database, which a query-text cache cannot see, so caching could mix schools' data.
    6. Builds the Worker and deploys it as school-saas.
    7. Calls /health and /health/ready on the live Worker, several times.

  Passwords stay in this PowerShell session and in Neon, Cloudflare and backend\.env.
#>
[CmdletBinding()]
param(
  [switch]$DryRun,
  [string]$Name = 'school-saas',
  [string]$NeonProjectId = 'bitter-resonance-16059980',
  [string]$NeonHost = 'ep-odd-fire-bjed6919.c-3.eu-west-2.aws.neon.tech',
  [string]$Database = 'neondb'
)

# 'Continue', not 'Stop': in Windows PowerShell 5.1, redirecting a native tool's stderr under 'Stop'
# aborts on the first status line. Every native call is checked with Assert-Exit instead.
$ErrorActionPreference = 'Continue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$backend = Split-Path -Parent $PSScriptRoot
Set-Location $backend
$envFile = Join-Path $backend '.env'

function Write-Step([string]$text) { Write-Host ''; Write-Host "==> $text" -ForegroundColor Cyan }
function Write-Ok([string]$text) { Write-Host "    OK  $text" -ForegroundColor Green }
function Write-Skip([string]$text) { Write-Host "    --  $text" -ForegroundColor DarkGray }
function Stop-Deploy([string]$text) { Write-Host ''; Write-Host "STOPPED: $text" -ForegroundColor Red; exit 1 }

function Assert-Exit([string]$what) {
  if ($LASTEXITCODE -ne 0) { Stop-Deploy "$what failed (exit code $LASTEXITCODE). See the output above." }
}

function Get-EnvValue([string]$key) {
  if (-not (Test-Path $envFile)) { return '' }
  foreach ($line in [IO.File]::ReadAllLines($envFile)) {
    if ($line -match "^\s*$key\s*=(.*)$") { return $Matches[1].Trim().Trim('"').Trim("'") }
  }
  return ''
}

function Set-EnvValue([string]$key, [string]$value) {
  if (-not (Test-Path $envFile)) { Copy-Item (Join-Path $backend '.env.example') $envFile }
  $lines = [System.Collections.Generic.List[string]]([IO.File]::ReadAllLines($envFile))
  $found = $false
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match "^\s*$key\s*=") { $lines[$i] = "$key=$value"; $found = $true; break }
  }
  if (-not $found) { $lines.Add("$key=$value") }
  # UTF-8 without BOM, so dotenv reads the first line correctly.
  [IO.File]::WriteAllLines($envFile, $lines, (New-Object System.Text.UTF8Encoding($false)))
}

function Get-HyperdriveConfig {
  $json = npx cf hyperdrive list 2>$null | Out-String
  Assert-Exit 'Listing Hyperdrive configs'
  if (-not $json.Trim()) { return $null }
  return @($json | ConvertFrom-Json) | Where-Object { $_.name -eq $Name } | Select-Object -First 1
}

function New-RandomPassword {
  $bytes = New-Object byte[] 24
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  return -join ($bytes | ForEach-Object { $_.ToString('x2') })
}

if ($DryRun) { Write-Host 'DRY RUN: checks only, nothing will be changed.' -ForegroundColor Yellow }

# 1. Tools and sign-ins ----------------------------------------------------------------------
Write-Step 'Checking tools and sign-ins'
foreach ($tool in 'node', 'npx', 'neon') {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { Stop-Deploy "$tool is not installed or not on PATH." }
}
if (-not (Test-Path (Join-Path $backend 'node_modules'))) {
  if ($DryRun) { Stop-Deploy 'backend\node_modules is missing. Run npm ci in backend first.' }
  npm ci; Assert-Exit 'npm ci'
}
$who = npx cf auth whoami 2>$null | Out-String
if ($LASTEXITCODE -ne 0 -or -not (($who | ConvertFrom-Json).authenticated)) {
  Stop-Deploy 'cf is not signed in. Run: npx cf auth login'
}
Write-Ok 'cf is signed in'
neon me --output json 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) { Stop-Deploy 'The Neon CLI is not signed in. Run: neon auth' }
Write-Ok 'Neon CLI is signed in'

# 2. Owner connection in .env ----------------------------------------------------------------
Write-Step 'Checking DIRECT_URL (Neon owner, direct endpoint) in backend\.env'
$direct = Get-EnvValue 'DIRECT_URL'
if (-not $direct) {
  if ($DryRun) {
    Write-Skip 'DIRECT_URL is empty; a real run fills it from the Neon CLI.'
  } else {
    $direct = (neon connection-string --project-id $NeonProjectId --database-name $Database 2>$null | Out-String).Trim()
    Assert-Exit 'Reading the Neon connection string'
    if (-not $direct) { Stop-Deploy 'The Neon CLI returned no connection string.' }
    Set-EnvValue 'DIRECT_URL' $direct
    Write-Ok 'DIRECT_URL written to backend\.env'
  }
}
if ($direct) {
  $directHost = ([Uri]$direct).Host
  if ($directHost -ne $NeonHost) {
    Stop-Deploy "DIRECT_URL points at $directHost, not $NeonHost. Fix backend\.env, then re-run."
  }
  Write-Ok "DIRECT_URL points at $NeonHost"
}

# 3. Migrations -------------------------------------------------------------------------------
Write-Step 'Applying database migrations (Prisma 7.10.1)'
if ($DryRun) {
  if ($direct) { npx prisma migrate status; Write-Skip 'status only (dry run)' } else { Write-Skip 'needs DIRECT_URL' }
} else {
  npx prisma migrate deploy
  Assert-Exit 'prisma migrate deploy'
  Write-Ok 'migrations applied'
}

# 4. Hyperdrive config, connecting as app_api ---------------------------------------------------
Write-Step "Checking the Hyperdrive config '$Name'"
$hd = Get-HyperdriveConfig
if ($hd) {
  if ($hd.origin.user -ne 'app_api' -or $hd.origin.host -ne $NeonHost) {
    Stop-Deploy "Hyperdrive '$Name' connects as $($hd.origin.user)@$($hd.origin.host). It must use app_api@$NeonHost (ARC-04). Delete or fix it in the Cloudflare dashboard, then re-run."
  }
  Write-Ok "exists ($($hd.id)) and connects as app_api@$NeonHost"
} elseif ($DryRun) {
  Write-Skip "not created yet; a real run sets the app_api password and creates it."
} else {
  $password = New-RandomPassword
  try {
    $password | node scripts/set-app-api-password.mjs
    Assert-Exit 'Setting the app_api password'

    $created = npx cf hyperdrive create --name $Name --origin-scheme postgresql --origin-host $NeonHost --origin-port 5432 --origin-database $Database --origin-user app_api --origin-password $password 2>$null | Out-String
    Assert-Exit 'Creating the Hyperdrive config'

    Set-Clipboard -Value $password
    Write-Ok 'app_api password set and Hyperdrive created. The password is on your clipboard: save it in your password manager now.'
  } finally {
    Remove-Variable password -ErrorAction SilentlyContinue
  }
  $hd = Get-HyperdriveConfig
  if (-not $hd) { Stop-Deploy "Hyperdrive '$Name' was not found after creating it." }
}

# 5. Caching off -------------------------------------------------------------------------------
Write-Step 'Checking Hyperdrive query caching (must be off)'
if ($hd) {
  if ($hd.caching -and $hd.caching.disabled) {
    Write-Ok 'caching is off'
  } elseif ($DryRun) {
    Write-Skip 'caching is ON; a real run turns it off before deploying.'
  } else {
    npx cf hyperdrive edit $hd.id --caching-disabled | Out-Null
    Assert-Exit 'Turning Hyperdrive caching off'
    $hd = Get-HyperdriveConfig
    if (-not ($hd.caching -and $hd.caching.disabled)) { Stop-Deploy 'Hyperdrive caching is still on.' }
    Write-Ok 'caching turned off'
  }
}

# 6. Build and deploy ----------------------------------------------------------------------------
Write-Step "Building and deploying the Worker '$Name'"
if ($hd) { $env:HYPERDRIVE_ID = $hd.id }
npm run build:worker
Assert-Exit 'Building the Worker'
if ($DryRun) {
  npx cf deploy --dry-run
  Assert-Exit 'cf deploy --dry-run'
  Write-Host ''
  Write-Host 'DRY RUN finished. Nothing was changed.' -ForegroundColor Yellow
  exit 0
}
# cmd merges stderr into stdout, so PowerShell 5.1 does not turn cf's status lines into errors.
$deployLines = @(cmd /c 'npx cf deploy 2>&1')
$deployExit = $LASTEXITCODE
$deployLines | ForEach-Object { Write-Host $_ }
$global:LASTEXITCODE = $deployExit
Assert-Exit 'cf deploy'
$url = ($deployLines -join "`n" | Select-String -Pattern 'https://[A-Za-z0-9.-]+\.workers\.dev' -AllMatches).Matches |
  Select-Object -First 1 -ExpandProperty Value
if (-not $url) {
  Write-Host ''
  Write-Host "Deployed, but the workers.dev address was not in cf's output. Open the Worker '$Name' in the Cloudflare dashboard to find it, then check /health and /health/ready." -ForegroundColor Yellow
  exit 0
}
Write-Ok "deployed to $url"

# 7. Verify -------------------------------------------------------------------------------------
Write-Step "Checking the live Worker at $url"
try {
  $health = Invoke-WebRequest -UseBasicParsing -Uri "$url/health" -TimeoutSec 60 -ErrorAction Stop
  Write-Ok "/health: $($health.Content)"
} catch {
  Stop-Deploy "/health failed: $($_.Exception.Message). Check the Worker's logs in the Cloudflare dashboard."
}
for ($i = 1; $i -le 5; $i++) {
  try {
    $ready = Invoke-WebRequest -UseBasicParsing -Uri "$url/health/ready" -TimeoutSec 60 -ErrorAction Stop
    Write-Ok "/health/ready #${i}: $($ready.Content)"
  } catch {
    Stop-Deploy "/health/ready #$i failed: $($_.Exception.Message). Check the Worker's logs in the Cloudflare dashboard."
  }
}

Write-Host ''
Write-Host "Deployed and healthy: $url" -ForegroundColor Green
Write-Host 'Next: set CORS_ORIGIN to the Vercel URL once the web app is deployed, then re-run this script.'
