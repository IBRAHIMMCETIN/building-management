# ---------------------------------------------------------------------------
# Adim 4 - WhatsApp bildirim kanali (Meta WhatsApp Business Cloud API).
#
# Kod: apps/api/src/modules/whatsapp (notification worker: gonderim; API Lambda: webhook ve yonetici ozeti).
#
# - whatsapp_provider (varsayilan "disabled"): kanal kurulmaz, dis istek yok, webhook rotasi yok.
#   "mock": ag cagrisi yapmayan sahte saglayici (dev denemesi; webhook rotasi yok).
#   "meta": Cloud API; site bazinda ayrica `channels.whatsapp` ozelligi acik olmalidir.
# - Gizli anahtarlar Terraform'a ve Lambda ortamina GIRMEZ: secret degersiz olusturulur, deger elle girilir:
#     aws secretsmanager put-secret-value --secret-id <whatsapp_secret_arn> \
#       --secret-string '{"accessToken":"EAAG...","appSecret":"...","verifyToken":"<rastgele>"}'
#   Lambda'lar 5 dk onbellekle okur. Telefon numarasi kimligi gizli degildir (whatsapp_phone_number_id).
# - Webhook: GET (abonelik dogrulamasi, hub.verify_token) ve POST (X-Hub-Signature-256 HMAC) kimliksiz,
#   rota bazli siki throttling. Meta paneline girilecek adres: `terraform output whatsapp_webhook_url`.
# - Yalnizca Meta onayli sablonlar gonderilir (serbest metin yok); sablon metinleri
#   apps/api/src/modules/whatsapp/templates.ts ve claude/adim4-whatsapp-kanali.md.
# - Alarmlar: kalici gonderim hatasi (WhatsAppFailed), uzun sureli gecici hata (WhatsAppRetried) ve
#   Meta'nin "failed" teslim bildirimi (WhatsAppDeliveryFailed, yalnizca meta).
# ---------------------------------------------------------------------------

locals {
  whatsapp_enabled = var.whatsapp_provider != "disabled"
  whatsapp_meta    = var.whatsapp_provider == "meta"

  whatsapp_secret_arn = one(aws_secretsmanager_secret.whatsapp[*].arn)

  whatsapp_public_routes = local.whatsapp_meta ? toset(["GET /api/webhooks/whatsapp", "POST /api/webhooks/whatsapp"]) : toset([])

  # API Lambda (webhook) ve notification worker (gonderim) ayni degiskenleri okur (provider.ts).
  whatsapp_env = merge(
    { WHATSAPP_PROVIDER = var.whatsapp_provider },
    # Adim 6-5: yalnizca test modunda eklenir (production'da ortamda hic yoktur).
    var.whatsapp_template_mode == "test" ? { WHATSAPP_TEMPLATE_MODE = "test" } : {},
    local.whatsapp_meta ? {
      WHATSAPP_SECRET_ARN      = local.whatsapp_secret_arn
      WHATSAPP_PHONE_NUMBER_ID = var.whatsapp_phone_number_id
      WHATSAPP_GRAPH_VERSION   = var.whatsapp_graph_version
    } : {},
  )
}

resource "aws_secretsmanager_secret" "whatsapp" {
  count = local.whatsapp_meta ? 1 : 0

  name        = "${local.name}/whatsapp/meta"
  description = "Meta WhatsApp Cloud API: {\"accessToken\",\"appSecret\",\"verifyToken\"}. Deger Terraform disinda girilir."
  # prod'da yanlislikla silinen anahtar 30 gun geri alinabilir; diger ortamlarda aninda silinir.
  recovery_window_in_days = local.is_prod ? 30 : 0

  lifecycle {
    precondition {
      condition     = var.whatsapp_phone_number_id != ""
      error_message = "whatsapp_provider=meta icin whatsapp_phone_number_id (Meta telefon numarasi kimligi) zorunludur."
    }
  }
}

# Kimliksiz webhook rotalari (daha ozel rota `ANY /api/{proxy+}` JWT rotasindan onceliklidir).
resource "aws_apigatewayv2_route" "whatsapp_webhook" {
  for_each = local.whatsapp_public_routes

  api_id             = aws_apigatewayv2_api.http.id
  route_key          = each.value
  target             = "integrations/${aws_apigatewayv2_integration.api.id}"
  authorization_type = "NONE"
}

# Kalici gonderim hatasi (Meta reddi: gecersiz / WhatsApp'i olmayan numara, sablon bulunamadi) veya sonucu
# bilinmeyen gonderim. Ayrinti: notification-worker loglarinda msg=whatsapp_rejected / whatsapp_unknown_outcome.
resource "aws_cloudwatch_metric_alarm" "whatsapp_failed" {
  count = local.whatsapp_enabled ? 1 : 0

  alarm_name          = "${local.name}-whatsapp-failed"
  alarm_description   = "WhatsApp mesajlari kalici olarak reddediliyor (numara / sablon / hesap). E-posta ve mobil bildirim etkilenmez. Ayrinti: notification-worker loglarinda msg=whatsapp_rejected."
  namespace           = local.metrics_namespace
  metric_name         = "WhatsAppFailed"
  dimensions          = local.metrics_dimensions
  statistic           = "Sum"
  period              = 900
  evaluation_periods  = 1
  threshold           = var.whatsapp_failed_alarm_threshold
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}

# Uzun Meta kesintisi / hiz siniri / gecersiz erisim anahtari: gecici hatayla tekrar denenen mesajlar birikiyor.
resource "aws_cloudwatch_metric_alarm" "whatsapp_retry" {
  count = local.whatsapp_enabled ? 1 : 0

  alarm_name          = "${local.name}-whatsapp-retry"
  alarm_description   = "WhatsApp mesajlari gecici hatalarla tekrar deneniyor (Meta kesintisi, hiz siniri veya erisim anahtari). Ayrinti: notification-worker loglarinda TransientWhatsAppError."
  namespace           = local.metrics_namespace
  metric_name         = "WhatsAppRetried"
  dimensions          = local.metrics_dimensions
  statistic           = "Sum"
  period              = 900
  evaluation_periods  = 2
  threshold           = 25
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}

# Meta mesaji kabul etti ama teslim edemedi (webhook "failed").
resource "aws_cloudwatch_metric_alarm" "whatsapp_delivery_failed" {
  count = local.whatsapp_meta ? 1 : 0

  alarm_name          = "${local.name}-whatsapp-delivery-failed"
  alarm_description   = "Meta, gonderilen WhatsApp mesajlarini teslim edemedigini bildiriyor (webhook failed). Ayrinti: API loglarinda msg=whatsapp_delivery_failed."
  namespace           = local.metrics_namespace
  metric_name         = "WhatsAppDeliveryFailed"
  dimensions          = local.metrics_dimensions
  statistic           = "Sum"
  period              = 900
  evaluation_periods  = 1
  threshold           = var.whatsapp_failed_alarm_threshold
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}
