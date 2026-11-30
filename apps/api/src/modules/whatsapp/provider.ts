import { randomUUID } from 'node:crypto';
import { GetSecretValueCommand, ResourceNotFoundException, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { type AnyWhatsAppMessage, WHATSAPP_TEST_TEMPLATE, isAuthMessage, isStaticMessage, staticTemplateMessage } from './templates.js';

/**
 * Adim 4 - WhatsApp saglayici katmani.
 *
 * `WHATSAPP_PROVIDER`:
 *  - `disabled` (varsayilan): kanal hic kurulmaz, dis istek yok, webhook uclari 404.
 *  - `mock`: ag cagrisi YOK; mesaj yapilandirilmis loga yazilir (yalnizca sablon adi, maskesiz
 *    numara degil) ve sahte `wamid.mock.*` kimligi doner. Yerel / test / dev ortami.
 *  - `meta`: Meta WhatsApp Business Cloud API (`POST /<surum>/<phone-number-id>/messages`).
 *    Erisim anahtari, uygulama gizli anahtari (webhook HMAC) ve dogrulama jetonu Secrets Manager'da
 *    tek JSON: `{"accessToken","appSecret","verifyToken"}` (`WHATSAPP_SECRET_ARN`). Telefon numarasi
 *    kimligi gizli degildir: `WHATSAPP_PHONE_NUMBER_ID`. Graph surumu `WHATSAPP_GRAPH_VERSION`.
 *
 * Hata siniflari: alici / sablon kaynakli kalici hata (`PermanentWhatsAppError`, tekrar denenmez)
 * ve gecici hata (`TransientWhatsAppError`: 429, 5xx, hiz siniri kodlari; mesajin GITMEDIGI kesin
 * oldugunda). Ag zaman asimi gibi "gitti mi bilinmiyor" durumu `UnknownWhatsAppOutcomeError`:
 * mukerrer mesaj riskine karsi tekrar denenmez.
 */

export const WHATSAPP_PROVIDERS = ['disabled', 'mock', 'meta'] as const;

/**
 * Varsayilan Meta Graph API surumu. v21.0 Meta takviminde 21.01.2027'de kaldirilir; v26.0
 * (29.07.2026) en az 2028'e kadar gecerlidir. Terraform `whatsapp_graph_version` ile ayni tutulur.
 */
export const DEFAULT_WHATSAPP_GRAPH_VERSION = 'v26.0';
export type WhatsAppProviderName = (typeof WHATSAPP_PROVIDERS)[number];

/** Ortam degiskeni dogrulamasi: metni saglayici adi birlesimine daraltir. */
export const isWhatsAppProviderName = (v: string): v is WhatsAppProviderName => (WHATSAPP_PROVIDERS as readonly string[]).includes(v);

export type WhatsAppSendRequest = {
  /** E.164 (`+905321234567`). */
  to: string;
  /** Bildirim sablonu, (Adim 5a) giris kodu sablonu veya (OTP_MODE=test) parametresiz sablon. */
  message: AnyWhatsAppMessage;
};

/**
 * Meta `template` govdesi: giris kodunda govde parametresi + "Kodu kopyala" (url, index 0) dugmesi;
 * parametresiz sablonda (hello_world) bilesen yok.
 */
export function templateComponents(message: AnyWhatsAppMessage): unknown[] {
  if (isStaticMessage(message)) return [];
  if (isAuthMessage(message)) {
    return [
      { type: 'body', parameters: [{ type: 'text', text: message.code }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: message.code }] },
    ];
  }
  return [{ type: 'body', parameters: message.params.map((text) => ({ type: 'text', text })) }];
}

export type WhatsAppProvider = {
  readonly name: Exclude<WhatsAppProviderName, 'disabled'>;
  send(request: WhatsAppSendRequest): Promise<{ messageId: string }>;
};

export class PermanentWhatsAppError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'PermanentWhatsAppError';
    this.code = code;
  }
}

export class TransientWhatsAppError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'TransientWhatsAppError';
    this.code = code;
  }
}

export class UnknownWhatsAppOutcomeError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'UnknownWhatsAppOutcomeError';
  }
}

// ---------------------------------------------------------------------------
// Gizli anahtarlar
// ---------------------------------------------------------------------------

export type WhatsAppSecrets = { accessToken?: string; appSecret?: string; verifyToken?: string };

const SECRET_CACHE_MS = 5 * 60_000;

