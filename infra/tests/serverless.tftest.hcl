# AWS kimlik bilgisi gerektirmeyen plan testleri (sahte saglayicilar):
#   terraform -chdir=infra init -backend=false && terraform -chdir=infra test

mock_provider "aws" {
  mock_data "aws_region" {
    defaults = { region = "eu-central-1" }
  }
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }
  mock_data "aws_partition" {
    defaults = { partition = "aws" }
  }
  # Saglayicinin ARN dogrulamalarindan gecen sahte degerler.
  mock_resource "aws_sns_topic" {
    defaults = { arn = "arn:aws:sns:eu-central-1:123456789012:mock-topic" }
  }
  mock_resource "aws_sqs_queue" {
    defaults = {
      arn = "arn:aws:sqs:eu-central-1:123456789012:mock-queue"
      id  = "https://sqs.eu-central-1.amazonaws.com/123456789012/mock-queue"
      url = "https://sqs.eu-central-1.amazonaws.com/123456789012/mock-queue"
    }
  }
  mock_resource "aws_dynamodb_table" {
    defaults = {
      arn        = "arn:aws:dynamodb:eu-central-1:123456789012:table/mock"
      stream_arn = "arn:aws:dynamodb:eu-central-1:123456789012:table/mock/stream/2026-11-21T00:00:00.000"
    }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/mock" }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = { arn = "arn:aws:logs:eu-central-1:123456789012:log-group:mock" }
  }
  mock_resource "aws_lambda_function" {
    defaults = {
      arn        = "arn:aws:lambda:eu-central-1:123456789012:function:mock"
      invoke_arn = "arn:aws:apigateway:eu-central-1:lambda:path/2015-03-31/functions/arn:aws:lambda:eu-central-1:123456789012:function:mock/invocations"
    }
  }
  mock_resource "aws_cognito_user_pool" {
    defaults = {
      id       = "eu-central-1_mock"
      arn      = "arn:aws:cognito-idp:eu-central-1:123456789012:userpool/eu-central-1_mock"
      endpoint = "cognito-idp.eu-central-1.amazonaws.com/eu-central-1_mock"
    }
  }
  mock_resource "aws_apigatewayv2_api" {
    defaults = {
      execution_arn = "arn:aws:execute-api:eu-central-1:123456789012:mockapi"
      api_endpoint  = "https://mockapi.execute-api.eu-central-1.amazonaws.com"
    }
  }
  mock_resource "aws_secretsmanager_secret" {
    defaults = { arn = "arn:aws:secretsmanager:eu-central-1:123456789012:secret:mock-AbCdEf" }
  }
  mock_resource "aws_kms_key" {
    defaults = {
      arn    = "arn:aws:kms:eu-central-1:123456789012:key/0f8fad5b-d9cb-469f-a165-70867728950e"
      key_id = "0f8fad5b-d9cb-469f-a165-70867728950e"
    }
  }
  # Gecerli JSON uretmesi gereken politika belgeleri.
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}" }
  }
}

mock_provider "archive" {
  mock_data "archive_file" {
    defaults = { output_base64sha256 = "dGVzdA==" }
  }
}

variables {
  environment     = "prod"
  lambda_dist_dir = "tests"
  app_version     = "test-sha"
}

