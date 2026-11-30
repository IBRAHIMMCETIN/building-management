# ---------------------------------------------------------------------------
# Adim 5a - telefon + WhatsApp kodu ile giris (auth.phoneOtp).
#
# Kod: apps/api/src/auth/customAuth (tetikleyiciler), apps/api/src/modules/auth-otp (baslatma ucu),
#      apps/api/src/lambda-auth-challenge.ts (build:lambda -> auth-challenge.mjs).
#
# Akis (CUSTOM_WITHOUT_SRP, USERNAME = E.164 telefon; havuzda `phone_number` takma adi):
#   1. POST /api/public/auth/phone/start (JWT'siz): IP basina sinir (Cognito tetikleyicileri istemci
#      IP'sini gormez) + numaraya bagli, imzali, tek kullanimlik bilet.
#   2. Define / Create / Verify Auth Challenge: bilet -> uygunluk (sakin / bina gorevlisi / guvenlik,
#      TOTP zorunlu rolu yok, en az bir sitede auth.phoneOtp acik) -> numara basina sinir -> 6 haneli
#      kod WhatsApp giris kodu sablonuyla -> en fazla otp_max_attempts deneme.
# Kod hicbir yerde duz metin saklanmaz (KMS HMAC ozeti); ham numara / IP sayac anahtarinda yok.
# Yonetici rolleri (platform, yonetim firmasi, apartman yoneticisi, denetci) e-posta + sifre + TOTP.
# ---------------------------------------------------------------------------

locals {
  auth_challenge_fn = "${local.name}-auth-challenge"

  auth_challenge_triggers = {
    define = "Cognito Define Auth Challenge: bilet -> kod -> token karari"
    create = "Cognito Create Auth Challenge: bilet istegi / uygunluk, sinir ve WhatsApp giris kodu"
    verify = "Cognito Verify Auth Challenge Response: bilet ve kod dogrulamasi"
  }

  public_phone_auth_routes = toset(["POST /api/public/auth/phone/start"])

  # Cognito oturumu (dakika, 3-15) kod suresine yuvarlanir.
  auth_session_validity_minutes = max(3, min(15, ceil(var.otp_code_ttl_seconds / 60)))

  # Kod / sinir parametreleri: tetikleyiciler ve API (baslatma ucu) ayni degiskenleri okur.
  # OTP_MODE yalnizca test modunda eklenir: production'da ortamda hic yoktur (kod varsayilani production).
  otp_env = merge(
    {
      OTP_MAC_KEY_ID              = aws_kms_key.otp_hmac.arn
      OTP_CODE_LENGTH             = tostring(var.otp_code_length)
      OTP_CODE_TTL_SECONDS        = tostring(var.otp_code_ttl_seconds)
      OTP_MAX_ATTEMPTS            = tostring(var.otp_max_attempts)
      OTP_PHONE_WINDOW_SECONDS    = tostring(var.otp_phone_window_seconds)
      OTP_PHONE_WINDOW_LIMIT      = tostring(var.otp_phone_window_limit)
      OTP_PHONE_DAILY_LIMIT       = tostring(var.otp_phone_daily_limit)
      OTP_IP_HOURLY_LIMIT         = tostring(var.otp_ip_hourly_limit)
      OTP_TICKET_TTL_SECONDS      = tostring(var.otp_ticket_ttl_seconds)
      OTP_RESEND_COOLDOWN_SECONDS = tostring(var.otp_resend_cooldown_seconds)
      WHATSAPP_OTP_TEMPLATE_NAME  = var.whatsapp_otp_template_name
      WHATSAPP_OTP_TEMPLATE_LANG  = var.whatsapp_otp_template_lang
    },
    var.otp_dev_fixed_code != "" ? { OTP_DEV_FIXED_CODE = var.otp_dev_fixed_code } : {},
    var.otp_mode == "test" ? { OTP_MODE = "test" } : {},
  )

  # WhatsApp gunluk kotasi (notification worker, scheduler ve Create tetikleyicisi ayni degerleri okur).
  whatsapp_quota_env = {
    WHATSAPP_DAILY_RECIPIENT_LIMIT = tostring(var.whatsapp_daily_recipient_limit)
    WHATSAPP_OTP_RESERVE           = tostring(var.whatsapp_otp_reserve)
  }
}

