# Runbook — dev ortamında WhatsApp: `mock` → Meta Cloud API (test numarası)

Kapsam: `infra/dev.tfvars` içinde `whatsapp_provider = "meta"`; hem bildirim şablonları (Adım 4) hem telefonla giriş kodu (Adım 5, `yonesist_giris_kodu`) gerçek Meta Cloud API üzerinden gider. Bölge `eu-north-1`.

## 0. Terraform'un beklediği değerler

| Ne | Nerede | Gizli mi | Not |
| --- | --- | --- | --- |
| `whatsapp_provider = "meta"` | `infra/dev.tfvars` | Hayır | Hazır |
| `whatsapp_phone_number_id` | `infra/dev.tfvars` | Hayır | Test numarasının **Phone number ID**'si (5–32 hane). Boşsa plan `whatsapp.tf` precondition'ı ile durur |
| `whatsapp_graph_version = "v25.0"` | `infra/dev.tfvars` | Hayır | Kod/Terraform varsayılanı `v26.0`; v21.0, 21.01.2027'de kaldırılıyor |
| `otp_mode = "test"` | `infra/dev.tfvars` | Hayır | Test hesabında özel şablon onaylanamadığı için giriş kodu yerine kodsuz `hello_world` (`en_US`) gider; kod giriş ekranında "Test modu" kutusunda (`debugOtp`) ve `msg=otp_debug_code` logunda görünür. Prod'da precondition reddeder |
| `whatsapp_otp_template_name` / `_lang` | `infra/dev.tfvars` (canlıda) | Hayır | `otp_mode = "production"` iken kodun gittiği Authentication şablonu (varsayılan `yonesist_giris_kodu` / `tr`; ör. `yonesist_otp`) |
| `whatsapp_template_mode = "test"` | `infra/dev.tfvars` | Hayır | Adım 6-5: davet ve numara değişikliği gibi bildirim şablonları test hesabında onaylanamadığından her bildirim kodsuz `hello_world` (`en_US`) olarak gider; asıl şablon adı ve parametreleri `msg=whatsapp_template_test_mode` logunda görünür. Teslim / okundu durumu webhook ile yine işlenir. Prod'da precondition reddeder; `mock` sağlayıcıyla da kullanılabilir |
| `otp_dev_fixed_code` | `infra/dev.tfvars` | — | **Yorum satırı** olmalı: `auth_otp.tf` precondition'ı yalnızca `mock` ile izin verir |
| `accessToken`, `appSecret`, `verifyToken` | Secrets Manager `building-management-dev/whatsapp/meta` (tek JSON) | **Evet** | Terraform secret'ı değersiz oluşturur; değeri elle girersiniz |

Secret JSON biçimi (anahtar adları büyük/küçük harf duyarlı, başka alan okunmaz):

```json
{
  "accessToken": "EAAG...kalici-sistem-kullanicisi-anahtari",
  "appSecret": "uygulama-gizli-anahtari",
  "verifyToken": "rastgele-uzun-deger"
}
```

- `accessToken`: notification worker, scheduler, API ve Cognito Create Auth Challenge Lambda'ları mesaj göndermek için kullanır.
- `appSecret`: webhook `POST` isteğinde `X-Hub-Signature-256` HMAC doğrulaması.
- `verifyToken`: webhook `GET` abonelik doğrulaması (Meta paneline aynı değer girilir).
- Lambda'lar secret'ı 5 dk önbellekte tutar.

## 1. Meta Developer — uygulama ve test numarası
1. developers.facebook.com → My Apps → **Create app** → kullanım: WhatsApp / Business türü; işletme portföyünü seçin.
2. Uygulamaya **WhatsApp** ürününü ekleyin. Meta otomatik bir **test WhatsApp Business hesabı (WABA)** ve **test telefon numarası** verir.
3. WhatsApp → **API Setup**:
   - **Phone number ID** → `dev.tfvars` içindeki `whatsapp_phone_number_id` (telefon numarasının kendisi değil).
   - "To" listesine deneme yapacağınız en fazla **5** gerçek numarayı ekleyip WhatsApp'a gelen kodla doğrulayın. Listede olmayan numaraya gönderim Meta **131030** ile reddedilir (logda `http_400_131030`).
   - Bu sayfadaki geçici anahtar 24 saatte biter; **kullanmayın** (adım 2).