run "prod_plan" {
  command = plan

  # Mock saglayicinin hesaplanan degerleri varsayilan olarak yalnizca apply'da uretilir;
  # plan'da `known after apply` kalan kuyruk ARN'i asagidaki baglanti assert'ini kirar.
  # ARN'i plan asamasinda sabitliyoruz (Terraform >= 1.11 `override_during`).
  override_resource {
    target          = aws_sqs_queue.notification
    override_during = plan
    values = {
      arn = "arn:aws:sqs:eu-central-1:123456789012:building-management-prod-notifications"
      id  = "https://sqs.eu-central-1.amazonaws.com/123456789012/building-management-prod-notifications"
      url = "https://sqs.eu-central-1.amazonaws.com/123456789012/building-management-prod-notifications"
    }
  }
  # Outbox relay baglantisi: tablo ve stream ARN'leri plan asamasinda sabitlenir.
  override_resource {
    target          = aws_dynamodb_table.main
    override_during = plan
    values = {
      arn        = "arn:aws:dynamodb:eu-central-1:123456789012:table/building-management"
      stream_arn = "arn:aws:dynamodb:eu-central-1:123456789012:table/building-management/stream/2026-11-21T00:00:00.000"
    }
  }
  # Denetim tablosu ARN'i plan asamasinda sabit (rol politikasi kaynak kontrolleri icin).
  override_resource {
    target          = aws_dynamodb_table.audit
    override_during = plan
    values = {
      arn = "arn:aws:dynamodb:eu-central-1:123456789012:table/building-management-audit"
    }
  }
  # Guvenlik alarmlarinin hedefi (alarm_actions) plan asamasinda karsilastirilabilsin.
  override_resource {
    target          = aws_sns_topic.alerts
    override_during = plan
    values = {
      arn = "arn:aws:sns:eu-central-1:123456789012:building-management-alerts"
    }
  }
  # Expo erisim anahtari secret'i: rol politikalari ve ortam degiskenleri plan asamasinda karsilastirilabilsin.
  override_resource {
    target          = aws_secretsmanager_secret.expo_access_token
    override_during = plan
    values = {
      arn = "arn:aws:secretsmanager:eu-central-1:123456789012:secret:building-management/push/expo-access-token-AbCdEf"
    }
  }
  # Pre Token MFA politikasi havuz ARN'ine baglidir: plan asamasinda sabitlenir.
  override_resource {
    target          = aws_cognito_user_pool.main
    override_during = plan
    values = {
      arn = "arn:aws:cognito-idp:eu-central-1:123456789012:userpool/eu-central-1_mock"
      id  = "eu-central-1_mock"
    }
  }

  # --- DynamoDB ---
  assert {
    condition     = aws_dynamodb_table.main.name == "building-management"
    error_message = "prod tablo adi building-management olmali"
  }
  assert {
    condition     = aws_dynamodb_table.main.point_in_time_recovery[0].enabled
    error_message = "PITR acik olmali"
  }
  assert {
    condition     = aws_dynamodb_table.main.ttl[0].enabled && aws_dynamodb_table.main.ttl[0].attribute_name == "ttl"
    error_message = "TTL `ttl` alaninda acik olmali"
  }
  assert {
    condition = anytrue([
      for g in aws_dynamodb_table.main.global_secondary_index :
      g.name == "GSI1" && g.projection_type == "ALL" &&
      toset([for k in g.key_schema : "${k.key_type}:${k.attribute_name}"]) == toset(["HASH:GSI1PK", "RANGE:GSI1SK"])
    ])
    error_message = "GSI1 (GSI1PK/GSI1SK, ALL) tanimli olmali"
  }
  assert {
    condition     = aws_dynamodb_table.main.deletion_protection_enabled
    error_message = "Silme korumasi varsayilan acik olmali"
  }

  # --- Cognito ---
  assert {
    condition     = aws_cognito_user_pool.main.user_pool_tier == "LITE"
    error_message = "Varsayilan katman maliyet icin LITE olmali"
  }
  assert {
    condition     = aws_cognito_user_pool.main.lambda_config[0].pre_token_generation_config[0].lambda_version == "V1_0"
    error_message = "LITE katmaninda Pre Token Generation V1 kullanilmali"
  }
  assert {
    condition     = output.api_token_use == "id" && output.frontend_env.VITE_COGNITO_TOKEN_USE == "id"
    error_message = "LITE katmaninda istemci ID token gondermeli"
  }
  assert {
    condition     = aws_cognito_user_pool.main.email_configuration[0].email_sending_account == "COGNITO_DEFAULT" && length(aws_ses_identity_policy.cognito) == 0
    error_message = "SES verilmezse COGNITO_DEFAULT kullanilmali"
  }
  assert {
    condition     = !aws_cognito_user_pool_client.web.generate_secret
    error_message = "SPA istemcisi gizli anahtar tasimamali"
  }
  assert {
    condition     = contains(aws_cognito_user_pool_client.web.write_attributes, "custom:active_apartment")
    error_message = "Kullanici aktif apartman tercihini yazabilmeli"
  }
  assert {
    condition     = aws_cognito_user_pool_client.web.access_token_validity == 15
    error_message = "Access token omru kisa olmali"
  }

  # --- SNS / SQS ---
  assert {
    condition = jsondecode(aws_sns_topic_subscription.notification.filter_policy).eventType == [
      "DUE_GENERATED", "PAYMENT_RECEIVED", "ANNOUNCEMENT_PUBLISHED", "LATE_FEE_POSTED", "DUES_REMINDER",
      "DUES_BATCH_SUMMARY", "METER_PERIOD_REVERSED",
      "TICKET_CREATED", "TICKET_ASSIGNED", "TICKET_STATUS_CHANGED", "TICKET_COMMENTED", "OPERATIONS_DIGEST",
      "POLL_PUBLISHED",
      "GATE_COURIER_ARRIVED", "GATE_GUEST_ENTERED",
      "RESERVATION_APPROVED", "RESERVATION_REJECTED", "RESERVATION_CANCELLED",
      "ASSEMBLY_CALLED", "ASSEMBLY_CANCELLED", "ASSEMBLY_RESCHEDULED",
      "TENDER_PUBLISHED", "TENDER_DECIDED", "TENDER_CANCELLED", "TENDER_REPLIED",
      "SUBSCRIPTION_TRIAL_ENDING", "SUBSCRIPTION_INVOICE_ISSUED", "SUBSCRIPTION_PAST_DUE", "SUBSCRIPTION_SUSPENDED", "SUBSCRIPTION_REACTIVATED", "SUBSCRIPTION_CANCELLED",
      "BULK_JOB_FINISHED",
      "RESTRUCTURE_REQUESTED", "RESTRUCTURE_APPROVED", "RESTRUCTURE_REJECTED",
    ]
    error_message = "Bildirim kuyrugu worker'in isledigi tum olay turlerine abone olmali (ariza/talep, gunluk operasyon ozeti, oylama yayini ve abonelik dahil)"
  }
  assert {
    condition     = aws_sns_topic_subscription.notification.raw_message_delivery
    error_message = "Raw delivery acik olmali (govde = olay JSON)"
  }
  # Kapi devami: bildirim olmayan olaylar zamanlanmis gorev kuyruguna (raw, filtreli).
  assert {
    condition     = jsondecode(aws_sns_topic_subscription.jobs_events.filter_policy).eventType == ["MEMBERSHIP_ENDED"]
    error_message = "Zamanlanmis gorev kuyrugu yalnizca MEMBERSHIP_ENDED olayina abone olmali"
  }
  assert {
    condition     = aws_sns_topic_subscription.jobs_events.raw_message_delivery && aws_sns_topic_subscription.jobs_events.protocol == "sqs"
    error_message = "Olay aboneligi SQS'e raw delivery ile olmali"
  }
  # Bildirim devami: SES geri bildirimleri bildirim worker'ina (Lambda aboneligi).
  assert {
    condition     = aws_sns_topic_subscription.ses_feedback.protocol == "lambda" && aws_lambda_permission.ses_feedback.principal == "sns.amazonaws.com"
    error_message = "SES geri bildirim topic'i bildirim worker'ina Lambda aboneligiyle baglanmali"
  }
  assert {
    condition     = aws_sns_topic.ses_feedback.name == "building-management-ses-feedback"
    error_message = "SES geri bildirim topic'i yigin adiyla olmali (dagitim politikasi <proje>* kapsami)"
  }
  assert {
    condition     = aws_lambda_function_event_invoke_config.notification_worker.maximum_retry_attempts == 2 && aws_sqs_queue.ses_feedback_dlq.name == "building-management-ses-feedback-dlq"
    error_message = "SES geri bildirim asenkron cagrisi basarisizlikta DLQ'ya dusmeli"
  }
  assert {
    condition     = contains(keys(aws_lambda_function.notification_worker.environment[0].variables), "SES_FEEDBACK_TOPIC_ARN")
    error_message = "Bildirim worker'i SES geri bildirim topic'ini dogrulamak icin SES_FEEDBACK_TOPIC_ARN almali"
  }
  assert {
    condition     = aws_sqs_queue.notification.sqs_managed_sse_enabled && aws_sqs_queue.notification_dlq.sqs_managed_sse_enabled
    error_message = "Kuyruklar SSE-SQS ile sifrelenmeli"
  }
  assert {
    condition     = length(aws_sns_topic_subscription.alerts_email) == 0
    error_message = "alert_email bos iken e-posta aboneligi olusmamali"
  }

  # --- Lambda / API ---
  assert {
    condition     = tolist(aws_lambda_function.api.architectures) == tolist(["arm64"]) && aws_lambda_function.api.runtime == "nodejs24.x"
    error_message = "API Lambda arm64 + nodejs24.x olmali"
  }
  assert {
    condition     = aws_lambda_function.api.handler == "api.handler" && aws_lambda_function.pre_token.handler == "pre-token.handler"
    error_message = "Handler adlari build:lambda ciktisiyla eslesmeli"
  }
  assert {
    condition     = aws_lambda_function.api.environment[0].variables.AUTH_MODE == "apigw"
    error_message = "Lambda AUTH_MODE=apigw ile calismali"
  }
  # Olaylar outbox'tan yayinlanir: API Lambda'si olay yayinlamaz.
  assert {
    condition     = aws_lambda_function.api.environment[0].variables["EVENTS_MODE"] == "none" && !contains(keys(aws_lambda_function.api.environment[0].variables), "EVENTS_SNS_TOPIC_ARN")
    error_message = "API Lambda'sinda EVENTS_* degiskenleri olmamali (olaylar outbox-relay'den yayinlanir)"
  }
  assert {
    condition     = length([for a in flatten([for st in data.aws_iam_policy_document.api.statement : st.actions]) : a if startswith(a, "sns:")]) == 0
    error_message = "API Lambda'sinin sns yetkisi olmamali"
  }

  assert {
    condition = toset([for a in flatten([for st in data.aws_iam_policy_document.api.statement : st.actions]) : a if startswith(a, "cognito-idp:")]) == toset([
      "cognito-idp:AdminGetUser", "cognito-idp:AdminCreateUser",
      "cognito-idp:AdminSetUserPassword", "cognito-idp:AdminUpdateUserAttributes", "cognito-idp:AdminDeleteUserAttributes",
      "cognito-idp:AdminListGroupsForUser", "cognito-idp:AdminSetUserMFAPreference", "cognito-idp:AdminUserGlobalSignOut",
      "cognito-idp:AdminDeleteUser",
    ])
    error_message = "API Lambda yalnizca davet (AdminGetUser/AdminCreateUser; Adim 5b telefonla hesap: AdminSetUserPassword/AdminUpdateUserAttributes), MFA sifirlama ve KVKK elle anonimlestirmede giris hesabi silme (AdminDeleteUser, Adim 8-4) yetkilerine sahip olmali; group yazma yok"
  }
  assert {
    condition     = aws_lambda_function.api.environment[0].variables.APP_VERSION == "test-sha"
    error_message = "APP_VERSION degiskenden gelmeli"
  }
  assert {
    condition     = aws_lambda_function.pre_token.timeout <= 5
    error_message = "Cognito tetikleyicisi 5 sn icinde yanit vermeli"
  }
  assert {
    condition     = aws_apigatewayv2_route.api.authorization_type == "JWT" && aws_apigatewayv2_route.api.route_key == "ANY /api/{proxy+}"
    error_message = "API rotalari JWT ile korunmali"
  }
  assert {
    condition     = aws_apigatewayv2_route.health.route_key == "GET /api/health" && aws_apigatewayv2_route.health.authorization_type == "NONE"
    error_message = "Yalnizca saglik kontrolu acik olmali"
  }
  assert {
    condition     = aws_apigatewayv2_route.cors_preflight.route_key == "OPTIONS /api/{proxy+}" && aws_apigatewayv2_route.cors_preflight.authorization_type == "NONE"
    error_message = "CORS preflight (OPTIONS) kimliksiz olmali; aksi halde tarayici istekleri 401 ile engellenir"
  }
  # Tanitim sayfasi demo formu: tek kimliksiz yazma rotasi, yalnizca POST; rota kovasi platform geneli
  # oldugundan mesru kullanimi kesmeyecek bir sinir (istemci basina sinir uygulamada).
  assert {
    condition = (
      toset([for r in aws_apigatewayv2_route.public_form : r.route_key]) == toset(["POST /api/public/demo-requests"]) &&
      alltrue([for r in aws_apigatewayv2_route.public_form : r.authorization_type == "NONE"])
    )
    error_message = "Kimliksiz demo talep rotasi yalnizca POST /api/public/demo-requests olmali (GET / ANY acilmamali)"
  }
  assert {
    condition = anytrue([
      for rs in aws_apigatewayv2_stage.default.route_settings :
      rs.route_key == "POST /api/public/demo-requests" && rs.throttling_rate_limit == 10 && rs.throttling_burst_limit == 20
    ])
    error_message = "Demo talep rotasi 10/sn, burst 20 ile sinirlanmali"
  }
  # IP HMAC anahtari: yalnizca GenerateMac (HMAC_SHA_256), API ortaminda; supheli hacim alarmi.
  assert {
    condition = (
      aws_kms_key.demo_ip_hmac.customer_master_key_spec == "HMAC_256" &&
      aws_kms_key.demo_ip_hmac.key_usage == "GENERATE_VERIFY_MAC" &&
      contains(keys(aws_lambda_function.api.environment[0].variables), "DEMO_IP_MAC_KEY_ID")
    )
    error_message = "Demo formu IP HMAC anahtari HMAC_256 olmali ve API'ye DEMO_IP_MAC_KEY_ID olarak verilmeli"
  }
  assert {
    condition = (
      [for st in data.aws_iam_policy_document.api.statement : {
        actions = toset(st.actions)
        ctx     = [for c in st.condition : "${c.test}|${c.variable}|${join(",", c.values)}"]
      } if st.sid == "DemoIpMac"] == [{ actions = toset(["kms:GenerateMac"]), ctx = ["StringEquals|kms:MacAlgorithm|HMAC_SHA_256"] }]
    )
    error_message = "API Lambda demo IP anahtariyla yalnizca HMAC_SHA_256 ile kms:GenerateMac yapabilmeli"
  }
  assert {
    condition     = aws_cloudwatch_metric_alarm.demo_request_suspect.metric_name == "DemoRequestSuspect" && contains(aws_cloudwatch_metric_alarm.demo_request_suspect.alarm_actions, aws_sns_topic.alerts.arn)
    error_message = "Supheli demo talebi hacmi alarm uretmeli"
  }
  assert {
    condition     = aws_apigatewayv2_integration.api.payload_format_version == "2.0"
    error_message = "Hono aws-lambda adaptoru payload v2 bekler"
  }

  # --- Bildirim worker'i ---
  assert {
    condition     = aws_lambda_function.notification_worker.handler == "notification-worker.handler" && tolist(aws_lambda_function.notification_worker.architectures) == tolist(["arm64"])
    error_message = "Worker handler/mimari hatali"
  }
  assert {
    condition     = aws_lambda_event_source_mapping.notification.event_source_arn == aws_sqs_queue.notification.arn && aws_sqs_queue.notification.arn == "arn:aws:sqs:eu-central-1:123456789012:building-management-prod-notifications"
    error_message = "Worker bildirim kuyruguna bagli olmali"
  }
  assert {
    condition     = contains(aws_lambda_event_source_mapping.notification.function_response_types, "ReportBatchItemFailures")
    error_message = "Kismi toplu hata bildirimi acik olmali"
  }
  assert {
    condition     = aws_sqs_queue.notification.visibility_timeout_seconds >= 6 * aws_lambda_function.notification_worker.timeout
    error_message = "Gorunurluk zaman asimi worker zaman asiminin 6 kati olmali"
  }

  # --- Bildirim e-postasi (Asama 4): varsayilan log, SES yetkisi yok ---
  assert {
    condition = (
      aws_lambda_function.notification_worker.environment[0].variables.NOTIFICATION_CHANNEL == "log" &&
      aws_lambda_function.notification_worker.environment[0].variables.SES_FROM_ADDRESS == "YÖNESİST <bildirim@yonesist.com>" &&
      !contains(keys(aws_lambda_function.notification_worker.environment[0].variables), "SES_CONFIGURATION_SET")
    )
    error_message = "Varsayilan bildirim kanali log, gonderen YÖNESİST adresi olmali"
  }
  assert {
    condition     = length([for a in flatten([for st in data.aws_iam_policy_document.notification_worker.statement : st.actions]) : a if startswith(a, "ses:")]) == 0
    error_message = "log kanalinda worker'a SES yetkisi verilmemeli"
  }
  assert {
    condition     = contains(jsondecode(aws_sns_topic_subscription.notification.filter_policy).eventType, "DUES_BATCH_SUMMARY")
    error_message = "Toplu tahakkuk ozet olayi bildirim kuyruguna ulasmali"
  }

  # --- Mobil bildirim (push, Expo): varsayilan acik; erisim anahtari ortamda degil, Secrets Manager'da ---
  assert {
    condition = (
      aws_lambda_function.notification_worker.environment[0].variables.PUSH_CHANNEL == "expo" &&
      aws_lambda_function.scheduler_worker.environment[0].variables.PUSH_CHANNEL == "expo" &&
      aws_lambda_function.notification_worker.environment[0].variables.EXPO_ACCESS_TOKEN_SECRET_ARN == "arn:aws:secretsmanager:eu-central-1:123456789012:secret:building-management/push/expo-access-token-AbCdEf" &&
      aws_lambda_function.scheduler_worker.environment[0].variables.EXPO_ACCESS_TOKEN_SECRET_ARN == "arn:aws:secretsmanager:eu-central-1:123456789012:secret:building-management/push/expo-access-token-AbCdEf" &&
      !contains(keys(aws_lambda_function.notification_worker.environment[0].variables), "EXPO_ACCESS_TOKEN") &&
      !contains(keys(aws_lambda_function.scheduler_worker.environment[0].variables), "EXPO_ACCESS_TOKEN") &&
      !contains(keys(aws_lambda_function.notification_worker.environment[0].variables), "EXPO_PROJECT_ID") &&
      aws_lambda_function.notification_worker.environment[0].variables.METRICS_STACK == "building-management"
    )
    error_message = "Push kanali varsayilan expo; erisim anahtari yalnizca secret ARN'i olarak, METRICS_STACK worker'da"
  }
  assert {
    condition     = aws_secretsmanager_secret.expo_access_token[0].name == "building-management/push/expo-access-token" && aws_secretsmanager_secret.expo_access_token[0].recovery_window_in_days == 30
    error_message = "Expo erisim anahtari secret'i degersiz olusturulmali (prod: 30 gun geri alinabilir)"
  }
  assert {
    condition = alltrue([
      for doc in [data.aws_iam_policy_document.notification_worker, data.aws_iam_policy_document.scheduler_worker] :
      [for st in doc.statement : { actions = toset(st.actions), resources = toset(st.resources) } if st.sid == "ReadExpoAccessToken"] == [{ actions = toset(["secretsmanager:GetSecretValue"]), resources = toset(["arn:aws:secretsmanager:eu-central-1:123456789012:secret:building-management/push/expo-access-token-AbCdEf"]) }]
    ])
    error_message = "Worker ve scheduler yalnizca Expo secret'ini okuyabilmeli"
  }
  assert {
    condition     = toset(one([for st in data.aws_iam_policy_document.notification_worker.statement : st.actions if st.sid == "DynamoDb"])) == toset(["dynamodb:GetItem", "dynamodb:Query", "dynamodb:PutItem"])
    error_message = "Worker'in genel tablo yetkisi okuma + PutItem olmali; silme yok"
  }
  assert {
    condition = anytrue([
      for c in one([for st in data.aws_iam_policy_document.notification_worker.statement : st.condition if st.sid == "PushDeviceUpdate"]) :
      c.test == "ForAllValues:StringLike" && c.variable == "dynamodb:LeadingKeys" && toset(c.values) == toset(["USER#*", "PUSHTOKEN#*"])
    ]) && toset(one([for st in data.aws_iam_policy_document.notification_worker.statement : st.actions if st.sid == "PushDeviceUpdate"])) == toset(["dynamodb:UpdateItem"])
    error_message = "Worker UpdateItem yalnizca USER# / PUSHTOKEN# bolumlerinde (cihaz pasife alma) olmali"
  }
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.push_rejected[0].metric_name == "PushRejected" &&
      aws_cloudwatch_metric_alarm.push_rejected[0].threshold == 0 &&
      aws_cloudwatch_metric_alarm.push_retry[0].metric_name == "PushRetried" &&
      aws_cloudwatch_metric_alarm.push_rejected[0].dimensions.Stack == "building-management" &&
      aws_cloudwatch_metric_alarm.push_rejected[0].alarm_actions == toset(["arn:aws:sns:eu-central-1:123456789012:building-management-alerts"])
    )
    error_message = "Kalici push hatasi ve uzun Expo kesintisi alarm uretmeli"
  }
  assert {
    condition = (
      aws_cloudwatch_log_metric_filter.push_receipt_errors[0].log_group_name == aws_cloudwatch_log_group.scheduler_worker.name &&
      aws_cloudwatch_log_metric_filter.push_receipt_errors[0].pattern == "\"push_receipt_errors\"" &&
      one(aws_cloudwatch_log_metric_filter.push_receipt_errors[0].metric_transformation).name == "PushReceiptErrors" &&
      one(aws_cloudwatch_log_metric_filter.push_receipt_errors[0].metric_transformation).namespace == aws_cloudwatch_metric_alarm.push_receipt_errors[0].namespace &&
      aws_cloudwatch_metric_alarm.push_receipt_errors[0].metric_name == "PushReceiptErrors" &&
      aws_cloudwatch_metric_alarm.push_receipt_errors[0].threshold == 1 &&
      aws_cloudwatch_metric_alarm.push_receipt_errors[0].comparison_operator == "GreaterThanOrEqualToThreshold" &&
      aws_cloudwatch_metric_alarm.push_receipt_errors[0].period == 3600 &&
      aws_cloudwatch_metric_alarm.push_receipt_errors[0].treat_missing_data == "notBreaching" &&
      aws_cloudwatch_metric_alarm.push_receipt_errors[0].alarm_actions == toset(["arn:aws:sns:eu-central-1:123456789012:building-management-alerts"])
    )
    error_message = "Scheduler loglarindaki push_receipt_errors satiri metrige donusmeli ve ilk bulguda alarm uretmeli"
  }
  assert {
    condition = (
      aws_scheduler_schedule.jobs["push_receipts"].schedule_expression == "cron(20 * * * ? *)" &&
      jsondecode(aws_scheduler_schedule.jobs["push_receipts"].target[0].input).job == "push_receipts"
    )
    error_message = "Push makbuz kontrolu saatte bir (:20) calismali"
  }
  assert {
    condition     = aws_lambda_function.notification_worker.timeout == 60 && aws_sqs_queue.notification.visibility_timeout_seconds == 360
    error_message = "Worker zaman asimi push parcalari icin 60 sn, kuyruk gorunurlugu 6 kati olmali"
  }
  # Expo'ya HTTPS cikisi: worker ve scheduler VPC'de degil (NAT gerektirmez).
  assert {
    condition     = length(aws_lambda_function.notification_worker.vpc_config) == 0 && length(aws_lambda_function.scheduler_worker.vpc_config) == 0
    error_message = "Bildirim worker'i ve scheduler VPC'ye baglanmamali (Expo push icin internet cikisi)"
  }

  # --- Zamanlanmis gorevler ---
  assert {
    condition = (
      aws_scheduler_schedule.jobs["late_fees"].schedule_expression == "cron(30 2 1 * ? *)" &&
      aws_scheduler_schedule.jobs["monthly_dues"].schedule_expression == "cron(0 3 1 * ? *)" &&
      aws_scheduler_schedule.jobs["dues_reminders"].schedule_expression == "cron(0 10 * * ? *)"
    )
    error_message = "Zamanlama ifadeleri hatali (tazminat 02:30, aidat 03:00, hatirlatma 10:00)"
  }
  assert {
    condition     = alltrue([for s in aws_scheduler_schedule.jobs : (startswith(s.schedule_expression, "cron(") ? s.schedule_expression_timezone == "Europe/Istanbul" : s.schedule_expression_timezone == null) && s.state == "ENABLED"])
    error_message = "cron zamanlamalari Europe/Istanbul, rate() zamanlamalari saat dilimsiz ve varsayilan acik olmali"
  }

  # --- Outbox suprucusu ve defter denetimi (Asama 3) ---
  assert {
    condition = (
      aws_scheduler_schedule.jobs["outbox_sweep"].schedule_expression == "rate(5 minutes)" &&
      aws_scheduler_schedule.jobs["outbox_sweep"].schedule_expression_timezone == null &&
      jsondecode(aws_scheduler_schedule.jobs["outbox_sweep"].target[0].input).job == "outbox_sweep"
    )
    error_message = "outbox_sweep 5 dakikada bir calismali"
  }
  assert {
    condition = (
      aws_scheduler_schedule.jobs["ledger_audit"].schedule_expression == "cron(40 3 * * ? *)" &&
      aws_scheduler_schedule.jobs["ledger_audit"].schedule_expression_timezone == "Europe/Istanbul" &&
      jsondecode(aws_scheduler_schedule.jobs["ledger_audit"].target[0].input).job == "ledger_audit"
    )
    error_message = "ledger_audit her gece 03:40 (Istanbul) calismali"
  }
  assert {
    condition = (
      contains(keys(aws_lambda_function.scheduler_worker.environment[0].variables), "SCHEDULED_JOBS_QUEUE_URL") &&
      contains(flatten([for s in data.aws_iam_policy_document.scheduler_worker.statement : s.actions if s.sid == "FanoutJobs"]), "sqs:SendMessage")
    )
    error_message = "ledger_audit fan-out: scheduler worker kendi kuyruguna site mesaji birakabilmeli (Adim 2-2)"
  }
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.ledger_audit_site_failed.metric_name == "LedgerAuditSiteFailed" &&
      aws_cloudwatch_metric_alarm.ledger_audit_slow.metric_name == "LedgerAuditDurationMs" &&
      aws_cloudwatch_metric_alarm.ledger_audit_slow.threshold == 180000
    )
    error_message = "ledger_audit site hata / sure alarmlari tanimli olmali (Adim 2-2)"
  }
  assert {
    condition = (
      aws_scheduler_schedule.jobs["installment_plans"].schedule_expression == "cron(30 9 * * ? *)" &&
      aws_scheduler_schedule.jobs["installment_plans"].schedule_expression_timezone == "Europe/Istanbul" &&
      jsondecode(aws_scheduler_schedule.jobs["installment_plans"].target[0].input).job == "installment_plans"
    )
    error_message = "installment_plans her gun 09:30 (Istanbul) calismali (Finans 2.2 muacceliyet taramasi)"
  }
  assert {
    condition = (
      aws_scheduler_schedule.jobs["maintenance_tasks"].schedule_expression == "cron(10 4 * * ? *)" &&
      aws_scheduler_schedule.jobs["maintenance_tasks"].schedule_expression_timezone == "Europe/Istanbul" &&
      jsondecode(aws_scheduler_schedule.jobs["maintenance_tasks"].target[0].input).job == "maintenance_tasks"
    )
    error_message = "maintenance_tasks her gun 04:10 (Istanbul) calismali (O1-3 bakim gorevi uretimi)"
  }
  assert {
    condition = (
      aws_scheduler_schedule.jobs["ticket_maintenance"].schedule_expression == "cron(30 7 * * ? *)" &&
      aws_scheduler_schedule.jobs["ticket_maintenance"].schedule_expression_timezone == "Europe/Istanbul" &&
      jsondecode(aws_scheduler_schedule.jobs["ticket_maintenance"].target[0].input).job == "ticket_maintenance"
    )
    error_message = "ticket_maintenance her gun 07:30 (Istanbul) calismali (O1-3 otomatik kapanis ve gunluk ozet)"
  }
  assert {
    condition = (
      aws_scheduler_schedule.jobs["subscriptions"].schedule_expression == "cron(15 6 * * ? *)" &&
      aws_scheduler_schedule.jobs["subscriptions"].schedule_expression_timezone == "Europe/Istanbul" &&
      jsondecode(aws_scheduler_schedule.jobs["subscriptions"].target[0].input).job == "subscriptions"
    )
    error_message = "subscriptions her gun 06:15 (Istanbul) calismali (abonelik durum makinesi)"
  }
  assert {
    condition = (
      aws_lambda_function.scheduler_worker.environment[0].variables.METRICS_STACK == "building-management" &&
      aws_lambda_function.scheduler_worker.environment[0].variables.OUTBOX_SWEEP_MIN_AGE_SECONDS == "120"
    )
    error_message = "Scheduler worker metrik boyutu yigin adi, suprucu esigi 120 sn olmali"
  }
  assert {
    condition = alltrue([
      for a in [aws_cloudwatch_metric_alarm.ledger_drift, aws_cloudwatch_metric_alarm.outbox_sweep_failed, aws_cloudwatch_metric_alarm.outbox_stuck, aws_cloudwatch_metric_alarm.gate_departure_failed] :
      a.namespace == "BuildingManagement" && length(a.dimensions) == 1 && a.dimensions["Stack"] == "building-management" && a.treat_missing_data == "notBreaching"
    ])
    error_message = "Operasyon alarmlari worker'in EMF namespace ve Stack boyutunu dinlemeli"
  }
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.gate_departure_failed.metric_name == "GateDepartureFailed" &&
      aws_cloudwatch_metric_alarm.gate_departure_failed.threshold == 0 &&
      aws_cloudwatch_metric_alarm.ledger_drift.metric_name == "LedgerDrift" &&
      aws_cloudwatch_metric_alarm.ledger_drift.statistic == "Sum" &&
      aws_cloudwatch_metric_alarm.ledger_drift.threshold == 0 &&
      aws_cloudwatch_metric_alarm.ledger_drift.comparison_operator == "GreaterThanThreshold" &&
      aws_cloudwatch_metric_alarm.outbox_sweep_failed.metric_name == "OutboxSweepFailed" &&
      aws_cloudwatch_metric_alarm.outbox_stuck.metric_name == "OutboxOldestPendingSeconds" &&
      aws_cloudwatch_metric_alarm.outbox_stuck.threshold == 900
    )
    error_message = "Defter sapmasi ilk bulguda, outbox takilmasi 15 dakikada alarm uretmeli"
  }
  # --- Faz B3: banka mutabakati metrigi (gece denetimi, EMF) ---
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.bank_recon_diff.namespace == "BuildingManagement" &&
      aws_cloudwatch_metric_alarm.bank_recon_diff.metric_name == "BankReconDiff" &&
      aws_cloudwatch_metric_alarm.bank_recon_diff.dimensions["Stack"] == "building-management" &&
      length(aws_cloudwatch_metric_alarm.bank_recon_diff.dimensions) == 1 &&
      aws_cloudwatch_metric_alarm.bank_recon_diff.statistic == "Maximum" &&
      aws_cloudwatch_metric_alarm.bank_recon_diff.period == 86400 &&
      aws_cloudwatch_metric_alarm.bank_recon_diff.threshold == 0 &&
      aws_cloudwatch_metric_alarm.bank_recon_diff.comparison_operator == "GreaterThanThreshold" &&
      aws_cloudwatch_metric_alarm.bank_recon_diff.treat_missing_data == "notBreaching" &&
      contains(aws_cloudwatch_metric_alarm.bank_recon_diff.alarm_actions, aws_sns_topic.alerts.arn)
    )
    error_message = "BankReconDiff: worker EMF metrigi (Stack boyutu), gunluk pencere, varsayilan esik 0 kurus, platform uyari topic'i"
  }
  assert {
    condition = length([
      for st in data.aws_iam_policy_document.scheduler_worker.statement : st
      if anytrue([for a in st.actions : startswith(a, "cloudwatch:")])
    ]) == 0
    error_message = "Metrikler EMF log satiriyla yazilir; scheduler worker'a cloudwatch yetkisi verilmemeli"
  }
  assert {
    condition     = alltrue([for k, s in aws_scheduler_schedule.jobs : jsondecode(s.target[0].input).job == k && jsondecode(s.target[0].input).scheduledTime == "<aws.scheduler.scheduled-time>"])
    error_message = "Hedef girdisi is adini ve planlanan zamani tasimali"
  }
  assert {
    condition     = aws_lambda_function.scheduler_worker.handler == "scheduler-worker.handler" && aws_lambda_function.scheduler_worker.environment[0].variables.EVENTS_MODE == "sns"
    error_message = "Scheduler worker handler/olay yayini hatali"
  }
  assert {
    condition     = aws_lambda_event_source_mapping.jobs.batch_size == 1 && contains(aws_lambda_event_source_mapping.jobs.function_response_types, "ReportBatchItemFailures")
    error_message = "Gorev kuyrugu tek tek ve kismi hata bildirimiyle islenmeli"
  }
  assert {
    condition     = aws_sqs_queue.jobs.visibility_timeout_seconds >= 6 * aws_lambda_function.scheduler_worker.timeout
    error_message = "Gorev kuyrugu gorunurluk zaman asimi worker zaman asiminin 6 kati olmali"
  }
  assert {
    condition = alltrue([
      for st in data.aws_iam_policy_document.scheduler_worker.statement :
      length(setintersection(toset(st.actions), toset(["dynamodb:DeleteItem", "dynamodb:Scan", "dynamodb:BatchWriteItem"]))) == 0
      if coalesce(st.effect, "Allow") == "Allow"
    ])
    error_message = "Scheduler worker defteri silemez/tarayamaz (append-only)"
  }
  assert {
    condition     = toset(flatten([for st in data.aws_iam_policy_document.scheduler_send.statement : st.actions])) == toset(["sqs:SendMessage"])
    error_message = "Scheduler rolu yalnizca gorev kuyruguna mesaj birakabilmeli"
  }

  # --- Degistirilemez denetim gunlugu (Guvenlik G1) ---
  assert {
    condition = (
      aws_dynamodb_table.audit.name == "building-management-audit" &&
      aws_dynamodb_table.audit.point_in_time_recovery[0].enabled &&
      aws_dynamodb_table.audit.ttl[0].enabled && aws_dynamodb_table.audit.ttl[0].attribute_name == "ttl" &&
      aws_dynamodb_table.audit.deletion_protection_enabled
    )
    error_message = "Denetim tablosu PITR, TTL (10 yil, uygulama yazar) ve silme korumasiyla olmali"
  }
  assert {
    condition = alltrue([
      for doc in [data.aws_iam_policy_document.api, data.aws_iam_policy_document.scheduler_worker] :
      toset(one([for st in doc.statement : st.actions if st.sid == "AuditAppendOnly"])) == toset(["dynamodb:PutItem", "dynamodb:GetItem", "dynamodb:Query"])
    ])
    error_message = "Uygulama rolleri denetim tablosunda yalnizca PutItem/GetItem/Query yetkisine sahip olmali"
  }
  assert {
    condition = alltrue([
      for doc in [data.aws_iam_policy_document.api, data.aws_iam_policy_document.scheduler_worker] :
      anytrue([
        for st in doc.statement : st.effect == "Deny" && contains(st.actions, "dynamodb:UpdateItem") && contains(st.actions, "dynamodb:DeleteItem") && contains(st.actions, "dynamodb:BatchWriteItem")
      ])
    ])
    error_message = "Uygulama rollerinde denetim tablosu icin UpdateItem/DeleteItem/BatchWriteItem acikca reddedilmeli"
  }
  assert {
    condition = alltrue([
      for doc in [data.aws_iam_policy_document.api, data.aws_iam_policy_document.scheduler_worker, data.aws_iam_policy_document.notification_worker, data.aws_iam_policy_document.outbox_relay] :
      length([
        for st in doc.statement : st
        if coalesce(st.effect, "Allow") == "Allow" && length(setintersection(toset(st.actions), toset(["dynamodb:UpdateItem", "dynamodb:DeleteItem"]))) > 0 && anytrue([for r in st.resources : strcontains(r, "audit")])
      ]) == 0
    ])
    error_message = "Hicbir rol denetim tablosunda UpdateItem/DeleteItem izniyle tanimlanmamali"
  }
  assert {
    condition = (
      one(data.aws_iam_policy_document.audit_table.statement).effect == "Deny" &&
      length(setsubtract(toset(["dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:BatchWriteItem"]), toset(one(data.aws_iam_policy_document.audit_table.statement).actions))) == 0 &&
      anytrue([for p in one(data.aws_iam_policy_document.audit_table.statement).principals : contains(p.identifiers, "*")])
    )
    error_message = "Denetim tablosu kaynak politikasi degistirme/silmeyi tum principal'lar icin reddetmeli"
  }
  assert {
    condition = (
      aws_lambda_function.api.environment[0].variables.AUDIT_TABLE_NAME == "building-management-audit" &&
      aws_lambda_function.scheduler_worker.environment[0].variables.AUDIT_TABLE_NAME == "building-management-audit"
    )
    error_message = "API ve zamanlayici denetim tablosunu bilmeli (yoksa hassas yazim reddedilir)"
  }

  # --- Transactional outbox relay ---
  assert {
    condition     = aws_dynamodb_table.main.stream_enabled && aws_dynamodb_table.main.stream_view_type == "NEW_IMAGE"
    error_message = "Tablo akisi NEW_IMAGE ile acik olmali"
  }
  assert {
    condition     = aws_lambda_function.outbox_relay.handler == "outbox-relay.handler" && tolist(aws_lambda_function.outbox_relay.architectures) == tolist(["arm64"])
    error_message = "Relay handler/mimari hatali"
  }
  assert {
    condition     = aws_lambda_function.outbox_relay.environment[0].variables.EVENTS_MODE == "sns"
    error_message = "Relay olaylari SNS'e yayinlamali"
  }
  assert {
    condition     = aws_lambda_event_source_mapping.outbox.event_source_arn == aws_dynamodb_table.main.stream_arn && aws_dynamodb_table.main.stream_arn == "arn:aws:dynamodb:eu-central-1:123456789012:table/building-management/stream/2026-11-21T00:00:00.000"
    error_message = "Relay tablo akisina bagli olmali"
  }
  assert {
    condition = (
      contains(aws_lambda_event_source_mapping.outbox.function_response_types, "ReportBatchItemFailures") &&
      aws_lambda_event_source_mapping.outbox.bisect_batch_on_function_error &&
      aws_lambda_event_source_mapping.outbox.starting_position == "LATEST" &&
      aws_lambda_event_source_mapping.outbox.maximum_retry_attempts > 0 &&
      length(aws_lambda_event_source_mapping.outbox.destination_config) == 1
    )
    error_message = "Relay kismi hata bildirimi, bisect, tekrar deneme ve DLQ hedefiyle calismali"
  }
  assert {
    condition = (
      jsondecode(one(aws_lambda_event_source_mapping.outbox.filter_criteria[0].filter).pattern).eventName == ["INSERT"] &&
      jsondecode(one(aws_lambda_event_source_mapping.outbox.filter_criteria[0].filter).pattern).dynamodb.Keys.SK.S[0].prefix == "OUTBOX#"
    )
    error_message = "Akis filtresi yalnizca OUTBOX# INSERT kayitlarini gecirmeli"
  }
  assert {
    condition = toset(flatten([for st in data.aws_iam_policy_document.outbox_relay.statement : st.actions])) == toset([
      "logs:CreateLogStream", "logs:PutLogEvents",
      "dynamodb:DescribeStream", "dynamodb:GetRecords", "dynamodb:GetShardIterator", "dynamodb:ListStreams",
      "dynamodb:UpdateItem", "sns:Publish", "sqs:SendMessage",
    ])
    error_message = "Relay rolu en az yetkili olmali (Put/Delete/Query/Scan yok)"
  }
  assert {
    condition     = one([for st in data.aws_iam_policy_document.outbox_relay.statement : st.resources if st.sid == "ReadTableStream"]) == toset(["arn:aws:dynamodb:eu-central-1:123456789012:table/building-management/stream/*"])
    error_message = "Stream okuma yalnizca bu tablonun akislarina sinirli olmali"
  }

  # --- Zorunlu MFA (Guvenlik G2) ---
  assert {
    condition     = aws_cognito_user_pool.main.mfa_configuration == "OFF" && length(aws_cognito_user_pool.main.software_token_mfa_configuration) == 0
    error_message = "MFA kaldirildi: havuz mfa_configuration = OFF ve software token bloku olmamali"
  }
  assert {
    condition = alltrue([
      for vars in [aws_lambda_function.api.environment[0].variables, aws_lambda_function.pre_token.environment[0].variables] :
      vars.MFA_ENFORCEMENT_MODE == "off" && vars.MFA_GRACE_PERIOD_DAYS == "7"
    ])
    error_message = "Varsayilan MFA modu off (MFA kaldirildi); API ve Pre Token ayni politikayi kullanmali"
  }
  assert {
    condition = [for st in data.aws_iam_policy_document.pre_token_mfa.statement : { actions = toset(st.actions), resources = toset(st.resources) }] == [{
      actions   = toset(["cognito-idp:AdminGetUser"])
      resources = toset([aws_cognito_user_pool.main.arn])
    }]
    error_message = "Pre Token Lambda yalnizca bu havuzda AdminGetUser (TOTP durumu) yetkisine sahip olmali"
  }
  assert {
    condition     = aws_iam_role_policy.pre_token_mfa.role == aws_iam_role.pre_token.name
    error_message = "MFA okuma yetkisi Pre Token rolune ayri politikayla baglanmali (havuz <-> Lambda dongusu olmadan)"
  }
  assert {
    condition = (
      toset(one([for st in data.aws_iam_policy_document.pre_token.statement : st.actions if st.sid == "MfaGraceRecord"])) == toset(["dynamodb:GetItem", "dynamodb:PutItem"]) &&
      anytrue([
        for c in one([for st in data.aws_iam_policy_document.pre_token.statement : st.condition if st.sid == "MfaGraceRecord"]) :
        c.variable == "dynamodb:LeadingKeys" && tolist(c.values) == tolist(["USER#*"])
      ])
    )
    error_message = "Pre Token Lambda yalnizca USER# bolumlerinde gecis suresi kaydini okuyup yazabilmeli"
  }
  assert {
    condition = length([
      for st in data.aws_iam_policy_document.pre_token.statement : st
      if coalesce(st.effect, "Allow") == "Allow" && length(setintersection(toset(st.actions), toset(["dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Scan", "dynamodb:BatchWriteItem"]))) > 0
    ]) == 0
    error_message = "Pre Token Lambda kayit guncelleyemez/silemez/tarayamaz"
  }
  # --- Guvenlik izleme: hassas rotalar ve alarmlar ---
  assert {
    condition = (
      toset(keys(aws_apigatewayv2_route.sensitive)) == toset([
        "POST /api/me/mfa/totp/setup", "POST /api/me/mfa/totp/verify", "POST /api/mfa/users/{userId}/reset",
        "POST /api/support/sessions", "POST /api/residents/invite", "POST /api/finance/dues", "POST /api/imports",
        "POST /api/bank/statements/upload-url", "POST /api/bank/statements", "POST /api/bank/statements/{statementId}/commit",
        "POST /api/bank/statements/{statementId}/auto-match", "GET /api/bank/reconciliation/report",
        "POST /api/gate/passes/verify", "GET /api/gate/plates",
      ]) &&
      alltrue([for r in aws_apigatewayv2_route.sensitive : r.authorization_type == "JWT"])
    )
    error_message = "Hassas yazma uclari ayri JWT rotalari olarak tanimlanmali (kimliksiz rota yok)"
  }
  assert {
    condition = alltrue([
      for k, want in {
        "POST /api/me/mfa/totp/verify"       = [1, 5]
        "POST /api/mfa/users/{userId}/reset" = [1, 3]
        "POST /api/support/sessions"         = [1, 3]
        "POST /api/finance/dues"             = [2, 5]
        "POST /api/gate/passes/verify"       = [100, 200]
        "GET /api/gate/plates"               = [100, 200]
      } :
      anytrue([for rs in aws_apigatewayv2_stage.default.route_settings : rs.route_key == k && rs.throttling_rate_limit == want[0] && rs.throttling_burst_limit == want[1]])
    ])
    error_message = "Hassas rotalarda varsayilan throttling: MFA 1/5, yonetici guvenlik 1/3, toplu yazim 2/5, guvenlik kapisi 100/200"
  }
  assert {
    condition = alltrue([
      for a in [
        aws_cloudwatch_metric_alarm.cognito_signin_failures, aws_cloudwatch_metric_alarm.mfa_verify_failed,
        aws_cloudwatch_metric_alarm.mfa_reset_spike, aws_cloudwatch_metric_alarm.api_5xx,
        aws_cloudwatch_metric_alarm.audit_chain_broken, aws_cloudwatch_metric_alarm.audit_run_missing[0],
        aws_cloudwatch_metric_alarm.gate_lockout,
      ] : contains(a.alarm_actions, aws_sns_topic.alerts.arn)
    ])
    error_message = "Tum guvenlik alarmlari platform uyari topic'ine gitmeli"
  }
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.cognito_signin_failures.threshold == 20 &&
      one([for q in aws_cloudwatch_metric_alarm.cognito_signin_failures.metric_query : q.expression if q.id == "failures"]) == "attempts - successes" &&
      toset([for q in aws_cloudwatch_metric_alarm.cognito_signin_failures.metric_query : one(q.metric).stat if q.id != "failures"]) == toset(["SampleCount", "Sum"]) &&
      alltrue([for q in aws_cloudwatch_metric_alarm.cognito_signin_failures.metric_query : one(q.metric).metric_name == "SignInSuccesses" if q.id != "failures"])
    )
    error_message = "Basarisiz giris = SignInSuccesses SampleCount - Sum, esik 20 / 5 dk"
  }
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.mfa_verify_failed.metric_name == "MfaVerifyFailed" && aws_cloudwatch_metric_alarm.mfa_verify_failed.threshold == 10 &&
      aws_cloudwatch_metric_alarm.mfa_reset_spike.metric_name == "MfaReset" && aws_cloudwatch_metric_alarm.mfa_reset_spike.threshold == 3 && aws_cloudwatch_metric_alarm.mfa_reset_spike.period == 3600 &&
      aws_cloudwatch_metric_alarm.api_5xx.namespace == "AWS/ApiGateway" && aws_cloudwatch_metric_alarm.api_5xx.metric_name == "5xx" && aws_cloudwatch_metric_alarm.api_5xx.threshold == 5 &&
      aws_cloudwatch_metric_alarm.audit_chain_broken.metric_name == "AuditChainBroken" && aws_cloudwatch_metric_alarm.audit_chain_broken.threshold == 0 &&
      aws_cloudwatch_metric_alarm.gate_lockout.metric_name == "GateLockout" && aws_cloudwatch_metric_alarm.gate_lockout.threshold == 3 && aws_cloudwatch_metric_alarm.gate_lockout.period == 3600
    )
    error_message = "MFA, 5xx ve denetim zinciri alarmlari dogru metrik ve esiklerle tanimlanmali"
  }
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.audit_run_missing[0].metric_name == "AuditRun" &&
      aws_cloudwatch_metric_alarm.audit_run_missing[0].period == 86400 &&
      aws_cloudwatch_metric_alarm.audit_run_missing[0].comparison_operator == "LessThanThreshold" &&
      aws_cloudwatch_metric_alarm.audit_run_missing[0].treat_missing_data == "breaching"
    )
    error_message = "Gece denetimi 24 saat calismazsa (veri yoksa) alarm uretmeli"
  }
  assert {
    condition     = aws_lambda_function.api.environment[0].variables.METRICS_STACK == "building-management"
    error_message = "API Lambda guvenlik metriklerini yigin adi boyutuyla yayinlamali (METRICS_STACK)"
  }
  assert {
    condition     = contains(aws_apigatewayv2_api.http.cors_configuration[0].allow_headers, "x-cognito-access-token") && contains(aws_apigatewayv2_api.http.cors_configuration[0].allow_headers, "x-support-session") && contains(aws_apigatewayv2_api.http.cors_configuration[0].expose_headers, "x-mfa-warning")
    error_message = "CORS: MFA kurulum ve destek basliklarina izin verilmeli, MFA uyari basligi okunabilmeli"
  }
}

