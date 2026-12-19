# Exercise the actual MSI on a disposable, GitHub-hosted Windows runner.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Path)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (!$IsWindows -or $env:GITHUB_ACTIONS -ne 'true' -or $env:MYGENT_RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'This test is reserved for a fresh GitHub-hosted Windows runner.'
}
$msi = (Resolve-Path -LiteralPath $Path).Path
$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Mygent.lnk'
$desktop = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Mygent.lnk'
if ((Test-Path -LiteralPath $menu) -or (Test-Path -LiteralPath $desktop) -or (Test-Path 'HKCU:\Software\Mygent')) {
    throw 'Expected a clean runner without an existing installation.'
}

function Invoke-Installer([string]$Options) {
    $log = Join-Path $env:RUNNER_TEMP ('msi-' + (New-Guid) + '.log')
    $process = Start-Process -WindowStyle Hidden -FilePath "$env:SystemRoot/System32/msiexec.exe" `
        -ArgumentList "$Options /qn /norestart /L*v `"$log`"" -Wait -PassThru
    if ($process.ExitCode -ne 0) {
        Select-String -LiteralPath $log -Pattern 'Return value 3' -Context 8,2
        throw "MSI failed with code $($process.ExitCode)"
    }
}

$shell = New-Object -ComObject WScript.Shell
foreach ($choices in @('default','desktop','both','neither')) {
    $directory = Join-Path $env:RUNNER_TEMP "Mygent test $choices"
    $exe = Join-Path $directory 'mygent.exe'
    $wantMenu = $choices -in 'default','both'
    $wantDesktop = $choices -in 'desktop','both'
    $flags = ''
    if (!$wantMenu) { $flags += ' MYGENT_MENU=0' }
    if ($wantDesktop) { $flags += ' MYGENT_DESKTOP=1' }
    Invoke-Installer "/i `"$msi`" INSTALLFOLDER=`"$directory`"$flags"
    try {
        if ((Get-FileHash -LiteralPath $exe).Hash -ne (Get-FileHash 'target/release/mygent.exe').Hash) {
            throw 'The installed launcher differs from the verified build.'
        }
        foreach ($member in 'runtime/electron.exe','runtime/resources.pak','runtime/locales/en-US.pak') {
            if (!(Test-Path -LiteralPath (Join-Path $directory $member))) { throw "Missing $member" }
        }
        foreach ($link in $menu, $desktop) {
            $expected = if ($link -eq $menu) { $wantMenu } else { $wantDesktop }
            if ((Test-Path -LiteralPath $link) -ne $expected) { throw "Wrong shortcut choice for $link" }
            if ($expected -and $shell.CreateShortcut($link).TargetPath -ne $exe) { throw "Wrong shortcut target for $link" }
        }
    } finally {
        Invoke-Installer "/x `"$msi`""
    }
    foreach ($item in $menu, $desktop, $exe, (Join-Path $directory 'runtime/electron.exe')) {
        if (Test-Path -LiteralPath $item) { throw "Uninstall left $item behind." }
    }
    Write-Output "Verified per-user $choices shortcut choices, custom folder, runtime files and uninstall."
}
