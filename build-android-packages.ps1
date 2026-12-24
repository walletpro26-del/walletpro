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

# Resolve keystore & credentials (prefer env vars or gitignored keystore.properties)
$keystorePath = Join-Path $projectRoot "android.keystore"
if (-not (Test-Path -LiteralPath $keystorePath)) {
    throw "Signing keystore not found at $keystorePath"
}
$ksAlias = if ($env:WV_KEY_ALIAS) { $env:WV_KEY_ALIAS } else { "walletvibe" }
$ksPass = $env:WV_KEYSTORE_PASS
$keyPass = $env:WV_KEY_PASS

$ksPropsPath = Join-Path $projectRoot "keystore.properties"
if ((-not $ksPass) -and (Test-Path -LiteralPath $ksPropsPath)) {
    Get-Content -LiteralPath $ksPropsPath | ForEach-Object {
        if ($_ -match '^storePassword=(.+)$' -and -not $ksPass) { $ksPass = $Matches[1].Trim() }
        if ($_ -match '^keyPassword=(.+)$' -and -not $keyPass) { $keyPass = $Matches[1].Trim() }
        if ($_ -match '^keyAlias=(.+)$' -and -not $env:WV_KEY_ALIAS) { $ksAlias = $Matches[1].Trim() }
    }
}
if (-not $ksPass) { throw "Set WV_KEYSTORE_PASS or configure the local keystore.properties before signing." }
if (-not $keyPass) { $keyPass = $ksPass }

Write-Host "JDK:        $jdkPath" -ForegroundColor DarkGray
Write-Host "SDK:        $sdkPath (build-tools $buildToolsVersion)" -ForegroundColor DarkGray

if (-not $SkipWebBuild) {
    Write-Host "=== 1. Building WebApp Production Bundle ===" -ForegroundColor Cyan
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "npm run build failed with exit code $LASTEXITCODE" }
}

Write-Host "=== 2. Building Android Release (.aab & .apk) ===" -ForegroundColor Cyan
& .\gradlew.bat --no-daemon bundleRelease assembleRelease
if ($LASTEXITCODE -ne 0) { throw "Gradle build failed with exit code $LASTEXITCODE" }

$outDir = Join-Path $projectRoot "android-releases"
New-Item -ItemType Directory -Path $outDir -Force | Out-Null

$tempAlignedApk = Join-Path $outDir "WalletVibe-Aligned.tmp.apk"
$finalApk = Join-Path $outDir "WalletVibe-Direct.apk"
$finalAab = Join-Path $outDir "WalletVibe-PlayStore.aab"

Write-Host "=== 3. ZipAligning APK on 4-byte boundaries ===" -ForegroundColor Cyan
Remove-Item -LiteralPath $tempAlignedApk, $finalApk, "$finalApk.idsig" -ErrorAction SilentlyContinue
& "$buildTools\zipalign.exe" -f -p 4 "app\build\outputs\apk\release\app-release-unsigned.apk" $tempAlignedApk
if ($LASTEXITCODE -ne 0) { throw "zipalign failed with exit code $LASTEXITCODE" }

Write-Host "=== 4. Signing APK with v1, v2, and v3 Schemes (apksigner) ===" -ForegroundColor Cyan
& "$buildTools\apksigner.bat" sign --ks $keystorePath --ks-key-alias $ksAlias --ks-pass "pass:$ksPass" --key-pass "pass:$keyPass" --out $finalApk $tempAlignedApk
if ($LASTEXITCODE -ne 0) { throw "apksigner sign failed with exit code $LASTEXITCODE" }
Remove-Item -LiteralPath $tempAlignedApk -ErrorAction SilentlyContinue

Write-Host "=== 5. Signing Play Store App Bundle (.aab) (jarsigner) ===" -ForegroundColor Cyan
Copy-Item -LiteralPath "app\build\outputs\bundle\release\app-release.aab" -Destination $finalAab -Force
& "$jdkPath\bin\jarsigner.exe" -keystore $keystorePath -storepass $ksPass -keypass $keyPass $finalAab $ksAlias
if ($LASTEXITCODE -ne 0) { throw "jarsigner failed with exit code $LASTEXITCODE" }

Write-Host "=== 6. Verifying APK Signature Scheme ===" -ForegroundColor Cyan
& "$buildTools\apksigner.bat" verify -v $finalApk
if ($LASTEXITCODE -ne 0) { throw "apksigner verify failed with exit code $LASTEXITCODE" }

Write-Host "`nBUILD SUCCESSFUL! Signed release packages ready in android-releases/:" -ForegroundColor Green
Get-Item -LiteralPath $finalAab, $finalApk | Select-Object Name, FullName, @{Name="Size (MB)";Expression={[math]::round($_.Length/1MB, 2)}} | Format-Table -AutoSize
