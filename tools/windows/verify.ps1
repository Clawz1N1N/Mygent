# Read-only MSI checks. Do not start Windows Installer or modify the machine.
param([Parameter(Mandatory)][string]$Path, [Parameter(Mandatory)][string]$Stage, [string]$Launcher = 'target/release/mygent.exe')
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$installer = New-Object -ComObject WindowsInstaller.Installer
$database = $installer.OpenDatabase((Resolve-Path $Path).Path, 0)

function Read-MsiRows([string]$Query) {
    $count = $Query.Split(",").Count
    $view = $database.OpenView($Query)
    $null = $view.Execute()
    try {
        while ($record = $view.Fetch()) {
            $cells = for ($i = 1; $i -le $count; $i++) { $record.StringData($i) }
            $cells -join '|'
        }
    } finally { $null = $view.Close() }
}

function Assert-MsiRows($Rows, [string[]]$Expected) {
    foreach ($value in $Expected) {
        if ($Rows -notcontains $value) { throw "Missing installer entry $value" }
    }
}

$dialogs = Read-MsiRows 'SELECT `Dialog` FROM `Dialog`'
Assert-MsiRows $dialogs @('WelcomeDlg','InstallDirDlg','BrowseDlg','MygentOptions','VerifyReadyDlg','ProgressDlg','ExitDialog','CancelDlg','MaintenanceTypeDlg')
$sequence = Read-MsiRows 'SELECT `Action` FROM `InstallUISequence`'
Assert-MsiRows $sequence @('WelcomeDlg','ProgressDlg','ExitDialog','ExecuteAction')
$events = Read-MsiRows 'SELECT `Dialog_`,`Control_`,`Event`,`Argument` FROM `ControlEvent`'
Assert-MsiRows $events @(
    'WelcomeDlg|Next|NewDialog|InstallDirDlg',
    'InstallDirDlg|ChangeFolder|SpawnDialog|BrowseDlg',
    'InstallDirDlg|Next|NewDialog|MygentOptions',
    'MygentOptions|Back|NewDialog|InstallDirDlg',
    'MygentOptions|Next|NewDialog|VerifyReadyDlg',
    'VerifyReadyDlg|Back|NewDialog|MygentOptions',
    'VerifyReadyDlg|InstallNoShield|EndDialog|Return',
    'ExitDialog|Finish|EndDialog|Return'
)
Assert-MsiRows (Read-MsiRows 'SELECT `Property`,`Value` FROM `CheckBox`') @('MYGENT_MENU|1','MYGENT_DESKTOP|1')
Assert-MsiRows (Read-MsiRows 'SELECT `Component`,`Condition` FROM `Component`') @('Shortcut|MYGENT_MENU=1','DesktopLink|MYGENT_DESKTOP=1')
Assert-MsiRows (Read-MsiRows 'SELECT `Directory_`,`Target`,`Icon_` FROM `Shortcut`') @('ProgramMenuFolder|[#HostExe]|Mygent.ico','DesktopFolder|[#HostExe]|Mygent.ico')
Assert-MsiRows (Read-MsiRows 'SELECT `PropertyKey`,`PropVariantValue` FROM `MsiShortcutProperty`') @('System.AppUserModel.ID|Mygent.Desktop')
Assert-MsiRows (Read-MsiRows 'SELECT `Property`,`Value` FROM `Property`') @('UpgradeCode|{CA584852-27BD-4DC5-AB43-B07224DEEF1C}','WIXUI_INSTALLDIR|INSTALLFOLDER','ARPPRODUCTICON|Mygent.ico')
$cabinets = @(Read-MsiRows 'SELECT `Cabinet` FROM `Media`')
if (!$cabinets.Count -or ($cabinets -notlike '#*')) { throw 'MSI must contain all cabinets' }

Assert-MsiRows (Read-MsiRows 'SELECT `Directory`,`Directory_Parent`,`DefaultDir` FROM `Directory`') @('RUNTIME|INSTALLFOLDER|runtime')

function Compare-EmbeddedFile($Source, $Member) {
    $sourceHash = Get-FileHash -Algorithm SHA256 -LiteralPath $Source
    $packedHash = Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path "$Stage/export" $Member)
    if ($sourceHash.Hash -ne $packedHash.Hash) { throw "Incorrect embedded file $Member" }
}
Compare-EmbeddedFile 'apps/desktop/mygent.ico' 'Icon/Mygent.ico'
Compare-EmbeddedFile "$Stage/banner.bmp" 'Binary/WixUI_Bmp_Banner'
Compare-EmbeddedFile "$Stage/welcome.bmp" 'Binary/WixUI_Bmp_Dialog'
Compare-EmbeddedFile $Launcher 'File/HostExe'
$files = @(Read-MsiRows 'SELECT `File` FROM `File`')
$expectedFiles = @(Get-ChildItem -LiteralPath "$Stage/runtime" -File -Recurse)
if ($files.Count -ne $expectedFiles.Count + 1) { throw 'Unexpected number of packaged files' }
[xml]$package = Get-Content -LiteralPath "$Stage/check.wxs" -Raw
$embedded = @{}
foreach ($file in $package.SelectNodes("//*[local-name()='Directory' and @Id='RUNTIME']//*[local-name()='File']")) {
    $relative = $file.Name
    $directory = $file.ParentNode.ParentNode
    while ($directory.Id -ne 'RUNTIME') {
        $relative = Join-Path $directory.Name $relative
        $directory = $directory.ParentNode
    }
    $embedded[$relative] = $file.Id
}
foreach ($item in $expectedFiles) {
    $name = [IO.Path]::GetRelativePath("$Stage/runtime", $item.FullName)
    if (!$embedded.ContainsKey($name)) { throw "Runtime path missing in MSI: $name" }
    Compare-EmbeddedFile $item.FullName ('File/' + $embedded[$name])
}
Write-Output "Verified $($files.Count) MSI files, offline runtime, wizard flow, shortcut choices and application identity."
