# Dev ortami degiskenleri. Her plan/apply'da verin:
#   terraform -chdir=infra plan "-var-file=dev.tfvars" "-out=dev.tfplan"
# Gizli bilgi icermez; repoda tutulur.
environment = "dev"

# 12.11.2026 olayindan sonra dev tablosu da korunur. Bilerek yikmak icin once false ile apply edin.
dynamodb_deletion_protection = true

# API Gateway CORS + S3 belge bucket CORS (api.tf, storage.tf) bu listeyi kullanir.
# Cloudflare Pages: production (main) + sabit preview dal adresi. Hash'li preview
# URL'leri (abc123.building-management-apx.pages.dev) bilincli olarak listede yok.
cors_allow_origins = [
  "http://localhost:5173",
  "https://building-management-apx.pages.dev",
  "https://feature-adim-7-web-ekranlari.building-management-apx.pages.dev",
  # Dev Pages projesine bagli ozel alan adi (prod: yonesist.com, prod.tfvars).
  "https://dev.yonesist.com",
]

# Online odeme (Adim 8b): iyzico sandbox. Anahtar Terraform disinda Secrets Manager'a girilir
# (bkz. payments.tf ve `terraform output payments_secret_arns`). PayTR eklemek icin:
#   payments_providers = ["iyzico", "paytr"]  (+ default_payment_provider, paytr_test_mode)
payments_provider = "iyzico"
iyzico_base_url   = "https://sandbox-api.iyzipay.com"
web_app_url       = "https://building-management-apx.pages.dev"

# WhatsApp (Adim 4/5): Meta WhatsApp Cloud API, gelistirmede Meta TEST numarasi ile.
# - Gizli anahtarlar burada DEGIL; Secrets Manager'a elle girilir (bkz. whatsapp.tf ve
#   `terraform output whatsapp_secret_arn`): {"accessToken","appSecret","verifyToken"}.
# - whatsapp_phone_number_id gizli degildir: Meta App Dashboard > WhatsApp > API Setup >
#   "Phone number ID" (test numarasinin kimligi; telefon numarasinin kendisi DEGIL). Bos birakilirsa
#   plan, whatsapp.tf precondition'i ile durur.
# - Test numarasi yalnizca panelde dogrulanmis en fazla 5 aliciya mesaj atar (digerleri Meta 131030).
# - Mock'a donmek icin: whatsapp_provider = "mock" + asagidaki otp_dev_fixed_code satirini acin.
# WABA ID 1031943299950240 (yalnizca sablon yonetimi icin; gonderimde kullanilmaz, degisken degil).
whatsapp_provider        = "meta"
whatsapp_phone_number_id = "1502166632976211"
whatsapp_graph_version   = "v25.0"

# Telefonla giris kodu: Meta TEST hesabinda ozel sablon onaylanamadigi icin otp_mode = "test":
# parametresiz hello_world (en_US) gider, kod istemciye debugOtp olarak doner ve loglanir.
# Canliya gecis: otp_mode = "production" + onayli Authentication sablonu, or.
#   whatsapp_otp_template_name = "yonesist_otp"
#   whatsapp_otp_template_lang = "tr"
# prod.tfvars'a otp_mode = "test" EKLENMEZ (auth_otp.tf precondition reddeder).
otp_mode = "test"

# Adim 6-5: bildirim, sakin daveti ve "numaraniz degisti" mesajlari da test hesabinda hello_world olarak
# gider (gercek sablon adi loglanir). Sablonlar onaylaninca "production". prod.tfvars'a EKLENMEZ.
whatsapp_template_mode = "test"

# Adim 5: sabit dev giris kodu YALNIZCA whatsapp_provider = "mock" iken gecerlidir (auth_otp.tf
# precondition'i meta ile birlikte kullanimi reddeder). Meta modunda kod rastgele uretilir ve
# WhatsApp'a gercekten gonderilir; bu nedenle devre disi.
# otp_dev_fixed_code = "111111"

# MFA kaldirildi (14.12.2026): Cognito havuzu MFA OFF; API/Pre Token zorunluluk uygulamaz.
mfa_enforcement_mode = "off"