4. App settings → **Basic** → **App secret** → `appSecret`.

## 2. Kalıcı erişim anahtarı (System User)
1. business.facebook.com → Business settings → Users → **System users** → Add (rol: Admin).
2. **Assign assets**: uygulama (tam yetki) + test WhatsApp hesabı (tam yetki).
3. **Generate new token**: uygulamayı seçin, süre **Never**, izinler `whatsapp_business_messaging` ve `whatsapp_business_management` → `accessToken`.

## 3. Şablonlar (WhatsApp Manager → Message templates, test WABA)
Ad ve dil koddakiyle **birebir** aynı olmalı (`apps/api/src/modules/whatsapp/templates.ts`). Dil: **Turkish (tr)**. Her değişken için örnek değer istenir.

### 3a. Giriş kodu — kategori **Authentication**
- Ad: `yonesist_giris_kodu`, dil Turkish.
- Kod teslimi: **Copy code** ("Kodu kopyala"). One-tap / zero-tap seçmeyin (kod `button` bileşeni `sub_type: url`, `index: 0` ile gönderiliyor).
- "Add security recommendation" **açık**, "Add expiration time" **açık, 5 dakika** (`otp_code_ttl_seconds = 300` ile aynı).
- Gövde metnini Meta üretir; serbest metin/bağlantı eklenmez.

### 3b. Bildirimler — kategori **Utility**
| Ad | Gövde | Örnek değerler |
| --- | --- | --- |
| `yonesist_aidat_hatirlatma` | Merhaba, {{1}} yönetiminden hatırlatma: {{2}} için {{3}} tutarındaki aidatınızın son ödeme günü {{4}}. Ödemenizi yaptıysanız bu mesajı dikkate almayın. | Gül Sitesi / A Blok - 12 / 1.500,50 TL / 10.12.2026 |
| `yonesist_aidat_yeni` | Merhaba, {{1}} yönetiminden bilgilendirme: {{2}} için {{3}} tutarında yeni aidat eklendi. Son ödeme günü {{4}} olarak belirlendi. | aynı |
| `yonesist_odeme_alindi` | Merhaba, {{1}} yönetiminden bilgilendirme: {{2}} için {{3}} tutarındaki ödemeniz {{4}} tarihinde alındı. Makbuz no: {{5}}. Teşekkür ederiz. | … / 05.11.2026 / MKB-000012 |
| `yonesist_gecikme_bildirimi` | Merhaba, {{1}} yönetiminden bilgilendirme: {{2}} için {{3}} tutarındaki aidatın son ödeme günü olan {{4}} geçti. Gecikme bedeli eklenebilir; ödemenizi en kısa sürede yapmanızı rica ederiz. | aynı |
| `yonesist_duyuru` | Merhaba, {{1}} yönetiminden yeni bir duyuru var: {{2}}. Ayrıntıları uygulamadan okuyabilirsiniz. | Gül Sitesi / Su kesintisi |
| `yonesist_duyuru_acil` | Merhaba, {{1}} yönetiminden ACİL duyuru: {{2}}. Ayrıntıları uygulamadan okuyabilirsiniz. | Gül Sitesi / Asansör arızası |
| `yonesist_davet` (Adım 6-5) | Merhaba, {{1}} yönetimi YÖNESİST’te sizin için bir hesap açtı. Aidat ve duyurularınızı görmek için bu telefon numarasıyla giriş yapabilirsiniz; giriş kodu WhatsApp ile gelir. | Gül Sitesi |
| `yonesist_numara_degisti` (Adım 6-5) | Merhaba, {{1}} için YÖNESİST giriş telefon numaranız değiştirildi. Bu değişikliği siz yapmadıysanız site yönetiminize başvurun. | Gül Sitesi |

