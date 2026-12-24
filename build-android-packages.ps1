# WalletVibe — Android Release Build & Sign Script (TWA .aab + Direct .apk)

param(
    [switch]$SkipWebBuild
)

$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $projectRoot

# 1. Auto-detect JDK 17
$jdkCandidates = @(
    $env:JAVA_HOME,
    "C:\Program Files\Eclipse Adoptium\jdk-17.0.19.10-hotspot",
    "C:\Program Files\Android\Android Studio\jbr",
    "D:\Shk_Gulfam\android_jdk\jdk-17.0.11+9"
) | Where-Object { $_ -and (Test-Path (Join-Path $_ "bin\java.exe")) }

if (-not $jdkCandidates) {
    throw "JDK 17 not found. Install JDK 17 or set JAVA_HOME."
}
$jdkPath = ($jdkCandidates | Select-Object -First 1).TrimEnd('\')

# 2. Auto-detect Android SDK
$sdkCandidates = @(
    $env:ANDROID_HOME,
    $env:ANDROID_SDK_ROOT,
    "$env:LOCALAPPDATA\Android\Sdk",
    "D:\Shk_Gulfam\android_sdk"
) | Where-Object { $_ -and (Test-Path (Join-Path $_ "build-tools")) }

if (-not $sdkCandidates) {
    throw "Android SDK with build-tools not found. Set ANDROID_HOME or install via Android Studio."
}
$sdkPath = ($sdkCandidates | Select-Object -First 1).TrimEnd('\')

$buildToolsVersion = Get-ChildItem -LiteralPath (Join-Path $sdkPath "build-tools") -Directory |
    Sort-Object { [version]($_.Name -replace '[^0-9.]', '') } -Descending |
    Select-Object -First 1 -ExpandProperty Name
if (-not $buildToolsVersion) {
    throw "No build-tools version found under $sdkPath\build-tools."
}
$buildTools = Join-Path $sdkPath "build-tools\$buildToolsVersion"

$env:JAVA_HOME = $jdkPath
$env:ANDROID_HOME = $sdkPath
$env:ANDROID_SDK_ROOT = $sdkPath

# Ensure Gradle sees local.properties with current SDK path
$escapedSdk = $sdkPath.Replace('\', '\\').Replace(':', '\:')
Set-Content -LiteralPath (Join-Path $projectRoot "local.properties") -Value "sdk.dir=$escapedSdk" -Encoding ASCII

# Keep direct Android signing separate from the Google Play upload key.
$directKey = Join-Path $projectRoot "android-direct.keystore"
$playKey = Join-Path $projectRoot "android-play-upload.keystore"
$lineage = Join-Path $projectRoot "android-signing.lineage"
$ksPropsPath = Join-Path $projectRoot "keystore.properties"
foreach ($file in @($directKey, $playKey, $lineage, $ksPropsPath)) {
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing local Android signing file: $file" }
}
$signing = Get-Content -LiteralPath $ksPropsPath -Raw | ConvertFrom-StringData
foreach ($property in @('directKeyAlias', 'directStorePassword', 'playKeyAlias', 'playStorePassword')) {
    if (-not $signing[$property]) { throw "Missing $property in local keystore.properties." }
}

Write-Host "JDK:        $jdkPath" -ForegroundColor DarkGray
Write-Host "SDK:        $sdkPath (build-tools $buildToolsVersion)" -ForegroundColor DarkGray

if (-not $SkipWebBuild) {
    Write-Host "=== 1. Building WebApp Production Bundle ===" -ForegroundColor Cyan
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "npm run build failed with exit code $LASTEXITCODE" }
}

Write-Host "=== 2. Building Android Release (.aab & .apk) ===" -ForegroundColor Cyan
& .\gradlew.bat --no-daemon bundlePlayRelease assembleDirectRelease
if ($LASTEXITCODE -ne 0) { throw "Gradle build failed with exit code $LASTEXITCODE" }

$outDir = Join-Path $projectRoot "android-releases"
New-Item -ItemType Directory -Path $outDir -Force | Out-Null

$tempAlignedApk = Join-Path $outDir "WalletVibe-Aligned.tmp.apk"
$tempApk = Join-Path $outDir "WalletVibe-Direct.tmp.apk"
$tempAab = Join-Path $outDir "WalletVibe-PlayStore.tmp.aab"
$finalApk = Join-Path $outDir "WalletVibe-Direct.apk"
$finalAab = Join-Path $outDir "WalletVibe-PlayStore.aab"
$uploadCert = Join-Path $outDir "WalletVibe-Play-Upload-Certificate.pem"

Write-Host "=== 3. ZipAligning APK on 4-byte boundaries ===" -ForegroundColor Cyan
& "$buildTools\zipalign.exe" -f -p 4 "app\build\outputs\apk\direct\release\app-direct-release-unsigned.apk" $tempAlignedApk
if ($LASTEXITCODE -ne 0) { throw "zipalign failed with exit code $LASTEXITCODE" }

$env:WV_DIRECT_RELEASE_SECRET = $signing.directStorePassword
$env:WV_PLAY_UPLOAD_SECRET = $signing.playStorePassword
try {
    Write-Host "=== 4. Signing the direct APK with the rotated key and installed-data lineage ===" -ForegroundColor Cyan
    & "$buildTools\apksigner.bat" sign --ks $directKey --ks-key-alias $signing.directKeyAlias --ks-pass env:WV_DIRECT_RELEASE_SECRET --lineage $lineage --rotation-min-sdk-version 28 --v1-signing-enabled false --v2-signing-enabled false --v3-signing-enabled true --v4-signing-enabled false --out $tempApk $tempAlignedApk
    if ($LASTEXITCODE -ne 0) { throw "apksigner sign failed with exit code $LASTEXITCODE" }

    Write-Host "=== 5. Signing the Play bundle with its separate upload key ===" -ForegroundColor Cyan
    Copy-Item -LiteralPath "app\build\outputs\bundle\playRelease\app-play-release.aab" -Destination $tempAab -Force
    & "$jdkPath\bin\jarsigner.exe" -keystore $playKey -storepass:env WV_PLAY_UPLOAD_SECRET $tempAab $signing.playKeyAlias
    if ($LASTEXITCODE -ne 0) { throw "jarsigner failed with exit code $LASTEXITCODE" }

    Write-Host "=== 6. Verifying Android release signatures ===" -ForegroundColor Cyan
    & "$buildTools\apksigner.bat" verify -v --print-certs $tempApk
    if ($LASTEXITCODE -ne 0) { throw "APK signature verification failed with exit code $LASTEXITCODE" }
    & "$jdkPath\bin\jarsigner.exe" -verify $tempAab
    if ($LASTEXITCODE -ne 0) { throw "Play bundle signature verification failed with exit code $LASTEXITCODE" }
    & "$jdkPath\bin\keytool.exe" -exportcert -rfc -keystore $playKey -alias $signing.playKeyAlias -storepass:env WV_PLAY_UPLOAD_SECRET -file $uploadCert
    if ($LASTEXITCODE -ne 0) { throw "Play upload certificate export failed with exit code $LASTEXITCODE" }
    Move-Item -LiteralPath $tempApk -Destination $finalApk -Force
    Move-Item -LiteralPath $tempAab -Destination $finalAab -Force
    Remove-Item -LiteralPath "$finalApk.idsig" -ErrorAction SilentlyContinue
} finally {
    Remove-Item Env:WV_DIRECT_RELEASE_SECRET, Env:WV_PLAY_UPLOAD_SECRET -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $tempAlignedApk, $tempApk, $tempAab -ErrorAction SilentlyContinue
}

Write-Host "`nBUILD SUCCESSFUL! Signed release packages ready in android-releases/:" -ForegroundColor Green
Get-Item -LiteralPath $finalAab, $finalApk | Select-Object Name, FullName, @{Name="Size (MB)";Expression={[math]::round($_.Length/1MB, 2)}} | Format-Table -AutoSize
