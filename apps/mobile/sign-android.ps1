$ErrorActionPreference = 'Stop'
$keys = Join-Path $env:LOCALAPPDATA "SUOHA/signing"
$store = Join-Path $keys "suoha-android.p12"
$secret = Join-Path $keys "password.dpapi"
$bin = Join-Path $env:ANDROID_HOME "build-tools/35.0.0"
$artifacts = "apps/mobile/android/app/build/outputs"
$apk = "dist-mobile/SUOHA-2.0.0-Android.apk"
$bundle = "dist-mobile/SUOHA-2.0.0-Android.aab"
New-Item -ItemType Directory -Force -Path $keys,dist-mobile | Out-Null
if (!(Test-Path $store) -and !(Test-Path $secret)) {
    $password = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
    ConvertTo-SecureString $password -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $secret
}
try {
    $env:SUOHA_STORE_PASS = [Net.NetworkCredential]::new('',(Get-Content -LiteralPath $secret | ConvertTo-SecureString)).Password
    if (!(Test-Path $store)) {
        & keytool.exe -genkeypair -storetype PKCS12 -keystore $store -storepass:env SUOHA_STORE_PASS -alias suoha -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=SUOHA Android"
        if ($LASTEXITCODE) {throw "Key creation failed"}
    }
    if ($args -contains '-KeyOnly') {return}
    & "$bin/apksigner.bat" sign --ks $store --ks-key-alias suoha --ks-pass env:SUOHA_STORE_PASS --v4-signing-enabled false --out $apk "$artifacts/apk/release/app-release-unsigned.apk"
    if ($LASTEXITCODE) {throw "APK signing failed"}
    & jarsigner.exe -keystore $store -storepass:env SUOHA_STORE_PASS -signedjar $bundle "$artifacts/bundle/release/app-release.aab" suoha
    if ($LASTEXITCODE) {throw "AAB signing failed"}
    & "$bin/apksigner.bat" verify --verbose --print-certs $apk
    if ($LASTEXITCODE) {throw "Invalid APK"}
    & "$bin/zipalign.exe" -c -P 16 4 $apk
    if ($LASTEXITCODE) {throw "APK alignment failed"}
    & jarsigner.exe -verify $bundle
    if ($LASTEXITCODE) {throw "Invalid AAB"}
} finally {
    Remove-Item Env:SUOHA_STORE_PASS -ErrorAction SilentlyContinue
}
