$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$edgeProfile = Join-Path $root '.browser-profile'
$ruleScript = Join-Path $PSScriptRoot 'econet24-rule.mjs'
$uiScript = Join-Path $root 'server\server.mjs'
$logDir = Join-Path $root 'logs'
$node = 'C:\Program Files\nodejs\node.exe'

if (-not (Test-Path $node)) {
    throw "Node.js wurde nicht unter $node gefunden."
}

New-Item -ItemType Directory -Path $logDir -Force | Out-Null

$uiRunning = $false
try {
    $uiConnection = Test-NetConnection -ComputerName 127.0.0.1 -Port 4173 -WarningAction SilentlyContinue
    $uiRunning = $uiConnection.TcpTestSucceeded
} catch {
    $uiRunning = $false
}

if (-not $uiRunning) {
    Start-Process $node `
        -ArgumentList $uiScript `
        -WorkingDirectory $root `
        -RedirectStandardOutput (Join-Path $logDir 'ui.out.log') `
        -RedirectStandardError (Join-Path $logDir 'ui.err.log') `
        -WindowStyle Hidden
}

$debugPortOpen = $false
try {
    $connection = Test-NetConnection -ComputerName 127.0.0.1 -Port 9222 -WarningAction SilentlyContinue
    $debugPortOpen = $connection.TcpTestSucceeded
} catch {
    $debugPortOpen = $false
}

if (-not $debugPortOpen) {
    Start-Process msedge -ArgumentList '--remote-debugging-port=9222', "--user-data-dir=$edgeProfile"
    Start-Sleep -Seconds 3
}

Set-Location $root
& $node $ruleScript --daemon --live
