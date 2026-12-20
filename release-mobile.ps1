param([switch]$Publish)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
. "$PSScriptRoot/scripts/apk-signing.ps1"

function Assert-Exit([string]$Step) {
    if ($LASTEXITCODE -ne 0) { throw "$Step failed. Release stopped." }
}

# Check the existing approved release before preparing any replacement.
& node scripts/production-integrity.mjs preflight
Assert-Exit 'Local production identity check'
if ($Publish) {
    & node scripts/production-integrity.mjs check
    Assert-Exit 'Public production verification (no deployment started)'
    Push-Location -LiteralPath web_dist
    try {
        $projectJson = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'web_dist\.vercel\project.json') -Raw | ConvertFrom-Json
        if ($projectJson.projectId -ne 'prj_l4sGH6geD7HZuALGXmSXWTOA7JCR' -or $projectJson.orgId -ne 'team_DL04XbV2Wiyt4AsfEPU1SPVb') {
            throw 'The linked Vercel project differs from the existing SalaryTracker website.'
        }
    } finally { Pop-Location }
}

& "$PSScriptRoot/tests/apk-signing.test.ps1"
& node --test tests/android-payroll.test.cjs tests/android-update.test.cjs tests/web-login.test.cjs tests/web-backup.test.cjs tests/production-integrity.test.mjs
Assert-Exit 'Regression tests'
& node tests/android-payslip-layout.mjs
Assert-Exit 'Mobile payslip layout tests'
& "$PSScriptRoot/gradlew.bat" assembleRelease
Assert-Exit 'Android release build'

$policyPath = Join-Path $PSScriptRoot 'production-policy.json'
$policy = Get-Content -LiteralPath $policyPath -Raw | ConvertFrom-Json
$approvedApk = Join-Path $PSScriptRoot 'web_dist/SmartSalaryTracker.apk'
if ((Get-FileHash -LiteralPath $approvedApk -Algorithm SHA256).Hash.ToLowerInvariant() -ne $policy.approvedApkSha256) {
    throw 'Approved APK changed during the build. Release stopped.'
}
$apk = Join-Path $PSScriptRoot 'app/build/outputs/apk/release/app-release.apk'
$metadata = Get-Content -LiteralPath 'app/build/outputs/apk/release/output-metadata.json' -Raw | ConvertFrom-Json
$targetVersionCode = 22
$targetVersionName = '1.2.19'
if ($metadata.applicationId -ne $policy.applicationId -or $metadata.elements.Count -ne 1 -or
    $metadata.elements[0].versionCode -ne $targetVersionCode -or $metadata.elements[0].versionName -ne $targetVersionName) {
    throw "Built APK release metadata differs from reviewed version $targetVersionName ($targetVersionCode)."
}

$sdkLine = Get-Content -LiteralPath local.properties | Where-Object { $_ -match '^sdk.dir=' } | Select-Object -First 1
if (!$sdkLine) { throw 'Android SDK path is missing.' }
$sdkRoot = $sdkLine.Substring(8).Replace('\:', ':').Replace('\\', '\')
$buildTools = Get-ChildItem -LiteralPath (Join-Path $sdkRoot 'build-tools') -Directory |
    Where-Object { $_.Name -match '^\d+\.\d+\.\d+$' } | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
if (!$buildTools) { throw 'Android build-tools are missing.' }
$signer = Join-Path $buildTools.FullName 'apksigner.bat'
$aapt = Join-Path $buildTools.FullName 'aapt.exe'
$newCert = & $signer verify --print-certs $apk
Assert-Exit 'New APK signature verification'
$oldCert = & $signer verify --print-certs $approvedApk
Assert-Exit 'Approved APK signature verification'
Assert-ApkSignerMatch -NewLines $newCert -ApprovedLines $oldCert
$identity = (& $aapt dump badging $apk | Select-String '^package:').Line
Assert-Exit 'APK package inspection'
$expectedIdentity = "name='$([regex]::Escape($policy.applicationId))' versionCode='$($metadata.elements[0].versionCode)' versionName='$([regex]::Escape($metadata.elements[0].versionName))'"
if ($identity -notmatch $expectedIdentity) {
    throw 'APK package or embedded version is incorrect.'
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($apk)
try {
    foreach ($asset in 'index.html', 'korean-payroll.js', 'korean-withholding-table.js', 'factory-payslip.js') {
        $entry = $zip.GetEntry("assets/$asset")
        if (!$entry) { throw "APK is missing $asset." }
        $stream = $entry.Open()
        try {
            if ((Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -ne
                (Get-FileHash -LiteralPath "app/src/main/assets/$asset" -Algorithm SHA256).Hash) {
                throw "APK contains stale $asset."
            }
        } finally { $stream.Dispose() }
    }
} finally { $zip.Dispose() }

$delivered = Join-Path (Split-Path $apk) "SmartSalaryTracker-$targetVersionName.apk"
Copy-Item -LiteralPath $apk -Destination $delivered
$newHash = (Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash.ToLowerInvariant()
Write-Host "Verified APK: $delivered"
Write-Host "SHA256: $newHash"
if (!$Publish) { Write-Host 'Build verified. No public files or production settings changed.'; return }

# Check again after the build to avoid replacing a newer public release.
& node scripts/production-integrity.mjs check
Assert-Exit 'Public production recheck (no deployment started)'
$evidence = Join-Path $PSScriptRoot ('scratch/mobile-release-' + [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $evidence | Out-Null
Copy-Item -LiteralPath $approvedApk -Destination (Join-Path $evidence 'previous.apk')
Copy-Item -LiteralPath $policyPath -Destination $evidence
Copy-Item -LiteralPath 'web_dist/release.json' -Destination $evidence
Copy-Item -LiteralPath 'production-receipt.json' -Destination $evidence

$release = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'web_dist/release.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$release.versionCode = $targetVersionCode
$release.versionName = $targetVersionName
$release.sha256 = $newHash
$release.publishedAt = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
Copy-Item -LiteralPath $apk -Destination $approvedApk
$utf8 = New-Object Text.UTF8Encoding($false)
[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'web_dist/release.json'), ($release | ConvertTo-Json) + "`n", $utf8)
# Deliberate pin update only after package, version, signing identity and assets pass.
$policy.approvedApkSha256 = $newHash
[IO.File]::WriteAllText($policyPath, ($policy | ConvertTo-Json) + "`n", $utf8)
try {
    & "$PSScriptRoot/deploy-web.ps1"
} catch {
    Write-Warning "Release stopped. Verify https://webdist-puce.vercel.app before retrying. Public state is unconfirmed if promotion began. Previous local release evidence: $evidence"
    throw
}
Write-Host "Public verification passed. Signed $targetVersionName is available. Download from https://webdist-puce.vercel.app/SmartSalaryTracker.apk and install over the existing app."
