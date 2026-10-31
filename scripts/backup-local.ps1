# Consistent backup of the native instance. Stop applications first; keep PostgreSQL running.
. "$PSScriptRoot/local-functions.ps1"
foreach ($wcName in @('control','ingestion','history','mapping')) {
    $wcMetadata = Join-Path $localDir "$wcName.process.json"
    if (Test-Path $wcMetadata) {
        $wcSaved = Get-Content $wcMetadata -Raw | ConvertFrom-Json
        $wcRunning = Get-Process -Id $wcSaved.id -ErrorAction SilentlyContinue
        if ($wcRunning -and $wcRunning.StartTime.ToUniversalTime().Ticks -eq ([datetime]$wcSaved.started).ToUniversalTime().Ticks) {
            throw 'Stop applications with scripts/stop-local.ps1 -AppsOnly before taking a coordinated backup.'
        }
    }
}
$wcDestination = Join-Path $localDir ('backups/checkpoint-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $wcDestination -ErrorAction Stop | Out-Null
$wcPg = Find-PostgresBin
$wcPreviousPassword = $env:PGPASSWORD
$wcCounts = @{}
try {
    if (!$env:PGPASSWORD) { $env:PGPASSWORD = 'local-postgres' }
    foreach ($wcDatabase in @('wc_control','wc_ingestion','wc_history','wc_mapping','wc_fixture')) {
        & (Join-Path $wcPg 'pg_dump.exe') -h 127.0.0.1 -p 55433 -U postgres -Fc -f (Join-Path $wcDestination "$wcDatabase.dump") $wcDatabase
        if ($LASTEXITCODE -ne 0) { throw "Backup failed: $wcDatabase" }
        $wcTables = & (Join-Path $wcPg 'psql.exe') -h 127.0.0.1 -p 55433 -U postgres -d $wcDatabase -At -c "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename"
        if ($LASTEXITCODE -ne 0) { throw 'Could not read table names' }
        $wcParts = foreach ($wcTable in $wcTables) {
            if ($wcTable -notmatch '^[a-z0-9_]+$') { throw 'Unexpected table name' }
            "SELECT '$wcTable' AS name,count(*) AS n FROM public.`"$wcTable`""
        }
        $wcQuery = 'SELECT jsonb_object_agg(name,n) FROM (' + ($wcParts -join ' UNION ALL ') + ') counts'
        $wcJson = & (Join-Path $wcPg 'psql.exe') -h 127.0.0.1 -p 55433 -U postgres -d $wcDatabase -At -c $wcQuery
        if ($LASTEXITCODE -ne 0) { throw 'Could not capture table counts' }
        $wcCounts[$wcDatabase] = $wcJson | ConvertFrom-Json -AsHashtable
    }
    Copy-Item -LiteralPath (Join-Path $localDir 'raw') -Destination (Join-Path $wcDestination 'raw') -Recurse
    $wcFiles = @(Get-ChildItem -LiteralPath $wcDestination -Recurse -File | ForEach-Object {
        @{ path = [IO.Path]::GetRelativePath($wcDestination, $_.FullName); sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash }
    })
    @{ createdAt = (Get-Date).ToUniversalTime().ToString('o'); databases = $wcCounts; files = $wcFiles } |
        ConvertTo-Json -Depth 8 | Set-Content (Join-Path $wcDestination 'manifest.json') -Encoding utf8
    Set-Content (Join-Path $localDir 'latest-backup.path') $wcDestination
    Write-Host "Backup complete: $wcDestination"
} finally { $env:PGPASSWORD = $wcPreviousPassword }
