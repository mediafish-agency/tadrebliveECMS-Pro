# The D1 Windows spike (.github/workflows/desktop.yml, input spike=true; windows-latest, unsigned build, no secret).
# Everything here happens on a throwaway runner: the self-signed test certificate (the subject of the owner's Store identity,
# which an MSIX must match; not a certificate of the owner's) and its private key die with the VM, the signed
# copies are not uploaded and nothing is published. Findings go to <OutDir>\results.json, read into apps/desktop/README.md.
param(
  [Parameter(Mandatory)] [string] $Setup,      # the generic NSIS installer (0.2.0)
  [Parameter(Mandatory)] [string] $SetupNext,  # the same app as 0.2.1, for the upgrade path
  [Parameter(Mandatory)] [string] $AppExe,     # target\release\ecms-pro.exe (built with --features ci-selftest)
  [Parameter(Mandatory)] [string] $Icons,
  [Parameter(Mandatory)] [string] $OutDir,
  [string] $DesktopDir = ''                    # apps/desktop: rebuild once through the eSigner wiring, with a stand-in tool
)
$ErrorActionPreference = 'Continue'
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$results = [ordered]@{}
function Save { $results | ConvertTo-Json -Depth 12 | Set-Content -Encoding UTF8 (Join-Path $OutDir 'results.json') }
function Rec($k, $v) { $results[$k] = $v; Save; Write-Host "== $k : $($v | ConvertTo-Json -Depth 6 -Compress)" }
function Try-Step($name, [scriptblock] $body) {
  try { & $body } catch { Rec "$name.ERROR" "$($_.Exception.Message) @ $($_.InvocationInfo.ScriptLineNumber)" }
}