/** Secrets Manager JSON'u (5 dk bellekte). Secret yoksa / bossa bos nesne. */
export function whatsAppSecretLoader(
  secretArn: string,
  options: { client?: Pick<SecretsManagerClient, 'send'>; now?: () => number } = {},
): () => Promise<WhatsAppSecrets> {
  const client = options.client ?? new SecretsManagerClient({});
  const now = options.now ?? Date.now;
  let cached: { value: WhatsAppSecrets; at: number } | undefined;
  let inflight: Promise<WhatsAppSecrets> | undefined;

  async function load(): Promise<WhatsAppSecrets> {
    try {
      const out = await client.send(new GetSecretValueCommand({ SecretId: secretArn }));
      const raw = out.SecretString?.trim();
      if (!raw) return {};
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const pick = (k: string) => (typeof parsed[k] === 'string' && (parsed[k] as string).trim() ? (parsed[k] as string).trim() : undefined);
      return { accessToken: pick('accessToken'), appSecret: pick('appSecret'), verifyToken: pick('verifyToken') };
    } catch (err) {
      if (err instanceof ResourceNotFoundException) return {};
      throw err;
    }
  }

  return async () => {
    if (cached && now() - cached.at < SECRET_CACHE_MS) return cached.value;
    inflight ??= load().finally(() => {
      inflight = undefined;
    });
    const value = await inflight;
    cached = { value, at: now() };
    return value;
  };
}

// ---------------------------------------------------------------------------
// Meta Cloud API
// ---------------------------------------------------------------------------

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  status: number;
  json(): Promise<unknown>;
}>;

/** Meta hata kodlari: hiz siniri / gecici (mesaj gitmedi, tekrar denenebilir). */
const TRANSIENT_META_CODES = new Set([4, 80007, 130429, 131016, 131048, 131056, 133004]);

export function createMetaWhatsAppProvider(options: {
  phoneNumberId: string;
  graphVersion?: string;
  accessToken: () => Promise<string | undefined>;
  fetch?: FetchLike;
  timeoutMs?: number;
}): WhatsAppProvider {
  if (!/^\d{5,32}$/.test(options.phoneNumberId)) throw new Error('Gecersiz WHATSAPP_PHONE_NUMBER_ID');
  const version = options.graphVersion ?? DEFAULT_WHATSAPP_GRAPH_VERSION;
  if (!/^v\d{1,3}\.\d$/.test(version)) throw new Error('Gecersiz WHATSAPP_GRAPH_VERSION');
  const doFetch = options.fetch ?? (globalThis.fetch as unknown as FetchLike);
  const url = `https://graph.facebook.com/${version}/${options.phoneNumberId}/messages`;
  const timeoutMs = options.timeoutMs ?? 10_000;

  return {
    name: 'meta',
    async send({ to, message }) {
      const token = await options.accessToken();
      // Yapilandirma hatasi: tekrar denemek duzeltmez ama olay DLQ'ya dusup alarm uretmeli.
      if (!token) throw new TransientWhatsAppError('missing_access_token', 'WhatsApp erisim anahtari tanimli degil');
      const components = templateComponents(message);
      const body = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: to.replace(/^\+/, ''),
        type: 'template',
        template: {
          name: message.name,
          language: { code: message.language },
          ...(components.length > 0 ? { components } : {}),
        },
      };
      let res: Awaited<ReturnType<FetchLike>>;
      try {
        res = await doFetch(url, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        // Baglanti kurulamadi mi, yanit mi gelmedi bilinemez: tekrar gondermek mukerrer olabilir.
        throw new UnknownWhatsAppOutcomeError('Meta yaniti alinamadi', { cause: err });
      }
      const payload = (await res.json().catch(() => ({}))) as {
        messages?: { id?: unknown }[];
        error?: { code?: unknown; error_subcode?: unknown; message?: unknown };
      };
      if (res.status >= 200 && res.status < 300) {
        const id = payload.messages?.[0]?.id;
        if (typeof id !== 'string' || !id) throw new UnknownWhatsAppOutcomeError('Meta yanitinda mesaj kimligi yok');
        return { messageId: id };
      }
      const code = typeof payload.error?.code === 'number' ? payload.error.code : undefined;
      const label = `http_${res.status}${code !== undefined ? `_${code}` : ''}`;
      if (res.status === 429 || res.status >= 500 || (code !== undefined && TRANSIENT_META_CODES.has(code))) {
        throw new TransientWhatsAppError(label, 'Meta gecici hata');
      }
      // 190 (suresi dolmus anahtar) yapilandirma hatasidir: kalici sayilmaz, alarm + tekrar.
      if (code === 190 || res.status === 401) throw new TransientWhatsAppError(label, 'Meta erisim anahtari gecersiz');
      throw new PermanentWhatsAppError(label, 'Meta mesaji reddetti');
    },
  };
}

// ---------------------------------------------------------------------------
// Sahte saglayici (ag yok)
// ---------------------------------------------------------------------------

