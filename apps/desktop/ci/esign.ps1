# Tauri's bundle.windows.signCommand on a tagged Windows build (.github/workflows/desktop.yml): SSL.com eSigner's CodeSignTool.
# The bundler asks to sign more than ships as a separate download (NSIS's plugin DLLs, the uninstaller). A signing costs money
# on the plan (20 a month), so only the app exe and the NSIS installer are sent: two signings a release. Everything else is
# left as it is and still exits 0. Every signature is verified here: valid and timestamped, or the build fails.
#   esign.ps1 <file>   env: ES_USERNAME ES_PASSWORD CREDENTIAL_ID ES_TOTP_SECRET CODESIGNTOOL_DIR
param([Parameter(Mandatory)] [string] $File)
$ErrorActionPreference = 'Stop'
$name = [IO.Path]::GetFileName($File)
if ($name -ine 'ecms-pro.exe' -and $name -notmatch '(?i)-setup\.exe$') {
  Write-Host "esign: skipping $name (not shipped on its own)"
  exit 0
}
foreach ($k in 'ES_USERNAME', 'ES_PASSWORD', 'CREDENTIAL_ID', 'ES_TOTP_SECRET', 'CODESIGNTOOL_DIR') {
  if (-not [Environment]::GetEnvironmentVariable($k)) { throw "esign: $k is not set" }
}
$bat = Get-ChildItem $env:CODESIGNTOOL_DIR -Recurse -Filter CodeSignTool.bat | Select-Object -First 1
if (-not $bat) { throw 'esign: CodeSignTool.bat not found' }
Push-Location $bat.DirectoryName
try {
  # `sign` signs and timestamps (SSL.com's command guide). The secrets stay out of the log: the output is the tool's own.
  & cmd /c "CodeSignTool.bat sign -credential_id=`"$env:CREDENTIAL_ID`" -username=`"$env:ES_USERNAME`" -password=`"$env:ES_PASSWORD`" -totp_secret=`"$env:ES_TOTP_SECRET`" -input_file_path=`"$File`" -override=`"true`""
  if ($LASTEXITCODE -ne 0) { throw "esign: CodeSignTool exited $LASTEXITCODE for $name" }
} finally {
  Pop-Location
}
$sig = Get-AuthenticodeSignature $File
if ($sig.Status -ne 'Valid') { throw "esign: $name is not validly signed: $($sig.Status) $($sig.StatusMessage)" }
if (-not $sig.TimeStamperCertificate) { throw "esign: $name has no timestamp" }
Write-Host "esign: $name signed by $($sig.SignerCertificate.Subject), timestamped by $($sig.TimeStamperCertificate.Subject)"
