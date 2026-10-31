. "$PSScriptRoot/local-functions.ps1"
& "$PSScriptRoot/init-security.ps1"
if (!$env:WC_SERVICE_KEY_FILE -and !$env:WC_SERVICE_KEY) { $env:WC_SERVICE_KEY_FILE = Join-Path $localDir 'secrets/service-key' }
if (!$env:WC_BOOTSTRAP_ADMIN_PASSWORD_FILE) { $env:WC_BOOTSTRAP_ADMIN_PASSWORD_FILE = Join-Path $localDir 'secrets/admin-password' }
& "$PSScriptRoot/init-fixtures.ps1"
$java = (Get-Command java -ErrorAction Stop).Source
$backend = Join-Path $taskRoot 'backend'
$nativeBootstrap = Join-Path $localDir 'kafka.bootstrap'
if (!$env:KAFKA_BOOTSTRAP_SERVERS -and (Test-Path $nativeBootstrap)) {
    $env:KAFKA_BOOTSTRAP_SERVERS = (Get-Content $nativeBootstrap -Raw).Trim()
}
foreach ($service in @('control', 'ingestion', 'history', 'mapping')) {
    $jar = Join-Path $backend "$service-service/target/$service-service-0.1.0-SNAPSHOT.jar"
    if (!(Test-Path $jar)) { throw "Missing $jar. Build the backend first." }
    Start-WcProcess $service $java "-Xms128m -Xmx512m -jar `"$jar`"" $backend
}
Wait-WcHealth 8081 'control'
Wait-WcHealth 8082 'ingestion'
Wait-WcHealth 8083 'history'
Wait-WcHealth 8084 'mapping'
$vite = Join-Path $taskRoot 'frontend/node_modules/vite/bin/vite.js'
if (!(Test-Path $vite)) { throw 'Run npm ci in frontend first.' }
Start-WcProcess 'web' (Get-Command node -ErrorAction Stop).Source "`"$vite`" --host 127.0.0.1" (Join-Path $taskRoot 'frontend')
Wait-WcPort 5174 45 'web'
Write-Host 'WiseChronicle is ready: http://127.0.0.1:5174'
