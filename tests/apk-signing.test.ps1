$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/../scripts/apk-signing.ps1"
$first = 'a' * 64
$second = 'b' * 64
$old = "Signer #1 certificate SHA-256 digest: $first"
$current = "V2 Signer: certificate SHA-256 digest: $first"
Assert-ApkSignerMatch -NewLines @($current) -ApprovedLines @($old)
Assert-ApkSignerMatch -NewLines @($current, "V3 Signer: certificate SHA-256 digest: $first") -ApprovedLines @($old)
Assert-ApkSignerMatch -NewLines @($current.ToUpperInvariant()) -ApprovedLines @($old)
Assert-ApkSignerMatch -NewLines @($old, "Signer #2 certificate SHA-256 digest: $second") -ApprovedLines @("Signer #2 certificate SHA-256 digest: $second", $old)
foreach ($invalid in @("V2 Signer: certificate SHA-256 digest: $second", 'Signer #1 certificate SHA-256 digest: invalid', 'no certificate output')) {
    $rejected = $false
    try { Assert-ApkSignerMatch -NewLines @($invalid) -ApprovedLines @($old) }
    catch { $rejected = $true }
    if (!$rejected) { throw "Unsafe signing output was accepted: $invalid" }
}
$extraRejected = $false
try { Assert-ApkSignerMatch -NewLines @($old, "Signer #2 certificate SHA-256 digest: $second") -ApprovedLines @($old) }
catch { $extraRejected = $true }
if (!$extraRejected) { throw 'An additional signer was accepted.' }
Write-Output 'PASS: legacy/current formats, scheme duplicates, case, signer order, mismatched/malformed/missing/additional signers.'
