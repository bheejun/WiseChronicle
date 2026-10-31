$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path $PSScriptRoot -Parent
$localDir = Join-Path $taskRoot '.local'
New-Item -ItemType Directory -Force $localDir | Out-Null

function Find-PostgresBin {
    if ($env:WC_PG_BIN) { return $env:WC_PG_BIN }
    $pgCommand = Get-Command pg_ctl -ErrorAction SilentlyContinue
    if ($pgCommand) { return Split-Path $pgCommand.Source }
    $installed = Get-ChildItem 'C:\Program Files\PostgreSQL' -Directory -ErrorAction SilentlyContinue |
        Sort-Object { [int]$_.Name } -Descending | Select-Object -First 1
    if ($installed) { return Join-Path $installed.FullName 'bin' }
    throw 'PostgreSQL tools not found. Set WC_PG_BIN or use Docker Compose.'
}

function Start-WcProcess($Name, $Executable, $Arguments, $Directory) {
    $pidFile = Join-Path $localDir "$Name.process.json"
    if (Test-Path $pidFile) {
        $saved = Get-Content $pidFile -Raw | ConvertFrom-Json
        if ($saved.workspace -ne $taskRoot) { throw 'Process metadata belongs to a different workspace.' }
        $running = Get-Process -Id $saved.id -ErrorAction SilentlyContinue
        if ($running -and $running.StartTime.ToUniversalTime().Ticks -eq ([datetime]$saved.started).ToUniversalTime().Ticks) {
            Write-Host "$Name already running ($($saved.id))"
            return
        }
    }
    $process = Start-Process -FilePath $Executable -ArgumentList $Arguments -WorkingDirectory $Directory `
        -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $localDir "$Name.out.log") `
        -RedirectStandardError (Join-Path $localDir "$Name.err.log")
    @{ id = $process.Id; started = $process.StartTime.ToUniversalTime().ToString('o'); workspace = $taskRoot } |
        ConvertTo-Json | Set-Content $pidFile -Encoding utf8
    Write-Host "$Name started ($($process.Id))"
}

function Assert-WcProcess($Name) {
    if (!$Name) { return }
    $saved = Get-Content (Join-Path $localDir "$Name.process.json") -Raw | ConvertFrom-Json
    $process = Get-Process -Id $saved.id -ErrorAction SilentlyContinue
    if (!$process -or $process.StartTime.ToUniversalTime().Ticks -ne ([datetime]$saved.started).ToUniversalTime().Ticks) {
        throw "$Name exited. See .local/$Name.err.log and .local/$Name.out.log."
    }
}

function Wait-WcPort($Port, $Seconds = 45, $Name = '') {
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) {
        Assert-WcProcess $Name
        $client = [Net.Sockets.TcpClient]::new()
        try { $client.Connect('127.0.0.1', $Port); return } catch { Start-Sleep -Milliseconds 500 } finally { $client.Dispose() }
    }
    throw "Port $Port did not become ready. See .local/*.log."
}

function Wait-WcHealth($Port, $Name) {
    $deadline = (Get-Date).AddSeconds(50)
    while ((Get-Date) -lt $deadline) {
        Assert-WcProcess $Name
        try {
            $result = Invoke-RestMethod "http://127.0.0.1:$Port/actuator/health" -TimeoutSec 2
            $ready = Invoke-RestMethod "http://127.0.0.1:$Port/actuator/health/readiness" -TimeoutSec 2
            if ($result.status -eq 'UP' -and $ready.status -eq 'UP') { return }
        } catch { }
        Start-Sleep -Milliseconds 500
    }
    throw "Service $Port is not healthy. See .local/*.log."
}