export function createMockWhatsAppProvider(options: { log?: Pick<Console, 'info'>; newId?: () => string } = {}): WhatsAppProvider & { sent: WhatsAppSendRequest[] } {
  const log = options.log ?? console;
  const newId = options.newId ?? (() => randomUUID());
  const sent: WhatsAppSendRequest[] = [];
  return {
    name: 'mock',
    sent,
    async send(request) {
      sent.push(request);
      const messageId = `wamid.mock.${newId()}`;
      log.info(JSON.stringify({ msg: 'whatsapp_mock_send', template: request.message.name, messageId }));
      return { messageId };
    },
  };
}

// ---------------------------------------------------------------------------
// Adim 6-5: sablon test modu (yalnizca gelistirme)
// ---------------------------------------------------------------------------

export const WHATSAPP_TEMPLATE_MODES = ['production', 'test'] as const;
export type WhatsAppTemplateMode = (typeof WHATSAPP_TEMPLATE_MODES)[number];

/**
 * `WHATSAPP_TEMPLATE_MODE` (varsayilan `production`). `test`: Meta TEST hesabinda ozel sablon
 * onaylanamadigi icin isletme mesajlari (bildirim, davet, numara degisti) parametresiz `hello_world`
 * (`en_US`) olarak gider; gercek sablon adi loglanir (`msg=whatsapp_template_test_mode`). Prod'da
 * Terraform reddeder; kodda yalnizca saglayici acikken (meta / mock) gecerli. Giris kodu OTP_MODE ile ayridir.
 */
export function loadWhatsAppTemplateMode(env: NodeJS.ProcessEnv = process.env): WhatsAppTemplateMode {
  const raw = (env.WHATSAPP_TEMPLATE_MODE ?? '').trim() || 'production';
  if (!(WHATSAPP_TEMPLATE_MODES as readonly string[]).includes(raw)) throw new Error(`Gecersiz WHATSAPP_TEMPLATE_MODE: ${raw} (production | test)`);
  if (raw === 'test' && !['meta', 'mock'].includes((env.WHATSAPP_PROVIDER ?? '').trim())) {
    throw new Error('WHATSAPP_TEMPLATE_MODE=test yalnizca WHATSAPP_PROVIDER=meta veya mock ile kullanilabilir');
  }
  return raw as WhatsAppTemplateMode;
}

/** Test modunda sablonlu mesajlari `hello_world`e cevirir (parametresiz mesajlar oldugu gibi gider). */
export function withTemplateTestMode(provider: WhatsAppProvider, log: Pick<Console, 'info'> = console): WhatsAppProvider {
  const hello = staticTemplateMessage(WHATSAPP_TEST_TEMPLATE);
  return {
    name: provider.name,
    async send(request) {
      if (isStaticMessage(request.message)) return provider.send(request);
      log.info(JSON.stringify({ msg: 'whatsapp_template_test_mode', template: request.message.name, sentAs: hello.name }));
      return provider.send({ to: request.to, message: hello });
    },
  };
}

// ---------------------------------------------------------------------------
// Ortam yapilandirmasi
// ---------------------------------------------------------------------------

export type WhatsAppConfig =
  | { provider: 'disabled' }
  | { provider: 'mock'; webhook?: { appSecret: string; verifyToken: string } }
  | { provider: 'meta'; phoneNumberId: string; graphVersion: string; secretArn: string };

/**
 * Varsayilan `disabled`: yerel ve test ortaminda gercek ag cagrisi yapilmaz. `mock` webhook'unu
 * yerelde denemek icin istege bagli `WHATSAPP_MOCK_APP_SECRET` + `WHATSAPP_MOCK_VERIFY_TOKEN`.
 */
export function loadWhatsAppConfig(env: NodeJS.ProcessEnv = process.env): WhatsAppConfig {
  const raw = (env.WHATSAPP_PROVIDER ?? 'disabled').trim() || 'disabled';
  if (!isWhatsAppProviderName(raw)) {
    throw new Error(`Gecersiz WHATSAPP_PROVIDER: ${raw} (disabled | mock | meta)`);
  }
  if (raw === 'disabled') return { provider: 'disabled' };
  if (raw === 'mock') {
    const appSecret = env.WHATSAPP_MOCK_APP_SECRET?.trim();
    const verifyToken = env.WHATSAPP_MOCK_VERIFY_TOKEN?.trim();
    return { provider: 'mock', ...(appSecret && verifyToken ? { webhook: { appSecret, verifyToken } } : {}) };
  }
  const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID?.trim() ?? '';
  const secretArn = env.WHATSAPP_SECRET_ARN?.trim() ?? '';
  if (!phoneNumberId) throw new Error('WHATSAPP_PROVIDER=meta icin WHATSAPP_PHONE_NUMBER_ID zorunlu');
  if (!secretArn) throw new Error('WHATSAPP_PROVIDER=meta icin WHATSAPP_SECRET_ARN zorunlu');
  return { provider: 'meta', phoneNumberId, graphVersion: env.WHATSAPP_GRAPH_VERSION?.trim() || DEFAULT_WHATSAPP_GRAPH_VERSION, secretArn };
}