run "documents_bucket" {
  command = plan

  variables {
    environment                  = "dev"
    dynamodb_deletion_protection = false
  }

  assert {
    condition     = aws_s3_bucket.documents.bucket == "building-management-dev-documents-123456789012-eu-central-1" && aws_s3_bucket.documents.force_destroy
    error_message = "Belge bucket adi/ortam ayari hatali"
  }
  assert {
    condition = (
      aws_s3_bucket_public_access_block.documents.block_public_acls &&
      aws_s3_bucket_public_access_block.documents.block_public_policy &&
      aws_s3_bucket_public_access_block.documents.ignore_public_acls &&
      aws_s3_bucket_public_access_block.documents.restrict_public_buckets
    )
    error_message = "Belge bucket'i tamamen private olmali"
  }
  assert {
    condition     = one(aws_s3_bucket_ownership_controls.documents.rule).object_ownership == "BucketOwnerEnforced"
    error_message = "ACL'ler kapali olmali"
  }
  assert {
    condition     = one(aws_s3_bucket_versioning.documents.versioning_configuration).status == "Enabled"
    error_message = "Surumleme acik olmali"
  }
  assert {
    condition     = one(one(aws_s3_bucket_server_side_encryption_configuration.documents.rule).apply_server_side_encryption_by_default).sse_algorithm == "AES256"
    error_message = "Sunucu tarafi sifreleme acik olmali"
  }
  assert {
    condition = anytrue([
      for r in aws_s3_bucket_lifecycle_configuration.documents.rule :
      r.id == "pending-uploads" && one(r.filter).prefix == "tmp/" && one(r.expiration).days == 1
    ])
    error_message = "Gidere baglanmamis gecici yuklemeler 1 gunde silinmeli"
  }
  assert {
    condition = alltrue([
      for st in data.aws_iam_policy_document.api.statement :
      length(setintersection(toset(st.actions), toset(["s3:DeleteObject", "s3:DeleteObjectVersion", "s3:*", "s3:PutBucketPolicy"]))) == 0
      if coalesce(st.effect, "Allow") == "Allow"
    ])
    error_message = "API belge silemez / bucket ayari degistiremez"
  }
  assert {
    condition     = one([for st in data.aws_iam_policy_document.documents_bucket.statement : st if st.sid == "DenyInsecureTransport"]).effect == "Deny"
    error_message = "Sifresiz (HTTP) erisim reddedilmeli"
  }
}

