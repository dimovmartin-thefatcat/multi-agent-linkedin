# Builds the dashboard if needed, starts it and opens the browser. Press Ctrl+C to stop.
#   .\run_dashboard.ps1            real agents (uses your OpenAI and Tavily credits)
#   .\run_dashboard.ps1 -Demo      scripted sample data, no API calls
#   .\run_dashboard.ps1 -Port 8080
param([switch]$Demo, [int]$Port = 8000)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$web = "dashboard\web"

if (Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
    # Started twice: show the running dashboard instead of failing
    $running = try { Invoke-RestMethod "http://127.0.0.1:$Port/api/config" -TimeoutSec 5 } catch { $null }
    if ($running.agents) {
        Write-Host "The dashboard is already running. Opening http://127.0.0.1:$Port"
        Start-Process "http://127.0.0.1:$Port"
        exit 0
    }
    throw "Port $Port is already in use. Close the other program or pass -Port with another number."
}

if (-not (Test-Path "$web\node_modules")) {
    npm --prefix $web ci
    if ($LASTEXITCODE) { throw "npm ci failed." }
}

# Rebuild only when a source file is newer than the last build
$built = Get-Item "$web\dist\index.html" -ErrorAction SilentlyContinue
$sources = @(Get-ChildItem "$web\src" -Recurse -File) + @(Get-Item "$web\index.html", "$web\package.json", "$web\vite.config.ts")
$newest = ($sources | Measure-Object LastWriteTime -Maximum).Maximum
if (-not $built -or $newest -gt $built.LastWriteTime) {
    npm --prefix $web run build
    if ($LASTEXITCODE) { throw "The frontend build failed." }
}

$env:DASHBOARD_FAKE = if ($Demo) { "1" } else { "0" }
$env:DASHBOARD_PORT = "$Port"
$env:PYTHONIOENCODING = "utf-8"

# Open the browser once the server answers
$opener = Start-Job -ArgumentList $Port {
    param($Port)
    foreach ($i in 1..60) {
        try {
            Invoke-WebRequest "http://127.0.0.1:$Port/api/config" -UseBasicParsing | Out-Null
            Start-Process "http://127.0.0.1:$Port"
            return
        } catch { Start-Sleep -Milliseconds 500 }
    }
}
try {
    & "venv\Scripts\python.exe" -m dashboard.server.app
} finally {
    Remove-Job $opener -Force
}
