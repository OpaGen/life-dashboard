param(
    [ValidateRange(1, 65535)][int]$Port = 8787,
    [switch]$Lan,
    [switch]$Open
)

$ErrorActionPreference = 'Stop'
$node = Get-Command node.exe -CommandType Application | Select-Object -First 1
$dashboardEntry = Join-Path $PSScriptRoot 'src/main.mjs'
$dashboardArguments = @($dashboardEntry, '--port', "$Port")
if ($Lan) { $dashboardArguments += '--lan' }
if ($Open) { $dashboardArguments += '--open' }

& $node.Source @dashboardArguments
exit $LASTEXITCODE
