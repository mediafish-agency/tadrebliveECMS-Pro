# The Windows spike only: signs with the runner's throwaway test certificate and logs what it was asked to sign, so the spike can
# count signings and check esign.ps1's own checks. Takes the same arguments as CodeSignTool's `sign`.
$file = ($args | Where-Object { $_ -like '-input_file_path=*' } | Select-Object -First 1) -replace '^-input_file_path=', ''
$file = $file.Trim('"')
Add-Content $env:SPIKE_SIGN_LOG ([IO.Path]::GetFileName($file))
$cert = Get-Item "Cert:\CurrentUser\My\$($env:SPIKE_THUMB)"
$sig = Set-AuthenticodeSignature -FilePath $file -Certificate $cert -HashAlgorithm SHA256 -TimestampServer 'http://timestamp.digicert.com'
if ("$($sig.Status)" -ne 'Valid') { Write-Error "stub: $($sig.Status) $($sig.StatusMessage)"; exit 1 }
