# Prod dağıtım kontrol listesi

Prod yığını yalnızca `v*` etiketi (veya `main`/`v*` üzerinden `workflow_dispatch target=prod`) ile dağıtılır. Ayarlar `infra/prod.tfvars`'tadır; `production_guardrails = true` olduğu için güvensiz bir ayarla **plan hiç başlamaz** (`infra/environment.tf`).

## 0. İlk prod dağıtımından önce (bir kez)

- [ ] **Eski prod yığını kararı.** Prod state'i (`serverless/terraform.tfstate`) ve eski soneksiz `building-management` tablosu hâlâ duruyor. İlk `v*` etiketinden önce `workflow_dispatch target=prod plan_only=true` ile yalnızca **plan** çalıştırılmalı (iş özeti silinecek / yeniden oluşturulacak kaynakları listeler) (veya yerelde `-var-file=prod.tfvars` ile plan) ve plandaki *destroy / replace* satırları tek tek incelenmeli. Silme koruması açık; tablo plan tarafından silinmeye çalışılırsa apply durur.
- [ ] **GitHub `production` environment'ı**: gerekli onaylayıcı (required reviewer) tanımlı; `AWS_DEPLOY_ROLE_ARN` (OIDC) veya erişim anahtarı secret'ları prod hesabına yetkili.
- [ ] **`ALERT_EMAIL`** repo variable'ı (veya `production` environment variable'ı) — **opsiyonel**. Boşsa dağıtım sürer, yalnızca uyarı verilir; alarmlar kimseye e-posta ile gitmez. Sonradan eklenip yeniden dağıtılabilir.
- [ ] **Cloudflare Pages prod projesi** oluşturuldu (dev projesinden ayrı; prod API'nin `frontend_env` çıktısıyla `VITE_*` değişkenleri). Gerçek `*.pages.dev` adresi `prod.tfvars` → `web_app_url` ve `cors_allow_origins` içine yazıldı (şu an yer tutucu: `https://yonesist.pages.dev`).
- [ ] Prod `VITE_AUTH_MODE` = `cognito` (mock değil).
- [ ] **ZORUNLU GÜVENLİK — WhatsApp anahtarları yenilendi.** Geliştirmedeki Meta System User token'ı ve App Secret sohbet geçmişinde paylaşıldı (30.11.2026); sızmış kabul edilir. Prod'da WhatsApp açılmadan önce: App Secret sıfırla → yeni System User token üret, eski token'ları iptal et → yeni `verifyToken` → üçünü prod secret'ına (`building-management/whatsapp/meta`) `file://` ile yaz → 5 dk sonra webhook'u yeniden doğrula → giriş kodu ve teslim durumu ile test et. Adımlar: [`docs/runbooks/whatsapp-meta-test-numarasi.md`](../docs/runbooks/whatsapp-meta-test-numarasi.md) §8.
- [ ] Prod `otp_mode = "production"` (varsayılan) ve `whatsapp_otp_template_name` / `_lang` Meta'da **onaylı** Authentication şablonuyla aynı.

## 1. Dağıtım

```bash
git tag v0.1.0 && git push origin v0.1.0
```

CI sırası: typecheck/test/`build:lambda` → `terraform fmt/validate/test` → `init` (prod state) → `plan -var-file=prod.tfvars` → `apply` → sağlık kontrolü (`/api/health` yeni SHA, korumalı uç 401, `cors_allow_origins` çıktısındaki her https adresi için CORS ön kontrolü).

## 2. Dağıtımdan hemen sonra

- [ ] **SNS alarm aboneliğini onayla.** Terraform aboneliği `PendingConfirmation` olarak oluşturur; `ALERT_EMAIL` kutusuna gelen *AWS Notification - Subscription Confirmation* e-postasındaki bağlantı tıklanmadan hiçbir alarm gelmez. Kontrol:
  ```bash
  aws sns list-subscriptions-by-topic --topic-arn "$(terraform -chdir=infra output -raw alerts_topic_arn)" \
    --query 'Subscriptions[].{Endpoint:Endpoint,Arn:SubscriptionArn}'
  ```
  `SubscriptionArn` değeri `PendingConfirmation` değil, bir ARN olmalı.
- [ ] Bir test alarmı: `aws cloudwatch set-alarm-state --alarm-name building-management-bulk-jobs-dlq-not-empty --state-value ALARM --state-reason test` → e-posta geldi mi (sonra `OK`).
- [ ] İlk `platform_admin` kullanıcısı (MFA kaldırıldı, TOTP kurulumu yok). PowerShell, `apps/api` içinde, prod state'i ile:
  ```powershell
  $env:AWS_REGION = 'eu-north-1'
  $env:COGNITO_USER_POOL_ID = 'eu-north-1_TGh7Alqwp'      # terraform output cognito_user_pool_id (prod)
  $env:DYNAMODB_TABLE_NAME  = '<prod tablo adı>'           # terraform output dynamodb_table_name (prod)
  npm run seed:admin -- --admin-email <yönetici e-postası> --dry-run   # önce plan
  npm run seed:admin -- --admin-email <yönetici e-postası>
  ```
  Cognito geçici şifre e-postası gönderir (SES bağlanana kadar gönderen `no-reply@verificationemail.com`; Spam klasörüne bakın). Siteler ve site yöneticileri bundan sonra panelden (*Yeni site kur*) açılır.
  Not: Prod havuzu dev'den ayrıdır; dev test hesapları (`+admin`, `+yonetici`, `+sakin`) prod'da **yoktur**. Prod sitesinde (`yonesist`) dev hesabıyla giriş / şifre sıfırlama denemesi e-posta göndermez (Cognito kullanıcı varlığını gizlediği için hata da vermez). Tanı: `scripts/check-password-reset.ps1 -UserPoolId eu-north-1_TGh7Alqwp -Email <adres>`.
- [ ] Eski veri taşındıysa gider tarih dizini: `npm run backfill:expense-index -w @bm/api -- --dry-run`, sonra `--dry-run`'sız (yönetici kimliği, `DYNAMODB_TABLE_NAME` prod tablosu).
- [ ] `scheduled-jobs` ve `bulk-jobs` DLQ'ları boş; `audit-run-missing` alarmı ertesi gün `OK`.

## 3. Alan adı (`yonesist.com`, DNS Cloudflare'de)

`infra/prod.tfvars` → `custom_domain = "yonesist.com"` **açık** ve `web_subdomain = ""`: tanıtım sayfası ve uygulama doğrudan `https://yonesist.com`'da. Adres CORS'a eklenir, `web_app_url` (ödeme dönüşü, e-posta bağlantıları) bu adres olur. Sağlık kontrolü yeni adresin CORS'unu da doğrular. Web SEO adresleri (`SITE_URL`, `index.html`, `robots.txt`, `sitemap.xml`) da `https://yonesist.com`.

1. Cloudflare DNS'te alan adı alınırken içeri aktarılan park kayıtları (`/lander`'a yönlendiren A kayıtları) silinir.
2. **İlk prod dağıtımından hemen sonra (ilk kullanıcı davetinden önce)** Cloudflare Pages prod projesi açılır (`VITE_*` değerleri `terraform output frontend_env`'den) ve `yonesist.com` özel alan adı bağlanır. `www.yonesist.com` → `yonesist.com` yönlendirmesi Cloudflare *Redirect Rules* ile yapılır (kökteki yer tutucu `A 192.0.2.1` kaydı Pages bağlanmadan önce silinir).
3. Dev Pages projesine (`building-management-apx`) `dev.yonesist.com` bağlanabilir; `infra/dev.tfvars` CORS listesinde hazır.
4. Geçiş bitince `cors_allow_origins` içindeki `pages.dev` adresi silinir.

## 4. E-posta (SES) — alan adından sonra

README → *Canlıya Geçiş Kontrol Listesi* → *AWS SES e-posta aktivasyonu*: alan adı kimliği + DKIM/SPF/DMARC, sandbox'tan çıkış, ardından GitHub'da `SES_IDENTITY_ARN` / `SES_FROM_ADDRESS` ve `prod.tfvars` → `notification_channel = "ses"`. Bu adım tamamlanmadan Cognito günde ~50 davet e-postasıyla sınırlıdır (pilot sakin davetleri için kritik).

## 5. Online ödeme — en son

Güvenli başlangıç: `payments_provider = "disabled"`. Sıra:
1. `payments_providers = ["iyzico"]` + sandbox adresi; `terraform output payments_secret_arns` → Secrets Manager'a anahtarlar; iyzico paneline `payments_callback_urls` webhook'u.
2. Sözleşme oranları: `payments_pos_rate_bps`, `payments_pos_fixed_fee_kurus`.
3. Canlı: `iyzico_base_url = "https://api.iyzipay.com"` (PayTR için `paytr_test_mode = false`). Korkuluk, alan adı (`custom_domain`) ve komisyon oranı yoksa planı durdurur.

## Prod korkulukları (`environment.tf`)

| Kural | Neden |
| --- | --- |
| `environment = "prod"` | Korkuluk yalnızca prod state'iyle |
| `mfa_enforcement_mode = "off"` | MFA kaldırıldı (14.12.2026); havuz MFA OFF, `warn`/`enforce` kullanıcıları kilitler |
| `alert_email` boşsa uyarı (`check.prod_alert_email`) | DLQ, defter sapması, denetim zinciri alarmları bir yere gitmeli |
| CORS yalnızca `https://`, localhost yok | Prod API yerel geliştirme kökenine açılmaz |
| `web_app_url` veya `custom_domain` | E-posta / ödeme dönüş bağlantıları |
| `dynamodb_deletion_protection = true` | 12.11.2026 olayı |
| `scheduler_enabled = true` | Aidat, gecikme tazminatı, gece denetimi |
| `cognito_admin_create_user_only = true` | Açık kayıt kapalı |
| `notification_channel = "ses"` → `ses_identity_arn` | Doğrulanmamış SES ile gönderim yok |
| Canlı ödeme → alan adı + komisyon oranı | Sandbox dışına erken çıkış yok |
