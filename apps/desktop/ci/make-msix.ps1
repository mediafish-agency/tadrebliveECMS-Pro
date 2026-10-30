# Wrap the Tauri app's exe in a full-trust MSIX: repeatable, no Visual Studio. Tauri makes no MSIX itself.
# The Store package (desktop.yml, input store=true): unsigned, because Microsoft signs what the Store distributes. The spike also
# uses it, signs with a throwaway test certificate and never publishes. The identity below is the owner's real one, reserved in
# Partner Center (not secret; docs/OPS.md §20); a test certificate must carry the same CN= as its subject or the package will not install.
#   make-msix.ps1 -Exe <ecms-pro.exe> -Icons <src-tauri/icons> -Version 1.2.3 -Out <file.msix>
#                 [-Identity mediafish.ECMSPro] [-Publisher "CN=..."] [-Variant default|unvirtualized|excluded] [-Alias x.exe]
#   -Alias         a command-line alias: the spike's way to start the packaged app; the Store package has none
#   default        AppData writes are virtualized (Microsoft: removed with the package)
#   unvirtualized  desktop6:FileSystemWriteVirtualization disabled + the unvirtualizedResources restricted capability
#   excluded       only %LOCALAPPDATA%\live.tadreb.ecms\data unvirtualized (the Windows 11 syntax), same capability
param(
  [Parameter(Mandatory)] [string] $Exe,
  [Parameter(Mandatory)] [string] $Icons,
  [Parameter(Mandatory)] [string] $Version,
  [Parameter(Mandatory)] [string] $Out,
  [string] $Identity = 'mediafish.ECMSPro',
  [string] $Publisher = 'CN=371B97F0-5B68-46C5-8BCA-649E08DFE49B',
  [string] $PublisherDisplayName = 'mediafish',
  [ValidateSet('default', 'unvirtualized', 'excluded')] [string] $Variant = 'default',
  [string] $Alias = ''
)
$ErrorActionPreference = 'Stop'
if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw "Version must be x.y.z (the package adds .0): $Version" }

$sdk = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\makeappx.exe" | Sort-Object FullName -Descending | Select-Object -First 1
if (-not $sdk) { throw 'makeappx.exe not found: install the Windows SDK' }

$layout = Join-Path ([IO.Path]::GetTempPath()) ("msix-" + [guid]::NewGuid())
New-Item -ItemType Directory -Force -Path "$layout\Assets" | Out-Null
Copy-Item $Exe "$layout\ecms-pro.exe"
foreach ($i in 'StoreLogo.png', 'Square44x44Logo.png', 'Square150x150Logo.png') { Copy-Item (Join-Path $Icons $i) "$layout\Assets\$i" }

$props = ''
$caps = '<rescap:Capability Name="runFullTrust" />'
if ($Variant -eq 'unvirtualized') {
  $props = '<desktop6:FileSystemWriteVirtualization>disabled</desktop6:FileSystemWriteVirtualization>'
  $caps += '<rescap:Capability Name="unvirtualizedResources" />'
}
if ($Variant -eq 'excluded') {
  $props = '<virtualization:FileSystemWriteVirtualization><virtualization:ExcludedDirectories><virtualization:ExcludedDirectory>$(KnownFolder:LocalAppData)\live.tadreb.ecms\data</virtualization:ExcludedDirectory></virtualization:ExcludedDirectories></virtualization:FileSystemWriteVirtualization>'
  $caps += '<rescap:Capability Name="unvirtualizedResources" />'
}
$aliasExt = ''
if ($Alias) {
  $aliasExt = "<uap5:Extension Category=`"windows.appExecutionAlias`" Executable=`"ecms-pro.exe`" EntryPoint=`"Windows.FullTrustApplication`"><uap5:AppExecutionAlias><uap5:ExecutionAlias Alias=`"$Alias`" /></uap5:AppExecutionAlias></uap5:Extension>"
}

@"
<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:uap5="http://schemas.microsoft.com/appx/manifest/uap/windows10/5"
  xmlns:desktop="http://schemas.microsoft.com/appx/manifest/desktop/windows10"
  xmlns:desktop6="http://schemas.microsoft.com/appx/manifest/desktop/windows10/6"
  xmlns:virtualization="http://schemas.microsoft.com/appx/manifest/virtualization/windows10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap uap5 desktop desktop6 virtualization rescap">
  <Identity Name="$Identity" Publisher="$Publisher" Version="$Version.0" ProcessorArchitecture="x64" />
  <Properties>
    <DisplayName>ECMS Pro</DisplayName>
    <PublisherDisplayName>$PublisherDisplayName</PublisherDisplayName>
    <Logo>Assets\StoreLogo.png</Logo>
    $props
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.17763.0" MaxVersionTested="10.0.26100.0" />
  </Dependencies>
  <Resources>
    <Resource Language="ar-EG" />
    <Resource Language="en-US" />
  </Resources>
  <Applications>
    <Application Id="App" Executable="ecms-pro.exe" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements DisplayName="ECMS Pro" Description="ECMS Pro" BackgroundColor="transparent"
        Square150x150Logo="Assets\Square150x150Logo.png" Square44x44Logo="Assets\Square44x44Logo.png" />
      <Extensions>
        $aliasExt
        <desktop:Extension Category="windows.startupTask" Executable="ecms-pro.exe" EntryPoint="Windows.FullTrustApplication">
          <desktop:StartupTask TaskId="EcmsProAutostart" Enabled="false" DisplayName="ECMS Pro" />
        </desktop:Extension>
      </Extensions>
    </Application>
  </Applications>
  <Capabilities>$caps</Capabilities>
</Package>
"@ | Set-Content -Encoding UTF8 "$layout\AppxManifest.xml"

& $sdk.FullName pack /o /d $layout /p $Out /nv | Out-Host
if ($LASTEXITCODE -ne 0) { throw "makeappx failed: $LASTEXITCODE" }
Remove-Item -Recurse -Force $layout
Write-Output $Out
