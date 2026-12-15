<#
.SYNOPSIS
  YONESIST dev ortami: MFA'siz test hesaplarini kurar (e-posta + kalici sifre, telefonsuz).

.DESCRIPTION
  1. Havuzdaki mevcut kullanicilarin MFA tercihlerini kapatir; onaysiz / kilitli olanlari CONFIRMED yapar.
  2. <BaseEmail> uzerinden 3 hesap acar (Gmail +alias): +yonetici, +sakin, +admin.
  3. DynamoDB uyeliklerini yazar (apartment_manager, resident); platform_admin Cognito grubundan gelir.
  4. E-posta + kalici sifre tablosunu ekrana yazar.

  ONKOSUL: Once `terraform apply` (dev) tamamlanmis olmali (havuz MFA OFF, API/Pre Token mod = off).
  Gereken: AWS CLI v2, bu hesap/havuz icin yetkili kimlik bilgisi (cognito-idp:*, dynamodb:PutItem/Query/Scan).
  Betik ASCII'dir (PowerShell 5.1 ile de calisir). Sifreler yalnizca bu ciktida gosterilir, dosyaya yazilmaz.

.EXAMPLE
  .\scripts\setup-dev-accounts.ps1
  .\scripts\setup-dev-accounts.ps1 -ApartmentId <id> -UnitId <id> -Profile benim-profil
  .\scripts\setup-dev-accounts.ps1 -SkipExistingUsers   # mevcut kullanicilara dokunma
#>
[CmdletBinding()]
param(
  [string]$Region      = 'eu-north-1',
  [string]$UserPoolId  = 'eu-north-1_L5AeyzsNw',
  [string]$TableName   = 'building-management-dev',
  [string]$BaseEmail   = 'ibrahimcetin776@gmail.com',
  [string]$ApartmentId = '',
  [string]$UnitId      = '',
  [string]$Profile     = '',
  [switch]$SkipExistingUsers
)

$ErrorActionPreference = 'Stop'

# ---------------------------------------------------------------- yardimcilar
function Invoke-Aws {
  param([Parameter(ValueFromRemainingArguments = $true)][string[]]$CliArgs)
  $all = @($CliArgs) + @('--region', $Region, '--output', 'json')
  if ($Profile) { $all += @('--profile', $Profile) }
  $prev = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { $out = & aws @all 2>&1 } finally { $ErrorActionPreference = $prev }
  if ($LASTEXITCODE -ne 0) { throw ("aws " + ($CliArgs[0..1] -join ' ') + " basarisiz: " + ($out | Out-String)) }
  $text = ($out | Out-String).Trim()
  if ($text) { return ($text | ConvertFrom-Json) }
}

# Ic tirnakli JSON'u dogrudan arguman olarak gecmek PowerShell 5.1'de bozulur: --cli-input-json dosyasi kullanilir.
function Invoke-AwsInput {
  param([string]$Service, [string]$Operation, [hashtable]$Body)
  $tmp = [System.IO.Path]::GetTempFileName()
  try {
    [System.IO.File]::WriteAllText($tmp, ($Body | ConvertTo-Json -Depth 8 -Compress), (New-Object System.Text.UTF8Encoding($false)))
    return (Invoke-Aws $Service $Operation --cli-input-json ('file://' + ($tmp -replace '\\', '/')))
  } finally { Remove-Item $tmp -ErrorAction SilentlyContinue }
}

function New-StrongPassword {
  # 16 karakter, buyuk + kucuk + rakam (havuz politikasi: 10+, buyuk, kucuk, rakam). Kabuk-guvenli: yalnizca harf/rakam.
  $upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; $lower = 'abcdefghijkmnopqrstuvwxyz'; $digit = '23456789'
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  function Pick([string]$set) {
    $b = New-Object byte[] 4; $rng.GetBytes($b)
    return $set[[BitConverter]::ToUInt32($b, 0) % $set.Length]
  }
  $chars = @((Pick $upper), (Pick $lower), (Pick $digit))
  $all = $upper + $lower + $digit
  while ($chars.Count -lt 16) { $chars += (Pick $all) }
  # karistir
  for ($i = $chars.Count - 1; $i -gt 0; $i--) {
    $b = New-Object byte[] 4; $rng.GetBytes($b)
    $j = [BitConverter]::ToUInt32($b, 0) % ($i + 1)
    $t = $chars[$i]; $chars[$i] = $chars[$j]; $chars[$j] = $t
  }
  return -join $chars
}

