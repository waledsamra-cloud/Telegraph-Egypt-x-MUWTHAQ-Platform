<#
.SYNOPSIS
    Safe Operations & Lifecycle Manager for Telegraph Egypt x MUWTHAQ Platform on Windows Server.
    Supports: check, install, start, stop, verify, backup, restore, rollback.

.NOTES
    - NEVER modifies IIS, Windows Firewall rules, or existing systems (e.g. Telegraph Connect).
    - NEVER deletes existing user data or external databases.
    - Binds locally (127.0.0.1) by default on a configurable port (default 3217).
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet("check", "install", "start", "stop", "verify", "backup", "restore", "rollback")]
    [string]$Mode,

    [int]$Port = 3217,
    [string]$BindHost = "127.0.0.1",
    [string]$DataDir = (Join-Path $PSScriptRoot "..\data"),
    [string]$BackupDir = (Join-Path $PSScriptRoot "..\backups"),
    [string]$TargetBackup = ""
)

$ErrorActionPreference = "Stop"
$AppRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$PidFile = Join-Path $DataDir "platform.pid"
$LogOut = Join-Path $DataDir "platform-stdout.log"
$LogErr = Join-Path $DataDir "platform-stderr.log"

function Test-PortInUse {
    param([int]$TestPort)
    try {
        $conns = Get-NetTCPConnection -LocalPort $TestPort -State Listen -ErrorAction SilentlyContinue
        return ($null -ne $conns -and $conns.Count -gt 0)
    } catch {
        return $false
    }
}

function Invoke-Check {
    Write-Host "=== [CHECK] Telegraph Egypt x MUWTHAQ Platform ===" -ForegroundColor Cyan
    Write-Host "App Root  : $AppRoot"
    Write-Host "Data Dir  : $DataDir"
    Write-Host "Backup Dir: $BackupDir"
    Write-Host "Target URL: http://${BindHost}:${Port}"

    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if (-not $nodeCmd) { throw "Node.js LTS is not installed or not in PATH." }
    Write-Host "Node.js   : $(node -v)" -ForegroundColor Green
    Write-Host "npm       : $(npm -v)" -ForegroundColor Green

    if (Test-PortInUse -TestPort $Port) {
        Write-Warning "Port $Port is currently IN USE. Choose another -Port or stop the running instance."
        exit 2
    } else {
        Write-Host "Port $Port : Available (no conflict detected)." -ForegroundColor Green
    }

    if (-not (Test-Path (Join-Path $AppRoot "package-lock.json"))) {
        Write-Warning "package-lock.json not found yet; run -Mode install."
    } else {
        Write-Host "Lockfile  : package-lock.json present." -ForegroundColor Green
    }
    Write-Host "NOTE: This script does NOT modify IIS or Windows Firewall rules." -ForegroundColor Yellow
}

function Invoke-Install {
    Write-Host "=== [INSTALL] Installing locked dependencies and building production bundle ===" -ForegroundColor Cyan
    Push-Location $AppRoot
    try {
        if (Test-Path "package-lock.json") {
            npm ci
        } else {
            npm install
        }
        if ($LASTEXITCODE -ne 0) {
            throw "npm install failed with exit code $LASTEXITCODE. Fix the dependency error above before building."
        }
        npm run build
        if ($LASTEXITCODE -ne 0) {
            throw "npm run build failed with exit code $LASTEXITCODE."
        }
        Write-Host "Build completed successfully." -ForegroundColor Green
    } finally {
        Pop-Location
    }
}

function Invoke-Backup {
    Write-Host "=== [BACKUP] Creating checksummed backup ===" -ForegroundColor Cyan
    if (-not (Test-Path $DataDir)) {
        New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
    }
    if (-not (Test-Path $BackupDir)) {
        New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null
    }
    $stamp = (Get-Date).ToUniversalTime().ToString("yyyyMMdd-HHmmssZ")
    $dest = Join-Path $BackupDir "backup-$stamp"
    New-Item -ItemType Directory -Path $dest -Force | Out-Null

    $storeFile = Join-Path $DataDir "platform-store.json"
    if (-not (Test-Path $storeFile)) {
        Write-Warning "No platform-store.json found yet at $storeFile. Nothing operational to back up."
        return $dest
    }

    $destStore = Join-Path $dest "platform-store.json"
    Copy-Item -Path $storeFile -Destination $destStore -Force
    $hash = (Get-FileHash -Path $destStore -Algorithm SHA256).Hash.ToLowerInvariant()

    $manifest = @{
        backupId   = "backup-$stamp"
        createdUtc = (Get-Date).ToUniversalTime().ToString("o")
        file       = "platform-store.json"
        sha256     = $hash
    } | ConvertTo-Json -Depth 3
    Set-Content -Path (Join-Path $dest "manifest.json") -Value $manifest -Encoding UTF8

    Write-Host "Backup saved : $dest" -ForegroundColor Green
    Write-Host "SHA-256      : $hash" -ForegroundColor Green
    return $dest
}