run "prod_keeps_documents" {
  command = plan

  assert {
    condition     = aws_s3_bucket.documents.bucket == "building-management-documents-123456789012-eu-central-1" && !aws_s3_bucket.documents.force_destroy
    error_message = "Prod belge bucket'i bos degilken silinememeli"
  }
}

run "scheduler_can_be_disabled" {
  command = plan

  variables {
    scheduler_enabled = false
  }

  assert {
    condition     = alltrue([for s in aws_scheduler_schedule.jobs : s.state == "DISABLED"])
    error_message = "scheduler_enabled=false iken zamanlamalar kapali olmali"
  }
  assert {
    condition     = length(aws_cloudwatch_metric_alarm.audit_run_missing) == 0
    error_message = "Zamanlamalar kapaliyken 'gece denetimi calismadi' alarmi kurulmamali (surekli alarm verirdi)"
  }
}

run "staging_names_and_alerts" {
  command = plan

  variables {
    environment                  = "staging"
    alert_email                  = "ops@example.com"
    dynamodb_deletion_protection = false
  }

  assert {
    condition     = aws_dynamodb_table.main.name == "building-management-staging"
    error_message = "staging kaynaklari sonek almali"
  }
  assert {
    condition     = aws_cognito_user_pool.main.deletion_protection == "INACTIVE"
    error_message = "staging havuzu silinebilir olmali"
  }
  assert {
    condition     = length(aws_sns_topic_subscription.alerts_email) == 1
    error_message = "alert_email verilince e-posta aboneligi olusmali"
  }
}

run "rejects_plus_tier" {
  command = plan

  variables {
    cognito_user_pool_tier = "PLUS"
  }

  expect_failures = [var.cognito_user_pool_tier]
}

run "essentials_uses_v2_and_ses" {
  command = plan

  variables {
    cognito_user_pool_tier = "ESSENTIALS"
    ses_identity_arn       = "arn:aws:ses:eu-central-1:123456789012:identity/ornek.com"
    ses_from_address       = "Bina Yonetim <no-reply@ornek.com>"
  }

  assert {
    condition     = aws_cognito_user_pool.main.lambda_config[0].pre_token_generation_config[0].lambda_version == "V2_0"
    error_message = "ESSENTIALS katmaninda V2 kullanilmali"
  }
  assert {
    condition     = output.api_token_use == "access"
    error_message = "ESSENTIALS katmaninda access token kullanilmali"
  }
  assert {
    condition     = aws_cognito_user_pool.main.email_configuration[0].email_sending_account == "DEVELOPER" && aws_cognito_user_pool.main.email_configuration[0].source_arn == "arn:aws:ses:eu-central-1:123456789012:identity/ornek.com"
    error_message = "SES verilince DEVELOPER modu kullanilmali"
  }
  assert {
    condition     = length(aws_ses_identity_policy.cognito) == 1
    error_message = "SES kimligine Cognito gonderim politikasi eklenmeli"
  }
}

run "ses_requires_from_address" {
  command = plan

  variables {
    ses_identity_arn = "arn:aws:ses:eu-central-1:123456789012:identity/ornek.com"
  }

  expect_failures = [aws_cognito_user_pool.main]
}

# ---------------------------------------------------------------------------
# Online odeme (Adim 8b)
# ---------------------------------------------------------------------------

# --- Faz B1: banka ekstresi IBAN HMAC anahtari ---
run "bank_iban_hmac" {
  command = plan

  variables {
    environment                  = "dev"
    dynamodb_deletion_protection = false
  }

  # Anahtar ARN'i plan asamasinda sabitlenir (IAM kaynagi ve Lambda ortam degiskeni kontrolu icin).
  override_resource {
    target          = aws_kms_key.bank_iban_hmac
    override_during = plan
    values = {
      arn    = "arn:aws:kms:eu-central-1:123456789012:key/5b2f7c1e-0d6a-4c1f-9e3b-6a7d8c9b0a12"
      key_id = "5b2f7c1e-0d6a-4c1f-9e3b-6a7d8c9b0a12"
    }
  }

  assert {
    condition = (
      aws_kms_key.bank_iban_hmac.key_usage == "GENERATE_VERIFY_MAC" &&
      aws_kms_key.bank_iban_hmac.customer_master_key_spec == "HMAC_256" &&
      aws_kms_key.bank_iban_hmac.deletion_window_in_days == 7 &&
      aws_kms_alias.bank_iban_hmac.name == "alias/building-management-dev-bank-iban-hmac"
    )
    error_message = "IBAN anahtari: musteri yonetimli HMAC_256 (GENERATE_VERIFY_MAC), alias <proje>-<ortam>-bank-iban-hmac"
  }
  # Odeme kapaliyken de olusur: banka ekstresi aktarimi odemeden bagimsizdir.
  assert {
    condition     = length(aws_kms_key.payee) == 0
    error_message = "Bu testte odeme kapali olmali (IBAN anahtari odemeden bagimsiz)"
  }
  assert {
    condition = (
      [for st in data.aws_iam_policy_document.api.statement : {
        sid       = st.sid
        actions   = toset(st.actions)
        resources = toset(st.resources)
        ctx       = [for c in st.condition : "${c.test}|${c.variable}|${join(",", c.values)}"]
      } if !contains(["DemoIpMac", "OtpMac"], st.sid) && anytrue([for a in st.actions : startswith(a, "kms:")])] ==
      [{
        sid       = "BankIbanMac"
        actions   = toset(["kms:GenerateMac"])
        resources = toset(["arn:aws:kms:eu-central-1:123456789012:key/5b2f7c1e-0d6a-4c1f-9e3b-6a7d8c9b0a12"])
        ctx       = ["StringEquals|kms:MacAlgorithm|HMAC_SHA_256"]
      }]
    )
    error_message = "API Lambda yalnizca bu anahtarla, yalnizca HMAC_SHA_256 ile kms:GenerateMac yapabilmeli (VerifyMac/Encrypt/Decrypt yok)"
  }
  assert {
    condition = alltrue([
      for doc in [data.aws_iam_policy_document.scheduler_worker, data.aws_iam_policy_document.pre_token] :
      length([for a in flatten([for st in doc.statement : st.actions]) : a if a == "kms:GenerateMac" || a == "kms:VerifyMac"]) == 0
    ])
    error_message = "IBAN HMAC yetkisi yalnizca API Lambda'da olmali"
  }
  assert {
    condition = (
      aws_lambda_function.api.environment[0].variables.BANK_IBAN_MAC_KEY_ID == "arn:aws:kms:eu-central-1:123456789012:key/5b2f7c1e-0d6a-4c1f-9e3b-6a7d8c9b0a12" &&
      !contains(keys(aws_lambda_function.scheduler_worker.environment[0].variables), "BANK_IBAN_MAC_KEY_ID") &&
      output.bank_iban_mac_key_arn == "arn:aws:kms:eu-central-1:123456789012:key/5b2f7c1e-0d6a-4c1f-9e3b-6a7d8c9b0a12"
    )
    error_message = "API Lambda IBAN HMAC anahtarini BANK_IBAN_MAC_KEY_ID ile almali; cikti bank_iban_mac_key_arn"
  }
  assert {
    condition = alltrue([
      for k in [
        "POST /api/bank/statements/upload-url", "POST /api/bank/statements", "POST /api/bank/statements/{statementId}/commit",
        "POST /api/bank/statements/{statementId}/auto-match", "GET /api/bank/reconciliation/report",
      ] :
      aws_apigatewayv2_route.sensitive[k].authorization_type == "JWT" &&
      anytrue([for rs in aws_apigatewayv2_stage.default.route_settings : rs.route_key == k && rs.throttling_rate_limit == 2 && rs.throttling_burst_limit == 5])
    ])
    error_message = "Banka ekstresi yazma uclari ve toplu otomatik eslestirme JWT'li ayri rotalar ve toplu yazim siniri (2/5) almali"
  }
}

run "bank_iban_hmac_prod_retention" {
  command = plan

  assert {
    condition     = aws_kms_key.bank_iban_hmac.deletion_window_in_days == 30 && aws_kms_alias.bank_iban_hmac.name == "alias/building-management-bank-iban-hmac"
    error_message = "Prod'da IBAN HMAC anahtari 30 gun silme beklemesiyle korunmali"
  }
}

run "payments_disabled_by_default" {
  command = plan

  assert {
    condition     = length(aws_secretsmanager_secret.payments) == 0 && length(aws_apigatewayv2_route.payments_public) == 0
    error_message = "Varsayilan: online odeme kapali, secret ve kimliksiz odeme rotasi olusmamali"
  }
  assert {
    condition     = !contains(keys(aws_lambda_function.api.environment[0].variables), "PAYMENTS_PROVIDERS") && !contains(keys(aws_lambda_function.scheduler_worker.environment[0].variables), "PAYMENTS_PROVIDERS") && !contains(keys(aws_lambda_function.api.environment[0].variables), "DEFAULT_PAYMENT_PROVIDER")
    error_message = "Odeme kapaliyken Lambda'lara odeme yapilandirmasi verilmemeli"
  }
  assert {
    condition     = !contains(keys(aws_scheduler_schedule.jobs), "payment_reconcile")
    error_message = "Odeme kapaliyken mutabakat zamanlamasi olusmamali"
  }
  assert {
    condition     = length([for a in flatten([for st in data.aws_iam_policy_document.api.statement : st.actions]) : a if startswith(a, "secretsmanager:")]) == 0
    error_message = "Odeme kapaliyken API Lambda secret okuyamamali"
  }
  assert {
    condition     = output.payments_secret_arn == null && output.payments_secret_arns == null && output.payments_callback_urls == null
    error_message = "Odeme kapaliyken odeme ciktilari bos olmali"
  }
  assert {
    condition     = length(aws_cloudwatch_metric_alarm.payment_needs_review) == 0 && length(aws_cloudwatch_metric_alarm.payment_refund_failed) == 0 && length(aws_cloudwatch_metric_alarm.payment_approval_failed) == 0
    error_message = "Odeme kapaliyken odeme alarmlari olusmamali"
  }
  # P4
  assert {
    condition = (
      length(aws_kms_key.payee) == 0 && length(aws_kms_alias.payee) == 0 && output.payee_kms_key_arn == null &&
      !contains(keys(aws_scheduler_schedule.jobs), "payout_returns") && !contains(keys(aws_scheduler_schedule.jobs), "platform_invoices") &&
      length(aws_cloudwatch_metric_alarm.payout_returned) == 0 && length(aws_cloudwatch_metric_alarm.payout_failed) == 0 &&
      # Odemeden bagimsiz KMS yetkileri: banka ekstresi IBAN HMAC'i (Faz B1, bank_iban_hmac testi) ve
      # tanitim sayfasi demo formu IP HMAC'i (prod_plan testi).
      length([for a in flatten([for st in data.aws_iam_policy_document.api.statement : st.actions if !contains(["BankIbanMac", "DemoIpMac", "OtpMac"], st.sid)]) : a if startswith(a, "kms:")]) == 0
    )
    error_message = "Odeme kapaliyken alici anahtari, aktarim/fatura isleri ve alarmlari olusmamali"
  }
}

