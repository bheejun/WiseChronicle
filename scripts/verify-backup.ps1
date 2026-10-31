param([Parameter(Mandatory=$true)][string]$BackupPath)
. "$PSScriptRoot/local-functions.ps1"
$wcBackup = (Resolve-Path -LiteralPath $BackupPath).Path
$wcManifest = Get-Content -LiteralPath (Join-Path $wcBackup 'manifest.json') -Raw | ConvertFrom-Json -AsHashtable
foreach ($wcFile in $wcManifest.files) {
    $wcFilePath = [IO.Path]::GetFullPath((Join-Path $wcBackup $wcFile.path))
    if (!$wcFilePath.StartsWith($wcBackup + [IO.Path]::DirectorySeparatorChar)) { throw 'Backup file is outside its manifest directory' }
    if ((Get-FileHash -LiteralPath $wcFilePath -Algorithm SHA256).Hash -ne $wcFile.sha256) { throw "Checksum failed: $($wcFile.path)" }
}
$wcPg = Find-PostgresBin
$wcPreviousPassword = $env:PGPASSWORD
$wcVerified = 0
try {
    if (!$env:PGPASSWORD) { $env:PGPASSWORD = 'local-postgres' }
    foreach ($wcDatabase in $wcManifest.databases.Keys) {
        if ($wcDatabase -notin @('wc_control','wc_ingestion','wc_history','wc_mapping','wc_fixture')) { throw 'Unexpected database in manifest' }
        $wcScratch = 'wc_restore_verify_' + [guid]::NewGuid().ToString('N')
        & (Join-Path $wcPg 'createdb.exe') -h 127.0.0.1 -p 55433 -U postgres $wcScratch
        if ($LASTEXITCODE -ne 0) { throw 'Cannot create isolated restore database' }
        try {
            & (Join-Path $wcPg 'pg_restore.exe') -h 127.0.0.1 -p 55433 -U postgres --no-owner --no-privileges --exit-on-error -d $wcScratch (Join-Path $wcBackup "$wcDatabase.dump")
            if ($LASTEXITCODE -ne 0) { throw "Restore failed: $wcDatabase" }
            foreach ($wcTable in $wcManifest.databases[$wcDatabase].Keys) {
                if ($wcTable -notmatch '^[a-z0-9_]+$') { throw 'Unexpected table name' }
                $wcCount = & (Join-Path $wcPg 'psql.exe') -h 127.0.0.1 -p 55433 -U postgres -d $wcScratch -At -c "SELECT count(*) FROM public.`"$wcTable`""
                if ($LASTEXITCODE -ne 0 -or [long]$wcCount -ne [long]$wcManifest.databases[$wcDatabase][$wcTable]) { throw "Restore row count mismatch: $wcDatabase / $wcTable" }
                $wcVerified++
            }
            Write-Host "PASS restored $wcDatabase into an isolated verification database"
        } finally {
            # This exact database was successfully created above; production databases are never dropped.
            if ($wcScratch -notmatch '^wc_restore_verify_[a-f0-9]{32}$') { throw 'Invalid restore verification database name' }
            & (Join-Path $wcPg 'dropdb.exe') -h 127.0.0.1 -p 55433 -U postgres $wcScratch
            if ($LASTEXITCODE -ne 0) { throw 'Could not clean up the restore verification database' }
        }
    }
    Write-Host "PASS $wcVerified table counts and $($wcManifest.files.Count) backup file checksums"
} finally { $env:PGPASSWORD = $wcPreviousPassword }
