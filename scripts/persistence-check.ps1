# Run after auth-smoke.mjs. All application state remains on disk.
. "$PSScriptRoot/local-functions.ps1"
Set-Location $taskRoot
$wcClasspath = 'backend/local-kafka/target/classes;backend/local-kafka/target/dependency/*'
node scripts/persistence-check.mjs seed
if ($LASTEXITCODE -ne 0) { throw 'Could not capture persistence baseline' }
java -cp $wcClasspath io.wisechronicle.dev.KafkaState seed '127.0.0.1:19092' '.local/kafka-persistence.properties'
if ($LASTEXITCODE -ne 0) { throw 'Kafka probe failed' }
& "$PSScriptRoot/stop-local.ps1"
& "$PSScriptRoot/start-infra.ps1"
java -cp $wcClasspath io.wisechronicle.dev.KafkaState verify '127.0.0.1:19092' '.local/kafka-persistence.properties'
if ($LASTEXITCODE -ne 0) { throw 'Kafka state did not survive restart' }
& "$PSScriptRoot/start-apps.ps1"
node scripts/persistence-check.mjs verify
if ($LASTEXITCODE -ne 0) { throw 'Application state did not survive restart' }