# Kod ozeti, bilet imzasi ve sayac anahtarlari icin HMAC (demo_ip_hmac ile ayni desen): anahtar
# KMS'ten cikmaz; roller yalnizca GenerateMac (HMAC_SHA_256) yapar.
resource "aws_kms_key" "otp_hmac" {
  description              = "${local.name}: telefonla giris kodu / bilet / sayac HMAC anahtari"
  key_usage                = "GENERATE_VERIFY_MAC"
  customer_master_key_spec = "HMAC_256"
  deletion_window_in_days  = local.is_prod ? 30 : 7

  lifecycle {
    precondition {
      condition     = var.otp_dev_fixed_code == "" || (!local.is_prod && var.whatsapp_provider == "mock")
      error_message = "otp_dev_fixed_code yalnizca prod disi ortamda ve whatsapp_provider=mock iken kullanilabilir."
    }
    precondition {
      condition     = var.otp_mode == "production" || (!local.is_prod && var.whatsapp_provider != "disabled")
      error_message = "otp_mode=test (hello_world + debugOtp: kod istemciye doner) yalnizca prod disi ortamda ve whatsapp_provider mock/meta iken kullanilabilir."
    }
    precondition {
      condition     = var.whatsapp_template_mode == "production" || (!local.is_prod && var.whatsapp_provider != "disabled")
      error_message = "whatsapp_template_mode=test (isletme mesajlari hello_world olarak gider) yalnizca prod disi ortamda ve whatsapp_provider mock/meta iken kullanilabilir."
    }
    precondition {
      condition     = var.whatsapp_daily_recipient_limit == 0 || var.whatsapp_otp_reserve < var.whatsapp_daily_recipient_limit
      error_message = "whatsapp_otp_reserve gunluk kotadan (whatsapp_daily_recipient_limit) kucuk olmalidir."
    }
  }
}

resource "aws_kms_alias" "otp_hmac" {
  name          = "alias/${local.name}-otp-hmac"
  target_key_id = aws_kms_key.otp_hmac.key_id
}

# ---------------------------------------------------------------------------
# Tetikleyici Lambda'lari (tek paket, uc fonksiyon, ortak rol)
# ---------------------------------------------------------------------------

resource "aws_cloudwatch_log_group" "auth_challenge" {
  for_each = local.auth_challenge_triggers

  name              = "/aws/lambda/${local.auth_challenge_fn}-${each.key}"
  retention_in_days = var.log_retention_days
}

resource "aws_iam_role" "auth_challenge" {
  name               = local.auth_challenge_fn
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

data "aws_iam_policy_document" "auth_challenge" {
  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = [for g in aws_cloudwatch_log_group.auth_challenge : "${g.arn}:*"]
  }

  # Uygunluk: kullanicinin yetki kayitlari (GSI1, Pre Token ile ayni sorgu).
  statement {
    sid       = "ReadGrantsIndex"
    actions   = ["dynamodb:Query"]
    resources = ["${aws_dynamodb_table.main.arn}/index/${local.gsi1_name}"]
  }

  # Uygunluk: site ozellikleri (APT#<id> / SITE) ve gunluk kota sayaci okumasi.
  statement {
    sid       = "ReadSiteSettingsAndQuota"
    actions   = ["dynamodb:GetItem"]
    resources = [aws_dynamodb_table.main.arn]
    condition {
      test     = "ForAllValues:StringLike"
      variable = "dynamodb:LeadingKeys"
      values   = ["APT#*", "WAQUOTA#*"]
    }
  }

  # Sayaclar, tek kullanimlik bilet ve kota: yalnizca bu onekler; silme yok (TTL).
  statement {
    sid       = "OtpCounters"
    actions   = ["dynamodb:PutItem", "dynamodb:UpdateItem"]
    resources = [aws_dynamodb_table.main.arn]
    condition {
      test     = "ForAllValues:StringLike"
      variable = "dynamodb:LeadingKeys"
      values   = ["OTPTHR#*", "OTPTKT#*", "WAQUOTA#*"]
    }
  }

  # Denetim kayitlari (auth.otp_sent / auth.otp_failed / auth.otp_locked, platform zinciri): yalnizca ekle + oku.
  statement {
    sid       = "AuditAppendOnly"
    actions   = local.audit_app_actions
    resources = [aws_dynamodb_table.audit.arn, "${aws_dynamodb_table.audit.arn}/index/*"]
  }

  statement {
    sid       = "DenyAuditMutation"
    effect    = "Deny"
    actions   = local.audit_mutating_actions
    resources = [aws_dynamodb_table.audit.arn]
  }

  statement {
    sid       = "OtpMac"
    actions   = ["kms:GenerateMac"]
    resources = [aws_kms_key.otp_hmac.arn]
    condition {
      test     = "StringEquals"
      variable = "kms:MacAlgorithm"
      values   = ["HMAC_SHA_256"]
    }
  }

  dynamic "statement" {
    for_each = local.whatsapp_meta ? [1] : []
    content {
      sid       = "ReadWhatsAppSecret"
      actions   = ["secretsmanager:GetSecretValue"]
      resources = [local.whatsapp_secret_arn]
    }
  }
}

resource "aws_iam_role_policy" "auth_challenge" {
  name   = "auth-challenge"
  role   = aws_iam_role.auth_challenge.id
  policy = data.aws_iam_policy_document.auth_challenge.json
}

# Platform yoneticisi kontrolu (AdminListGroupsForUser). Havuz bu Lambda'lara bagli oldugu icin ayri
# politika (pre_token_mfa ile ayni gerekce: Lambda depends_on'unda olsaydi havuz <-> Lambda dongusu).
data "aws_iam_policy_document" "auth_challenge_groups" {
  statement {
    sid       = "ReadUserGroups"
    actions   = ["cognito-idp:AdminListGroupsForUser"]
    resources = [aws_cognito_user_pool.main.arn]
  }
}