İki yeni şablon da **Utility**, dil **tr**, tek parametre (site adı). Alan adı gelene kadar düğme eklemeyin; eklenecekse yalnızca **statik** URL düğmesi ("Giriş yap", parametresiz) olmalı, böylece kod değişmez. Metin kodla birebir aynı olmalı (`apps/api/src/modules/whatsapp/templates.ts`); sağ tek tırnak (’) dahil.

Meta değişkenle başlayan/biten gövdeyi reddeder; metinler buna göre (30.11.2026) düzeltildi ve `adim4-whatsapp.test.ts` bunu denetler. Meta bir duyuru şablonunu **Marketing**'e çevirirse kabul etmeyin: kategori değişikliğine itiraz edin ya da metni sadeleştirin (duyuru içeriği zaten reklam filtresinden geçiyor).

## 4. Terraform
```powershell
# infra/dev.tfvars: whatsapp_phone_number_id doldurulmuş olmalı
terraform -chdir=infra plan "-var-file=dev.tfvars" "-out=dev.tfplan"
terraform -chdir=infra apply dev.tfplan
terraform -chdir=infra output -raw whatsapp_secret_arn
terraform -chdir=infra output -raw whatsapp_webhook_url
```
Planda beklenen yeni kaynaklar: `aws_secretsmanager_secret.whatsapp[0]`, iki kimliksiz webhook rotası, `whatsapp_delivery_failed` alarmı, 4 rolde `ReadWhatsAppSecret` izni; Lambda ortamlarında `WHATSAPP_PROVIDER=meta`, `WHATSAPP_SECRET_ARN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_GRAPH_VERSION=v26.0`; `OTP_DEV_FIXED_CODE` **kalkar**.

## 5. Secret değerini girme (PowerShell; anahtar komut satırı geçmişine düşmesin)
```powershell
# verifyToken üretimi
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ($b | ForEach-Object { $_.ToString('x2') }) -join ''
# whatsapp-secret.json dosyasını (yukarıdaki JSON) repo DIŞINDA oluşturun, sonra:
aws secretsmanager put-secret-value --region eu-north-1 `
  --secret-id (terraform -chdir=infra output -raw whatsapp_secret_arn) `
  --secret-string file://C:/temp/whatsapp-secret.json
Remove-Item C:/temp/whatsapp-secret.json
```
Secret'ı girmeden önce çalışmış bir Lambda boş değeri 5 dk önbellekte tutar; webhook doğrulamasından önce ~5 dk bekleyin.

## 6. Webhook
App Dashboard → WhatsApp → **Configuration**:
- Callback URL: `whatsapp_webhook_url` çıktısı (`…/api/webhooks/whatsapp`)
- Verify token: secret'taki `verifyToken` → **Verify and save** (secret yoksa uç 404 döner ve doğrulama başarısız olur).
- Webhook fields → **messages** aboneliği (teslim durumları `statuses[]` bu alanla gelir).

## 6b. Test modundan canlı şablona geçiş
1. WhatsApp Manager'da Authentication şablonu onaylanınca `dev.tfvars` (veya `prod.tfvars`): `otp_mode = "production"`, `whatsapp_otp_template_name = "<onaylı ad>"`, `whatsapp_otp_template_lang = "tr"`.
2. Bildirim şablonları (davet dahil) onaylanınca `whatsapp_template_mode = "production"` (veya satırı silin).
3. `terraform plan/apply`: Lambda ortamından `OTP_MODE` ve `WHATSAPP_TEMPLATE_MODE` kalkar, `debugOtp` artık dönmez; kod şablonun gövdesi + "Kodu kopyala" düğmesi parametresi olarak gider. Kod değişikliği gerekmez.

## 7. Uçtan uca deneme
1. Platform ekranında test sitesinde `channels.whatsapp` ve `auth.phoneOtp`'yi açın.
2. Giriş kodu: giriş telefonu "To" listesinde doğrulanmış bir sakin/görevli ile
   web giriş ekranında "Telefon ile" → numara → "WhatsApp ile kod gönder". `otp_mode = "test"` iken telefona kodsuz `hello_world` gelir; kod ekrandaki "Test modu" kutusundadır ("Kodu doldur" / "Kopyala"). `production` iken kod WhatsApp mesajındadır. Kontrol: 60 sn içinde ikinci istek "çok fazla deneme", kod 5 dk, 3 yanlışta kilit.