run "payments_iyzico" {
  command = plan

  variables {
    environment                  = "dev"
    dynamodb_deletion_protection = false
    payments_provider            = "iyzico"
    web_app_url                  = "https://building-management-apx.pages.dev"
    payments_pos_rate_bps        = 249
    payments_pos_fixed_fee_kurus = 25
  }

  override_resource {
    target          = aws_secretsmanager_secret.payments
    override_during = plan
    values = {
      arn = "arn:aws:secretsmanager:eu-central-1:123456789012:secret:building-management-dev/payments/iyzico-AbCdEf"
    }
  }

  # --- Secret: yalnizca kaynak; deger Terraform disinda ---
  assert {
    condition     = length(aws_secretsmanager_secret.payments) == 1 && aws_secretsmanager_secret.payments["iyzico"].name == "building-management-dev/payments/iyzico"
    error_message = "Secret adi <proje>-<ortam>/payments/<saglayici> olmali"
  }
  assert {
    condition     = aws_secretsmanager_secret.payments["iyzico"].recovery_window_in_days == 0
    error_message = "prod disinda secret aninda silinebilmeli"
  }

  # --- Kimliksiz rotalar: YALNIZCA iki tam yol ---
  assert {
    condition     = toset([for r in aws_apigatewayv2_route.payments_public : r.route_key]) == toset(["POST /api/payments/iyzico/callback", "POST /api/payments/iyzico/webhook"])
    error_message = "Kimliksiz odeme rotalari yalnizca iyzico callback ve webhook olmali"
  }
  assert {
    condition     = alltrue([for r in aws_apigatewayv2_route.payments_public : r.authorization_type == "NONE"])
    error_message = "Saglayici JWT tasimaz; callback/webhook rotalari kimliksiz olmali"
  }
  assert {
    condition     = aws_apigatewayv2_route.api.authorization_type == "JWT" && aws_apigatewayv2_route.api.route_key == "ANY /api/{proxy+}"
    error_message = "Diger tum rotalar JWT ile korunmaya devam etmeli"
  }
  assert {
    condition = (
      toset([for r in aws_apigatewayv2_stage.default.route_settings : r.route_key if startswith(r.route_key, "POST /api/payments/")]) == toset(["POST /api/payments/iyzico/callback", "POST /api/payments/iyzico/webhook"]) &&
      alltrue([for r in aws_apigatewayv2_stage.default.route_settings : r.throttling_rate_limit == 5 && r.throttling_burst_limit == 10 if startswith(r.route_key, "POST /api/payments/")])
    )
    error_message = "Kimliksiz odeme rotalari siki throttling ile sinirlanmali"
  }

  # --- Lambda yapilandirmasi ---
  assert {
    condition = alltrue([
      for f in [aws_lambda_function.api, aws_lambda_function.scheduler_worker] :
      f.environment[0].variables.PAYMENTS_PROVIDERS == "iyzico" &&
      f.environment[0].variables.DEFAULT_PAYMENT_PROVIDER == "iyzico" &&
      !contains(keys(f.environment[0].variables), "PAYMENTS_PROVIDER") &&
      f.environment[0].variables.IYZICO_BASE_URL == "https://sandbox-api.iyzipay.com" &&
      f.environment[0].variables.WEB_APP_URL == "https://building-management-apx.pages.dev" &&
      f.environment[0].variables.IYZICO_SECRET_ARN == "arn:aws:secretsmanager:eu-central-1:123456789012:secret:building-management-dev/payments/iyzico-AbCdEf" &&
      f.environment[0].variables.PAYMENTS_POS_RATE_BPS == "249" &&
      f.environment[0].variables.PAYMENTS_POS_FIXED_FEE_KURUS == "25"
    ])
    error_message = "API ve scheduler worker ayni odeme yapilandirmasini almali"
  }
  assert {
    condition     = !contains(keys(aws_lambda_function.api.environment[0].variables), "IYZICO_API_KEY") && !contains(keys(aws_lambda_function.api.environment[0].variables), "IYZICO_SECRET_KEY")
    error_message = "Anahtarlar ortam degiskeninde olmamali (Secrets Manager)"
  }

  # --- IAM: yalnizca bu secret, yalnizca okuma ---
  assert {
    condition     = [for st in data.aws_iam_policy_document.api.statement : { actions = toset(st.actions), resources = toset(st.resources) } if anytrue([for a in st.actions : startswith(a, "secretsmanager:")])] == [{ actions = toset(["secretsmanager:GetSecretValue"]), resources = toset(["arn:aws:secretsmanager:eu-central-1:123456789012:secret:building-management-dev/payments/iyzico-AbCdEf"]) }]
    error_message = "API Lambda yalnizca odeme secret'ini okuyabilmeli (GetSecretValue, tek ARN)"
  }
  assert {
    condition     = [for st in data.aws_iam_policy_document.scheduler_worker.statement : { actions = toset(st.actions), resources = toset(st.resources) } if anytrue([for a in st.actions : startswith(a, "secretsmanager:")]) && st.sid != "ReadExpoAccessToken"] == [{ actions = toset(["secretsmanager:GetSecretValue"]), resources = toset(["arn:aws:secretsmanager:eu-central-1:123456789012:secret:building-management-dev/payments/iyzico-AbCdEf"]) }]
    error_message = "Scheduler worker yalnizca odeme secret'ini okuyabilmeli (GetSecretValue, tek ARN)"
  }

  # --- Mutabakat zamanlamasi ---
  assert {
    condition = (
      aws_scheduler_schedule.jobs["payment_reconcile"].schedule_expression == "rate(15 minutes)" &&
      aws_scheduler_schedule.jobs["payment_reconcile"].schedule_expression_timezone == null &&
      jsondecode(aws_scheduler_schedule.jobs["payment_reconcile"].target[0].input).job == "payment_reconcile"
    )
    error_message = "payment_reconcile 15 dakikada bir calismali"
  }
  assert {
    condition     = aws_scheduler_schedule.jobs["late_fees"].schedule_expression_timezone == "Europe/Istanbul"
    error_message = "Cron zamanlamalari Europe/Istanbul saat diliminde kalmali"
  }

  # --- Inceleme alarmi ---
  assert {
    condition     = length(aws_cloudwatch_log_metric_filter.payment_needs_review) == 2 && alltrue([for f in aws_cloudwatch_log_metric_filter.payment_needs_review : f.pattern == "\"PAYMENT_NEEDS_REVIEW\""])
    error_message = "API ve scheduler loglarindaki PAYMENT_NEEDS_REVIEW sayilmali"
  }
  assert {
    condition     = length(aws_cloudwatch_metric_alarm.payment_needs_review) == 1 && aws_cloudwatch_metric_alarm.payment_needs_review[0].threshold == 1
    error_message = "Incelemeye alinan ilk odemede alarm uretilmeli"
  }
  assert {
    condition     = length(aws_cloudwatch_log_metric_filter.payment_refund_failed) == 2 && alltrue([for f in aws_cloudwatch_log_metric_filter.payment_refund_failed : f.pattern == "\"PAYMENT_REFUND_FAILED\""])
    error_message = "Reddedilen iadeler API ve scheduler loglarinda sayilmali"
  }
  assert {
    condition     = length(aws_cloudwatch_metric_alarm.payment_refund_failed) == 1 && aws_cloudwatch_metric_alarm.payment_refund_failed[0].threshold == 1
    error_message = "Reddedilen ilk iadede alarm uretilmeli"
  }
  assert {
    condition     = length(aws_cloudwatch_log_metric_filter.payment_approval_failed) == 2 && alltrue([for f in aws_cloudwatch_log_metric_filter.payment_approval_failed : f.pattern == "\"PAYMENT_APPROVAL_FAILED\""])
    error_message = "Kalici basarisiz pazaryeri onaylari API ve scheduler loglarinda sayilmali"
  }
  assert {
    condition     = length(aws_cloudwatch_metric_alarm.payment_approval_failed) == 1 && aws_cloudwatch_metric_alarm.payment_approval_failed[0].threshold == 1
    error_message = "Kalici basarisiz ilk pazaryeri onayinda alarm uretilmeli"
  }
  assert {
    condition     = output.payments_secret_arn == "arn:aws:secretsmanager:eu-central-1:123456789012:secret:building-management-dev/payments/iyzico-AbCdEf" && keys(output.payments_secret_arns) == ["iyzico"]
    error_message = "Secret ARN ciktisi verilmeli (deger girmek icin)"
  }
  assert {
    condition     = !contains(keys(aws_lambda_function.api.environment[0].variables), "PAYTR_SECRET_ARN") && !contains(keys(aws_lambda_function.api.environment[0].variables), "PAYTR_TEST_MODE")
    error_message = "PayTR kapaliyken PayTR yapilandirmasi verilmemeli"
  }

  # --- P4: alici sifreleme anahtari (yalnizca iyzico acikken de olusur; hesaplar sifreli saklanir) ---
  assert {
    condition = (
      length(aws_kms_key.payee) == 1 && aws_kms_key.payee[0].enable_key_rotation && aws_kms_key.payee[0].deletion_window_in_days == 7 &&
      aws_kms_alias.payee[0].name == "alias/building-management-dev-payment-payee"
    )
    error_message = "Alici anahtari: musteri yonetimli, dondurme acik, alias <proje>-<ortam>-payment-payee"
  }
  assert {
    condition = alltrue([
      for f in [aws_lambda_function.api, aws_lambda_function.scheduler_worker] :
      # Anahtar ARN'si plan asamasinda bilinmez: yalnizca degiskenin verildigi dogrulanir;
      # anahtarin kendisi (dondurme, alias) ayri assert'te plan degerlerinden kontrol edilir.
      contains(keys(f.environment[0].variables), "PAYEE_KMS_KEY_ID") &&
      f.environment[0].variables.PLATFORM_INVOICE_MODE == "monthly" &&
      f.environment[0].variables.PLATFORM_INVOICE_VAT_BPS == "2000" &&
      f.environment[0].variables.PLATFORM_INVOICE_VAT_MODE == "inclusive" &&
      !contains(keys(f.environment[0].variables), "PAYTR_TRANSFER_DELAY_HOURS")
    ])
    error_message = "API ve scheduler worker alici anahtarini ve fatura ayarlarini almali"
  }
  # Yetki ayrimi: API yalnizca sifreler, worker yalnizca cozer; ikisi de payment-payee baglamina kosullu.
  assert {
    condition = (
      # BankIbanMac (Faz B1) ve DemoIpMac (tanitim sayfasi) ayri anahtarlar, ayri testlerde dogrulanir.
      [for st in data.aws_iam_policy_document.api.statement : { sid = st.sid, actions = toset(st.actions), ctx = [for c in st.condition : "${c.test}|${c.variable}|${join(",", c.values)}"] } if !contains(["BankIbanMac", "DemoIpMac", "OtpMac"], st.sid) && anytrue([for a in st.actions : startswith(a, "kms:")])] ==
      [{ sid = "EncryptPaymentPayee", actions = toset(["kms:Encrypt"]), ctx = ["StringEquals|kms:EncryptionContext:purpose|payment-payee"] }]
    )
    error_message = "API Lambda alici anahtariyla yalnizca kms:Encrypt (payment-payee baglami) yapabilmeli"
  }
  assert {
    condition = (
      [for st in data.aws_iam_policy_document.scheduler_worker.statement : { sid = st.sid, actions = toset(st.actions), ctx = [for c in st.condition : "${c.test}|${c.variable}|${join(",", c.values)}"] } if anytrue([for a in st.actions : startswith(a, "kms:")])] ==
      [{ sid = "DecryptPaymentPayee", actions = toset(["kms:Decrypt"]), ctx = ["StringEquals|kms:EncryptionContext:purpose|payment-payee"] }]
    )
    error_message = "Scheduler worker alici anahtariyla yalnizca kms:Decrypt (payment-payee baglami) yapabilmeli"
  }
  assert {
    condition = (
      contains(keys(aws_scheduler_schedule.jobs), "platform_invoices") &&
      aws_scheduler_schedule.jobs["platform_invoices"].schedule_expression == "cron(10 4 1 * ? *)" &&
      aws_scheduler_schedule.jobs["platform_invoices"].schedule_expression_timezone == "Europe/Istanbul" &&
      !contains(keys(aws_scheduler_schedule.jobs), "payout_returns")
    )
    error_message = "Platform faturasi isi aylik (Istanbul); geri donen aktarim isi yalnizca PayTR acikken"
  }
  assert {
    condition     = length(aws_cloudwatch_metric_alarm.payout_returned) == 1 && length(aws_cloudwatch_log_metric_filter.payout_failed) == 2 && alltrue([for f in aws_cloudwatch_log_metric_filter.payout_failed : f.pattern == "?\"PAYOUT_FAILED\" ?\"PAYOUT_RETURN_UNMATCHED\""])
    error_message = "Geri donen ve basarisiz aktarim alarmlari olusmali"
  }
}

