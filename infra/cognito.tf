# ---------------------------------------------------------------------------
# Cognito User Pool + web istemcisi.
#
# Rol ve apartman bilgisi Cognito group'larinda TUTULMAZ (kullanici farkli apartmanlarda
# farkli rollerde olabilir). Akis:
#   1. Kullanici aktif apartmani `custom:active_apartment` (tercihen `custom:active_role`)
#      niteligine yazar ve token'i yeniler.
#   2. Pre Token Generation Lambda (api.tf: pre_token) DynamoDB GSI1'den yetkileri
#      (UNIT_MEMBERSHIP + APARTMENT_ROLE) okur, secimi DOGRULAR ve `role`, `apartmentId`
#      (+ `organizationId`) claim'lerini ekler. Yetkisiz secim claim uretmez.
#        LITE       -> tetikleyici V1_0: claim'ler yalnizca ID token'da. Istemci API'ye ID token
#                      gonderir (`frontend_env.VITE_COGNITO_TOKEN_USE = "id"`).
#        ESSENTIALS -> tetikleyici V2_0: claim'ler access + ID token'da.
#   3. API Gateway JWT authorizer imzayi ve `aud`/`client_id`'yi dogrular; Lambda claim'leri
#      okur (AUTH_MODE=apigw). Iki token turu da ayni istemciye ait oldugu icin kabul edilir.
# Tek istisna: `platform_admin` Cognito group'undan gelir.
#
# Adim 5a: kullanici adi UUID (sub benzeri), e-posta VE telefon takma ad (alias) olarak girise
# izin verir. `username_attributes` -> `alias_attributes` gecisi havuzu YENIDEN OLUSTURUR (Cognito
# bu alani yerinde degistirmez): bkz. docs/runbooks/adim5-cognito-havuz-gecisi.md. Telefon yalnizca
# `phone_number_verified=true` iken takma ad olarak calisir; dogrulama yonetici daveti / toplu
# aktarim / kullanicinin OTP ile numara degisikligi (Adim 5b) uzerinden yapilir.
# Telefonla giris CUSTOM_AUTH tetikleyicileriyledir (auth_otp.tf), SMS kullanilmaz.
# ---------------------------------------------------------------------------

locals {
  pre_token_lambda_version = var.cognito_user_pool_tier == "LITE" ? "V1_0" : "V2_0"
  api_token_use            = var.cognito_user_pool_tier == "LITE" ? "id" : "access"
  ses_enabled              = var.ses_identity_arn != ""
}

resource "aws_cognito_user_pool" "main" {
  name           = local.name
  user_pool_tier = var.cognito_user_pool_tier

  # Giris: e-posta (sifre + SRP) veya dogrulanmis telefon (WhatsApp kodu,
  # auth_otp.tf). Telefon otomatik dogrulanmaz: Cognito SMS'i gondermez, API AdminUpdateUserAttributes
  # ile `phone_number_verified=true` yazar (Adim 5b).
  alias_attributes         = ["email", "phone_number"]
  auto_verified_attributes = ["email"]

  username_configuration {
    case_sensitive = false
  }

  deletion_protection = local.is_prod ? "ACTIVE" : "INACTIVE"

  admin_create_user_config {
    allow_admin_create_user_only = var.cognito_admin_create_user_only

    # Adim 8-2: davet e-postasinda KVKK aydinlatma metni baglantisi (veri sorumlusu site yonetimi).
    # Cognito {username} ve {####} yer tutucularini zorunlu tutar; SMS kullanilmaz ama alan zorunlu.
    invite_message_template {
      email_subject = "YÖNESİST hesabınız açıldı"
      email_message = local.cognito_invite_email
      sms_message   = "YÖNESİST kullanıcı adınız {username}, geçici şifreniz {####}"
    }
  }

  password_policy {
    minimum_length                   = 10
    require_lowercase                = true
    require_uppercase                = true
    require_numbers                  = true
    require_symbols                  = false
    temporary_password_validity_days = 7
  }

  # 14.12.2026 karari: iki adimli dogrulama (MFA) projeden kaldirildi. Giris yalnizca
  # e-posta/telefon + sifre (veya telefon takma adi). TOTP / SMS MFA bloklari bilerek yok.
  mfa_configuration = "OFF"

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  # SES verilmisse DEVELOPER (SES kotalari), yoksa COGNITO_DEFAULT (~50 e-posta/gun).
  email_configuration {
    email_sending_account  = local.ses_enabled ? "DEVELOPER" : "COGNITO_DEFAULT"
    source_arn             = local.ses_enabled ? var.ses_identity_arn : null
    from_email_address     = local.ses_enabled ? var.ses_from_address : null
    reply_to_email_address = local.ses_enabled && var.ses_reply_to != "" ? var.ses_reply_to : null
  }

  # Ozel nitelikler: yalnizca TERCIH tasir, yetki degildir (Pre Token Lambda dogrular).
  # Not: Cognito'da ozel nitelikler eklendikten sonra silinemez/degistirilemez; yalnizca
  # yeni nitelik eklenebilir. Mevcut bloklari degistirmeyin.
  schema {
    name                     = "active_apartment"
    attribute_data_type      = "String"
    mutable                  = true
    developer_only_attribute = false
    required                 = false

    string_attribute_constraints {
      min_length = 0
      max_length = 64
    }
  }

  schema {
    name                     = "active_role"
    attribute_data_type      = "String"
    mutable                  = true
    developer_only_attribute = false
    required                 = false

    string_attribute_constraints {
      min_length = 0
      max_length = 32
    }
  }

  lambda_config {
    pre_token_generation_config {
      lambda_arn     = aws_lambda_function.pre_token.arn
      lambda_version = local.pre_token_lambda_version
    }

    # Telefon + WhatsApp kodu (auth_otp.tf).
    define_auth_challenge          = aws_lambda_function.auth_challenge["define"].arn
    create_auth_challenge          = aws_lambda_function.auth_challenge["create"].arn
    verify_auth_challenge_response = aws_lambda_function.auth_challenge["verify"].arn
  }

  lifecycle {
    precondition {
      condition     = !local.ses_enabled || var.ses_from_address != ""
      error_message = "ses_identity_arn verildiginde ses_from_address de verilmelidir."
    }
  }

  tags = { Name = local.name }
}

