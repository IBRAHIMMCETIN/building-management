# Runbook — Adım 5a: Cognito havuz geçişi (e-posta + telefon takma adı)

> Adım 5a (29.11.2026). Kapsam: `infra/cognito.tf` `username_attributes = ["email"]` → `alias_attributes = ["email", "phone_number"]`. Cognito bu alanı **yerinde değiştirmez**: `terraform apply` havuzu **silip yeniden oluşturur**. Tüm kullanıcılar, şifreler, TOTP kayıtları ve `sub` değerleri kaybolur; yeni havuzda her kullanıcı yeni bir `sub` alır.
>
> **Karar (29.11.2026):** dev / staging hesapları sıfırlanabilir; geçiş betiği yazılmadı. **prod henüz canlı değil.** prod'da havuzda `deletion_protection = ACTIVE` olduğundan apply hata verir. Bu iyi bir şey: prod'da gerçek kullanıcı varken bu runbook uygulanmaz, ayrı bir taşıma planı gerekir.

## 1. Ne değişiyor

| Konu | Önce | Sonra |
| --- | --- | --- |
| Kullanıcı adı | e-posta (`username_attributes`) | UUID (API davetleri ve `seed:admin` üretir) |
| Giriş kimliği | e-posta | e-posta **veya** doğrulanmış telefon (takma ad) |
| Web istemcisi akışları | `ALLOW_USER_SRP_AUTH`, `ALLOW_REFRESH_TOKEN_AUTH` | `ALLOW_CUSTOM_AUTH` eklendi (telefon + WhatsApp kodu) |
| Tetikleyiciler | Pre Token Generation | Define / Create / Verify Auth Challenge eklendi (`infra/auth_otp.tf`) |
| Yeni uç | — | `POST /api/public/auth/phone/start` (JWT'siz, rota throttling'i 5/10) |
| Yeni KMS anahtarı | — | `alias/<proje>-<ortam>-otp-hmac` (HMAC_256) |

Yönetici rolleri (platform yöneticisi, yönetim firması, apartman yöneticisi, denetçi) e-posta + şifre + TOTP ile girmeye devam eder. Telefonla giriş yalnızca sakin, bina görevlisi ve güvenlik için açıktır. Bunun için de en az bir sitede `auth.phoneOtp` özelliği açık olmalıdır.

## 2. Hazırlık

- AWS kimliği: yönetici rolü, bölge **eu-north-1**.
- WhatsApp: `whatsapp_provider = "mock"` ile kod gönderilmez. Dev'de uçtan uca denemek için `otp_dev_fixed_code = "111111"` kullanılabilir; Terraform bu değeri prod'da ve mock dışında reddeder. `meta` için Meta Business Manager'da **Authentication** kategorili `yonesist_giris_kodu` şablonu (tr, "Kodu kopyala" düğmesi, 5 dk süre notu) onaylanmış olmalıdır. Onay gelmeden kod gönderilemez (alarm: `<ad>-otp-send-failed`).
- Değişkenler (PowerShell):

```powershell
$env:AWS_REGION = "eu-north-1"
$TABLE = terraform -chdir=infra output -raw dynamodb_table_name
```

## 3. Uygulama (dev / staging)

1. **Plan'ı okuyun.** `aws_cognito_user_pool.main` için `must be replaced` (`username_attributes` / `alias_attributes`) görünmeli. Ayrıca `aws_cognito_user_pool_client.web` ve `aws_cognito_user_group.platform_admin` yeniden oluşturulur, `auth_challenge` Lambda'ları ve KMS anahtarı eklenir.

   ```powershell
   npm --prefix apps/api run build:lambda
   terraform -chdir=infra plan -var-file=dev.tfvars -out=adim5a.plan
   ```

2. **Uygulayın:** `terraform -chdir=infra apply adim5a.plan`

3. **Eski kimlik kayıtlarını temizleyin.** DynamoDB'deki üyelik ve rol kayıtları eski `sub` değerlerine bağlıdır (`USER#<sub>`, GSI1 `USER#<sub>`, `ROLE#<sub>#…`, `MFAGRACE`). Yeni havuzda kimse bunlara eşleşmez. Kayıtlar zarar vermez ama yetim kalır. dev'de en temizi:
   - Tabloyu boşaltıp yeniden tohumlamak (`npm run db:init` yalnızca yerel), **ya da**
   - Eski kullanıcıların yetim kayıtlarını görmezden gelip yeni davetlerle ilerlemek. Defter kayıtları append-only'dir; silinmez.