# --- Online Odeme v2 · P3: PayTR (iyzico ile birlikte) ---
run "payments_paytr_and_iyzico" {
  command = plan

  variables {
    environment                  = "dev"
    dynamodb_deletion_protection = false
    payments_providers           = ["iyzico", "paytr"]
    default_payment_provider     = "paytr"
    paytr_test_mode              = false
    web_app_url                  = "https://building-management-apx.pages.dev"
  }

  override_resource {
    target          = aws_secretsmanager_secret.payments
    override_during = plan
    values = {
      arn = "arn:aws:secretsmanager:eu-central-1:123456789012:secret:building-management-dev/payments/provider-AbCdEf"
    }
  }

  assert {
    condition     = toset([for s in aws_secretsmanager_secret.payments : s.name]) == toset(["building-management-dev/payments/iyzico", "building-management-dev/payments/paytr"])
    error_message = "Saglayici basina ayri secret olmali (<proje>-<ortam>/payments/<saglayici>)"
  }
  assert {
    condition     = strcontains(aws_secretsmanager_secret.payments["paytr"].description, "merchantSalt")
    error_message = "PayTR secret aciklamasi beklenen JSON alanlarini gostermeli"
  }
  assert {
    condition = toset([for r in aws_apigatewayv2_route.payments_public : r.route_key]) == toset([
      "POST /api/payments/iyzico/callback",
      "POST /api/payments/iyzico/webhook",
      "POST /api/payments/paytr/callback",
      "GET /api/payments/paytr/callback",
      "POST /api/payments/paytr/webhook",
      "POST /api/payments/paytr/transfer-webhook",
    ])
    error_message = "Kimliksiz rotalar yalnizca saglayici callback/webhook yollari olmali (PayTR donusu GET de olabilir)"
  }
  assert {
    condition     = alltrue([for r in aws_apigatewayv2_route.payments_public : r.authorization_type == "NONE"])
    error_message = "Saglayici JWT tasimaz; callback/webhook rotalari kimliksiz olmali"
  }
  assert {
    condition = (
      length([for r in aws_apigatewayv2_stage.default.route_settings : r if strcontains(r.route_key, "/api/payments/")]) == 6 &&
      alltrue([for r in aws_apigatewayv2_stage.default.route_settings : r.throttling_rate_limit == 5 && r.throttling_burst_limit == 10 if strcontains(r.route_key, "/api/payments/")])
    )
    error_message = "PayTR rotalari dahil tum kimliksiz odeme rotalari siki throttling ile sinirlanmali"
  }
  assert {
    condition = alltrue([
      for f in [aws_lambda_function.api, aws_lambda_function.scheduler_worker] :
      f.environment[0].variables.PAYMENTS_PROVIDERS == "iyzico,paytr" &&
      f.environment[0].variables.DEFAULT_PAYMENT_PROVIDER == "paytr" &&
      f.environment[0].variables.PAYTR_TEST_MODE == "0" &&
      f.environment[0].variables.PAYTR_SECRET_ARN == "arn:aws:secretsmanager:eu-central-1:123456789012:secret:building-management-dev/payments/provider-AbCdEf" &&
      f.environment[0].variables.IYZICO_SECRET_ARN == "arn:aws:secretsmanager:eu-central-1:123456789012:secret:building-management-dev/payments/provider-AbCdEf" &&
      f.environment[0].variables.IYZICO_BASE_URL == "https://sandbox-api.iyzipay.com"
    ])
    error_message = "API ve scheduler worker iki saglayicinin yapilandirmasini almali"
  }
  assert {
    condition = (
      aws_lambda_function.scheduler_worker.environment[0].variables.PAYTR_TRANSFER_DELAY_HOURS == "24" &&
      contains(keys(aws_scheduler_schedule.jobs), "payout_returns") &&
      aws_scheduler_schedule.jobs["payout_returns"].schedule_expression == "cron(30 11 * * ? *)" &&
      aws_scheduler_schedule.jobs["payout_returns"].schedule_expression_timezone == "Europe/Istanbul" &&
      jsondecode(aws_scheduler_schedule.jobs["payout_returns"].target[0].input).job == "payout_returns" &&
      aws_apigatewayv2_route.payments_public["POST /api/payments/paytr/transfer-webhook"].authorization_type == "NONE"
    )
    error_message = "PayTR acikken transfer beklemesi, gunluk geri donen aktarim isi ve kimliksiz transfer sonuc rotasi olmali"
  }
  assert {
    condition     = length(setintersection(toset(keys(aws_lambda_function.api.environment[0].variables)), toset(["PAYTR_MERCHANT_ID", "PAYTR_MERCHANT_KEY", "PAYTR_MERCHANT_SALT"]))) == 0
    error_message = "PayTR anahtarlari ortam degiskeninde olmamali (Secrets Manager)"
  }
  assert {
    condition     = length([for st in data.aws_iam_policy_document.api.statement : st if anytrue([for a in st.actions : startswith(a, "secretsmanager:")])]) == 1 && alltrue([for st in data.aws_iam_policy_document.api.statement : toset(st.actions) == toset(["secretsmanager:GetSecretValue"]) if anytrue([for a in st.actions : startswith(a, "secretsmanager:")])])
    error_message = "API Lambda odeme secret'lerini yalnizca okuyabilmeli (tek ifade, GetSecretValue)"
  }
  assert {
    condition     = length([for st in data.aws_iam_policy_document.scheduler_worker.statement : st if anytrue([for a in st.actions : startswith(a, "secretsmanager:")]) && st.sid != "ReadExpoAccessToken"]) == 1
    error_message = "Scheduler worker odeme secret'lerini tek ifadeyle okuyabilmeli"
  }
  assert {
    # Ciktilar (payments_callback_urls, payments_secret_arns) API adresi ve secret ARN'lerine
    # bagli oldugu icin plan asamasinda bilinmez: yapilari, plan-zamani bilinen kaynak
    # anahtarlarindan (rota anahtarlari ve secret'lar saglayici basina) dogrulanir.
    condition = (
      contains(keys(aws_apigatewayv2_route.payments_public), "POST /api/payments/paytr/webhook") &&
      contains(keys(aws_apigatewayv2_route.payments_public), "GET /api/payments/paytr/callback") &&
      contains(keys(aws_apigatewayv2_route.payments_public), "POST /api/payments/paytr/callback") &&
      contains(keys(aws_apigatewayv2_route.payments_public), "POST /api/payments/iyzico/webhook") &&
      aws_apigatewayv2_route.payments_public["POST /api/payments/paytr/webhook"].route_key == "POST /api/payments/paytr/webhook" &&
      toset(keys(aws_secretsmanager_secret.payments)) == toset(["iyzico", "paytr"])
    )
    error_message = "Saglayici basina callback/webhook rotalari ve secret'lar olusturulmali"
  }
  assert {
    condition     = contains(keys(aws_scheduler_schedule.jobs), "payment_reconcile") && length(aws_cloudwatch_metric_alarm.payment_needs_review) == 1
    error_message = "Mutabakat ve odeme alarmlari saglayici sayisindan bagimsiz tek olmali"
  }
}

run "payments_paytr_only" {
  command = plan

  variables {
    payments_providers = ["paytr"]
    web_app_url        = "https://app.ornek.com"
  }

  assert {
    condition = (
      aws_lambda_function.api.environment[0].variables.PAYMENTS_PROVIDERS == "paytr" &&
      aws_lambda_function.api.environment[0].variables.DEFAULT_PAYMENT_PROVIDER == "paytr" &&
      aws_lambda_function.api.environment[0].variables.PAYTR_TEST_MODE == "1" &&
      !contains(keys(aws_lambda_function.api.environment[0].variables), "IYZICO_BASE_URL") &&
      !contains(keys(aws_lambda_function.api.environment[0].variables), "IYZICO_SECRET_ARN")
    )
    error_message = "Yalnizca PayTR: varsayilan paytr, test modu acik, iyzico yapilandirmasi yok"
  }
  assert {
    condition     = keys(aws_secretsmanager_secret.payments) == ["paytr"] && aws_secretsmanager_secret.payments["paytr"].recovery_window_in_days == 30
    error_message = "Yalnizca PayTR secret'i olusmali (prod: 30 gun geri alinabilir)"
  }
}

run "rejects_invalid_payment_providers" {
  command = plan

  variables {
    payments_providers       = ["paytr", "stripe", "paytr"]
    default_payment_provider = "stripe"
  }

  expect_failures = [var.payments_providers, var.default_payment_provider]
}

run "default_payment_provider_must_be_enabled" {
  command = plan

  variables {
    payments_providers       = ["iyzico"]
    default_payment_provider = "paytr"
    web_app_url              = "https://app.ornek.com"
  }

  expect_failures = [aws_secretsmanager_secret.payments]
}

run "prod_payment_secret_recoverable" {
  command = plan

  variables {
    payments_provider = "iyzico"
    iyzico_base_url   = "https://api.iyzipay.com"
    web_app_url       = "https://app.ornek.com"
  }

  assert {
    condition     = aws_secretsmanager_secret.payments["iyzico"].name == "building-management/payments/iyzico" && aws_secretsmanager_secret.payments["iyzico"].recovery_window_in_days == 30
    error_message = "prod secret'i yanlislikla silinirse 30 gun geri alinabilmeli"
  }
  assert {
    condition     = aws_lambda_function.api.environment[0].variables.IYZICO_BASE_URL == "https://api.iyzipay.com"
    error_message = "Canli iyzico adresi Lambda'ya gecmeli"
  }
  assert {
    condition     = aws_kms_key.payee[0].deletion_window_in_days == 30 && aws_kms_alias.payee[0].name == "alias/building-management-payment-payee"
    error_message = "prod alici anahtari yanlislikla silinirse 30 gun geri alinabilmeli"
  }
}

run "rejects_invalid_payout_and_invoice_settings" {
  command = plan

  variables {
    paytr_transfer_delay_hours = 1000
    platform_invoice_mode      = "yearly"
    platform_invoice_vat_bps   = 20.5
    platform_invoice_vat_mode  = "dahil"
  }

  expect_failures = [var.paytr_transfer_delay_hours, var.platform_invoice_mode, var.platform_invoice_vat_bps, var.platform_invoice_vat_mode]
}

run "payments_requires_web_app_url" {
  command = plan

  variables {
    payments_provider = "iyzico"
  }

  expect_failures = [aws_secretsmanager_secret.payments]
}

run "rejects_fake_payment_provider" {
  command = plan

  variables {
    payments_provider = "fake"
  }

  expect_failures = [var.payments_provider]
}

run "rejects_invalid_pos_fees" {
  command = plan

  variables {
    payments_pos_rate_bps        = 2.5
    payments_pos_fixed_fee_kurus = 6000
  }

  expect_failures = [var.payments_pos_rate_bps, var.payments_pos_fixed_fee_kurus]
}

run "rejects_invalid_payment_urls" {
  command = plan

  variables {
    iyzico_base_url = "https://evil.example.com"
    web_app_url     = "https://app.ornek.com/"
  }

  expect_failures = [var.iyzico_base_url, var.web_app_url]
}

run "notifications_ses" {
  command = plan

  variables {
    notification_channel  = "ses"
    ses_identity_arn      = "arn:aws:ses:eu-central-1:123456789012:identity/yonesist.com"
    ses_from_address      = "YÖNESİST <bildirim@yonesist.com>"
    ses_configuration_set = "bm-events"
    web_app_url           = "https://app.yonesist.com"
  }

  assert {
    condition = (
      aws_lambda_function.notification_worker.environment[0].variables.NOTIFICATION_CHANNEL == "ses" &&
      aws_lambda_function.notification_worker.environment[0].variables.SES_CONFIGURATION_SET == "bm-events" &&
      aws_lambda_function.notification_worker.environment[0].variables.WEB_APP_URL == "https://app.yonesist.com"
    )
    error_message = "SES kanali ortam degiskenleri eksik"
  }
  assert {
    condition     = [for st in data.aws_iam_policy_document.notification_worker.statement : { actions = toset(st.actions), resources = toset(st.resources) } if st.sid == "SendNotificationEmail"] == [{ actions = toset(["ses:SendEmail", "ses:SendRawEmail"]), resources = toset(["arn:aws:ses:eu-central-1:123456789012:identity/yonesist.com", "arn:aws:ses:eu-central-1:123456789012:configuration-set/bm-events"]) }]
    error_message = "Worker yalnizca dogrulanmis kimlik ve yapilandirma seti uzerinden e-posta gonderebilmeli"
  }
  assert {
    condition = anytrue([
      for c in one([for st in data.aws_iam_policy_document.notification_worker.statement : st.condition if st.sid == "SendNotificationEmail"]) :
      c.test == "StringEqualsIgnoreCase" && c.variable == "ses:FromAddress" && tolist(c.values) == tolist(["bildirim@yonesist.com"])
    ])
    error_message = "Gonderim yalnizca yapilandirilmis gonderen adresle sinirli olmali"
  }
}

run "notifications_ses_requires_identity" {
  command = plan

  variables {
    notification_channel = "ses"
  }

  expect_failures = [aws_lambda_function.notification_worker]
}

run "notifications_ses_identity_must_cover_sender" {
  command = plan

  variables {
    notification_channel = "ses"
    ses_identity_arn     = "arn:aws:ses:eu-central-1:123456789012:identity/ornek.com"
    ses_from_address     = "Bina Yonetim <no-reply@ornek.com>"
  }

  expect_failures = [aws_lambda_function.notification_worker]
}

run "rejects_unknown_notification_channel" {
  command = plan

  variables {
    notification_channel = "sms"
  }

  expect_failures = [var.notification_channel]
}

run "push_disabled" {
  command = plan

  variables {
    push_channel = "off"
  }

  assert {
    condition = (
      aws_lambda_function.notification_worker.environment[0].variables.PUSH_CHANNEL == "off" &&
      aws_lambda_function.scheduler_worker.environment[0].variables.PUSH_CHANNEL == "off"
    )
    error_message = "push_channel=off worker ve scheduler'a iletilmeli"
  }
  assert {
    condition     = !contains(keys(aws_scheduler_schedule.jobs), "push_receipts")
    error_message = "Push kapaliyken makbuz isi zamanlanmamali"
  }
  assert {
    condition = (
      length([for st in data.aws_iam_policy_document.notification_worker.statement : st if contains(["PushDeviceUpdate", "ReadExpoAccessToken"], st.sid)]) == 0 &&
      length(aws_secretsmanager_secret.expo_access_token) == 0 &&
      length(aws_cloudwatch_metric_alarm.push_rejected) == 0 &&
      length(aws_cloudwatch_metric_alarm.push_receipt_errors) == 0 &&
      length(aws_cloudwatch_log_metric_filter.push_receipt_errors) == 0 &&
      !contains(keys(aws_lambda_function.notification_worker.environment[0].variables), "EXPO_ACCESS_TOKEN_SECRET_ARN")
    )
    error_message = "Push kapaliyken UpdateItem / secret yetkisi, secret ve alarm olmamali"
  }
}

run "push_project_id" {
  command = plan

  variables {
    expo_project_id = "@yonesist/app"
  }

  assert {
    condition = (
      aws_lambda_function.notification_worker.environment[0].variables.EXPO_PROJECT_ID == "@yonesist/app" &&
      !contains(keys(aws_lambda_function.scheduler_worker.environment[0].variables), "EXPO_PROJECT_ID")
    )
    error_message = "Expo proje anahtari worker'a iletilmeli"
  }
}

run "rejects_unknown_push_channel" {
  command = plan

  variables {
    push_channel = "fcm"
  }

  expect_failures = [var.push_channel]
}

run "rejects_invalid_expo_project_id" {
  command = plan

  variables {
    expo_project_id = "yonesist app"
  }

  expect_failures = [var.expo_project_id]
}

run "mfa_enforce_mode" {
  command = plan

  variables {
    mfa_enforcement_mode  = "enforce"
    mfa_grace_period_days = 14
  }

  assert {
    condition = alltrue([
      for vars in [aws_lambda_function.api.environment[0].variables, aws_lambda_function.pre_token.environment[0].variables] :
      vars.MFA_ENFORCEMENT_MODE == "enforce" && vars.MFA_GRACE_PERIOD_DAYS == "14"
    ])
    error_message = "MFA modu ve gecis suresi degiskenlerden API ve Pre Token Lambda'larina gecmeli"
  }
}

run "rejects_invalid_mfa_mode" {
  command = plan

  variables {
    mfa_enforcement_mode = "strict"
  }

  expect_failures = [var.mfa_enforcement_mode]
}

run "rejects_invalid_mfa_grace" {
  command = plan

  variables {
    mfa_grace_period_days = 120
  }

  expect_failures = [var.mfa_grace_period_days]
}

run "security_thresholds_configurable" {
  command = plan

  variables {
    mfa_route_rate_limit               = 2
    mfa_route_burst_limit              = 4
    bulk_write_route_rate_limit        = 3
    signin_failure_alarm_threshold     = 50
    mfa_verify_failure_alarm_threshold = 25
    mfa_reset_alarm_threshold          = 6
    api_5xx_alarm_threshold            = 12
    bank_recon_diff_alarm_threshold    = 5000
  }

  assert {
    condition = (
      anytrue([for rs in aws_apigatewayv2_stage.default.route_settings : rs.route_key == "POST /api/me/mfa/totp/setup" && rs.throttling_rate_limit == 2 && rs.throttling_burst_limit == 4]) &&
      anytrue([for rs in aws_apigatewayv2_stage.default.route_settings : rs.route_key == "POST /api/imports" && rs.throttling_rate_limit == 3])
    )
    error_message = "Rota sinirlari degiskenlerden gelmeli"
  }
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.cognito_signin_failures.threshold == 50 &&
      aws_cloudwatch_metric_alarm.mfa_verify_failed.threshold == 25 &&
      aws_cloudwatch_metric_alarm.mfa_reset_spike.threshold == 6 &&
      aws_cloudwatch_metric_alarm.api_5xx.threshold == 12 &&
      aws_cloudwatch_metric_alarm.bank_recon_diff.threshold == 5000
    )
    error_message = "Alarm esikleri degiskenlerden gelmeli"
  }
  assert {
    condition     = anytrue([for rs in aws_apigatewayv2_stage.default.route_settings : rs.route_key == "POST /api/bank/statements/{statementId}/auto-match" && rs.throttling_rate_limit == 3])
    error_message = "Toplu otomatik eslestirme rotasi toplu yazim degiskenini izlemeli"
  }
}

run "rejects_negative_bank_recon_threshold" {
  command = plan

  variables {
    bank_recon_diff_alarm_threshold = -1
  }

  expect_failures = [var.bank_recon_diff_alarm_threshold]
}

