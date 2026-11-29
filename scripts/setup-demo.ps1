#Requires -Version 5.1
[CmdletBinding()]
param([switch]$Stop)

$ErrorActionPreference = 'Stop'
$project = 'mac-local-demo'
$repoRoot = Split-Path -Parent $PSScriptRoot
$composeFile = Join-Path $repoRoot 'docker-compose.demo.yml'
$configDir = Join-Path $env:LOCALAPPDATA 'Makerspace\local-demo'
$envFile = Join-Path $configDir 'demo.env'
$context = 'desktop-linux'
$demoUrl = 'http://127.0.0.1:8001/'

function New-DemoSecret {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($bytes)
        return ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
    } finally {
        $rng.Dispose()
    }
}

function Invoke-DemoCompose {
    & docker --context $context compose --project-name $project --project-directory $repoRoot --file $composeFile --env-file $envFile @args
    if ($LASTEXITCODE -ne 0) {
        throw "Demo Compose command failed (exit $LASTEXITCODE). Check the output above."
    }
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw 'Install Docker Desktop, start it, and reopen PowerShell.'
}
if (-not (Test-Path -LiteralPath $composeFile -PathType Leaf)) {
    throw 'Run this script from a complete checkout of the Makerspace repository.'
}
$osType = & docker --context $context info --format '{{.OSType}}'
if ($LASTEXITCODE -ne 0 -or $osType -ne 'linux') {
    throw 'Start Docker Desktop with its Linux container engine before running this script.'
}
& docker --context $context compose version
if ($LASTEXITCODE -ne 0) {
    throw 'Docker Compose is required.'
}

# Compose gives shell variables precedence over env files. Refuse overrides
# rather than accidentally connecting an existing demo to different secrets.
foreach ($name in @('MAC_DEMO_POSTGRES_PASSWORD', 'MAC_DEMO_SESSION_SECRET')) {
    if (Test-Path "Env:$name") {
        throw "Remove the $name environment variable before running this script."
    }
}

if (-not (Test-Path -LiteralPath $envFile -PathType Leaf)) {
    if ($Stop) {
        throw 'No local demo configuration exists.'
    }
    $volumes = & docker --context $context volume ls --format '{{.Name}}'
    if ($LASTEXITCODE -ne 0) {
        throw 'Unable to inspect Docker volumes.'
    }
    if ($volumes -contains "$($project)_pg_data") {
        throw 'An existing demo database volume was found without its saved credentials. Restore the demo.env file; no data was changed.'
    }

    New-Item -ItemType Directory -Path $configDir -Force | Out-Null
    @(
        "MAC_DEMO_POSTGRES_PASSWORD=$(New-DemoSecret)"
        "MAC_DEMO_SESSION_SECRET=$(New-DemoSecret)"
    ) | Set-Content -LiteralPath $envFile -Encoding Ascii
    Write-Host 'Created local demo configuration outside the repository.'
} else {
    Write-Host 'Reusing saved local demo configuration.'
}

# Require the exact two generated variables and hex secrets, not arbitrary
# env-file values that could break the database connection URI.
$lines = @(Get-Content -LiteralPath $envFile)
$dbLines = @($lines | Where-Object { $_ -cmatch '^MAC_DEMO_POSTGRES_PASSWORD=[0-9a-f]{64}$' })
$sessionLines = @($lines | Where-Object { $_ -cmatch '^MAC_DEMO_SESSION_SECRET=[0-9a-f]{64}$' })
if ($lines.Count -ne 2 -or $dbLines.Count -ne 1 -or $sessionLines.Count -ne 1) {
    throw 'The saved demo configuration is invalid. Restore the original demo.env file; no data was changed.'
}

if ($Stop) {
    Invoke-DemoCompose stop
    Write-Host 'Demo stopped. Database volume and configuration retained.'
    exit 0
}

Invoke-DemoCompose config --quiet
Invoke-DemoCompose up --build --wait --wait-timeout 180
Invoke-DemoCompose ps

# Check the host-facing kiosk in addition to Compose's internal health checks.
$response = Invoke-WebRequest -Uri $demoUrl -UseBasicParsing -TimeoutSec 15
if ($response.StatusCode -ne 200) {
    throw "Kiosk smoke test failed: HTTP $($response.StatusCode)."
}
Write-Host "Local demo ready: $demoUrl (HTTP $($response.StatusCode))"
Write-Host 'Synthetic prototype only. Do not expose this instance publicly or import real student data.'
