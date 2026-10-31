# Run by windows-spike.ps1 as a throwaway standard user, with no secret: where the local data lands on a normal account, from the exe and
# from the package, before and after an uninstall (docs/DESKTOP-OFFLINE-PLAN.md §3). Every step is recorded; a failing one is a finding.
param([Parameter(Mandatory)] [string] $Dir)
$ErrorActionPreference = 'Continue'
$results = [ordered]@{}
function Save { $results | ConvertTo-Json -Depth 10 | Set-Content -Encoding UTF8 (Join-Path $Dir 'standard-results.json') }
function Rec($k, $v) { $results[$k] = $v; Save }
function Try-Step($name, [scriptblock] $body) { try { & $body } catch { Rec "$name.ERROR" "$($_.Exception.Message)" } }

$paths = [ordered]@{
  localAppData = "$env:LOCALAPPDATA\live.tadreb.ecms\spike-db.bin"
  roamingAppData = "$env:APPDATA\live.tadreb.ecms\spike-db.bin"
  userProfile = "$env:USERPROFILE\ECMS-Pro-Data\spike-db.bin"
  programData = "$env:ProgramData\ECMS-Pro\spike-db.bin"
}
function Look { $o = [ordered]@{}; foreach ($k in $paths.Keys) { $o[$k] = Test-Path $paths[$k] }; return $o }
function Clean { foreach ($p in $paths.Values) { Remove-Item (Split-Path $p) -Recurse -Force -ErrorAction SilentlyContinue } }
function Self-Test($exe, $json) {
  $p = Start-Process -FilePath $exe -ArgumentList @('--ci-selftest', "`"$json`"", '--no-webview') -PassThru
  if ($p.WaitForExit(60000)) { return $p.ExitCode }
  Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
  return 'HUNG: killed after 60 s'
}

$me = [Security.Principal.WindowsIdentity]::GetCurrent()
Rec 'identity' ([ordered]@{
  user = $me.Name
  administrator = (New-Object Security.Principal.WindowsPrincipal $me).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  integrity = ((& whoami /groups) | Select-String -SimpleMatch 'Mandatory Label' | ForEach-Object { "$_".Trim() }) -join '; '
  profile = $env:USERPROFILE
})

Try-Step 'exe' {
  Clean
  $json = Join-Path $Dir 'standard-exe.json'
  Rec 'exe.exit' (Self-Test (Join-Path $Dir 'ecms-pro.exe') $json)
  if (Test-Path $json) {
    $self = Get-Content $json -Raw | ConvertFrom-Json
    Rec 'exe.selftest' ([ordered]@{ files = $self.files; dpapi = $self.dpapi; credentialManager = $self.credentialManager; finished = $self.finished })
  }
  Rec 'exe.seenFromOutside' (Look)
}

Try-Step 'msix' {
  Clean
  Rec 'msix.add' $(try { Add-AppxPackage -Path (Join-Path $Dir 'ecms-default.msix') -ErrorAction Stop; 'ok' } catch { "failed: $($_.Exception.Message)" })
  $pkg = Get-AppxPackage -Name 'mediafish.ECMSPro'
  if (-not $pkg) { throw 'not installed' }
  $json = Join-Path $Dir 'standard-msix.json'
  Rec 'msix.exit' (Self-Test "$env:LOCALAPPDATA\Microsoft\WindowsApps\ecms-pro-spike.exe" $json)
  if (Test-Path $json) {
    $self = Get-Content $json -Raw | ConvertFrom-Json
    Rec 'msix.selftest' ([ordered]@{ package = $self.package; files = $self.files; dpapi = $self.dpapi; finished = $self.finished })
  }
  Rec 'msix.beforeUninstall' (Look)
  Rec 'msix.remove' $(try { Remove-AppxPackage -Package $pkg.PackageFullName -ErrorAction Stop; 'ok' } catch { "failed: $($_.Exception.Message)" })
  Rec 'msix.afterUninstall' (Look)
}
Clean
cmdkey /delete:ecms-spike-token | Out-Null
Save
exit 0
