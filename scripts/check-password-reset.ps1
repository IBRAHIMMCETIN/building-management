<#
.SYNOPSIS
  "Sifremi unuttum" e-postasi gelmiyor: havuz ve kullanici ayarlarini kontrol eder, istenirse duzeltir.

.DESCRIPTION
  Cognito istemcisinde prevent_user_existence_errors = ENABLED oldugu icin asagidaki durumlarda
  ForgotPassword HATA VERMEZ, ekranda "kod gonderildi" gorunur ama hicbir e-posta gitmez:
    - e-posta yazimi kayitla tutmuyor (kullanici bulunamadi)
    - kullanicinin e-postasi yok veya email_verified != true
    - kullanici devre disi
  Ayrica COGNITO_DEFAULT gonderimde hesap basina gunluk ~50 e-posta siniri vardir.

  Betik: havuzun e-posta/kurtarma ayarlarini, kullanicinin durumunu ve niteliklerini yazdirir;
  -Fix verilirse e-postayi dogrulanmis isaretler ve FORCE_CHANGE_PASSWORD / RESET_REQUIRED
  durumunu kalici rastgele sifreyle CONFIRMED yapar (kullanici sonra "Sifremi unuttum" kullanir).
  Betik ASCII'dir (PowerShell 5.1 ile de calisir). E-posta gondermez.

.EXAMPLE
  .\scripts\check-password-reset.ps1 -Email ibrahimcetin776+yonetici@gmail.com
  .\scripts\check-password-reset.ps1 -Email ornek@site.com -Fix
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Email,
  [string]$Region     = 'eu-north-1',
  [string]$UserPoolId = 'eu-north-1_L5AeyzsNw',
  [string]$Profile    = '',
  [switch]$Fix
)

$ErrorActionPreference = 'Stop'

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

function Invoke-AwsInput {
  param([string]$Service, [string]$Operation, [hashtable]$Body)
  $tmp = [System.IO.Path]::GetTempFileName()
  try {
    [System.IO.File]::WriteAllText($tmp, ($Body | ConvertTo-Json -Depth 8 -Compress), (New-Object System.Text.UTF8Encoding($false)))
    return (Invoke-Aws $Service $Operation --cli-input-json ('file://' + ($tmp -replace '\\', '/')))
  } finally { Remove-Item $tmp -ErrorAction SilentlyContinue }
}

function Get-Attr($user, [string]$name) {
  $a = @($user.Attributes) + @($user.UserAttributes) | Where-Object { $_ -and $_.Name -eq $name } | Select-Object -First 1
  if ($a) { return $a.Value } else { return $null }
}

function New-StrongPassword {
  $upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; $lower = 'abcdefghijkmnopqrstuvwxyz'; $digit = '23456789'
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $all = $upper + $lower + $digit
  $chars = @()
  foreach ($set in @($upper, $lower, $digit)) { $b = New-Object byte[] 4; $rng.GetBytes($b); $chars += $set[[BitConverter]::ToUInt32($b, 0) % $set.Length] }
  while ($chars.Count -lt 20) { $b = New-Object byte[] 4; $rng.GetBytes($b); $chars += $all[[BitConverter]::ToUInt32($b, 0) % $all.Length] }
  return -join $chars
}

$problems = @()
$Email = $Email.Trim().ToLowerInvariant()

# ---------------------------------------------------------------- havuz
$pool = (Invoke-Aws cognito-idp describe-user-pool --user-pool-id $UserPoolId).UserPool
$mail = $pool.EmailConfiguration
$recovery = @($pool.AccountRecoverySetting.RecoveryMechanisms | Sort-Object Priority | ForEach-Object { $_.Name }) -join ', '
Write-Host "Havuz: $($pool.Name)" -ForegroundColor Cyan
Write-Host "  E-posta gonderimi : $($mail.EmailSendingAccount)  $(if ($mail.From) { "(from: $($mail.From))" })"
Write-Host "  Sifre kurtarma    : $(if ($recovery) { $recovery } else { '(ayar yok - eski davranis)' })"
if ($mail.EmailSendingAccount -eq 'COGNITO_DEFAULT') {
  Write-Host '  Not: COGNITO_DEFAULT gondereni no-reply@verificationemail.com; gunluk ~50 e-posta siniri var ve Gmail siklikla Spam/Promosyonlar klasorune atar.' -ForegroundColor DarkYellow
}
if ($recovery -and $recovery -notmatch 'verified_email') { $problems += "Kurtarma yontemi e-posta degil ($recovery): kod e-postaya gitmez." }

