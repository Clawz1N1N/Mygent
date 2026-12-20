param(
    [string] $OutputDir,
    [string] $Package
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
if (!$OutputDir) { $OutputDir = Join-Path $root 'target/windows-fallback' }
$output = (New-Item -ItemType Directory -Force -Path $OutputDir).FullName
$version = '1.0.4370.26'
$hash = '1C0DACAC84B70109B3FD42F90C53A0BA942ABC3A87590D7A4E0CCD86E4A06CF4'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if (!(Test-Path -LiteralPath $compiler)) { throw '.NET Framework 4.8 compiler is required' }
if (!$Package) {
    $cache = (New-Item -ItemType Directory -Force -Path (Join-Path $root 'target/nuget')).FullName
    $Package = Join-Path $cache "microsoft.web.webview2.$version.nupkg"
    if (!(Test-Path -LiteralPath $Package)) {
        $tmp = "$Package.$([Guid]::NewGuid().ToString('N')).tmp"
        Invoke-WebRequest -UseBasicParsing -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg" -OutFile $tmp
        if ((Get-FileHash -Algorithm SHA256 -LiteralPath $tmp).Hash -ne $hash) { throw 'Invalid WebView2 download' }
        Move-Item -LiteralPath $tmp -Destination $Package
    }
}
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $Package).Hash -ne $hash) { throw 'WebView2 SDK checksum mismatch' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Package).Path)
$entries = @{
    'lib/net462/Microsoft.Web.WebView2.Core.dll' = 'Microsoft.Web.WebView2.Core.dll'
    'lib/net462/Microsoft.Web.WebView2.WinForms.dll' = 'Microsoft.Web.WebView2.WinForms.dll'
    'runtimes/win-x64/native/WebView2Loader.dll' = 'WebView2Loader.dll'
    'LICENSE.txt' = 'WEBVIEW2-LICENSE.txt'
    'NOTICE.txt' = 'WEBVIEW2-NOTICE.txt'
}
try {
    foreach ($entry in $entries.GetEnumerator()) {
        [IO.Compression.ZipFileExtensions]::ExtractToFile($zip.GetEntry($entry.Key), (Join-Path $output $entry.Value), $true)
    }
} finally { $zip.Dispose() }
# Distribute a verified, private Node host. No npm, package manager or global install.
$nodeName = 'node-v26.14.0-win-x64'
$nodeZip = Join-Path $root "target/$nodeName.zip"
if (!(Test-Path -LiteralPath $nodeZip)) {
    $nodeTemp = "$nodeZip.$([Guid]::NewGuid().ToString('N')).tmp"
    Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/v26.14.0/$nodeName.zip" -OutFile $nodeTemp
    Move-Item -LiteralPath $nodeTemp -Destination $nodeZip
}
if ((Get-FileHash -LiteralPath $nodeZip).Hash -ne '3A86E25CDDBF8D669289F91130C59BA6B0D4A0F4726A5A1D85F26EA50806920C') { throw 'Invalid Node distribution' }
$bundle = [IO.Compression.ZipFile]::OpenRead($nodeZip)
try {
    $stage = Join-Path $root "target/host-$([Guid]::NewGuid().ToString('N')).zip"
    $packed = [IO.Compression.ZipFile]::Open($stage,[IO.Compression.ZipArchiveMode]::Create)
    try {
        $src = $bundle.GetEntry("$nodeName/node.exe").Open()
        $dest = $packed.CreateEntry('node.exe').Open()
        try { $src.CopyTo($dest) } finally { $dest.Dispose(); $src.Dispose() }
    } finally { $packed.Dispose() }
    Move-Item -LiteralPath $stage -Destination (Join-Path $output 'host.zip') -Force
    [IO.Compression.ZipFileExtensions]::ExtractToFile($bundle.GetEntry("$nodeName/LICENSE"),(Join-Path $output 'NODE-LICENSE.txt'),$true)
} finally { $bundle.Dispose() }
$icon = (Resolve-Path (Join-Path $PSScriptRoot '../mygent.ico')).Path
& $compiler /nologo /target:winexe /platform:x64 /optimize+ /utf8output /warnaserror+ `
    "/win32icon:$icon" "/out:$output/MygentView.exe" /r:System.Windows.Forms.dll /r:System.Drawing.dll `
    "/r:$output/Microsoft.Web.WebView2.Core.dll" "/r:$output/Microsoft.Web.WebView2.WinForms.dll" `
    /r:System.Web.Extensions.dll (Join-Path $PSScriptRoot 'MygentView.cs') (Join-Path $PSScriptRoot 'SiteWindow.cs')
if ($LASTEXITCODE -ne 0) { throw 'WebView2 fallback build failed' }
Write-Output (Join-Path $output 'MygentView.exe')