resource "aws_cognito_user_group" "platform_admin" {
  name         = "platform_admin"
  user_pool_id = aws_cognito_user_pool.main.id
  description  = "Platform ekibi. Apartman verisine erisimi ayrica loglanir."
}

resource "aws_cognito_user_pool_client" "web" {
  name         = "${local.name}-web"
  user_pool_id = aws_cognito_user_pool.main.id

  # Tarayici (SPA) / mobil istemci: gizli anahtar yok. SRP (e-posta + sifre) ve CUSTOM_AUTH
  # (telefon + WhatsApp kodu; istemci CUSTOM_WITHOUT_SRP kullanir).
  generate_secret = false
  explicit_auth_flows = [
    "ALLOW_USER_SRP_AUTH",
    "ALLOW_CUSTOM_AUTH",
    "ALLOW_REFRESH_TOKEN_AUTH",
  ]

  # Kimlik dogrulama oturumu (challenge'lar arasi) kod suresiyle uyumlu (dakika, 3-15).
  auth_session_validity = local.auth_session_validity_minutes

  prevent_user_existence_errors = "ENABLED"
  enable_token_revocation       = true

  access_token_validity  = var.access_token_validity_minutes
  id_token_validity      = var.access_token_validity_minutes
  refresh_token_validity = var.refresh_token_validity_days

  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }

  read_attributes = [
    "email",
    "email_verified",
    "name",
    "phone_number",
    "phone_number_verified",
    "custom:active_apartment",
    "custom:active_role",
  ]

  # Kullanici yalnizca tercihlerini ve profil adini yazabilir.
  write_attributes = [
    "name",
    "custom:active_apartment",
    "custom:active_role",
  ]
}

# SES kimligine Cognito'nun bu hesap/havuz adina gonderim yapabilmesi icin yetki.
resource "aws_ses_identity_policy" "cognito" {
  count    = local.ses_enabled ? 1 : 0
  identity = var.ses_identity_arn
  name     = "${local.name}-cognito"
  policy   = data.aws_iam_policy_document.ses_cognito[0].json
}

data "aws_iam_policy_document" "ses_cognito" {
  count = local.ses_enabled ? 1 : 0

  statement {
    actions   = ["ses:SendEmail", "ses:SendRawEmail"]
    resources = [var.ses_identity_arn]

    principals {
      type        = "Service"
      identifiers = ["email.cognito-idp.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }
}

resource "aws_lambda_permission" "cognito_pre_token" {
  statement_id  = "AllowCognitoPreTokenGeneration"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.pre_token.function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = aws_cognito_user_pool.main.arn
}

# Adim 8-2: davet e-postasi (yonetici / ekip / e-postali sakin davetleri). Web adresi yoksa baglanti yazilmaz.
locals {
  cognito_invite_kvkk  = local.web_app_url != "" ? "<br><br>Kişisel verilerinizin işlenmesi hakkında bilgi: <a href=\"${local.web_app_url}/kvkk\">KVKK Aydınlatma Metni</a>. Veri sorumlusu site yönetiminizdir." : "<br><br>Kişisel verilerinizin işlenmesi hakkında bilgi uygulamaya ilk girişinizde gösterilir. Veri sorumlusu site yönetiminizdir."
  cognito_invite_email = "Merhaba,<br><br>Site yönetiminiz sizin için YÖNESİST'te bir hesap açtı.<br>Kullanıcı adı: {username}<br>Geçici şifre: {####}<br><br>İlk girişte yeni bir şifre belirlemeniz istenir.${local.cognito_invite_kvkk}"
}
