# Run under PowerShell 7 on Windows with a verified native GUI as input.
[CmdletBinding()]
param(
    [string]$RuneBinary,
    [string]$Portable,
    [string]$RuntimeZip = 'target/runtime6/win.zip',
    [string]$WixZip = 'target/wix5.zip',
    [string]$UiZip = 'target/wix5-ui.zip',
    [string]$Output = 'target/Mygent-windows-x64.msi'
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($Portable -and !$RuneBinary) { throw 'Portable host requires a Rune GUI' }
if (!$IsWindows) { throw 'The MSI build requires Windows' }

function Get-VerifiedPackage($Path, $Uri, $Hash) {
    if (!(Test-Path -LiteralPath $Path -PathType Leaf)) {
        $null = New-Item -Type Directory -Path (Split-Path -Parent $Path) -Force
        Invoke-WebRequest $Uri -OutFile $Path -MaximumRetryCount 3
    }
    if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne $Hash) {
        throw "Refusing unverified archive $Path"
    }
}

function New-SetupArt($IconPath, $Folder) {
    Add-Type -AssemblyName System.Drawing
    foreach ($size in 42, 90) {
        $banner = $size -eq 42
        $height = if ($banner) { 58 } else { 312 }
        $name = if ($banner) { 'banner.bmp' } else { 'welcome.bmp' }
        $image = [Drawing.Bitmap]::new(493, $height, [Drawing.Imaging.PixelFormat]::Format24bppRgb)
        $canvas = [Drawing.Graphics]::FromImage($image)
        $icon = [Drawing.Icon]::new($IconPath, 256, 256)
        $panel = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(27,27,26))
        try {
            $canvas.Clear([Drawing.Color]::White)
            if ($banner) {
                $canvas.DrawIcon($icon, [Drawing.Rectangle]::new(438, 8, $size, $size))
            } else {
                $canvas.FillRectangle($panel, 0, 0, 164, $height)
                $canvas.DrawIcon($icon, [Drawing.Rectangle]::new(37, 100, $size, $size))
            }
            $image.Save((Join-Path $Folder $name), [Drawing.Imaging.ImageFormat]::Bmp)
        } finally {
            $panel.Dispose()
            $icon.Dispose()
            $canvas.Dispose()
            $image.Dispose()
        }
    }
}

