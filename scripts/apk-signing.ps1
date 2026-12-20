function Get-ApkSignerDigests {
    param([Parameter(Mandatory = $true)][string[]]$Lines)
    $digests = @()
    foreach ($line in $Lines) {
        # Build-tools <=36: Signer #1 certificate ...
        # Build-tools 37: V2 Signer: certificate ...
        if ($line -match '^\s*(?:Signer #\d+|V[1-4] Signer(?: #\d+)?):? certificate SHA-256 digest:\s*([a-fA-F0-9]{64})\s*$') {
            $digests += $Matches[1].ToLowerInvariant()
        } elseif ($line -match '(?:Signer|signer).*certificate SHA-256 digest:') {
            throw 'Unrecognized APK signer digest format. Signature comparison cannot proceed.'
        }
    }
    if (!$digests.Count) {
        throw 'No APK signer SHA-256 digest could be read. Signature comparison cannot proceed.'
    }
    # A certificate may be reported under more than one signing scheme.
    $digests | Sort-Object -Unique
}

function Assert-ApkSignerMatch {
    param([Parameter(Mandatory = $true)][string[]]$NewLines,
          [Parameter(Mandatory = $true)][string[]]$ApprovedLines)
    $newDigests = @(Get-ApkSignerDigests -Lines $NewLines)
    $approvedDigests = @(Get-ApkSignerDigests -Lines $ApprovedLines)
    if (($newDigests -join ',') -cne ($approvedDigests -join ',')) {
        throw 'Signing certificate differs. This APK cannot update the approved app.'
    }
}