resource "aws_iam_role_policy" "auth_challenge_groups" {
  name   = "auth-challenge-groups"
  role   = aws_iam_role.auth_challenge.name
  policy = data.aws_iam_policy_document.auth_challenge_groups.json
}

resource "aws_lambda_function" "auth_challenge" {
  for_each = local.auth_challenge_triggers

  function_name    = "${local.auth_challenge_fn}-${each.key}"
  description      = each.value
  role             = aws_iam_role.auth_challenge.arn
  runtime          = var.lambda_runtime
  architectures    = ["arm64"]
  handler          = "auth-challenge.${each.key}"
  filename         = data.archive_file.lambda.output_path
  source_code_hash = data.archive_file.lambda.output_base64sha256
  memory_size      = 256
  # Cognito tetikleyicileri 5 sn icinde yanit vermelidir.
  timeout = 5

  environment {
    variables = merge({
      NODE_ENV            = "production"
      DYNAMODB_TABLE_NAME = aws_dynamodb_table.main.name
      AUDIT_TABLE_NAME    = aws_dynamodb_table.audit.name
      GSI1_NAME           = local.gsi1_name
      METRICS_STACK       = local.name
    }, local.otp_env, local.whatsapp_env, local.whatsapp_quota_env)
  }

  depends_on = [
    aws_cloudwatch_log_group.auth_challenge,
    aws_iam_role_policy.auth_challenge,
  ]
}

resource "aws_lambda_permission" "cognito_auth_challenge" {
  for_each = local.auth_challenge_triggers

  statement_id  = "AllowCognito${title(each.key)}AuthChallenge"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.auth_challenge[each.key].function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = aws_cognito_user_pool.main.arn
}

# ---------------------------------------------------------------------------
# Kimliksiz baslatma rotasi (daha ozel rota `ANY /api/{proxy+}` JWT rotasindan onceliklidir)
# ---------------------------------------------------------------------------

resource "aws_apigatewayv2_route" "public_phone_auth" {
  for_each = local.public_phone_auth_routes

  api_id             = aws_apigatewayv2_api.http.id
  route_key          = each.value
  target             = "integrations/${aws_apigatewayv2_integration.api.id}"
  authorization_type = "NONE"
}

# ---------------------------------------------------------------------------
# Alarmlar
# ---------------------------------------------------------------------------

# WhatsApp giris kodu gonderilemiyor (Meta hatasi / sablon onayi yok / erisim anahtari): sakinler
# telefonla giris yapamaz. Ayrinti: auth-challenge-create loglarinda msg=otp_send_failed.
resource "aws_cloudwatch_metric_alarm" "otp_send_failed" {
  alarm_name          = "${local.name}-otp-send-failed"
  alarm_description   = "Telefonla giris kodu (WhatsApp) gonderilemiyor. Ayrinti: ${local.auth_challenge_fn}-create loglarinda msg=otp_send_failed."
  namespace           = local.metrics_namespace
  metric_name         = "OtpSendFailed"
  dimensions          = local.metrics_dimensions
  statistic           = "Sum"
  period              = 900
  evaluation_periods  = 1
  threshold           = 5
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}

# Olagan disi sinir asimi: numara taramasi / kod istemi saldirisi olabilir.
resource "aws_cloudwatch_metric_alarm" "otp_rate_limited" {
  alarm_name          = "${local.name}-otp-rate-limited"
  alarm_description   = "Telefonla giriste IP / numara sinirlari sik asiliyor (tarama veya kod istemi saldirisi olabilir)."
  namespace           = local.metrics_namespace
  metric_name         = "OtpRateLimited"
  dimensions          = local.metrics_dimensions
  statistic           = "Sum"
  period              = 900
  evaluation_periods  = 1
  threshold           = 50
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}

# Yanlis kod nedeniyle kilitlenen oturumlar (deneme yanilma).
resource "aws_cloudwatch_metric_alarm" "otp_locked" {
  alarm_name          = "${local.name}-otp-locked"
  alarm_description   = "Telefonla giriste yanlis kod nedeniyle kilitlenen oturumlar artti. Platform denetim zincirinde auth.otp_locked kayitlari."
  namespace           = local.metrics_namespace
  metric_name         = "OtpLocked"
  dimensions          = local.metrics_dimensions
  statistic           = "Sum"
  period              = 900
  evaluation_periods  = 1
  threshold           = 10
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}

# Gunluk WhatsApp kotasinin %90'i asildi: bildirimler ertesi gune kaymaya baslar.
resource "aws_cloudwatch_metric_alarm" "whatsapp_quota_near_limit" {
  count = local.whatsapp_enabled && var.whatsapp_daily_recipient_limit > 0 ? 1 : 0

  alarm_name          = "${local.name}-whatsapp-quota-near-limit"
  alarm_description   = "WhatsApp gunluk farkli alici kotasinin %90'i asildi; bildirimler ertesi gune kayiyor (giris kodlari etkilenmez). Kalici cozum: Meta isletme dogrulamasi."
  namespace           = local.metrics_namespace
  metric_name         = "WhatsAppQuotaNearLimit"
  dimensions          = local.metrics_dimensions
  statistic           = "Sum"
  period              = 3600
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}
