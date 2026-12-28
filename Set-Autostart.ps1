[CmdletBinding(DefaultParameterSetName = 'Enable')]
param(
    [Parameter(Mandatory, ParameterSetName = 'Enable')][switch]$Enable,
    [Parameter(Mandatory, ParameterSetName = 'Disable')][switch]$Disable,
    [Parameter(ParameterSetName = 'Enable')][ValidateRange(1, 65535)][int]$Port = 8787,
    [Parameter(ParameterSetName = 'Enable')][switch]$Lan,
    [Parameter(ParameterSetName = 'Enable')][switch]$Open
)

$ErrorActionPreference = 'Stop'
$startup = [Environment]::GetFolderPath('Startup')
if (!$startup -or !(Test-Path -LiteralPath $startup -PathType Container)) {
    throw 'The Windows Startup folder is unavailable.'
}
$shortcutPath = Join-Path $startup 'Life Dashboard.lnk'
$description = 'Life Dashboard local server (managed by Set-Autostart.ps1)'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
if ((Test-Path -LiteralPath $shortcutPath) -and $shortcut.Description -ne $description) {
    throw 'A shortcut with this name already exists and is managed separately.'
}

if ($Disable) {
    if (Test-Path -LiteralPath $shortcutPath) { Remove-Item -LiteralPath $shortcutPath }
    Write-Output 'Life Dashboard autostart disabled.'
    return
}

$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source.Replace("'", "''")
$powershell = (Get-Command powershell.exe -CommandType Application | Select-Object -First 1).Source
$entry = (Join-Path $PSScriptRoot 'src/main.mjs').Replace("'", "''")
$command = "& '$node' '$entry' --port $Port"
if ($Lan) { $command += ' --lan' }
if ($Open) { $command += ' --open' }

$encodedCommand = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
$shortcut.TargetPath = $powershell
$shortcut.Arguments = "-NoProfile -WindowStyle Hidden -EncodedCommand $encodedCommand"
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.Description = $description
$shortcut.Save()
Write-Output 'Life Dashboard will start on the next Windows sign-in.'