4. **Platform yöneticisini ve ilk yöneticiyi yeniden oluşturun.** `seed:admin` artık kullanıcı adını UUID olarak üretir ve e-postayı doğrulanmış takma ad yapar:

   ```powershell
   $env:COGNITO_USER_POOL_ID = terraform -chdir=infra output -raw cognito_user_pool_id
   $env:DYNAMODB_TABLE_NAME  = $TABLE
   npm run seed:admin -w @bm/api -- --admin-email ops@ornek.com --manager-email yonetici@ornek.com --apartment-id <mevcut siteId>
   ```

   Yeni girişte TOTP yeniden kurulur. Eski kayıt havuzla birlikte silindi.

5. **İstemci yapılandırmasını güncelleyin.** Havuz ve istemci kimlikleri değişti:
   - Cloudflare Pages ortam değişkenleri `VITE_COGNITO_USER_POOL_ID`, `VITE_COGNITO_USER_POOL_CLIENT` (`terraform output frontend_env`), sonra yeniden derleme.
   - EAS ortamları `EXPO_PUBLIC_COGNITO_USER_POOL_ID`, `EXPO_PUBLIC_COGNITO_USER_POOL_CLIENT` (`npx eas-cli env:update --environment preview`).
   - CI (`.github/workflows/ci.yml`) sahte değer kullanır; değişiklik gerekmez. Dağıtım iş akışlarında havuz kimliği gizli değişken olarak tutuluyorsa güncelleyin.
   - API Lambda'sı `COGNITO_USER_POOL_ID`'yi Terraform'dan alır; ek iş yok.

6. **Test kullanıcısına doğrulanmış telefon atayın.** Adım 5b'deki davet / toplu aktarım / numara değişikliği gelene kadar telefon elle verilir:

   ```powershell
   $POOL = terraform -chdir=infra output -raw cognito_user_pool_id
   aws cognito-idp admin-update-user-attributes --user-pool-id $POOL --username sakin@ornek.com `
     --user-attributes Name=phone_number,Value=+905321234567 Name=phone_number_verified,Value=true
   ```

   `--username` e-posta takma adını kabul eder. Kullanıcının o sitede etkin sakin üyeliği (veya `building_staff` / `security_guard` rolü) olmalı ve sitede `auth.phoneOtp` açık olmalıdır (Site ayarları → Özellikler).

7. **Uçtan uca deneme:**

   ```powershell
   cd apps/api
   $env:API_BASE_URL      = terraform -chdir=../../infra output -raw api_url
   $env:COGNITO_CLIENT_ID = terraform -chdir=../../infra output -raw cognito_user_pool_client_id
   npm run dev:phone-login -- --phone "0532 123 45 67" --code 111111
   ```

   Beklenen çıktı: `Giris basarili` ve `role: resident`, `apartmentId: …`. Bir yönetici numarasıyla aynı komut çalıştırıldığında `Bu numarayla telefonla giriş yapılamıyor. E-posta ile giriş yapın.` yazmalıdır.

## 4. Doğrulama listesi

- [ ] E-posta + şifre (+ TOTP) ile web ve mobil girişi çalışıyor (SRP, takma ad).
- [ ] Sakin davet e-postası gidiyor; davet yeniden gönderme çalışıyor (UUID kullanıcı adı).
- [ ] MFA sıfırlama ve platform yöneticisi destek oturumu çalışıyor. Bu çağrılar `Username = sub` ile yapılır ve Cognito yerel kullanıcıda `sub`'ı kabul eder; doğrulayın.
- [ ] Telefonla giriş: doğru kodla token, Platform → Denetim günlüğünde `auth.otp_sent`, her yanlış kodda `auth.otp_failed`, 3 yanlış kodda kilit `auth.otp_locked` (numara maskeli), 15 dk'da 4. kod isteğinde "çok fazla deneme".
- [ ] CloudWatch'ta `OtpSent` ve `OtpLoginSucceeded` metrikleri görünüyor; alarmlar `OK`.
- [ ] WhatsApp açıksa `whatsapp-deferred` zamanlaması `ENABLED` ve her gün 09:00'da çalışıyor.

## 5. Geri dönüş

Havuz silindiği için "eski havuza dönüş" yoktur. `alias_attributes`'u geri almak da havuzu yeniden oluşturur. Telefonla girişi kapatmak için havuz değişikliği gerekmez: sitelerde `auth.phoneOtp`'yi kapatın. Acil durumda web istemcisinden `ALLOW_CUSTOM_AUTH` çıkarılabilir; bu yalnızca istemciyi günceller.