3. Bildirim: aynı sakin Hesabım → WhatsApp bildirimleri'nden izin verir; yönetici "WhatsApp ile de gönder" ile duyuru yayımlar; kartta İletildi/Okundu sayıları webhook ile güncellenir.
4. Sakin daveti (Adım 6-5): kurulumdaki sitede `/admin/kurulum` → "Sakinleri WhatsApp ile davet et" → beyan kutusu → gönder. Test modunda telefona `hello_world` gelir; listede durum Gönderildi → Teslim edildi → (sakin giriş yapınca) Giriş yaptı olur. Aynı kişiye 7 gün içinde ikinci davet gitmez. Numara değişikliği bildirimi: Daireler → Giriş telefonları → Düzelt; **eski** numaraya `yonesist_numara_degisti` (test modunda `hello_world`) gider.
5. Sorun giderme: `building-management-dev-auth-challenge-create` loglarında `msg=otp_send_failed`, notification-worker'da `msg=whatsapp_rejected`; kod `http_400_132001` = şablon adı/dili bulunamadı veya onaysız, `http_400_131030` = alıcı test listesinde yok, `http_401_190` = anahtar geçersiz/süresi dolmuş.

## 8. ZORUNLU güvenlik adımı — canlıya geçmeden önce anahtar yenileme
Geliştirme sırasında kullanılan System User erişim anahtarı (access token) ve App Secret 30.11.2026'da bir sohbet geçmişinde düz metin olarak paylaşıldı. Bu nedenle **bu değerler sızmış kabul edilir** ve prod'a (ya da gerçek sakin verisiyle pilota) geçmeden önce yenilenmeleri zorunludur. Bu adım tamamlanmadan `auth.phoneOtp` / `channels.whatsapp` gerçek sakinler için açılmaz.

1. Meta App Dashboard → App settings → Basic → **App Secret → Reset**. Eski App Secret anında geçersiz olur; webhook imzaları bu andan itibaren yalnızca yeni değerle doğrulanır.
2. business.facebook.com → System users → ilgili kullanıcı → **Generate new token** (süre *Never*, izinler `whatsapp_business_messaging` + `whatsapp_business_management`), ardından **Revoke tokens** ile eski token'ları iptal et.
3. Yeni bir `verifyToken` üret (rastgele 32 bayt hex) ve Meta → WhatsApp → Configuration'da webhook doğrulama jetonunu bununla güncelle.
4. Üç değeri **tek seferde** Secrets Manager'a yaz (her ortamın kendi secret'ı: dev `building-management-dev/whatsapp/meta`, prod `building-management/whatsapp/meta`); JSON repo dışındaki geçici bir dosyadan `file://` ile verilir, sonra dosya silinir. Değerler sohbete, issue'ya, tfvars'a, `.env`'e veya Lambda ortamına GİRMEZ.
5. Lambda'lar secret'ı 5 dk önbellekte tutar: bu süre içinde webhook `403 invalid_signature` ve kod gönderiminde `otp_send_failed` görülebilir; 5 dk sonra Meta panelinde webhook'u yeniden **Verify and save** yap.
6. Doğrulama: telefonla giriş kodu gelir (auth-challenge-create logunda `otp_send_failed` yok), bir duyurunun teslim durumu webhook ile `delivered/read` olur; eski token ile Graph isteği `190` hatası verir.

Kayıt: tarih, yenileyen kişi ve doğrulama sonucu README → *Canlıya Geçiş Kontrol Listesi*'ndeki maddeye yazılır.

## Geri dönüş
`dev.tfvars`: `whatsapp_provider = "mock"` + `otp_dev_fixed_code = "111111"` satırını açın → plan/apply. Secret ve webhook rotaları kaldırılır (dev'de secret anında silinir).