function S([string]$v) { return @{ S = $v } }
function N([string]$v) { return @{ N = $v } }

function Put-Item {
  param([hashtable]$Item, [string]$Label)
  $tmp = [System.IO.Path]::GetTempFileName()
  try {
    [System.IO.File]::WriteAllText($tmp, ($Item | ConvertTo-Json -Depth 6 -Compress), (New-Object System.Text.UTF8Encoding($false)))
    $uri = 'file://' + ($tmp -replace '\\', '/')
    try {
      Invoke-Aws dynamodb put-item --table-name $TableName --item $uri --condition-expression 'attribute_not_exists(PK)' | Out-Null
      Write-Host "  [+] $Label yazildi"
    } catch {
      if ($_.Exception.Message -match 'ConditionalCheckFailed') { Write-Host "  [=] $Label zaten var (atlandi)" }
      else { throw }
    }
  } finally { Remove-Item $tmp -ErrorAction SilentlyContinue }
}

function Get-UserByEmail([string]$email) {
  $res = Invoke-AwsInput 'cognito-idp' 'list-users' @{ UserPoolId = $UserPoolId; Filter = ('email = "' + $email + '"') }
  return @($res.Users)[0]
}

function Get-Attr($user, [string]$name) {
  $a = @($user.Attributes) + @($user.UserAttributes) | Where-Object { $_ -and $_.Name -eq $name } | Select-Object -First 1
  if ($a) { return $a.Value } else { return $null }
}

# ---------------------------------------------------------------- 0. onkontrol
if (-not (Get-Command aws -ErrorAction SilentlyContinue)) { throw 'AWS CLI bulunamadi (aws). https://aws.amazon.com/cli/' }
$who = Invoke-Aws sts get-caller-identity
Write-Host "AWS hesabi: $($who.Account)  kimlik: $($who.Arn)" -ForegroundColor Cyan
$pool = (Invoke-Aws cognito-idp describe-user-pool --user-pool-id $UserPoolId).UserPool
Write-Host "Havuz: $($pool.Name)  MFA: $($pool.MfaConfiguration)" -ForegroundColor Cyan
if ($pool.MfaConfiguration -ne 'OFF') {
  throw "Havuz MFA'si '$($pool.MfaConfiguration)'. Once terraform apply (mfa_configuration = OFF) calistirin."
}

# ---------------------------------------------------------------- 1. mevcut kullanicilar
$existing = @()
if (-not $SkipExistingUsers) {
  Write-Host "`n[1/4] Mevcut kullanicilar: MFA kapatiliyor, durumlar duzeltiliyor..." -ForegroundColor Yellow
  $token = $null
  do {
    $a = @('cognito-idp', 'list-users', '--user-pool-id', $UserPoolId)
    if ($token) { $a += @('--starting-token', $token) }
    $page = Invoke-Aws @a
    $existing += @($page.Users)
    $token = $page.NextToken
  } while ($token)

  foreach ($u in $existing) {
    $name = $u.Username
    $mail = Get-Attr $u 'email'
    $fixed = @()
    try {
      Invoke-Aws cognito-idp admin-set-user-mfa-preference --user-pool-id $UserPoolId --username $name `
        --software-token-mfa-settings 'Enabled=false,PreferredMfa=false' `
        --sms-mfa-settings 'Enabled=false,PreferredMfa=false' | Out-Null
      $fixed += 'MFA kapali'
    } catch { $fixed += 'MFA tercihi atlandi' }

    if ($u.UserStatus -eq 'UNCONFIRMED') {
      Invoke-Aws cognito-idp admin-confirm-sign-up --user-pool-id $UserPoolId --username $name | Out-Null
      $fixed += 'UNCONFIRMED -> CONFIRMED'
    } elseif ($u.UserStatus -in @('FORCE_CHANGE_PASSWORD', 'RESET_REQUIRED')) {
      # Bilinmeyen kalici sifre: kullanici "Sifremi unuttum" ile kendi sifresini belirler.
      Invoke-Aws cognito-idp admin-set-user-password --user-pool-id $UserPoolId --username $name `
        --password (New-StrongPassword) --permanent | Out-Null
      $fixed += "$($u.UserStatus) -> CONFIRMED (sifre rastgele; 'Sifremi unuttum' kullanin)"
    }
    # Sifre sifirlama kodu yalnizca DOGRULANMIS e-postaya gider (account_recovery_setting = verified_email);
    # dogrulanmamis e-postada Cognito hata vermeden sessizce hicbir sey gondermez.
    if ($mail -and (Get-Attr $u 'email_verified') -ne 'true') {
      Invoke-Aws cognito-idp admin-update-user-attributes --user-pool-id $UserPoolId --username $name `
        --user-attributes 'Name=email_verified,Value=true' | Out-Null
      $fixed += 'e-posta dogrulandi (sifre sifirlama icin)'
    } elseif (-not $mail) {
      $fixed += 'UYARI: e-posta yok, sifre sifirlama kodu gonderilemez'
    }
    Write-Host ("  {0,-38} {1}" -f $(if ($mail) { $mail } else { $name }), ($fixed -join '; '))
  }
  if (-not $existing.Count) { Write-Host '  (havuzda kullanici yok)' }
}