$TIE = 'HKCU:\Software\live.tadreb.ecms'
$INST = Join-Path $env:LOCALAPPDATA 'ECMS Pro'
$work = Join-Path $env:RUNNER_TEMP 'spike'
New-Item -ItemType Directory -Force -Path $work | Out-Null
function Tie { (Get-ItemProperty $TIE -Name InstallerName -ErrorAction SilentlyContinue).InstallerName }
# A step that would hang (a dialog nobody can answer on a runner) is itself a finding: killed after 4 minutes, reported as such.
function Run-Timed($file, $args2, $seconds = 240) {
  $p = Start-Process -FilePath $file -ArgumentList $args2 -PassThru
  if (-not $p.WaitForExit($seconds * 1000)) {
    Get-Process | Where-Object { $_.Path -eq $file } | Stop-Process -Force -ErrorAction SilentlyContinue
    Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
    return "HUNG: killed after $seconds s"
  }
  return $p.ExitCode
}
function Run-Setup($file, $args2) { return (Run-Timed $file $args2) }
# Plain strings: Get-Content's carry PSProvider, PSDrive and more, and ConvertTo-Json -Depth 12 on those never finishes (runs 2 and 3 died there).
function Read-Lines($path) { if (Test-Path $path) { return [IO.File]::ReadAllLines($path) } else { return @() } }
# Anything else that could block forever runs in a job of its own.
function Timed([scriptblock] $block, [object[]] $argv = @(), [int] $seconds = 60) {
  $j = Start-Job -ScriptBlock $block -ArgumentList $argv
  if (Wait-Job $j -Timeout $seconds) { $r = Receive-Job $j -ErrorAction SilentlyContinue | ForEach-Object { "$_" }; Remove-Job $j -Force; return $r }
  Stop-Job $j -ErrorAction SilentlyContinue; Remove-Job $j -Force -ErrorAction SilentlyContinue
  return "HUNG: gave up after $seconds s"
}
function Named($src, $name) { $dir = Join-Path $work ([guid]::NewGuid()); New-Item -ItemType Directory -Path $dir | Out-Null; $to = Join-Path $dir $name; Copy-Item $src $to; return $to }
function Installed-Version { (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ECMS Pro' -ErrorAction SilentlyContinue).DisplayVersion }

Rec 'env' ([ordered]@{ os = (Get-CimInstance Win32_OperatingSystem).Caption; build = [Environment]::OSVersion.Version.ToString(); psv = $PSVersionTable.PSVersion.ToString(); elevated = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole('Administrators') })
Rec 'setupBytes' (Get-Item $Setup).Length

# ------------------------------------------------------------------------------------------- 1. the installer's name
Try-Step 'nsis' {
  $cases = @(
    @{ name = 'ECMS-Pro-Setup-demo.exe'; want = 'ECMS-Pro-Setup-demo.exe'; why = 'as served' },
    @{ name = 'ecms-pro-0.2.0-x64-setup.exe'; want = 'ECMS-Pro-Setup-demo.exe'; why = 'the generic file keeps the tie it found' },
    @{ name = 'ECMS-Pro-Setup-demo (1).exe'; want = 'ECMS-Pro-Setup-demo (1).exe'; why = 'a browser''s rename (Chrome, Edge)' },
    @{ name = 'ECMS-Pro-Setup-demo(2).exe'; want = 'ECMS-Pro-Setup-demo(2).exe'; why = 'a browser''s rename (Firefox)' },
    @{ name = 'ecms-pro-setup-other.EXE'; want = 'ecms-pro-setup-other.EXE'; why = 'another center; the name in another case' }
  )
  $out = @()
  foreach ($c in $cases) {
    $code = Run-Setup (Named $Setup $c.name) '/S'
    $got = Tie
    $out += [ordered]@{ ran = $c.name; exit = $code; recorded = $got; expected = $c.want; pass = ($got -ceq $c.want); why = $c.why }
  }
  Rec 'nsis.names' $out
}

# ------------------------------------------------------------------------------------------- 2. update vs uninstall
Try-Step 'nsisUpdate' {
  New-Item -ItemType Directory -Force -Path "$env:LOCALAPPDATA\live.tadreb.ecms" | Out-Null
  Set-Content "$env:LOCALAPPDATA\live.tadreb.ecms\keep.txt" 'app data'
  Run-Setup (Named $Setup 'ECMS-Pro-Setup-demo.exe') '/S' | Out-Null
  $before = Tie; $vBefore = Installed-Version

  # the old uninstaller as an update runs it (installer.nsi: /UPDATE)
  $u = Run-Timed "$INST\uninstall.exe" "/S /UPDATE _?=$INST"
  $afterOldUninstaller = Tie
  Run-Setup (Named $Setup 'ECMS-Pro-Setup-demo.exe') '/S' | Out-Null

  # what tauri-plugin-updater runs: the new generic file, passive, /UPDATE (updater.rs install_inner)
  $code = Run-Setup (Named $SetupNext 'ecms-pro-0.2.1-x64-setup.exe') '/P /UPDATE'
  Start-Sleep 3
  Rec 'nsis.update' ([ordered]@{ tieBefore = $before; versionBefore = $vBefore; oldUninstallerExit = $u; tieAfterOldUninstallerWithUPDATE = $afterOldUninstaller; updateExit = $code; versionAfter = (Installed-Version); tieAfterUpdate = (Tie); appDataKept = (Test-Path "$env:LOCALAPPDATA\live.tadreb.ecms\keep.txt") })

  # a downgrade or the same version from a generic file must not lose it either; then a real uninstall removes it
  $u2 = Run-Timed "$INST\uninstall.exe" "/S _?=$INST"
  Rec 'nsis.uninstall' ([ordered]@{ exit = $u2; tieAfter = (Tie); exeGone = (-not (Test-Path "$INST\ecms-pro.exe")); appDataAfterSilentUninstall = (Test-Path "$env:LOCALAPPDATA\live.tadreb.ecms\keep.txt") })
}

# ------------------------------------------------------------------------------------------- 3. a signed copy, renamed
$thumb = $null
Try-Step 'signed' {
  $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject 'CN=371B97F0-5B68-46C5-8BCA-649E08DFE49B' -FriendlyName 'ECMS CI throwaway test certificate' -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddDays(2) -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
  $script:thumb = $cert.Thumbprint
  $cer = Join-Path $work 'throwaway.cer'
  Export-Certificate -Cert $cert -FilePath $cer | Out-Null
  Import-Certificate -FilePath $cer -CertStoreLocation Cert:\LocalMachine\Root | Out-Null
  Import-Certificate -FilePath $cer -CertStoreLocation Cert:\LocalMachine\TrustedPublisher | Out-Null
  Import-Certificate -FilePath $cer -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null
  $signed = Named $Setup 'ecms-pro-signed.exe'
  $sig = Set-AuthenticodeSignature -FilePath $signed -Certificate $cert -HashAlgorithm SHA256 -TimestampServer 'http://timestamp.digicert.com'
  $renamed = Join-Path (Split-Path $signed) 'ECMS-Pro-Setup-signedcenter (1).exe'
  Rename-Item $signed $renamed
  $after = Get-AuthenticodeSignature $renamed
  $code = Run-Setup $renamed '/S'
  Rec 'nsis.signedRenamed' ([ordered]@{ signStatus = "$($sig.Status)"; statusAfterRename = "$($after.Status)"; timestamped = [bool]$after.TimeStamperCertificate; exit = $code; recorded = (Tie) })
  Run-Timed "$INST\uninstall.exe" "/S _?=$INST" | Out-Null
}

# ------------------------------------------------------------------------------------------- 4. WebView2 at install time
Try-Step 'webview2' {
  $keys = 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'HKCU:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
  $saved = @{}
  foreach ($k in $keys) { $v = (Get-ItemProperty $k -Name pv -ErrorAction SilentlyContinue).pv; if ($v) { $saved[$k] = $v; Remove-ItemProperty $k -Name pv } }
  Remove-Item "$env:TEMP\MicrosoftEdgeWebview2Setup.exe" -Force -ErrorAction SilentlyContinue
  $t = Measure-Command { $code = Run-Setup (Named $Setup 'ECMS-Pro-Setup-demo.exe') '/S' }
  $now = foreach ($k in $keys) { [ordered]@{ key = $k; pv = (Get-ItemProperty $k -Name pv -ErrorAction SilentlyContinue).pv } }
  Rec 'webview2.installPath' ([ordered]@{ note = 'pv hidden so the installer believes the runtime is missing; the runtime files themselves stay on the runner'; before = $saved; exit = $code; seconds = [int]$t.TotalSeconds; bootstrapperLeftInTemp = (Test-Path "$env:TEMP\MicrosoftEdgeWebview2Setup.exe"); after = @($now) })
  foreach ($k in $saved.Keys) { if (-not (Get-ItemProperty $k -Name pv -ErrorAction SilentlyContinue).pv) { Set-ItemProperty $k -Name pv -Value $saved[$k] } }
}

# ------------------------------------------------------------------------------------------- 5. the self-test, unpackaged
$serverLog = Join-Path $OutDir 'page-log.txt'
$PORT = 4475
$server = Start-Process node -ArgumentList @((Join-Path $PSScriptRoot 'spike-server.mjs'), $PORT, $serverLog) -PassThru
Start-Sleep 2
$PDF = 'C:\spike-print\out.pdf'
$PRINTER = 'ECMS CI Printer'
Try-Step 'printerSetup' {
  New-Item -ItemType Directory -Force -Path (Split-Path $PDF) | Out-Null
  Set-Service Spooler -StartupType Automatic -ErrorAction SilentlyContinue; Start-Service Spooler -ErrorAction SilentlyContinue
  $drivers = (Get-PrinterDriver -ErrorAction SilentlyContinue).Name
  if ($drivers -notcontains 'Microsoft Print To PDF') {
    Enable-WindowsOptionalFeature -Online -FeatureName Printing-PrintToPDFServices-Features -NoRestart -All -ErrorAction SilentlyContinue | Out-Null
    $drivers = (Get-PrinterDriver -ErrorAction SilentlyContinue).Name
  }
  Add-PrinterPort -Name $PDF
  $driver = @('Microsoft Print To PDF', 'Microsoft XPS Document Writer v4', 'Microsoft XPS Document Writer', 'Generic / Text Only') | Where-Object { $drivers -contains $_ } | Select-Object -First 1
  Add-Printer -Name $PRINTER -DriverName $driver -PortName $PDF
  & wevtutil sl Microsoft-Windows-PrintService/Operational /e:true
  Rec 'printer' ([ordered]@{ driversOnTheRunner = @($drivers); used = $driver; port = $PDF; added = [bool](Get-Printer -Name $PRINTER -ErrorAction SilentlyContinue) })
}

function Self-Test($exe, $outJson, $extra) {
  $args2 = @('--ci-selftest', "`"$outJson`"", '--base', "http://127.0.0.1:$PORT", '--printer', "`"$PRINTER`"") + $extra
  $p = Start-Process -FilePath $exe -ArgumentList $args2 -PassThru
  if (-not $p.WaitForExit(300000)) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue; return 'HUNG: killed after 5 minutes' }
  return $p.ExitCode
}
Try-Step 'selftest' {
  Run-Setup (Named $Setup 'ECMS-Pro-Setup-demo.exe') '/S' | Out-Null
  $json = Join-Path $OutDir 'selftest-nsis.json'
  $code = Self-Test "$INST\ecms-pro.exe" $json @()
  Rec 'selftest.nsis.exit' $code
  if (Test-Path $json) { Rec 'selftest.nsis' (Get-Content $json -Raw | ConvertFrom-Json) }
  $fileFacts = Timed { param($p) if (Test-Path $p) { $i = Get-Item $p; "exists, $($i.Length) bytes" } else { 'no file' } } @($PDF) 30
  $head = Timed { param($p) $f = [IO.File]::Open($p, 'Open', 'Read', 'ReadWrite'); try { $b = New-Object byte[] 8; [void]$f.Read($b, 0, 8); [Text.Encoding]::ASCII.GetString($b) } finally { $f.Close() } } @($PDF) 30
  $events = Timed { & wevtutil qe Microsoft-Windows-PrintService/Operational '/q:*[System[(EventID=307)]]' /f:text /c:10 /rd:true 2>&1 | Select-String -Pattern 'Event ID|Document [0-9]+' | ForEach-Object { "$_".Trim() } } @() 45
  Rec 'selftest.nsis.printEvidence' ([ordered]@{ file = $fileFacts; head = $head; jobsPrintedEvent307 = @($events); pageLog = @(Read-Lines $serverLog) })
  Rec 'selftest.nsis.runKeyOutside' (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'ECMS Pro' -ErrorAction SilentlyContinue).'ECMS Pro'
  Remove-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'ECMS Pro' -ErrorAction SilentlyContinue
  Run-Timed "$INST\uninstall.exe" "/S _?=$INST" | Out-Null
  cmdkey /delete:ecms-spike-token | Out-Null
}

# ------------------------------------------------------------------------------------------- 5b. the bundled offline reception page
# docs/DESKTOP-OFFLINE-PLAN.md §8: the real screen in the real shell, on its own printer so its PDF is its own. `reception.page` inside
# `reception` is the page's own verdict; `reception.printEvidence` is what Windows says about the paper.
Try-Step 'reception' {
  $receiptPdf = 'C:\spike-print\reception.pdf'
  $receiptPrinter = 'ECMS CI Receipt'
  Add-PrinterPort -Name $receiptPdf
  Add-Printer -Name $receiptPrinter -DriverName (Get-Printer -Name $PRINTER).DriverName -PortName $receiptPdf
  Run-Setup (Named $Setup 'ECMS-Pro-Setup-demo.exe') '/S' | Out-Null
  $json = Join-Path $OutDir 'selftest-reception.json'
  $p = Start-Process -FilePath "$INST\ecms-pro.exe" -ArgumentList @('--ci-selftest', "`"$json`"", '--printer', "`"$receiptPrinter`"", '--reception') -PassThru
  if ($p.WaitForExit(300000)) { Rec 'reception.exit' $p.ExitCode } else { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue; Rec 'reception.exit' 'HUNG: killed after 5 minutes' }
  if (Test-Path $json) { Rec 'reception' (Get-Content $json -Raw | ConvertFrom-Json) }
  $copied = Timed { param($from, $to) if (Test-Path $from) { Copy-Item $from $to -Force; "copied, $((Get-Item $to).Length) bytes" } else { 'no file' } } @($receiptPdf, (Join-Path $OutDir 'reception-receipt.pdf')) 30
  $events = Timed { param($name) & wevtutil qe Microsoft-Windows-PrintService/Operational '/q:*[System[(EventID=307)]]' /f:text /c:20 /rd:true 2>&1 | Select-String -SimpleMatch "printed on $name" | ForEach-Object { "$_".Trim() } } @($receiptPrinter) 45
  Rec 'reception.printEvidence' ([ordered]@{ file = $copied; jobsPrintedEvent307 = @($events) })
  Run-Timed "$INST\uninstall.exe" "/S _?=$INST" | Out-Null
}

# ------------------------------------------------------------------------------------------- 6. MSIX
function Marker-Paths {
  [ordered]@{
    localAppData = "$env:LOCALAPPDATA\live.tadreb.ecms\spike-db.bin"
    localDataExcluded = "$env:LOCALAPPDATA\live.tadreb.ecms\data\spike-db.bin"
    roamingAppData = "$env:APPDATA\live.tadreb.ecms\spike-db.bin"
    userProfile = "$env:USERPROFILE\ECMS-Pro-Data\spike-db.bin"
    programData = "$env:ProgramData\ECMS-Pro\spike-db.bin"
  }
}
function Clean-Markers {
  foreach ($d in "$env:LOCALAPPDATA\live.tadreb.ecms", "$env:APPDATA\live.tadreb.ecms", "$env:USERPROFILE\ECMS-Pro-Data", "$env:ProgramData\ECMS-Pro") { Remove-Item -Recurse -Force $d -ErrorAction SilentlyContinue }
  cmdkey /delete:ecms-spike-token | Out-Null
  Remove-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'ECMS Pro' -ErrorAction SilentlyContinue
}
function Look { $o = [ordered]@{}; $m = Marker-Paths; foreach ($k in $m.Keys) { $o[$k] = Test-Path $m[$k] }; return $o }

Try-Step 'msixPrep' {
  $pw = [guid]::NewGuid().ToString()
  $script:pfx = Join-Path $work 'throwaway.pfx'
  Export-PfxCertificate -Cert "Cert:\CurrentUser\My\$thumb" -FilePath $script:pfx -Password (ConvertTo-SecureString $pw -AsPlainText -Force) | Out-Null
  $script:pfxPw = $pw
  $script:signtool = (Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" | Sort-Object FullName -Descending | Select-Object -First 1).FullName
  reg add 'HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock' /v AllowAllTrustedApps /t REG_DWORD /d 1 /f | Out-Null
  reg add 'HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock' /v AllowDevelopmentWithoutDevLicense /t REG_DWORD /d 1 /f | Out-Null
}
$AddTypeOk = $false
try { Add-Type -AssemblyName System.Security; $AddTypeOk = $true } catch {}

foreach ($variant in 'default', 'unvirtualized', 'excluded') {
  Try-Step "msix.$variant" {
    Clean-Markers
    $file = Join-Path $work "ecms-$variant.msix"
    & (Join-Path $PSScriptRoot 'make-msix.ps1') -Exe $AppExe -Icons $Icons -Version '1.0.0' -Out $file -Variant $variant -Alias 'ecms-pro-spike.exe' | Out-Null
    & $script:signtool sign /fd SHA256 /a /f $script:pfx /p $script:pfxPw $file | Out-Null
    Rec "msix.$variant.built" ([ordered]@{ exists = (Test-Path $file); bytes = (Get-Item $file).Length; signtoolExit = $LASTEXITCODE })
    $added = Timed { param($f) try { Add-AppxPackage -Path $f -ErrorAction Stop; 'ok' } catch { "failed: $($_.Exception.Message)" } } @($file) 180
    Rec "msix.$variant.addAppxPackage" $added
    $pkg = Get-AppxPackage -Name 'mediafish.ECMSPro'
    if (-not $pkg) { throw "not installed: $added" }
    Rec "msix.$variant.installed" ([ordered]@{ full = $pkg.PackageFullName; location = $pkg.InstallLocation; status = "$($pkg.Status)"; signatureKind = "$($pkg.SignatureKind)" })

    $alias = "$env:LOCALAPPDATA\Microsoft\WindowsApps\ecms-pro-spike.exe"
    $json = Join-Path $OutDir "selftest-msix-$variant.json"
    $extra = @(); if ($variant -ne 'default') { $extra = @('--no-webview') }
    $code = Self-Test $alias $json $extra
    Rec "msix.$variant.exit" $code
    if (Test-Path $json) { Rec "msix.$variant.selftest" (Get-Content $json -Raw | ConvertFrom-Json) }

    # the excluded directory is the only place the variant unvirtualizes: write there too, from inside the package
    $cache = "$env:LOCALAPPDATA\Packages\$($pkg.PackageFamilyName)\LocalCache"
    $inCache = @(); if (Test-Path $cache) { $inCache = @(Get-ChildItem $cache -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -in 'spike-db.bin' } | ForEach-Object { $_.FullName.Replace($cache, '') }) }
    Rec "msix.$variant.beforeUninstall" ([ordered]@{ seenAtTheRealPaths = (Look); inLocalCache = $inCache; runKeySeenOutside = [bool](Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'ECMS Pro' -ErrorAction SilentlyContinue); credSeenOutside = [bool]((cmdkey /list:ecms-spike-token) -match 'ecms-spike-token') })

    Rec "msix.$variant.removeAppxPackage" (Timed { param($n) try { Remove-AppxPackage -Package $n -ErrorAction Stop; 'ok' } catch { "failed: $($_.Exception.Message)" } } @($pkg.PackageFullName) 180)
    $dpapiOutside = 'no blob'
    $blob = "$env:USERPROFILE\ECMS-Pro-Data\dpapi.bin"
    if ((Test-Path $blob) -and $AddTypeOk) {
      try { $dpapiOutside = [Text.Encoding]::ASCII.GetString([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($blob), $null, 'CurrentUser')) } catch { $dpapiOutside = "failed: $($_.Exception.Message)" }
    }
    Rec "msix.$variant.afterUninstall" ([ordered]@{ survivors = (Look); localCacheStillThere = (Test-Path $cache); credStillThere = [bool]((cmdkey /list:ecms-spike-token) -match 'ecms-spike-token'); dpapiBlobDecryptedOutsideThePackage = $dpapiOutside; runKeyLeft = [bool](Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'ECMS Pro' -ErrorAction SilentlyContinue) })
  }
}

# ------------------------------------------------------------------------------------------- 6b. the data folder on a normal account
# docs/DESKTOP-OFFLINE-PLAN.md §3: everything above ran elevated. A throwaway standard user runs windows-spike-standard.ps1, which writes
# the same markers from the exe and from the package, and looks from outside before and after an uninstall.
Try-Step 'standardUser' {
  Clean-Markers
  $dir = 'C:\spike-std'
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  & icacls $dir /grant 'Users:(OI)(CI)M' | Out-Null
  Copy-Item $AppExe "$dir\ecms-pro.exe" -Force
  Copy-Item (Join-Path $work 'ecms-default.msix') "$dir\ecms-default.msix" -Force
  Copy-Item (Join-Path $PSScriptRoot 'windows-spike-standard.ps1') "$dir\standard.ps1" -Force
  $name = 'ecmsspike'
  $pw = ConvertTo-SecureString ('Aa1!' + [guid]::NewGuid().ToString('N')) -AsPlainText -Force
  New-LocalUser -Name $name -Password $pw -PasswordNeverExpires -AccountNeverExpires | Out-Null
  Add-LocalGroupMember -Group 'Users' -Member $name -ErrorAction SilentlyContinue
  try {
    $cred = New-Object System.Management.Automation.PSCredential ("$env:COMPUTERNAME\$name", $pw)
    $p = Start-Process powershell -Credential $cred -LoadUserProfile -WorkingDirectory $dir -WindowStyle Hidden -PassThru -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "$dir\standard.ps1", '-Dir', $dir)
    if ($p.WaitForExit(240000)) { Rec 'standardUser.exit' $p.ExitCode } else { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue; Rec 'standardUser.exit' 'HUNG: killed after 4 minutes' }
    if (Test-Path "$dir\standard-results.json") { Rec 'standardUser' (Get-Content "$dir\standard-results.json" -Raw | ConvertFrom-Json) }
  } finally {
    Remove-LocalUser -Name $name -ErrorAction SilentlyContinue
    Remove-Item -Recurse -Force "C:\ProgramData\ECMS-Pro" -ErrorAction SilentlyContinue
  }
}

# ------------------------------------------------------------------------------------------- 7. CodeSignTool's own words
Try-Step 'codesigntool' {
  $zip = Join-Path $work 'cst.zip'
  Invoke-WebRequest 'https://www.ssl.com/download/codesigntool-for-windows/' -OutFile $zip -UseBasicParsing -TimeoutSec 120
  Expand-Archive $zip (Join-Path $work 'cst') -Force
  $bat = Get-ChildItem (Join-Path $work 'cst') -Recurse -Filter CodeSignTool.bat | Select-Object -First 1
  $help = Timed { param($d) Set-Location $d; (& cmd /c "CodeSignTool.bat sign --help < nul" 2>&1 | Out-String) } @($bat.DirectoryName) 90
  Rec 'codesigntool' ([ordered]@{ zipSha256 = (Get-FileHash $zip -Algorithm SHA256).Hash; zipBytes = (Get-Item $zip).Length; sawConfig = @(Get-ChildItem $bat.DirectoryName -Recurse -Filter '*.properties' | ForEach-Object { $_.Name }); signHelp = $help })
}

# ------------------------------------------------------------------------------------------- 8. the signing wiring
# The real signCommand and esign.ps1, with a stand-in for CodeSignTool that signs with the throwaway certificate: which files the
# bundler sends, how many signings that is, and whether esign.ps1's checks pass. It proves nothing about eSigner itself.
Try-Step 'signingWiring' {
  if (-not $DesktopDir -or -not $thumb) { Rec 'signingWiring.skipped' 'no folder or no test certificate'; return }
  $log = Join-Path $work 'signed-files.txt'
  Remove-Item $log -ErrorAction SilentlyContinue
  $conf = Join-Path $work 'tauri.sign.json'
  $esign = Join-Path $PSScriptRoot 'esign.ps1'
  (@{ bundle = @{ createUpdaterArtifacts = $false; windows = @{ signCommand = @{ cmd = 'powershell'; args = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $esign, '%1') } } } } | ConvertTo-Json -Depth 6) | Set-Content -Encoding ASCII $conf
  $env:SPIKE_SIGN_LOG = $log; $env:SPIKE_THUMB = $thumb
  $env:ES_USERNAME = 'spike'; $env:ES_PASSWORD = 'spike'; $env:CREDENTIAL_ID = 'spike'; $env:ES_TOTP_SECRET = 'spike'
  $env:CODESIGNTOOL_DIR = Join-Path $PSScriptRoot 'stub-codesigntool'
  $env:CARGO_PROFILE_RELEASE_LTO = 'off'; $env:CARGO_PROFILE_RELEASE_CODEGEN_UNITS = '16'
  Push-Location $DesktopDir
  & node ..\..\node_modules\@tauri-apps\cli\tauri.js build --ci --bundles nsis --features ci-selftest --config $conf 2>&1 | Select-Object -Last 15 | Out-File (Join-Path $OutDir 'signing-build-tail.txt')
  $buildExit = $LASTEXITCODE
  Pop-Location
  foreach ($k in 'ES_USERNAME', 'ES_PASSWORD', 'CREDENTIAL_ID', 'ES_TOTP_SECRET', 'CODESIGNTOOL_DIR', 'SPIKE_SIGN_LOG', 'SPIKE_THUMB') { Remove-Item "Env:$k" -ErrorAction SilentlyContinue }
  $setup = Get-ChildItem (Join-Path $DesktopDir 'src-tauri\target\release\bundle\nsis\*0.2.0*-setup.exe') | Select-Object -First 1
  $exe = Join-Path $DesktopDir 'src-tauri\target\release\ecms-pro.exe'
  $inspect = { param($f) $a = Get-AuthenticodeSignature $f; [ordered]@{ status = "$($a.Status)"; timestamped = [bool]$a.TimeStamperCertificate } }
  Rec 'signingWiring' ([ordered]@{ buildExit = $buildExit; signedFiles = @(Read-Lines $log); installer = (& $inspect $setup.FullName); appExe = (& $inspect $exe) })
}

Remove-Item (Join-Path $work 'throwaway.pfx') -Force -ErrorAction SilentlyContinue
Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue
Save
if ($env:GITHUB_STEP_SUMMARY) { '## Windows spike', '```json', ($results | ConvertTo-Json -Depth 12), '```' | Add-Content $env:GITHUB_STEP_SUMMARY }
exit 0
