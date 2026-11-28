import { createHmac, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { handleError } from '../../http/helpers.js';
import { type MetricsEmitter, noopMetrics } from '../../observability/metrics.js';
import { type WhatsAppConfig, whatsAppSecretLoader } from './provider.js';
import { type WebhookStatus, type WhatsAppStore, isValidMessageId } from './store.js';

/**
 * Adim 4 - Meta WhatsApp webhook'u (kimliksiz; API Gateway'de yalnizca bu iki yol JWT'siz acilir).
 *
 *   GET  /api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=..&hub.challenge=..
 *        Meta abonelik dogrulamasi: jeton eslesirse `hub.challenge` duz metin 200, degilse 403.
 *   POST /api/webhooks/whatsapp   (X-Hub-Signature-256: sha256=<HMAC-SHA256(ham govde, appSecret)>)
 *        Imza yok -> 401, gecersiz -> 403 (govde islenmez). Gecerliyse `statuses[]` islenir:
 *        sent / delivered / read / failed. Ayni (mesaj, durum) ikinci kez gelirse kosullu yazim eler
 *        (idempotent); durum geri gitmez (gec gelen `delivered`, `read`'i ezmez). Bilinmeyen mesaj
 *        kimligi (baska ortam / suresi dolmus kayit) sessizce atlanir. Yanit her zaman hizli 200:
 *        Meta 200 almazsa ayni bildirimi tekrar gonderir.
 *   Sakinden gelen mesajlar (`messages[]`) ilk asamada kaydedilmez (yalnizca sayi loglanir).
 *
 * `WHATSAPP_PROVIDER=disabled` iken (ya da gizli anahtarlar girilmemisse) iki uc da 404.
 */

export type WebhookSecrets = { appSecret?: string; verifyToken?: string };

export type ParsedStatus = { messageId: string; status: WebhookStatus; at: string; errorCode?: string };

const STATUSES: readonly WebhookStatus[] = ['sent', 'delivered', 'read', 'failed'];

/** `sha256=<hex>` imzasini sabit zamanli karsilastirir. */
export function verifySignature(rawBody: string, header: string | undefined, appSecret: string): 'missing' | 'invalid' | 'ok' {
  if (!header) return 'missing';
  const m = /^sha256=([a-f0-9]{64})$/i.exec(header.trim());
  if (!m) return 'invalid';
  const expected = createHmac('sha256', appSecret).update(rawBody, 'utf8').digest();
  const given = Buffer.from((m[1] as string).toLowerCase(), 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected) ? 'ok' : 'invalid';
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Meta bildiriminden durum kayitlari (bicimi bozuk ogeler atlanir). */
export function parseWebhook(body: unknown): { statuses: ParsedStatus[]; incomingMessages: number } {
  const statuses: ParsedStatus[] = [];
  let incomingMessages = 0;
  if (!isObj(body) || !Array.isArray(body.entry)) return { statuses, incomingMessages };
  for (const entry of body.entry) {
    if (!isObj(entry) || !Array.isArray(entry.changes)) continue;
    for (const change of entry.changes) {
      if (!isObj(change) || !isObj(change.value)) continue;
      const value = change.value;
      if (Array.isArray(value.messages)) incomingMessages += value.messages.length;
      if (!Array.isArray(value.statuses)) continue;
      for (const s of value.statuses) {
        if (!isObj(s) || !isValidMessageId(s.id) || !(STATUSES as readonly unknown[]).includes(s.status)) continue;
        const ts = Number(s.timestamp);
        const at = Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000).toISOString() : new Date().toISOString();
        const err = Array.isArray(s.errors) && isObj(s.errors[0]) ? s.errors[0] : undefined;
        const code = err && (typeof err.code === 'number' || typeof err.code === 'string') ? `meta_${String(err.code).replace(/[^A-Za-z0-9_-]/g, '')}` : undefined;
        statuses.push({ messageId: s.id, status: s.status as WebhookStatus, at, ...(s.status === 'failed' && code ? { errorCode: code } : {}) });
      }
    }
  }
  return { statuses, incomingMessages };
}

export type WebhookResult = { applied: number; duplicates: number; unknown: number; failed: number };

export function createWhatsAppWebhookService(deps: { store: WhatsAppStore; metrics?: MetricsEmitter; log?: Pick<Console, 'info' | 'error'> }) {
  const metrics = deps.metrics ?? noopMetrics;
  const log = deps.log ?? console;
  return {
    async applyStatuses(statuses: readonly ParsedStatus[]): Promise<WebhookResult> {
      const out: WebhookResult = { applied: 0, duplicates: 0, unknown: 0, failed: 0 };
      for (const s of statuses) {
        const ref = await deps.store.findMessage(s.messageId);
        if (!ref) {
          out.unknown++;
          continue;
        }
        const fresh = await deps.store.appendStatus(s.messageId, s.status, { at: s.at, ...(s.errorCode ? { errorCode: s.errorCode } : {}) });
        if (!fresh) {
          out.duplicates++;
          continue;
        }
        await deps.store.advanceStatus(ref, s.status, { at: s.at, ...(s.errorCode ? { errorCode: s.errorCode } : {}) });
        out.applied++;
        if (s.status === 'failed') {
          out.failed++;
          log.error(JSON.stringify({ level: 'error', msg: 'whatsapp_delivery_failed', apartmentId: ref.apartmentId, eventId: ref.eventId, userId: ref.userId, code: s.errorCode }));
        }
      }
      if (out.failed > 0) metrics.emit({ WhatsAppDeliveryFailed: out.failed }, { msg: 'whatsapp_webhook' });
      return out;
    },
  };
}

export type WhatsAppWebhookService = ReturnType<typeof createWhatsAppWebhookService>;

/** Ortamdan webhook gizli anahtarlari: meta -> Secrets Manager; mock -> istege bagli env; disabled -> yok. */
export function webhookSecretsFromConfig(config: WhatsAppConfig): (() => Promise<WebhookSecrets>) | undefined {
  if (config.provider === 'disabled') return undefined;
  if (config.provider === 'mock') return config.webhook ? async () => config.webhook as WebhookSecrets : undefined;
  const load = whatsAppSecretLoader(config.secretArn);
  return async () => {
    const s = await load();
    return { appSecret: s.appSecret, verifyToken: s.verifyToken };
  };
}

export function whatsappWebhookRoutes({ secrets, service }: { secrets?: () => Promise<WebhookSecrets>; service: WhatsAppWebhookService }) {
  const r = new Hono();
  r.onError(handleError);

  r.get('/', async (c) => {
    c.header('Cache-Control', 'no-store');
    const verifyToken = secrets ? (await secrets()).verifyToken : undefined;
    if (!verifyToken) return c.json({ error: 'not_found' }, 404);
    const mode = c.req.query('hub.mode');
    const token = c.req.query('hub.verify_token') ?? '';
    const challenge = c.req.query('hub.challenge') ?? '';
    if (mode !== 'subscribe' || !safeEqual(token, verifyToken) || !/^[A-Za-z0-9_-]{1,128}$/.test(challenge)) {
      return c.json({ error: 'forbidden' }, 403);
    }
    return c.text(challenge, 200);
  });

  r.post('/', async (c) => {
    const appSecret = secrets ? (await secrets()).appSecret : undefined;
    if (!appSecret) return c.json({ error: 'not_found' }, 404);
    const raw = await c.req.text();
    const check = verifySignature(raw, c.req.header('x-hub-signature-256'), appSecret);
    if (check === 'missing') return c.json({ error: 'missing_signature' }, 401);
    if (check === 'invalid') return c.json({ error: 'invalid_signature' }, 403);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return c.json({ error: 'invalid_body' }, 400);
    }
    const { statuses, incomingMessages } = parseWebhook(body);
    const result = await service.applyStatuses(statuses);
    console.info(JSON.stringify({ msg: 'whatsapp_webhook', statuses: statuses.length, incomingMessages, ...result }));
    return c.json({ ok: true });
  });

  return r;
}
