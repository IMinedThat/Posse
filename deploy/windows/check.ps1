$ErrorActionPreference = 'Stop'
$exe = Join-Path $PSScriptRoot 'Personal AI Companion.exe'
$check = Start-Process -FilePath $exe -ArgumentList '--check' -PassThru -Wait
if ($check.ExitCode -ne 0) { throw 'No controller on the private tunnel at 127.0.0.1 port 4319.' }
$launch = Start-Process -FilePath $exe -PassThru -Wait
if ($launch.ExitCode -ne 0) { throw 'Failed to open the browser.' }
Write-Host 'Check Pair this device, pair one bot, exchange a message and revoke it from Bot settings.'
