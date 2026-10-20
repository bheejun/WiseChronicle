$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path $PSScriptRoot -Parent
$repo = Join-Path $taskRoot 'fixtures/git'
if (Test-Path (Join-Path $repo '.git')) { return }
New-Item -ItemType Directory -Force $repo | Out-Null
git -C $repo init -b main
if ($LASTEXITCODE -ne 0) { throw 'Git fixture initialization failed.' }
Set-Content (Join-Path $repo 'payment.txt') 'Payment service: initial version' -Encoding utf8
git -C $repo add payment.txt
git -C $repo -c user.name=Fixture -c user.email=fixture@example.invalid commit -m 'Initialize payment service fixture'
Add-Content (Join-Path $repo 'payment.txt') 'Retry failed payments with a correlation id.' -Encoding utf8
git -C $repo add payment.txt
git -C $repo -c user.name=Fixture -c user.email=fixture@example.invalid commit -m 'Add payment retry correlation'
if ($LASTEXITCODE -ne 0) { throw 'Git fixture commit failed.' }
