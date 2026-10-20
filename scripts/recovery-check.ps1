# Run after scripts/smoke.mjs in the native Windows environment.
. "$PSScriptRoot/local-functions.ps1"
$saved = Get-Content (Join-Path $localDir 'history.process.json') -Raw | ConvertFrom-Json
Assert-WcProcess 'history'
if ($saved.workspace -ne $taskRoot) { throw 'Unexpected process workspace' }
Stop-Process -Id $saved.id
try {
    & node (Join-Path $PSScriptRoot 'recovery.mjs') enqueue
    if ($LASTEXITCODE -ne 0) { throw 'Offline ingestion check failed' }
} finally {
    & "$PSScriptRoot/start-apps.ps1"
}
& node (Join-Path $PSScriptRoot 'recovery.mjs') verify
if ($LASTEXITCODE -ne 0) { throw 'Consumer recovery check failed' }
