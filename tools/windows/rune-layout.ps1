# Future installer input only. Takes an already verified, native x64 Rune GUI.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Binary,
    [Parameter(Mandatory)][string]$Runtime,
    [Parameter(Mandatory)][string]$Launcher
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = (Resolve-Path -LiteralPath "$PSScriptRoot/../..").Path
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$editor = (Get-Command editbin.exe -CommandType Application | Select-Object -First 1).Source
$platform = & $node -p "process.arch + ':' + process.versions.node.split('.')[0]"
if ($platform -ne 'x64:26') { throw 'Rune requires Node 26 x64 for the Windows host' }
if ((Test-Path -LiteralPath $Launcher) -or (Test-Path -LiteralPath $Runtime)) {
    throw 'A new staging directory is required'
}
$files = Get-Content -LiteralPath "$PSScriptRoot/rune-files.json" -Raw | ConvertFrom-Json
$null = New-Item -ItemType Directory -Path $Runtime
Copy-Item -LiteralPath $Binary -Destination "$Runtime/mygent-rune.exe"
foreach ($name in $files) {
    if ($name -notmatch '^(apps/desktop/shell|tools(/copilot)?)/[a-z0-9-]+\.(cjs|mjs|json)$') {
        throw 'Unexpected subscription host file'
    }
    $dest = Join-Path $Runtime $name
    $null = New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest)
    Copy-Item -LiteralPath (Join-Path $root $name) -Destination $dest
}
$config = Join-Path (Split-Path -Parent $Launcher) 'rune-sea.json'
@{
    main = "$PSScriptRoot/rune-entry.mjs"
    mainFormat = 'module'
    output = $Launcher
    execArgvExtension = 'none'
    disableExperimentalSEAWarning = $true
    useCodeCache = $false
} | ConvertTo-Json | Set-Content -LiteralPath $config -Encoding utf8NoBOM
& $node --build-sea $config
if ($LASTEXITCODE) { throw 'Unable to prepare the private Mygent host' }
& $editor /NOLOGO /SUBSYSTEM:WINDOWS $Launcher
if ($LASTEXITCODE) { throw 'Unable to configure GUI startup' }