# ---------------------------------------------------------------- 2. apartman / bolum
Write-Host "`n[2/4] Apartman ve bolum bulunuyor..." -ForegroundColor Yellow
if (-not $ApartmentId) {
  $sites = Invoke-AwsInput 'dynamodb' 'scan' @{ TableName = $TableName; FilterExpression = 'SK = :s'
    ExpressionAttributeValues = @{ ':s' = @{ S = 'SITE' } }; ProjectionExpression = 'PK' }
  $ids = @($sites.Items | ForEach-Object { $_.PK.S -replace '^APT#', '' })
  if ($ids.Count -eq 0) { throw "Tabloda site yok ($TableName). Once bir site olusturun veya -ApartmentId verin." }
  if ($ids.Count -gt 1) { throw ("Birden fazla site var; -ApartmentId verin: " + ($ids -join ', ')) }
  $ApartmentId = $ids[0]
}
if (-not $UnitId) {
  $q = Invoke-AwsInput 'dynamodb' 'query' @{ TableName = $TableName; KeyConditionExpression = 'PK = :p AND begins_with(SK, :u)'
    ExpressionAttributeValues = @{ ':p' = @{ S = "APT#$ApartmentId" }; ':u' = @{ S = 'UNIT#' } }; ProjectionExpression = 'SK'; Limit = 1 }
  if (@($q.Items).Count -eq 0) { throw "Sitede bagimsiz bolum yok; once bir daire ekleyin veya -UnitId verin." }
  $UnitId = $q.Items[0].SK.S -replace '^UNIT#', ''
}
Write-Host "  apartmentId: $ApartmentId`n  unitId:      $UnitId"

# ---------------------------------------------------------------- 3. hesaplar
Write-Host "`n[3/4] Hesaplar aciliyor (e-posta + kalici sifre, telefon yok)..." -ForegroundColor Yellow
$local, $domain = $BaseEmail.Split('@')
$base = ($local -replace '\+.*$', '')
$accounts = @(
  @{ Role = 'apartment_manager'; Label = 'Site Yoneticisi';    Email = "$base+yonetici@$domain"; Name = 'Test Site Yoneticisi' },
  @{ Role = 'resident';          Label = 'Sakin';              Email = "$base+sakin@$domain";    Name = 'Test Sakin' },
  @{ Role = 'platform_admin';    Label = 'Platform Yoneticisi'; Email = "$base+admin@$domain";   Name = 'Test Platform Yoneticisi' }
)

foreach ($acc in $accounts) {
  $password = New-StrongPassword
  $user = Get-UserByEmail $acc.Email
  if (-not $user) {
    $username = [guid]::NewGuid().ToString()
    $created = Invoke-Aws cognito-idp admin-create-user --user-pool-id $UserPoolId --username $username `
      --user-attributes ("Name=email,Value=$($acc.Email)") 'Name=email_verified,Value=true' ("Name=name,Value=$($acc.Name)") `
      --message-action SUPPRESS
    $user = $created.User
    Write-Host "  [+] $($acc.Email) olusturuldu"
  } else {
    Write-Host "  [=] $($acc.Email) mevcut (sifre yenilenecek)"
  }
  $username = $user.Username
  # Mevcut hesapta da e-posta dogrulanmis olmali: aksi halde "Sifremi unuttum" kodu hic gitmez.
  Invoke-Aws cognito-idp admin-update-user-attributes --user-pool-id $UserPoolId --username $username `
    --user-attributes 'Name=email_verified,Value=true' | Out-Null
  Invoke-Aws cognito-idp admin-set-user-password --user-pool-id $UserPoolId --username $username --password $password --permanent | Out-Null
  Invoke-Aws cognito-idp admin-set-user-mfa-preference --user-pool-id $UserPoolId --username $username `
    --software-token-mfa-settings 'Enabled=false,PreferredMfa=false' --sms-mfa-settings 'Enabled=false,PreferredMfa=false' | Out-Null
  # Telefon bilerek yok: varsa temizle (sahte numara tutulmaz).
  try { Invoke-Aws cognito-idp admin-delete-user-attributes --user-pool-id $UserPoolId --username $username --user-attribute-names phone_number phone_number_verified | Out-Null } catch { }

  $fresh = Invoke-Aws cognito-idp admin-get-user --user-pool-id $UserPoolId --username $username
  $acc.Sub = Get-Attr $fresh 'sub'
  $acc.Status = $fresh.UserStatus
  $acc.Password = $password

  if ($acc.Role -eq 'platform_admin') {
    Invoke-Aws cognito-idp admin-add-user-to-group --user-pool-id $UserPoolId --username $username --group-name platform_admin | Out-Null
    Write-Host "  [+] $($acc.Email) platform_admin grubuna eklendi"
  }
}

