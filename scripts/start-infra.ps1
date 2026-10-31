# Native Windows development environment with persistent PostgreSQL and Kafka.
. "$PSScriptRoot/local-functions.ps1"
$pgBin = Find-PostgresBin
$pgData = Join-Path $localDir 'postgres'
if (!(Test-Path (Join-Path $pgData 'PG_VERSION'))) {
    & (Join-Path $pgBin 'initdb.exe') -D $pgData -U postgres --auth=trust --encoding=UTF8 --locale=C
    if ($LASTEXITCODE -ne 0) { throw 'initdb failed' }
}
& (Join-Path $pgBin 'pg_ctl.exe') -D $pgData status 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) {
    & (Join-Path $pgBin 'pg_ctl.exe') -D $pgData -l (Join-Path $localDir 'postgres.log') -o '-p 55433 -h 127.0.0.1' -w start
    if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL start failed' }
}
$initialized = Join-Path $localDir 'postgres.initialized'
if (!(Test-Path $initialized)) {
    & (Join-Path $pgBin 'psql.exe') -h 127.0.0.1 -p 55433 -U postgres -d postgres -v ON_ERROR_STOP=1 -c "ALTER USER postgres PASSWORD 'local-postgres';" -f (Join-Path $taskRoot 'infra/postgres/init.sql')
    if ($LASTEXITCODE -ne 0) { throw 'Database initialization failed' }
    # Require passwords for subsequent connections; the initial trust setting is bootstrap only.
    $hba = Join-Path $pgData 'pg_hba.conf'
    (Get-Content $hba -Raw).Replace('trust', 'scram-sha-256') | Set-Content $hba -Encoding utf8
    & (Join-Path $pgBin 'pg_ctl.exe') -D $pgData reload
    Set-Content $initialized 'initialized'
}
if (!(Test-Path (Join-Path $taskRoot 'backend/local-kafka/target/dependency'))) {
    throw 'Build the backend first: cd backend; .\mvnw.cmd package'
}
$previousPgPassword = $env:PGPASSWORD
try {
    $env:PGPASSWORD = 'local-postgres'
    & (Join-Path $pgBin 'psql.exe') -h 127.0.0.1 -p 55433 -U postgres -d postgres -v ON_ERROR_STOP=1 -f (Join-Path $taskRoot 'infra/postgres/mapping-bootstrap.sql')
    if ($LASTEXITCODE -ne 0) { throw 'Mapping database bootstrap failed' }
} finally { $env:PGPASSWORD = $previousPgPassword }
$java = (Get-Command java -ErrorAction Stop).Source
$classpath = Join-Path $taskRoot 'backend/local-kafka/target/classes'
$dependencies = Join-Path $taskRoot 'backend/local-kafka/target/dependency/*'
Start-WcProcess 'kafka' $java "-Xms256m -Xmx768m -cp `"$classpath;$dependencies`" io.wisechronicle.dev.LocalKafka" $taskRoot
$deadline = (Get-Date).AddSeconds(45)
$bootstrap = $null
while ((Get-Date) -lt $deadline) {
    Assert-WcProcess 'kafka'
    $ready = Get-Content (Join-Path $localDir 'kafka.out.log') -ErrorAction SilentlyContinue |
        Select-String '^LOCAL_KAFKA_READY (.+)$' | Select-Object -Last 1
    if ($ready) { $bootstrap = $ready.Matches[0].Groups[1].Value; break }
    Start-Sleep -Milliseconds 500
}
if (!$bootstrap) { throw 'Kafka did not become ready. See .local/kafka.*.log.' }
Set-Content (Join-Path $localDir 'kafka.bootstrap') $bootstrap -Encoding utf8
Write-Host "PostgreSQL: 127.0.0.1:55433 | Kafka: $bootstrap | durable data: .local/postgres, .local/kafka, .local/raw"