run "bulk_jobs_queue_and_worker" {
  command = plan

  override_resource {
    target          = aws_sqs_queue.bulk_jobs
    override_during = plan
    values = {
      arn = "arn:aws:sqs:eu-central-1:123456789012:building-management-bulk-jobs"
      id  = "https://sqs.eu-central-1.amazonaws.com/123456789012/building-management-bulk-jobs"
      url = "https://sqs.eu-central-1.amazonaws.com/123456789012/building-management-bulk-jobs"
    }
  }

  assert {
    condition = (
      aws_lambda_function.bulk_worker.handler == "bulk-worker.handler" &&
      aws_lambda_function.bulk_worker.timeout == 300 &&
      aws_sqs_queue.bulk_jobs.visibility_timeout_seconds >= 6 * aws_lambda_function.bulk_worker.timeout
    )
    error_message = "Toplu is worker'i 300 sn ve kuyruk gorunurlugu en az 6 kati olmali"
  }
  assert {
    condition = (
      aws_lambda_function.bulk_worker.environment[0].variables.BULK_JOBS_QUEUE_URL == "https://sqs.eu-central-1.amazonaws.com/123456789012/building-management-bulk-jobs" &&
      aws_lambda_function.api.environment[0].variables.BULK_JOBS_QUEUE_URL == "https://sqs.eu-central-1.amazonaws.com/123456789012/building-management-bulk-jobs" &&
      aws_lambda_function.scheduler_worker.environment[0].variables.BULK_JOBS_QUEUE_URL == "https://sqs.eu-central-1.amazonaws.com/123456789012/building-management-bulk-jobs"
    )
    error_message = "API, zamanlayici ve toplu is worker'i ayni kuyrugu kullanmali"
  }
  assert {
    condition = (
      aws_lambda_event_source_mapping.bulk_jobs.batch_size == 1 &&
      contains(aws_lambda_event_source_mapping.bulk_jobs.function_response_types, "ReportBatchItemFailures")
    )
    error_message = "Toplu is kuyrugu tekli tuketim ve kismi hata raporuyla kurulmali"
  }
  assert {
    condition     = toset(flatten([for st in data.aws_iam_policy_document.bulk_jobs_send.statement : st.actions])) == toset(["sqs:SendMessage"])
    error_message = "Ureticilere yalnizca sqs:SendMessage verilmeli"
  }
}

# ---------------------------------------------------------------------------
# Prod korkuluklari ve alan adi baglama (environment.tf, prod.tfvars)
# ---------------------------------------------------------------------------

run "prod_guardrails_and_custom_domain" {
  command = plan

  variables {
    production_guardrails = true
    mfa_enforcement_mode  = "off"
    alert_email           = "ops@example.com"
    cors_allow_origins    = ["https://yonesist.pages.dev"]
    web_app_url           = "https://yonesist.pages.dev"
    custom_domain         = "yonesist.com"
  }

  assert {
    condition     = length(terraform_data.production_guardrails) == 1
    error_message = "Korkuluk prod.tfvars ile etkin olmali"
  }
  assert {
    condition     = toset(output.cors_allow_origins) == toset(["https://yonesist.pages.dev", "https://app.yonesist.com"])
    error_message = "custom_domain web adresini CORS listesine eklemeli (pages.dev gecis icin kalir)"
  }
  assert {
    condition     = output.web_app_url == "https://app.yonesist.com" && aws_lambda_function.notification_worker.environment[0].variables.WEB_APP_URL == "https://app.yonesist.com"
    error_message = "custom_domain acilinca web_app_url ozel alan adi olmali"
  }
  assert {
    condition     = contains(aws_apigatewayv2_api.http.cors_configuration[0].allow_origins, "https://app.yonesist.com")
    error_message = "API Gateway CORS ozel alan adini icermeli"
  }
}

run "prod_custom_domain_at_root" {
  command = plan

  # prod.tfvars: web_subdomain = "" -> tanitim sayfasi ve uygulama dogrudan kok alan adinda.
  variables {
    production_guardrails = true
    mfa_enforcement_mode  = "enforce"
    alert_email           = "ops@example.com"
    cors_allow_origins    = ["https://yonesist.pages.dev"]
    web_app_url           = "https://yonesist.pages.dev"
    custom_domain         = "yonesist.com"
    web_subdomain         = ""
  }

  assert {
    condition     = toset(output.cors_allow_origins) == toset(["https://yonesist.pages.dev", "https://yonesist.com"])
    error_message = "web_subdomain bos iken kok alan adi CORS listesine eklenmeli"
  }
  assert {
    condition     = output.web_app_url == "https://yonesist.com"
    error_message = "web_subdomain bos iken web_app_url kok alan adi olmali"
  }
}

run "prod_without_alert_email_only_warns" {
  command = plan

  # Alarm e-postasi prod'da opsiyonel: korkuluk plani durdurmaz, yalnizca check uyarisi verir.
  variables {
    production_guardrails = true
    mfa_enforcement_mode  = "enforce"
    alert_email           = ""
    cors_allow_origins    = ["https://yonesist.pages.dev"]
    web_app_url           = "https://yonesist.pages.dev"
    custom_domain         = "yonesist.com"
  }

  expect_failures = [check.prod_alert_email]

  assert {
    condition     = length(terraform_data.production_guardrails) == 1
    error_message = "ALERT_EMAIL bos iken de prod plani korkuluklardan gecmeli"
  }
  assert {
    condition     = length(aws_sns_topic_subscription.alerts_email) == 0
    error_message = "alert_email bos iken e-posta aboneligi olusmamali"
  }
}

run "prod_guardrails_block_unsafe_defaults" {
  command = plan

  # localhost CORS: prod plani baslamamali (alarm e-postasi yok: yalnizca uyari).
  variables {
    production_guardrails = true
  }

  expect_failures = [terraform_data.production_guardrails, check.prod_alert_email]
}

run "prod_guardrails_block_live_payments_without_domain" {
  command = plan

  variables {
    production_guardrails = true
    mfa_enforcement_mode  = "off"
    alert_email           = "ops@example.com"
    cors_allow_origins    = ["https://yonesist.pages.dev"]
    web_app_url           = "https://yonesist.pages.dev"
    payments_providers    = ["iyzico"]
    iyzico_base_url       = "https://api.iyzipay.com"
    payments_pos_rate_bps = 249
  }

  expect_failures = [terraform_data.production_guardrails]
}

run "rejects_invalid_custom_domain" {
  command = plan

  variables {
    custom_domain = "https://yonesist.com/"
  }

  expect_failures = [var.custom_domain]
}

# ---------------------------------------------------------------------------
# Adim 4 - WhatsApp kanali (whatsapp.tf)
# ---------------------------------------------------------------------------

run "whatsapp_disabled_by_default" {
  command = plan

  assert {
    condition = (
      aws_lambda_function.notification_worker.environment[0].variables.WHATSAPP_PROVIDER == "disabled" &&
      aws_lambda_function.api.environment[0].variables.WHATSAPP_PROVIDER == "disabled" &&
      !contains(keys(aws_lambda_function.notification_worker.environment[0].variables), "WHATSAPP_SECRET_ARN") &&
      !contains(keys(aws_lambda_function.api.environment[0].variables), "WHATSAPP_SECRET_ARN") &&
      !contains(keys(aws_lambda_function.notification_worker.environment[0].variables), "WHATSAPP_PHONE_NUMBER_ID")
    )
    error_message = "WhatsApp varsayilan kapali olmali; gizli anahtar ARN'i ve numara kimligi verilmemeli"
  }
  assert {
    condition = (
      length(aws_secretsmanager_secret.whatsapp) == 0 &&
      length(aws_apigatewayv2_route.whatsapp_webhook) == 0 &&
      length(aws_cloudwatch_metric_alarm.whatsapp_failed) == 0 &&
      length(aws_cloudwatch_metric_alarm.whatsapp_retry) == 0 &&
      length(aws_cloudwatch_metric_alarm.whatsapp_delivery_failed) == 0
    )
    error_message = "WhatsApp kapaliyken secret, kimliksiz webhook rotasi ve alarm olusturulmamali"
  }
  assert {
    condition = (
      length([for st in data.aws_iam_policy_document.notification_worker.statement : st if st.sid == "ReadWhatsAppSecret"]) == 0 &&
      length([for st in data.aws_iam_policy_document.api.statement : st if st.sid == "ReadWhatsAppSecret"]) == 0 &&
      length([for r in aws_apigatewayv2_stage.default.route_settings : r if strcontains(r.route_key, "/api/webhooks/whatsapp")]) == 0
    )
    error_message = "WhatsApp kapaliyken secret okuma yetkisi ve webhook throttling ayari olmamali"
  }
  assert {
    condition     = output.whatsapp_webhook_url == null && output.whatsapp_secret_arn == null
    error_message = "WhatsApp kapaliyken webhook adresi ve secret ciktisi null olmali"
  }
}

run "whatsapp_mock_provider" {
  command = plan

  variables {
    whatsapp_provider = "mock"
  }

  assert {
    condition = (
      aws_lambda_function.notification_worker.environment[0].variables.WHATSAPP_PROVIDER == "mock" &&
      aws_lambda_function.api.environment[0].variables.WHATSAPP_PROVIDER == "mock" &&
      !contains(keys(aws_lambda_function.notification_worker.environment[0].variables), "WHATSAPP_SECRET_ARN")
    )
    error_message = "mock saglayici ortam degiskeniyle iletilmeli; secret gerekmez"
  }
  assert {
    condition = (
      length(aws_secretsmanager_secret.whatsapp) == 0 &&
      length(aws_apigatewayv2_route.whatsapp_webhook) == 0 &&
      length(aws_cloudwatch_metric_alarm.whatsapp_failed) == 1 &&
      length(aws_cloudwatch_metric_alarm.whatsapp_retry) == 1 &&
      length(aws_cloudwatch_metric_alarm.whatsapp_delivery_failed) == 0
    )
    error_message = "mock saglayicida secret / kimliksiz webhook yok; gonderim alarmlari var"
  }
}

run "whatsapp_meta_enabled" {
  command = plan

  variables {
    whatsapp_provider        = "meta"
    whatsapp_phone_number_id = "123456789012345"
  }

  override_resource {
    target          = aws_secretsmanager_secret.whatsapp
    override_during = plan
    values = {
      arn = "arn:aws:secretsmanager:eu-central-1:123456789012:secret:building-management/whatsapp/meta-AbCdEf"
    }
  }

  assert {
    condition = alltrue([
      for vars in [aws_lambda_function.notification_worker.environment[0].variables, aws_lambda_function.api.environment[0].variables] :
      vars.WHATSAPP_PROVIDER == "meta" &&
      vars.WHATSAPP_SECRET_ARN == "arn:aws:secretsmanager:eu-central-1:123456789012:secret:building-management/whatsapp/meta-AbCdEf" &&
      vars.WHATSAPP_PHONE_NUMBER_ID == "123456789012345" &&
      vars.WHATSAPP_GRAPH_VERSION == "v26.0" &&
      !contains(keys(vars), "WHATSAPP_ACCESS_TOKEN") &&
      !contains(keys(vars), "WHATSAPP_APP_SECRET")
    ])
    error_message = "meta: worker ve API ayni WhatsApp degiskenlerini almali; anahtarlar ortamda degil yalnizca secret ARN'i"
  }
  assert {
    condition     = aws_secretsmanager_secret.whatsapp[0].name == "building-management/whatsapp/meta" && aws_secretsmanager_secret.whatsapp[0].recovery_window_in_days == 30
    error_message = "WhatsApp secret'i degersiz olusturulmali (prod: 30 gun geri alinabilir)"
  }
  assert {
    condition = alltrue([
      for doc in [data.aws_iam_policy_document.notification_worker, data.aws_iam_policy_document.api] :
      [for st in doc.statement : { actions = toset(st.actions), resources = toset(st.resources) } if st.sid == "ReadWhatsAppSecret"] == [{
        actions                            = toset(["secretsmanager:GetSecretValue"])
        resources                          = toset(["arn:aws:secretsmanager:eu-central-1:123456789012:secret:building-management/whatsapp/meta-AbCdEf"])
      }]
    ])
    error_message = "Worker ve API yalnizca WhatsApp secret'ini okuyabilmeli"
  }
  assert {
    condition     = toset(one([for st in data.aws_iam_policy_document.notification_worker.statement : st.actions if st.sid == "DynamoDb"])) == toset(["dynamodb:GetItem", "dynamodb:Query", "dynamodb:PutItem"])
    error_message = "WhatsApp gonderim kayitlari yalnizca PutItem ile yazilmali (worker'a genel UpdateItem / silme verilmemeli)"
  }
  assert {
    condition = (
      toset(keys(aws_apigatewayv2_route.whatsapp_webhook)) == toset(["GET /api/webhooks/whatsapp", "POST /api/webhooks/whatsapp"]) &&
      alltrue([for r in aws_apigatewayv2_route.whatsapp_webhook : r.authorization_type == "NONE"]) &&
      aws_apigatewayv2_route.api.authorization_type == "JWT"
    )
    error_message = "Yalnizca WhatsApp webhook'unun iki tam yolu kimliksiz acilmali; genel rota JWT kalmali"
  }
  assert {
    condition = (
      length([for r in aws_apigatewayv2_stage.default.route_settings : r if strcontains(r.route_key, "/api/webhooks/whatsapp")]) == 2 &&
      alltrue([for r in aws_apigatewayv2_stage.default.route_settings : r.throttling_rate_limit == 10 && r.throttling_burst_limit == 20 if strcontains(r.route_key, "/api/webhooks/whatsapp")])
    )
    error_message = "WhatsApp webhook rotalarinda rota bazli throttling (10/20) olmali"
  }
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.whatsapp_failed[0].metric_name == "WhatsAppFailed" &&
      aws_cloudwatch_metric_alarm.whatsapp_failed[0].threshold == 5 &&
      aws_cloudwatch_metric_alarm.whatsapp_failed[0].dimensions.Stack == "building-management" &&
      aws_cloudwatch_metric_alarm.whatsapp_retry[0].metric_name == "WhatsAppRetried" &&
      aws_cloudwatch_metric_alarm.whatsapp_delivery_failed[0].metric_name == "WhatsAppDeliveryFailed"
    )
    error_message = "WhatsApp gonderim / teslim hatasi alarmlari tanimli olmali"
  }
}

run "whatsapp_meta_requires_phone_number_id" {
  command = plan

  variables {
    whatsapp_provider = "meta"
  }

  expect_failures = [aws_secretsmanager_secret.whatsapp]
}

run "rejects_unknown_whatsapp_provider" {
  command = plan

  variables {
    whatsapp_provider = "twilio"
  }

  expect_failures = [var.whatsapp_provider]
}

run "rejects_invalid_whatsapp_phone_number_id" {
  command = plan

  variables {
    whatsapp_phone_number_id = "+90 532"
  }

  expect_failures = [var.whatsapp_phone_number_id]
}

# ---------------------------------------------------------------------------
# Adim 5a - telefon + WhatsApp kodu ile giris (auth_otp.tf) ve WhatsApp gunluk kotasi
# ---------------------------------------------------------------------------