function New-RuntimeComponents($Root, $Destination) {
    # Stable component identifiers for upgrades. One file per component, with
    # HKCU key paths for the per-user MSI and no external cabinet files.
    $contents = [Text.StringBuilder]::new()
    $null = $contents.AppendLine('<Wix xmlns="http://wixtoolset.org/schemas/v4/wxs"><Fragment><ComponentGroup Id="RuntimeFiles" Directory="RUNTIME">')
    foreach ($file in (Get-ChildItem $Root -File -Recurse | Sort-Object FullName)) {
        $relative = [IO.Path]::GetRelativePath($Root, $file.FullName)
        if ($relative -notmatch '^[a-zA-Z0-9._\\-]+$') { throw "Unexpected runtime path $relative" }
        $hash = [Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes("Mygent/runtime/$relative"))
        $guid = [guid]::new([byte[]]$hash[0..15])
        $id = 'Rtc_' + $guid.ToString('N')
        $sub = [IO.Path]::GetDirectoryName($relative)
        $attribute = if ($sub) { ' Subdirectory="' + $sub + '"' } else { '' }
        $null = $contents.AppendLine(@"
<Component Id="$id" Guid="$guid"$attribute>
  <File Id="F$id" Source="`$(var.Runtime)/$relative" />
  <RegistryValue Root="HKCU" Key="Software\Mygent\Runtime" Name="$id" Type="integer" Value="1" KeyPath="yes" />
  <RemoveFolder Id="Rm$id" On="uninstall" />
</Component>
"@)
    }
    $null = $contents.AppendLine('</ComponentGroup></Fragment></Wix>')
    Set-Content -LiteralPath $Destination -Value $contents.ToString() -Encoding utf8
}

$originalTemp, $originalTmp, $originalRollForward = $env:TEMP, $env:TMP, $env:DOTNET_ROLL_FORWARD
Push-Location (Join-Path $PSScriptRoot '../..')
try {
    $env:DOTNET_ROLL_FORWARD = 'Major'
    $version = (Select-String -Path 'apps/desktop/Cargo.toml' -Pattern '^version = "(\d+\.\d+\.\d+)"$').Matches.Groups[1].Value
    Get-VerifiedPackage $WixZip 'https://api.nuget.org/v3-flatcontainer/wix/5.0.2/wix.5.0.2.nupkg' 'F30EF0C74E2A986126539C5780BE93AC24E8136EAF723B1937B26272703AE173'
    Get-VerifiedPackage $UiZip 'https://api.nuget.org/v3-flatcontainer/wixtoolset.ui.wixext/5.0.2/wixtoolset.ui.wixext.5.0.2.nupkg' '5EF2C707614B9F70B6BBADD2D4ABCB4124EFEE215E9B16BFBC80113079A604C7'
    if (!$RuneBinary) { Get-VerifiedPackage $RuntimeZip 'https://github.com/electron/electron/releases/download/v45.8.1/electron-v45.8.1-win32-x64.zip' '79952D052EFE63056A11E868B1261585222A2BAD42591D92EE90E7C0E10D1178' }
    $stage = (New-Item -Type Directory -Path ('target/msi-' + (New-Guid))).FullName
    $env:TEMP = $env:TMP = $stage
    $runtime = Join-Path $stage 'runtime'
    Expand-Archive -LiteralPath $WixZip -DestinationPath "$stage/wix"
    Expand-Archive -LiteralPath $UiZip -DestinationPath "$stage/ui"
    $launcher = 'target/release/mygent.exe'
    if ($RuneBinary) {
        $launcher = Join-Path $stage 'mygent.exe'
        & "$PSScriptRoot/rune-layout.ps1" -Binary $RuneBinary -Runtime $runtime -Launcher $launcher -Portable $Portable
    } else {
        Expand-Archive -LiteralPath $RuntimeZip -DestinationPath $runtime
        if (!(Test-Path -LiteralPath "$runtime/electron.exe")) { throw 'Missing desktop runtime' }
    }
    New-SetupArt (Resolve-Path 'apps/desktop/mygent.ico').Path $stage
    New-RuntimeComponents $runtime "$stage/runtime.wxs"
    $wix = "$stage/wix/tools/net6.0/any/wix.exe"
    & $wix build -arch x64 -ext "$stage/ui/wixext5/WixToolset.UI.wixext.dll" `
        -d "HostBinary=$launcher" -d "Runtime=$runtime" -d "Version=$version" -d "Art=$stage" -intermediateFolder "$stage/obj" `
        'tools/windows/Mygent.wxs' "$stage/runtime.wxs" -pdbtype none -o $Output
    if ($LASTEXITCODE) { throw "MSI packaging failed with exit code $LASTEXITCODE" }
    & $wix msi decompile -x "$stage/export" -o "$stage/check.wxs" $Output
    if ($LASTEXITCODE) { throw 'Cannot inspect the embedded installer files' }
    & "$PSScriptRoot/verify.ps1" -Path $Output -Stage $stage -Launcher $launcher
    $checked = (Resolve-Path -LiteralPath $stage).Path
    if ((Split-Path -Parent $checked) -eq (Join-Path $PWD 'target') -and
        (Split-Path -Leaf $checked) -match '^msi-[a-f0-9-]{36}$' -and
        !(Get-Item -LiteralPath $checked).LinkType) {
        Remove-Item -LiteralPath $checked -Recurse -Force
    }
} finally {
    $env:TEMP, $env:TMP, $env:DOTNET_ROLL_FORWARD = $originalTemp, $originalTmp, $originalRollForward
    Pop-Location
}