# ---------------------------------------------------------------- 4. DynamoDB uyelikleri
Write-Host "`n[4/4] DynamoDB uyelikleri ($TableName)..." -ForegroundColor Yellow
$now   = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
$start = (Get-Date).ToUniversalTime().AddDays(-1).ToString('yyyy-MM-dd')   # UTC/yerel saat farkina karsi bir gun geriden
$pk = "APT#$ApartmentId"

foreach ($acc in $accounts | Where-Object { $_.Role -ne 'platform_admin' }) {
  $audit = [ordered]@{
    createdAt = (S $now); createdBy = (S 'setup-dev-accounts'); updatedAt = (S $now); updatedBy = (S 'setup-dev-accounts'); version = (N '1')
  }
  # Kisi kaydi (listelerde gorunmesi icin)
  $person = [ordered]@{
    PK = (S $pk); SK = (S "PERSON#$($acc.Sub)"); entityType = (S 'PERSON'); apartmentId = (S $ApartmentId)
    userId = (S $acc.Sub); fullName = (S $acc.Name); email = (S $acc.Email); emailVerified = @{ BOOL = $true }
  }
  foreach ($k in $audit.Keys) { $person[$k] = $audit[$k] }
  Put-Item $person "$($acc.Label) kisi kaydi"

  if ($acc.Role -eq 'apartment_manager') {
    $item = [ordered]@{
      PK = (S $pk); SK = (S "ROLE#$($acc.Sub)#apartment_manager")
      GSI1PK = (S "USER#$($acc.Sub)"); GSI1SK = (S "APT#$ApartmentId#ROLE#apartment_manager")
      entityType = (S 'APARTMENT_ROLE'); userId = (S $acc.Sub); apartmentId = (S $ApartmentId); role = (S 'apartment_manager')
      displayName = (S $acc.Name); status = (S 'active'); startDate = (S $start)
    }
  } else {
    $item = [ordered]@{
      PK = (S $pk); SK = (S "MEMBER#$($acc.Sub)#$UnitId")
      GSI1PK = (S "USER#$($acc.Sub)"); GSI1SK = (S "APT#$ApartmentId#UNIT#$UnitId")
      entityType = (S 'UNIT_MEMBERSHIP'); userId = (S $acc.Sub); apartmentId = (S $ApartmentId); unitId = (S $UnitId)
      relation = (S 'tenant'); residesInUnit = @{ BOOL = $true }; status = (S 'active'); startDate = (S $start)
    }
  }
  foreach ($k in $audit.Keys) { $item[$k] = $audit[$k] }
  Put-Item $item "$($acc.Label) uyeligi ($($acc.Role))"
}
Write-Host '  [i] platform_admin icin DynamoDB uyeligi yok: yetki Cognito grubundan gelir.'

# ---------------------------------------------------------------- cikti
Write-Host "`n=== GIRIS BILGILERI (web paneli ve mobil APK) ===" -ForegroundColor Green
$accounts | ForEach-Object { [pscustomobject]@{ Rol = $_.Role; Hesap = $_.Label; Eposta = $_.Email; Sifre = $_.Password; Durum = $_.Status } } |
  Format-Table -AutoSize
Write-Host 'Not: +alias adresleri Gmail kutunuza duser; e-posta gonderilmedi (MessageAction=SUPPRESS). Sifreler yalnizca burada gosterilir.'