# ---------------------------------------------------------------- kullanici
$res = Invoke-AwsInput 'cognito-idp' 'list-users' @{ UserPoolId = $UserPoolId; Filter = ('email = "' + $Email + '"') }
$users = @($res.Users)
Write-Host "`nKullanici: $Email" -ForegroundColor Cyan
if ($users.Count -eq 0) {
  Write-Host '  BULUNAMADI. Bu e-postayla havuzda kullanici yok; ekranda "kod gonderildi" gorunse de e-posta gitmez.' -ForegroundColor Red
  Write-Host '  Yazimi (+alias dahil) kontrol edin veya kisinin e-postasini site yonetiminden ekleyin.'
  exit 1
}
if ($users.Count -gt 1) { $problems += "Bu e-postayla $($users.Count) kullanici var (yalnizca dogrulanmis olan takma ad olarak calisir)." }

foreach ($u in $users) {
  $verified = Get-Attr $u 'email_verified'
  Write-Host "  Kullanici adi    : $($u.Username)"
  Write-Host "  Durum            : $($u.UserStatus)   Etkin: $($u.Enabled)"
  Write-Host "  email_verified   : $(if ($verified) { $verified } else { '(yok)' })"
  Write-Host "  Telefon          : $(if (Get-Attr $u 'phone_number') { 'var' } else { 'yok' })"

  if (-not $u.Enabled) { $problems += 'Kullanici devre disi: Cognito e-posta gondermez.' }
  if ($verified -ne 'true') {
    $problems += 'E-posta dogrulanmamis: kurtarma kodu yalnizca dogrulanmis e-postaya gider (sessizce gonderilmez).'
    if ($Fix) {
      Invoke-Aws cognito-idp admin-update-user-attributes --user-pool-id $UserPoolId --username $u.Username `
        --user-attributes 'Name=email_verified,Value=true' | Out-Null
      Write-Host '  [duzeltildi] email_verified = true' -ForegroundColor Green
    }
  }
  if ($u.UserStatus -in @('FORCE_CHANGE_PASSWORD', 'RESET_REQUIRED')) {
    $problems += "Durum $($u.UserStatus): davet edilmis ama ilk giris yapilmamis; Cognito bu durumda sifirlama kodu gondermez."
    if ($Fix) {
      Invoke-Aws cognito-idp admin-set-user-password --user-pool-id $UserPoolId --username $u.Username `
        --password (New-StrongPassword) --permanent | Out-Null
      Write-Host '  [duzeltildi] CONFIRMED (kalici rastgele sifre; kullanici simdi "Sifremi unuttum" kullanabilir)' -ForegroundColor Green
    }
  }
}

# ---------------------------------------------------------------- sonuc
Write-Host ''
if ($problems.Count -eq 0) {
  Write-Host 'Ayarlar dogru. E-posta gelmiyorsa:' -ForegroundColor Green
  Write-Host '  1) Gmail: Spam ve Promosyonlar klasorleri; aramaya from:verificationemail.com yazin.'
  Write-Host '  2) Bugun cok davet/kod gonderildiyse gunluk ~50 e-posta siniri dolmus olabilir (yarin tekrar deneyin).'
  Write-Host '  3) Ayni kullanici icin kisa surede cok kod istendiyse Cognito bir sure bekletir.'
} else {
  Write-Host 'Bulunan sorunlar:' -ForegroundColor Red
  $problems | Select-Object -Unique | ForEach-Object { Write-Host "  - $_" }
  if (-not $Fix) { Write-Host "`nDuzeltmek icin ayni komutu -Fix ile calistirin." -ForegroundColor Yellow }
}
