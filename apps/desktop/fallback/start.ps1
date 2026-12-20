# Alternate, host-first Windows launch for the verified Mygent source build.
param([switch]$CheckAccounts)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
$view = Join-Path $root 'target/windows-fallback'
$node = Join-Path $env:ProgramFiles 'nodejs/node.exe'
$sha = '14C768F33959DD5678C37BE4D8C31784F6821DEDD3B7FE49831858D6D1345623'
function Test-MygentNode($path) {
    return (Test-Path -LiteralPath $path) -and ((Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash -eq $sha)
}
if (!(Test-Path -LiteralPath (Join-Path $view 'MygentView.exe'))) { throw 'Run apps/desktop/fallback/build.ps1 first.' }
if (!(Test-MygentNode $node)) {
    $node = Join-Path $view 'node.exe'
    if (!(Test-MygentNode $node)) {
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $zip = [IO.Compression.ZipFile]::OpenRead((Join-Path $view 'host.zip'))
        try { [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry('node.exe'),$node,$true) }
        finally { $zip.Dispose() }
    }
    if (!(Test-MygentNode $node)) { throw 'Failed to verify private Node runtime.' }
}
$env:MYGENT_LAUNCHER = Join-Path $root 'target/release/mygent.exe'
$env:MYGENT_DATA = Join-Path $env:USERPROFILE '.mygent/desktop'
$env:NODE_OPTIONS = $null
$env:NODE_PATH = $null
$env:MYGENT_NATIVE_TOKEN = $null
$env:MYGENT_WEBVIEW_TEST = $null
$env:MYGENT_CHECK_ACCOUNTS = $null
$argsList = @('apps/desktop/shell/fallback.cjs','--start-view','--source')
$opt = @{}
if ($CheckAccounts) {
    $env:MYGENT_CHECK_ACCOUNTS = '1'
    $argsList = @('apps/desktop/fallback/test.mjs','--source')
    $opt = @{RedirectStandardOutput=(Join-Path $root 'target/recovery-test.log');RedirectStandardError=(Join-Path $root 'target/recovery-error.log')}
}
$p = Start-Process -FilePath $node -ArgumentList $argsList -WorkingDirectory $root -WindowStyle Hidden -PassThru -Wait @opt
if ($CheckAccounts) { Get-Content $opt.RedirectStandardOutput,$opt.RedirectStandardError }
if ($p.ExitCode -ne 0) { throw "Mygent failed to start ($($p.ExitCode)). Close other Mygent windows and check local port 17347." }