run "phone_otp_cognito_and_triggers" {
  command = plan

  variables {
    environment                  = "dev"
    dynamodb_deletion_protection = false
  }

  override_resource {
    target          = aws_kms_key.otp_hmac
    override_during = plan
    values = {
      arn    = "arn:aws:kms:eu-central-1:123456789012:key/7d1e2f3a-4b5c-4d6e-8f70-81a2b3c4d5e6"
      key_id = "7d1e2f3a-4b5c-4d6e-8f70-81a2b3c4d5e6"
    }
  }

  assert {
    condition = (
      toset(aws_cognito_user_pool.main.alias_attributes) == toset(["email", "phone_number"]) &&
      try(length(aws_cognito_user_pool.main.username_attributes), 0) == 0
    )
    error_message = "Havuz e-posta ve telefonu takma ad olarak kullanmali (kullanici adi UUID)"
  }
  assert {
    condition = (
      contains(aws_cognito_user_pool_client.web.explicit_auth_flows, "ALLOW_CUSTOM_AUTH") &&
      contains(aws_cognito_user_pool_client.web.explicit_auth_flows, "ALLOW_USER_SRP_AUTH") &&
      !contains(aws_cognito_user_pool_client.web.explicit_auth_flows, "ALLOW_USER_PASSWORD_AUTH") &&
      aws_cognito_user_pool_client.web.auth_session_validity == 5 &&
      contains(aws_cognito_user_pool_client.web.read_attributes, "phone_number_verified") &&
      !contains(aws_cognito_user_pool_client.web.write_attributes, "phone_number")
    )
    error_message = "Web istemcisi SRP + CUSTOM_AUTH (sifre duz metin akisi yok), 5 dk oturum; telefon istemciden yazilamaz"
  }
  assert {
    condition = (
      toset(keys(aws_lambda_function.auth_challenge)) == toset(["define", "create", "verify"]) &&
      alltrue([for k, f in aws_lambda_function.auth_challenge : f.handler == "auth-challenge.${k}" && f.timeout == 5])
    )
    error_message = "Uc tetikleyici Lambda'si auth-challenge.<define|create|verify> ve 5 sn zaman asimiyla"
  }
  assert {
    condition = (
      aws_lambda_function.auth_challenge["create"].environment[0].variables.OTP_MAC_KEY_ID == "arn:aws:kms:eu-central-1:123456789012:key/7d1e2f3a-4b5c-4d6e-8f70-81a2b3c4d5e6" &&
      aws_lambda_function.auth_challenge["create"].environment[0].variables.OTP_CODE_LENGTH == "6" &&
      aws_lambda_function.auth_challenge["create"].environment[0].variables.OTP_MAX_ATTEMPTS == "3" &&
      aws_lambda_function.auth_challenge["create"].environment[0].variables.OTP_PHONE_DAILY_LIMIT == "10" &&
      aws_lambda_function.auth_challenge["create"].environment[0].variables.WHATSAPP_OTP_RESERVE == "50" &&
      !contains(keys(aws_lambda_function.auth_challenge["create"].environment[0].variables), "OTP_DEV_FIXED_CODE") &&
      aws_lambda_function.api.environment[0].variables.OTP_MAC_KEY_ID == "arn:aws:kms:eu-central-1:123456789012:key/7d1e2f3a-4b5c-4d6e-8f70-81a2b3c4d5e6" &&
      aws_lambda_function.api.environment[0].variables.OTP_IP_HOURLY_LIMIT == "20"
    )
    error_message = "OTP parametreleri tetikleyicilere ve baslatma ucuna Terraform degiskenlerinden gelmeli; sabit kod yok"
  }
  assert {
    condition = (
      aws_kms_key.otp_hmac.key_usage == "GENERATE_VERIFY_MAC" &&
      aws_kms_key.otp_hmac.customer_master_key_spec == "HMAC_256" &&
      alltrue([
        for doc in [data.aws_iam_policy_document.api, data.aws_iam_policy_document.auth_challenge] :
        [for st in doc.statement : {
          actions   = toset(st.actions)
          resources = toset(st.resources)
          ctx       = [for c in st.condition : "${c.test}|${c.variable}|${join(",", c.values)}"]
          } if st.sid == "OtpMac"] == [{
          actions   = toset(["kms:GenerateMac"])
          resources = toset(["arn:aws:kms:eu-central-1:123456789012:key/7d1e2f3a-4b5c-4d6e-8f70-81a2b3c4d5e6"])
          ctx       = ["StringEquals|kms:MacAlgorithm|HMAC_SHA_256"]
        }]
      ])
    )
    error_message = "OTP HMAC anahtari: API ve tetikleyiciler yalnizca HMAC_SHA_256 ile GenerateMac"
  }
  assert {
    condition = (
      [for st in data.aws_iam_policy_document.auth_challenge.statement : {
        actions = toset(st.actions)
        keys    = toset(flatten([for c in st.condition : c.values if c.variable == "dynamodb:LeadingKeys"]))
      } if st.sid == "OtpCounters"] == [{ actions = toset(["dynamodb:PutItem", "dynamodb:UpdateItem"]), keys = toset(["OTPTHR#*", "OTPTKT#*", "WAQUOTA#*"]) }] &&
      length([
        for st in data.aws_iam_policy_document.auth_challenge.statement : st
        if coalesce(st.effect, "Allow") == "Allow" && length(setintersection(toset(st.actions), toset(["dynamodb:DeleteItem", "dynamodb:Scan", "dynamodb:BatchWriteItem"]))) > 0
      ]) == 0 &&
      [for st in data.aws_iam_policy_document.auth_challenge_groups.statement : toset(st.actions)] == [toset(["cognito-idp:AdminListGroupsForUser"])]
    )
    error_message = "Tetikleyiciler yalnizca OTP sayaci / bilet / kota bolumlerine yazabilmeli; Cognito'da yalnizca grup okuma"
  }
  # Adim 5b: telefon kimligi (PHONE#) ve numara degisikligi kodu (OTPCHG#) silinmez, durum alaniyla
  # birakilir / tuketilir (TTL); API'de hicbir yerde DeleteItem yetkisi yok (append-only).
  assert {
    condition = length([
      for st in data.aws_iam_policy_document.api.statement : st
      if coalesce(st.effect, "Allow") == "Allow" && contains(st.actions, "dynamodb:DeleteItem")
    ]) == 0
    error_message = "API Lambda hicbir kaydi silememeli (DeleteItem yok)"
  }
  assert {
    condition = (
      aws_lambda_function.api.environment[0].variables.OTP_CODE_LENGTH == "6" &&
      aws_lambda_function.api.environment[0].variables.OTP_MAX_ATTEMPTS == "3" &&
      aws_lambda_function.api.environment[0].variables.OTP_PHONE_DAILY_LIMIT == "10" &&
      aws_lambda_function.api.environment[0].variables.WHATSAPP_OTP_RESERVE == "50"
    )
    error_message = "Numara degisikligi kodu (API) giris koduyla ayni OTP parametrelerini ve kotayi kullanmali"
  }
  assert {
    condition = (
      toset(keys(aws_apigatewayv2_route.public_phone_auth)) == toset(["POST /api/public/auth/phone/start"]) &&
      alltrue([for r in aws_apigatewayv2_route.public_phone_auth : r.authorization_type == "NONE"]) &&
      anytrue([for rs in aws_apigatewayv2_stage.default.route_settings : rs.route_key == "POST /api/public/auth/phone/start" && rs.throttling_rate_limit == 5 && rs.throttling_burst_limit == 10])
    )
    error_message = "Telefonla giris baslatma ucu kimliksiz ve rota bazli throttling (5/10) ile"
  }
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.otp_send_failed.metric_name == "OtpSendFailed" &&
      aws_cloudwatch_metric_alarm.otp_rate_limited.metric_name == "OtpRateLimited" &&
      aws_cloudwatch_metric_alarm.otp_locked.metric_name == "OtpLocked" &&
      length(aws_cloudwatch_metric_alarm.whatsapp_quota_near_limit) == 0
    )
    error_message = "OTP alarmlari tanimli; WhatsApp kapaliyken kota alarmi yok"
  }
  assert {
    condition     = !contains(keys(aws_scheduler_schedule.jobs), "whatsapp_deferred")
    error_message = "WhatsApp kapaliyken ertelenen mesaj isi zamanlanmamali"
  }
}

run "phone_otp_whatsapp_quota" {
  command = plan

  variables {
    environment                  = "dev"
    dynamodb_deletion_protection = false
    whatsapp_provider            = "mock"
    otp_dev_fixed_code           = "111111"
  }

  assert {
    condition = (
      aws_scheduler_schedule.jobs["whatsapp_deferred"].schedule_expression == "cron(0 9 * * ? *)" &&
      jsondecode(aws_scheduler_schedule.jobs["whatsapp_deferred"].target[0].input).job == "whatsapp_deferred"
    )
    error_message = "WhatsApp acikken ertelenen mesajlar her gun 09:00'da gonderilmeli"
  }
  assert {
    condition = (
      aws_lambda_function.notification_worker.environment[0].variables.WHATSAPP_DAILY_RECIPIENT_LIMIT == "250" &&
      aws_lambda_function.scheduler_worker.environment[0].variables.WHATSAPP_DAILY_RECIPIENT_LIMIT == "250" &&
      aws_lambda_function.scheduler_worker.environment[0].variables.WHATSAPP_PROVIDER == "mock" &&
      aws_lambda_function.auth_challenge["create"].environment[0].variables.OTP_DEV_FIXED_CODE == "111111"
    )
    error_message = "Kota degiskenleri worker / scheduler'a; sabit gelistirme kodu yalnizca mock + dev"
  }
  assert {
    condition = (
      [for st in data.aws_iam_policy_document.notification_worker.statement : {
        actions = toset(st.actions)
        keys    = toset(flatten([for c in st.condition : c.values if c.variable == "dynamodb:LeadingKeys"]))
      } if st.sid == "WhatsAppQuotaUpdate"] == [{ actions = toset(["dynamodb:UpdateItem"]), keys = toset(["WAQUOTA#*"]) }] &&
      toset(one([for st in data.aws_iam_policy_document.notification_worker.statement : st.actions if st.sid == "DynamoDb"])) == toset(["dynamodb:GetItem", "dynamodb:Query", "dynamodb:PutItem"])
    )
    error_message = "Notification worker yalnizca kota sayacini guncelleyebilmeli"
  }
  assert {
    condition     = length(aws_cloudwatch_metric_alarm.whatsapp_quota_near_limit) == 1 && aws_cloudwatch_metric_alarm.whatsapp_quota_near_limit[0].metric_name == "WhatsAppQuotaNearLimit"
    error_message = "WhatsApp acikken kota esigi alarmi olmali"
  }
}

run "phone_otp_rejects_fixed_code_in_prod" {
  command = plan

  variables {
    whatsapp_provider  = "mock"
    otp_dev_fixed_code = "111111"
  }

  expect_failures = [aws_kms_key.otp_hmac]
}

run "phone_otp_mode_defaults_production" {
  command = plan

  assert {
    condition = alltrue([
      for vars in [aws_lambda_function.auth_challenge["create"].environment[0].variables, aws_lambda_function.api.environment[0].variables] :
      !contains(keys(vars), "OTP_MODE") &&
      vars.OTP_RESEND_COOLDOWN_SECONDS == "60" &&
      vars.WHATSAPP_OTP_TEMPLATE_NAME == "yonesist_giris_kodu" &&
      vars.WHATSAPP_OTP_TEMPLATE_LANG == "tr"
    ])
    error_message = "Varsayilan: OTP_MODE ortamda yok (production), 60 sn bekleme, yonesist_giris_kodu / tr sablonu"
  }
}

run "phone_otp_test_mode_dev" {
  command = plan

  variables {
    environment                  = "dev"
    dynamodb_deletion_protection = false
    whatsapp_provider            = "mock"
    otp_mode                     = "test"
    whatsapp_otp_template_name   = "yonesist_otp"
  }

  assert {
    condition = alltrue([
      for vars in [aws_lambda_function.auth_challenge["create"].environment[0].variables, aws_lambda_function.api.environment[0].variables] :
      vars.OTP_MODE == "test" && vars.WHATSAPP_OTP_TEMPLATE_NAME == "yonesist_otp"
    ])
    error_message = "otp_mode=test dev'de tetikleyici ve API ortamina OTP_MODE=test olarak gitmeli"
  }
}

run "phone_otp_rejects_test_mode_in_prod" {
  command = plan

  variables {
    whatsapp_provider = "mock"
    otp_mode          = "test"
  }

  expect_failures = [aws_kms_key.otp_hmac]
}

run "phone_otp_rejects_test_mode_without_whatsapp" {
  command = plan

  variables {
    environment                  = "dev"
    dynamodb_deletion_protection = false
    otp_mode                     = "test"
  }

  expect_failures = [aws_kms_key.otp_hmac]
}

run "whatsapp_template_mode_test_dev" {
  command = plan

  variables {
    environment                  = "dev"
    dynamodb_deletion_protection = false
    whatsapp_provider            = "mock"
    whatsapp_template_mode       = "test"
  }

  assert {
    condition = alltrue([
      for vars in [aws_lambda_function.notification_worker.environment[0].variables, aws_lambda_function.api.environment[0].variables, aws_lambda_function.scheduler_worker.environment[0].variables] :
      vars.WHATSAPP_TEMPLATE_MODE == "test"
    ])
    error_message = "whatsapp_template_mode=test dev'de worker, API ve scheduler ortamina gitmeli"
  }
}

run "whatsapp_template_mode_defaults_production" {
  command = plan

  variables {
    whatsapp_provider = "mock"
  }

  assert {
    condition     = !contains(keys(aws_lambda_function.notification_worker.environment[0].variables), "WHATSAPP_TEMPLATE_MODE")
    error_message = "Varsayilan: WHATSAPP_TEMPLATE_MODE ortamda yok (production)"
  }
}

run "rejects_whatsapp_template_test_mode_in_prod" {
  command = plan

  variables {
    whatsapp_provider      = "mock"
    whatsapp_template_mode = "test"
  }

  expect_failures = [aws_kms_key.otp_hmac]
}

run "rejects_invalid_otp_template_name" {
  command = plan

  variables {
    whatsapp_otp_template_name = "Yonesist-OTP"
  }

  expect_failures = [var.whatsapp_otp_template_name]
}

run "phone_otp_rejects_reserve_over_limit" {
  command = plan

  variables {
    environment                    = "dev"
    dynamodb_deletion_protection   = false
    whatsapp_daily_recipient_limit = 50
    whatsapp_otp_reserve           = 50
  }

  expect_failures = [aws_kms_key.otp_hmac]
}

# Adim 8 (KVKK): saklama isi, en az yetki, basvuru suresi alarmi ve davet e-postasinda aydinlatma baglantisi.
run "privacy_retention_and_kvkk" {
  command = plan

  variables {
    web_app_url = "https://building-management-apx.pages.dev"
  }

  assert {
    condition = (
      aws_scheduler_schedule.jobs["privacy_retention"].schedule_expression == "cron(40 4 * * ? *)" &&
      aws_scheduler_schedule.jobs["privacy_retention"].schedule_expression_timezone == "Europe/Istanbul" &&
      jsondecode(aws_scheduler_schedule.jobs["privacy_retention"].target[0].input).job == "privacy_retention"
    )
    error_message = "privacy_retention her gun 04:40 (Istanbul) calismali"
  }
  assert {
    condition = (
      contains(keys(aws_lambda_function.scheduler_worker.environment[0].variables), "COGNITO_USER_POOL_ID") &&
      contains(keys(aws_lambda_function.scheduler_worker.environment[0].variables), "DOCUMENTS_BUCKET")
    )
    error_message = "Saklama isi giris hesabini ve ariza fotograflarini silebilmek icin havuz ve kova adini bilmeli"
  }
  assert {
    condition = (
      toset(one([for st in data.aws_iam_policy_document.scheduler_worker.statement : st.actions if st.sid == "PrivacyLoginErasure"])) == toset(["cognito-idp:AdminDeleteUser", "cognito-idp:AdminListGroupsForUser"]) &&
      toset(one([for st in data.aws_iam_policy_document.scheduler_worker.statement : st.actions if st.sid == "PrivacyTicketPhotoPurge"])) == toset(["s3:DeleteObject"])
    )
    error_message = "Saklama isi yalnizca giris hesabini silebilmeli ve yalnizca talep fotograflarini (apartments/*/tickets/*) silebilmeli"
  }
  assert {
    condition = alltrue([
      for st in data.aws_iam_policy_document.scheduler_worker.statement :
      length(setintersection(toset(st.actions), toset(["dynamodb:DeleteItem", "dynamodb:BatchWriteItem", "s3:DeleteObjectVersion", "s3:*"]))) == 0
      if coalesce(st.effect, "Allow") == "Allow"
    ])
    error_message = "Saklama isi DynamoDB'den silmez (TTL) ve S3 surumlerini silemez"
  }
  assert {
    condition     = toset(one([for st in data.aws_iam_policy_document.api.statement : st.actions if st.sid == "PrivacyLoginErasure"])) == toset(["cognito-idp:AdminDeleteUser"])
    error_message = "API yalnizca yoneticinin elle anonimlestirmesi icin giris hesabini silebilmeli"
  }
  assert {
    condition     = aws_cloudwatch_metric_alarm.privacy_requests_overdue.metric_name == "PrivacyRequestsOverdue" && aws_cloudwatch_metric_alarm.privacy_requests_overdue.threshold == 0 && length(aws_cloudwatch_metric_alarm.privacy_requests_overdue.alarm_actions) == 1
    error_message = "30 gunu asan KVKK basvurusu platform alarmi uretmeli"
  }
  assert {
    condition = (
      strcontains(one(one(aws_cognito_user_pool.main.admin_create_user_config).invite_message_template).email_message, "https://building-management-apx.pages.dev/kvkk") &&
      strcontains(one(one(aws_cognito_user_pool.main.admin_create_user_config).invite_message_template).email_message, "{username}") &&
      strcontains(one(one(aws_cognito_user_pool.main.admin_create_user_config).invite_message_template).email_message, "{####}")
    )
    error_message = "Davet e-postasi kullanici adi, gecici sifre ve KVKK aydinlatma metni baglantisini icermeli"
  }
}
