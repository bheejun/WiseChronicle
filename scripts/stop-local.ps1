param([switch]$AppsOnly)
. "$PSScriptRoot/local-functions.ps1"
$names = @('web', 'mapping', 'history', 'ingestion', 'control')
if (!$AppsOnly) { $names += 'kafka' }
foreach ($name in $names) {
    $pidFile = Join-Path $localDir "$name.process.json"
    if (!(Test-Path $pidFile)) { continue }
    $saved = Get-Content $pidFile -Raw | ConvertFrom-Json
    if ($saved.workspace -ne $taskRoot) { throw 'Process metadata belongs to a different workspace.' }
    $process = Get-Process -Id $saved.id -ErrorAction SilentlyContinue
    if ($process -and $process.StartTime.ToUniversalTime().Ticks -eq ([datetime]$saved.started).ToUniversalTime().Ticks) {
        if ($name -eq 'kafka' -and (Test-Path (Join-Path $localDir 'kafka/cluster.id'))) {
            Set-Content (Join-Path $localDir 'kafka/stop.request') 'stop'
            try { Wait-Process -Id $saved.id -Timeout 60 -ErrorAction Stop } catch { throw 'Kafka shutdown did not finish. Inspect logs; do not delete its data directory.' }
        } else { Stop-Process -Id $saved.id }
        Write-Host "$name stopped"
    }
    Remove-Item -LiteralPath $pidFile
}
$pgData = [IO.Path]::GetFullPath((Join-Path $localDir 'postgres'))
if (!$pgData.StartsWith([IO.Path]::GetFullPath($localDir) + [IO.Path]::DirectorySeparatorChar)) { throw 'Invalid local database directory' }
if (!$AppsOnly -and (Test-Path (Join-Path $pgData 'postmaster.pid'))) {
    & (Join-Path (Find-PostgresBin) 'pg_ctl.exe') -D $pgData -m fast -w stop
}
Write-Host 'Local data was retained.'
