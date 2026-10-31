# Generate secrets once. Never overwrite credentials during restart or rebuild.
. "$PSScriptRoot/local-functions.ps1"
$wcSecrets = Join-Path $localDir 'secrets'
New-Item -ItemType Directory -Force $wcSecrets | Out-Null
foreach ($wcSecretName in @('service-key', 'admin-password')) {
    $wcSecretPath = Join-Path $wcSecrets $wcSecretName
    if (!(Test-Path -LiteralPath $wcSecretPath)) {
        $wcBytes = [Security.Cryptography.RandomNumberGenerator]::GetBytes(32)
        [IO.File]::WriteAllText($wcSecretPath, [Convert]::ToBase64String($wcBytes))
    }
}
if ($IsWindows) {
    $wcIdentity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    & icacls.exe $wcSecrets /inheritance:r /grant:r "${wcIdentity}:(OI)(CI)F" 'SYSTEM:(OI)(CI)F' /Q | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not restrict local secret permissions' }
} else {
    # Restrict host directory traversal while Compose mounts each readable secret into backend containers.
    & chmod 700 $wcSecrets
    if ($LASTEXITCODE -ne 0) { throw 'Could not restrict local secret directory' }
}
Write-Host 'Security files ready in .local/secrets. Initial administrator: WC_BOOTSTRAP_ADMIN_USER (default bheejun).'
Write-Host 'The initial password is in .local/secrets/admin-password; it is never printed by this script.'