function Invoke-Restore {
    param([string]$SourceBackupDir)
    Write-Host "=== [RESTORE] Verifying checksum and restoring backup ===" -ForegroundColor Cyan
    if (-not $SourceBackupDir -or -not (Test-Path $SourceBackupDir)) {
        throw "Backup directory not found: $SourceBackupDir"
    }
    $manifestPath = Join-Path $SourceBackupDir "manifest.json"
    $storeBackup = Join-Path $SourceBackupDir "platform-store.json"
    if (-not (Test-Path $manifestPath) -or -not (Test-Path $storeBackup)) {
        throw "Invalid backup directory (missing manifest.json or platform-store.json)."
    }

    $manifest = Get-Content -Path $manifestPath -Raw | ConvertFrom-Json
    $actualHash = (Get-FileHash -Path $storeBackup -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualHash -ne $manifest.sha256.ToLowerInvariant()) {
        throw "CHECKSUM MISMATCH! Expected $($manifest.sha256), got $actualHash. Restore aborted."
    }

    if (-not (Test-Path $DataDir)) {
        New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
    }
    $destStore = Join-Path $DataDir "platform-store.json"
    if (Test-Path $destStore) {
        $safetyCopy = "$destStore.pre-restore-$(Get-Date -Format 'yyyyMMddHHmmss').bak"
        Copy-Item -Path $destStore -Destination $safetyCopy -Force
        Write-Host "Safety snapshot saved to: $safetyCopy" -ForegroundColor Yellow
    }
    Copy-Item -Path $storeBackup -Destination $destStore -Force
    Write-Host "Restore completed and verified cleanly." -ForegroundColor Green
}

function Invoke-Start {
    Write-Host "=== [START] Launching platform on http://${BindHost}:${Port} ===" -ForegroundColor Cyan
    if (Test-PortInUse -TestPort $Port) {
        throw "Cannot start: Port $Port is already in use."
    }
    if (-not (Test-Path $DataDir)) {
        New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
    }

    $env:NODE_ENV = "production"
    $env:PORT = "$Port"
    $env:HOST = "$BindHost"
    $env:DATA_DIR = $DataDir

    $tsxBin = Join-Path $AppRoot "node_modules\.bin\tsx.cmd"
    if (-not (Test-Path $tsxBin)) {
        throw "tsx binary not found. Run -Mode install first."
    }

    $proc = Start-Process -FilePath $tsxBin `
        -ArgumentList "server.ts" `
        -WorkingDirectory $AppRoot `
        -RedirectStandardOutput $LogOut `
        -RedirectStandardError $LogErr `
        -PassThru

    Set-Content -Path $PidFile -Value $proc.Id -Encoding ASCII
    Write-Host "Started PID $($proc.Id). Logs: $LogOut" -ForegroundColor Green
    Start-Sleep -Seconds 2
    Invoke-Verify
}

function Invoke-Stop {
    Write-Host "=== [STOP] Stopping platform process ===" -ForegroundColor Cyan
    if (-not (Test-Path $PidFile)) {
        Write-Host "No PID file found at $PidFile." -ForegroundColor Yellow
        return
    }
    $pidVal = [int](Get-Content -Path $PidFile -Raw).Trim()
    $proc = Get-Process -Id $pidVal -ErrorAction SilentlyContinue
    if ($proc) {
        Stop-Process -Id $pidVal -Force
        Write-Host "Stopped PID $pidVal." -ForegroundColor Green
    } else {
        Write-Host "Process $pidVal is not running." -ForegroundColor Yellow
    }
    Remove-Item -Path $PidFile -Force -ErrorAction SilentlyContinue
}

function Invoke-Verify {
    Write-Host "=== [VERIFY] Checking /api/health on http://${BindHost}:${Port} ===" -ForegroundColor Cyan
    $resp = Invoke-RestMethod -Uri "http://${BindHost}:${Port}/api/health" -TimeoutSec 5
    if ($resp.ok -eq $true) {
        Write-Host "HEALTH OK: bootstrapped=$($resp.bootstrapped) utc=$($resp.utcNow)" -ForegroundColor Green
    } else {
        throw "Health endpoint did not return ok=true."
    }
}

function Invoke-Rollback {
    Write-Host "=== [ROLLBACK] Stopping service and restoring latest verified backup ===" -ForegroundColor Yellow
    Invoke-Stop
    if (-not (Test-Path $BackupDir)) {
        throw "Backup directory not found: $BackupDir"
    }
    $latest = Get-ChildItem -Path $BackupDir -Directory | Sort-Object Name -Descending | Select-Object -First 1
    if (-not $latest) {
        throw "No backup folders available in $BackupDir for rollback."
    }
    Invoke-Restore -SourceBackupDir $latest.FullName
    Write-Host "Rollback restored from $($latest.FullName). Start the service when ready with -Mode start." -ForegroundColor Green
}

switch ($Mode) {
    "check"    { Invoke-Check }
    "install"  { Invoke-Install }
    "start"    { Invoke-Start }
    "stop"     { Invoke-Stop }
    "verify"   { Invoke-Verify }
    "backup"   { Invoke-Backup | Out-Null }
    "restore"  { Invoke-Restore -SourceBackupDir $TargetBackup }
    "rollback" { Invoke-Rollback }
}
