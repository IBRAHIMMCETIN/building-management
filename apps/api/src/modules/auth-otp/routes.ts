import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { type OtpConfig, loadOtpConfig } from '../../auth/customAuth/config.js';
import { type OtpMacer, loadOtpMacer } from '../../auth/customAuth/mac.js';
import { type OtpStore, createDynamoOtpStore, otpKeys } from '../../auth/customAuth/store.js';
import { issueTicket } from '../../auth/customAuth/ticket.js';
import { handleError, readJson } from '../../http/helpers.js';
import { type MetricsEmitter, noopMetrics } from '../../observability/metrics.js';
import { requestMeta } from '../demo-requests/routes.js';
import { clientBucket } from '../demo-requests/throttle.js';
import { normalizeTrMobile } from '../whatsapp/phone.js';

/**
 * Adim 5a - telefonla giris baslatma (herkese acik; API Gateway'de JWT'siz ayri rota + rota throttling'i).
 *
 *   POST /api/public/auth/phone/start  { phone }
 *     -> 200 { username, ticket, expiresAt }   username: E.164 (Cognito `InitiateAuth` USERNAME)
 *     -> 400 validation_error (gecersiz TR cep numarasi) | 429 rate_limited | 503 unavailable
 *
 * Bu uc HICBIR kullanici verisi okumaz ve numaranin kayitli olup olmadigini soylemez: her gecerli
 * TR cep numarasina ayni bicimde bilet doner. Koruma: IP basina saatlik sinir (istemci kovasi:
 * IPv4 adresi / IPv6 /64; ham IP saklanmaz, KMS HMAC). Numara basina sinir kod uretiminde
 * (Create tetikleyicisi) uygulanir.
 */

export const PHONE_START_BODY_LIMIT_BYTES = 2 * 1024;

export type PhoneStartDeps = {
  config?: OtpConfig;
  macer?: OtpMacer;
  store?: OtpStore;
  metrics?: MetricsEmitter;
  now?: () => Date;
};

class PhoneStartError extends Error {
  constructor(
    readonly status: 400 | 429 | 503,
    readonly body: Record<string, unknown>,
  ) {
    super(String(body.message ?? body.error));
  }
}

export function publicPhoneAuthRoutes(deps: PhoneStartDeps = {}) {
  const now = deps.now ?? (() => new Date());
  const metrics = deps.metrics ?? noopMetrics;
  let ready: { config: OtpConfig; macer: OtpMacer; store: OtpStore } | undefined;
  const setup = () => {
    if (ready) return ready;
    try {
      ready = { config: deps.config ?? loadOtpConfig(), macer: deps.macer ?? loadOtpMacer(), store: deps.store ?? createDynamoOtpStore() };
      return ready;
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', msg: 'phone_start_unavailable', error: err instanceof Error ? err.message : 'unknown' }));
      throw new PhoneStartError(503, { error: 'unavailable', message: 'Telefonla giriş şu anda kullanılamıyor. E-posta ile giriş yapabilirsiniz.' });
    }
  };

  const r = new Hono();
  r.onError((err, c: Context) => {
    if (err instanceof PhoneStartError) {
      if (err.status === 429 && typeof err.body.retryAfterSeconds === 'number') c.header('Retry-After', String(err.body.retryAfterSeconds));
      return c.json(err.body, err.status);
    }
    return handleError(err, c);
  });
  r.use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  r.post(
    '/start',
    bodyLimit({ maxSize: PHONE_START_BODY_LIMIT_BYTES, onError: (c) => c.json({ error: 'payload_too_large', message: 'İstek çok büyük' }, 413) }),
    async (c) => {
      const body = (await readJson(c).catch(() => undefined)) as { phone?: unknown } | undefined;
      const phone = normalizeTrMobile(body?.phone);
      if (!phone) {
        throw new PhoneStartError(400, { error: 'validation_error', field: 'phone', message: 'Geçerli bir cep telefonu numarası girin (05XX XXX XX XX).' });
      }
      const { config, macer, store } = setup();
      const t = Math.floor(now().getTime() / 1000);
      const windowStart = Math.floor(t / 3600) * 3600;
      const ipKey = otpKeys.ip(await macer.mac('ip', clientBucket(requestMeta(c).sourceIp)));
      const hit = await store.hit(ipKey, otpKeys.window(windowStart), { limit: config.ipHourlyLimit, ttl: windowStart + 2 * 3600 });
      if (!hit.ok) {
        metrics.emit({ OtpRateLimited: 1 }, { msg: 'otp_rate_limited', scope: 'ip' });
        const retryAfterSeconds = Math.max(60, windowStart + 3600 - t);
        throw new PhoneStartError(429, {
          error: 'rate_limited',
          message: `Bu bağlantıdan çok fazla giriş denemesi yapıldı. ${Math.ceil(retryAfterSeconds / 60)} dakika sonra tekrar deneyin.`,
          retryAfterSeconds,
        });
      }
      const { ticket, expiresAt } = await issueTicket({ phone, macer, ttlSeconds: config.ticketTtlSeconds, now: now() });
      return c.json({ username: phone, ticket, expiresAt });
    },
  );
  r.all('*', (c) => c.json({ error: 'not_found' }, 404));
  return r;
}
