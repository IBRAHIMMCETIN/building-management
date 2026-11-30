import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { AuthIdentity } from '../../auth/claims.js';
import { type OtpConfig, loadOtpConfig } from '../../auth/customAuth/config.js';
import { type OtpMacer, loadOtpMacer, macEquals } from '../../auth/customAuth/mac.js';
import { type OtpSender, createOtpSenderFromEnv } from '../../auth/customAuth/sender.js';
import { type OtpStore, createDynamoOtpStore, otpKeys } from '../../auth/customAuth/store.js';
import { randomCode } from '../../auth/customAuth/triggers.js';
import { queryGrantItems } from '../../auth/preTokenGeneration.js';
import { getDynamo, toDataAccessError } from '../../config/dynamodb.js';
import { type MetricsEmitter, createEmfEmitterFromEnv } from '../../observability/metrics.js';
import { type AuditDraft, appendAudit } from '../audit/log.js';
import { ValidationError, asObject } from '../core/validation.js';
import { auditPhone, createDynamoPhoneIdentityStore, type PhoneIdentityStore, PhoneInUseError } from '../identity/phoneIdentity.js';
import { type UserDirectory, createDirectoryFromEnv } from '../residents/directory.js';
import { type PersonRepository, personRepository } from '../residents/repository.js';
import { type WhatsAppQuota, createDynamoWhatsAppQuota } from '../whatsapp/quota.js';
import { maskPhone, normalizeTrMobile } from '../whatsapp/phone.js';
import { loadWhatsAppConfig } from '../whatsapp/provider.js';

/**
 * Adim 5b - kullanicinin kendi giris numarasini degistirmesi (WhatsApp koduyla dogrulanir).
 *
 *   GET  /api/me/phone          -> { phone?: maskeli, pending?: { phone: maskeli, expiresAt, attemptsLeft } }
 *   POST /api/me/phone/start    { phone } -> { phone: maskeli, codeLength, expiresInSeconds, attemptsLeft }
 *   POST /api/me/phone/verify   { code }  -> { phone: maskeli }
 *
 * Kurallar (giris kodu cekirdegiyle ayni; `auth/customAuth`):
 *  - Kod 6 hane (`crypto.randomInt`), 5 dk, en fazla 3 deneme; duz metin hicbir yerde saklanmaz:
 *    bekleyen kayitta yalnizca HMAC ozeti (`sub|e|numara|kod`; numara degisirse kod gecmez).
 *  - Numara basina 15 dk'da 3 / gunde 10 kod (giristeki sayaclarla ORTAK) + kullanici basina
 *    gunde 10 baslatma; WhatsApp gunluk kotasina `otp` olarak sayilir (ayrilan pay).
 *  - Numara baskasina kayitliysa kod GONDERILMEZ: `409 phone_in_use`.
 *  - Dogrulamada `PHONE#` eski/yeni kaydi atomik tasinir (denetim `auth.phone_changed`, platform
 *    kapsami, maskeli numaralar), Cognito `phone_number` guncellenir (hata: telafi), kullanicinin
 *    uye oldugu sitelerdeki kisi kayitlarinda telefon guncellenir (en iyi caba).
 *  - Eski numaraya bilgi mesaji: onayli bir WhatsApp bilgi sablonu olmadigi icin GONDERILMEZ
 *    (Adim 6'da sablonla birlikte); denetim kaydi ve oturumdaki kullanici yeterli iz birakir.
 * Kimlik yalnizca JWT'den gelir; govdede kullanici kimligi yoktur.
 */

export type PendingPhoneChange = {
  PK: string;
  SK: string;
  entityType: 'PHONE_CHANGE_PENDING';
  userId: string;
  /** Hedef numara (E.164); kullanicinin kendi verisi, 5 dk sonra TTL ile duser. */
  phone: string;
  /** HMAC(`code`, `${sub}|${e}|${phone}|${kod}`). */
  h: string;
  /** Son gecerlilik (epoch sn). */
  e: number;
  attempts: number;
  /** pending: dogrulama bekliyor; consumed: kullanildi / kilitlendi (TTL ile duser; silme yazimi yok). */
  status: 'pending' | 'consumed';
  ttl: number;
};

export const phoneChangeKeys = { pending: (userId: string) => ({ PK: `OTPCHG#${userId}`, SK: 'PENDING' }) };

export type PendingPhoneStore = {
  get(userId: string): Promise<PendingPhoneChange | undefined>;
  /** Yeni baslatma oncekini gecersiz kilar (ustune yazar). */
  put(item: PendingPhoneChange): Promise<void>;
  /** Yanlis kod: `attempts < max` iken 1 artirir; yeni deneme sayisi ya da doluysa `undefined`. */
  fail(userId: string, max: number): Promise<number | undefined>;
  /** Tek kullanim: bekleyen kayit `consumed` olur ve `true`; yoksa (baska istek tuketti) `false`. */
  consume(userId: string): Promise<boolean>;
};

export class PhoneChangeError extends Error {
  readonly code: 'otp_invalid' | 'otp_expired' | 'otp_locked' | 'rate_limited' | 'otp_send_failed' | 'phone_unchanged' | 'phone_change_unavailable';
  readonly httpStatus: 400 | 409 | 429 | 503;
  readonly attemptsLeft?: number;
  constructor(code: PhoneChangeError['code'], message: string, extra: { attemptsLeft?: number } = {}) {
    super(message);
    this.name = 'PhoneChangeError';
    this.code = code;
    this.httpStatus =
      code === 'rate_limited' || code === 'otp_locked' ? 429 : code === 'otp_send_failed' || code === 'phone_change_unavailable' ? 503 : code === 'phone_unchanged' ? 409 : 400;
    if (extra.attemptsLeft !== undefined) this.attemptsLeft = extra.attemptsLeft;
  }
}

export type PhoneChangeDeps = {
  config: OtpConfig;
  macer: OtpMacer;
  counters: OtpStore;
  pending: PendingPhoneStore;
  sender: OtpSender;
  quota: WhatsAppQuota | null;
  directory: Pick<UserDirectory, 'getPhone' | 'setPhone'>;
  phones: PhoneIdentityStore;
  people: Pick<PersonRepository, 'get' | 'update'>;
  /** Kullanicinin kisi kaydi olabilecek siteler (uyelik / rol kayitlari). */
  apartmentsOf: (userId: string) => Promise<string[]>;
  audit: (draft: AuditDraft) => Promise<unknown>;
  metrics: MetricsEmitter;
  now: () => Date;
  log: Pick<Console, 'info' | 'error'>;
  /** Test: kod uretimi. */
  generateCode?: (length: number) => string;
  /**
   * Adim 6-5: numara degisince ESKI numaraya "numaranız değişti" WhatsApp bilgisi (en iyi caba;
   * hata akisi bozmaz). Verilmezse gonderilmez.
   */
  onPhoneChanged?: (input: { apartmentId: string | undefined; userId: string; oldPhone: string | undefined; newPhone: string }) => Promise<void>;
};

/** Kullanici basina gunluk baslatma siniri (numara sinirlarina ek). */
export const USER_DAILY_STARTS = 10;

const nowSec = (d: Date) => Math.floor(d.getTime() / 1000);
const istanbulDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(d);

export function createPhoneChangeService(deps: PhoneChangeDeps) {
  const { config } = deps;

  async function safeAudit(draft: AuditDraft): Promise<void> {
    try {
      await deps.audit(draft);
    } catch (err) {
      deps.log.error(JSON.stringify({ level: 'error', msg: 'phone_change_audit_failed', action: draft.action, error: err instanceof Error ? err.name : 'unknown' }));
    }
  }

  const userAudit = (identity: AuthIdentity, action: string, details: Record<string, unknown>): AuditDraft => ({
    action,
    target: { type: 'user', id: identity.userId },
    actorId: identity.userId,
    details,
  });

  async function currentPhone(userId: string): Promise<string | undefined> {
    if (!deps.directory.getPhone) return undefined;
    return deps.directory.getPhone(userId);
  }

  async function status(identity: AuthIdentity) {
    const [phone, pending] = await Promise.all([currentPhone(identity.userId), deps.pending.get(identity.userId)]);
    const t = nowSec(deps.now());
    return {
      ...(phone ? { phone: maskPhone(phone) ?? phone } : {}),
      ...(pending && pending.e > t
        ? { pending: { phone: maskPhone(pending.phone) ?? pending.phone, expiresAt: new Date(pending.e * 1000).toISOString(), attemptsLeft: Math.max(0, config.maxAttempts - pending.attempts) } }
        : {}),
    };
  }

  async function start(identity: AuthIdentity, body: unknown) {
    if (!deps.directory.setPhone || !deps.sender.enabled) {
      throw new PhoneChangeError('phone_change_unavailable', 'Numara değişikliği bu ortamda yapılamıyor (WhatsApp kodu gönderilemiyor)');
    }
    const o = asObject(body);
    const phone = normalizeTrMobile(o.phone);
    if (!phone) throw new ValidationError('phone gecerli bir Turkiye cep telefonu olmalidir (orn. 0532 123 45 67)', 'phone');
    const userId = identity.userId;
    if ((await currentPhone(userId)) === phone) throw new PhoneChangeError('phone_unchanged', 'Bu numara zaten giriş numaranız');
    const owner = await deps.phones.get(phone);
    if (owner && owner.userId !== userId) throw new PhoneInUseError();

    // Sinirlar: kullanici (gunluk) + numara (gunluk ve kisa pencere; giris kodlariyla ortak sayac).
    const now = deps.now();
    const t = nowSec(now);
    const day = istanbulDay(now);
    const userHit = await deps.counters.hit(`OTPTHR#usr#${userId}`, otpKeys.day(day), { limit: USER_DAILY_STARTS, ttl: t + 2 * 86_400 });
    const phoneKey = otpKeys.phone(await deps.macer.mac('phone', phone));
    const windowStart = Math.floor(t / config.phoneWindowSeconds) * config.phoneWindowSeconds;
    const daily = userHit.ok ? await deps.counters.hit(phoneKey, otpKeys.day(day), { limit: config.phoneDailyLimit, ttl: t + 2 * 86_400 }) : { ok: false };
    const short = daily.ok
      ? await deps.counters.hit(phoneKey, otpKeys.window(windowStart), { limit: config.phoneWindowLimit, ttl: windowStart + config.phoneWindowSeconds + 3600 })
      : { ok: false };
    if (!userHit.ok || !daily.ok || !short.ok) {
      deps.metrics.emit({ OtpRateLimited: 1 }, { msg: 'otp_rate_limited', scope: !userHit.ok ? 'user_daily' : !daily.ok ? 'phone_daily' : 'phone_window', purpose: 'phone_change' });
      throw new PhoneChangeError('rate_limited', 'Çok fazla kod istendi. Bir süre sonra tekrar deneyin.');
    }

    const code = config.devFixedCode ?? (deps.generateCode ?? randomCode)(config.codeLength);
    const e = t + config.codeTtlSeconds;
    const h = await deps.macer.mac('code', `${userId}|${e}|${phone}|${code}`);
    if (deps.quota) {
      const q = await deps.quota.consume(userId, 'otp', now);
      if (q.nearLimit) deps.metrics.emit({ WhatsAppQuotaNearLimit: 1 }, { msg: 'whatsapp_quota_near_limit', day: q.day, count: q.count });
    }
    // Once bekleyen kayit (eski kodu gecersiz kilar), sonra gonderim: gonderim basarisizsa kayit
    // kendiliginden duser (TTL) ve kod kimsede degildir.
    await deps.pending.put({ ...phoneChangeKeys.pending(userId), entityType: 'PHONE_CHANGE_PENDING', userId, phone, h, e, attempts: 0, status: 'pending', ttl: e + 3600 });
    const result = await deps.sender.send(phone, code);
    if (result !== 'sent') {
      deps.metrics.emit({ OtpSendFailed: 1 }, { msg: 'otp_send_failed', result, purpose: 'phone_change' });
      await safeAudit(userAudit(identity, 'auth.otp_failed', { phone: auditPhone(phone), reason: result === 'unavailable' ? 'channel_unavailable' : 'send_failed', channel: 'whatsapp', purpose: 'phone_change' }));
      throw new PhoneChangeError('otp_send_failed', 'Kod gönderilemedi. Biraz sonra tekrar deneyin.');
    }
    deps.metrics.emit({ OtpSent: 1 }, { msg: 'otp_sent', purpose: 'phone_change' });
    await safeAudit(userAudit(identity, 'auth.otp_sent', { phone: auditPhone(phone), channel: 'whatsapp', expiresInSeconds: config.codeTtlSeconds, purpose: 'phone_change' }));
    // OTP_MODE=test (yalnizca gelistirme; hello_world mesajinda kod yok): kod yanitta ve logda.
    const debug = config.mode === 'test';
    if (debug) deps.log.info(JSON.stringify({ level: 'warn', msg: 'otp_debug_code', mode: 'test', purpose: 'phone_change', phone: maskPhone(phone), code }));
    return { phone: maskPhone(phone) ?? phone, codeLength: config.codeLength, expiresInSeconds: config.codeTtlSeconds, attemptsLeft: config.maxAttempts, ...(debug ? { debugOtp: code } : {}) };
  }

  async function verify(identity: AuthIdentity, body: unknown) {
    const o = asObject(body);
    const code = typeof o.code === 'string' ? o.code.trim() : '';
    if (!new RegExp(`^\\d{${config.codeLength}}$`).test(code)) throw new ValidationError(`code ${config.codeLength} haneli olmalidir`, 'code');
    const userId = identity.userId;
    const pending = await deps.pending.get(userId);
    const t = nowSec(deps.now());
    if (!pending || pending.e <= t) throw new PhoneChangeError('otp_expired', 'Kodun süresi doldu veya kod istenmedi. Yeni kod isteyin.');

    const h = await deps.macer.mac('code', `${userId}|${pending.e}|${pending.phone}|${code}`);
    if (!macEquals(h, pending.h)) {
      const attempts = await deps.pending.fail(userId, config.maxAttempts);
      if (attempts === undefined || attempts >= config.maxAttempts) {
        await deps.pending.consume(userId);
        deps.metrics.emit({ OtpLocked: 1 }, { msg: 'otp_locked', purpose: 'phone_change' });
        await safeAudit(userAudit(identity, 'auth.otp_locked', { phone: auditPhone(pending.phone), attempts: config.maxAttempts, purpose: 'phone_change' }));
        throw new PhoneChangeError('otp_locked', 'Çok fazla yanlış kod. Yeni kod isteyin.', { attemptsLeft: 0 });
      }
      await safeAudit(userAudit(identity, 'auth.otp_failed', { phone: auditPhone(pending.phone), reason: 'wrong_code', attempt: attempts, attemptsLeft: config.maxAttempts - attempts, purpose: 'phone_change' }));
      throw new PhoneChangeError('otp_invalid', 'Kod hatalı.', { attemptsLeft: config.maxAttempts - attempts });
    }
    // Tek kullanim: es zamanli iki dogrulamadan yalnizca biri uygular.
    if (!(await deps.pending.consume(userId))) throw new PhoneChangeError('otp_expired', 'Kod zaten kullanıldı. Yeni kod isteyin.');

    const phone = pending.phone;
    const from = await currentPhone(userId);
    if (from !== phone) {
      const owner = await deps.phones.get(phone);
      if (owner && owner.userId !== userId) throw new PhoneInUseError();
      if (!owner) {
        await deps.phones.move({
          userId,
          from,
          to: phone,
          actorId: userId,
          audit: { action: 'auth.phone_changed', actorId: userId, details: { from: auditPhone(from), to: auditPhone(phone), by: 'self' } },
        });
      }
      try {
        await (deps.directory.setPhone as NonNullable<UserDirectory['setPhone']>)(userId, phone);
      } catch (err) {
        if (!owner) {
          await deps.phones.release(phone, userId).catch(() => undefined);
          if (from) await deps.phones.claim(from, userId, userId).catch(() => undefined);
        }
        throw err;
      }
    }
    await syncPeople(userId, phone);
    deps.metrics.emit({ PhoneChanged: 1 }, { msg: 'phone_changed', by: 'self' });
    if (from && from !== phone) await deps.onPhoneChanged?.({ apartmentId: identity.claims?.apartmentId, userId, oldPhone: from, newPhone: phone }).catch(() => undefined);
    return { phone: maskPhone(phone) ?? phone };
  }

  /** Uye olunan sitelerdeki kisi kayitlarinin telefonu (gosterim); hata akisi bozmaz. */
  async function syncPeople(userId: string, phone: string): Promise<void> {
    try {
      for (const apartmentId of await deps.apartmentsOf(userId)) {
        const person = await deps.people.get(apartmentId, userId);
        if (!person || person.phone === phone) continue;
        const ts = deps.now().toISOString();
        await deps.people.update({ ...person, phone, updatedAt: ts, updatedBy: userId, version: person.version + 1 }, person.version);
      }
    } catch (err) {
      deps.log.error(JSON.stringify({ level: 'error', msg: 'phone_change_people_sync_failed', error: err instanceof Error ? err.name : 'unknown' }));
    }
  }

  return { status, start, verify };
}

export type PhoneChangeService = ReturnType<typeof createPhoneChangeService>;

// ---------------------------------------------------------------------------
// Depolar
// ---------------------------------------------------------------------------

export function createDynamoPendingPhoneStore(): PendingPhoneStore {
  return {
    async get(userId) {
      const { client, tableName } = getDynamo();
      try {
        const out = await client.send(new GetCommand({ TableName: tableName, Key: phoneChangeKeys.pending(userId), ConsistentRead: true }));
        const item = out.Item as PendingPhoneChange | undefined;
        return item?.status === 'pending' ? item : undefined;
      } catch (err) {
        throw toDataAccessError(err);
      }
    },
    async put(item) {
      const { client, tableName } = getDynamo();
      try {
        await client.send(new PutCommand({ TableName: tableName, Item: item }));
      } catch (err) {
        throw toDataAccessError(err);
      }
    },
    async fail(userId, max) {
      const { client, tableName } = getDynamo();
      try {
        const out = await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: phoneChangeKeys.pending(userId),
            UpdateExpression: 'ADD attempts :one',
            ConditionExpression: 'attribute_exists(PK) AND #status = :pending AND attempts < :max',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: { ':one': 1, ':max': max, ':pending': 'pending' },
            ReturnValues: 'UPDATED_NEW',
          }),
        );
        return out.Attributes?.attempts as number | undefined;
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) return undefined;
        throw toDataAccessError(err);
      }
    },
    async consume(userId) {
      const { client, tableName } = getDynamo();
      try {
        // Silme yazimi yok: kayit `consumed` olur, kalan TTL ile duser.
        await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: phoneChangeKeys.pending(userId),
            UpdateExpression: 'SET #status = :consumed',
            ConditionExpression: 'attribute_exists(PK) AND #status = :pending',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: { ':consumed': 'consumed', ':pending': 'pending' },
          }),
        );
        return true;
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) return false;
        throw toDataAccessError(err);
      }
    },
  };
}

export function createMemoryPendingPhoneStore(): PendingPhoneStore & { items: Map<string, PendingPhoneChange> } {
  const items = new Map<string, PendingPhoneChange>();
  return {
    items,
    async get(userId) {
      const hit = items.get(userId);
      return hit?.status === 'pending' ? { ...hit } : undefined;
    },
    async put(item) {
      items.set(item.userId, { ...item });
    },
    async fail(userId, max) {
      const hit = items.get(userId);
      if (!hit || hit.status !== 'pending' || hit.attempts >= max) return undefined;
      hit.attempts += 1;
      return hit.attempts;
    },
    async consume(userId) {
      const hit = items.get(userId);
      if (!hit || hit.status !== 'pending') return false;
      hit.status = 'consumed';
      return true;
    },
  };
}

/**
 * Uretim icin TEMBEL kurulum: bagimliliklar (OTP_MAC_KEY_ID ile KMS macer, OTP yapilandirmasi,
 * WhatsApp gonderici) `createApp()` acilisinda DEGIL, ilk `/api/me/phone*` isteginde kurulur.
 * Yapilandirma eksik / hataliysa (ornegin Lambda'da OTP_MAC_KEY_ID yok) uygulama acilir, yalnizca bu
 * uclar `503 phone_change_unavailable` doner. Basarili kurulum onbellege alinir.
 */
export function createLazyPhoneChangeService(
  env: NodeJS.ProcessEnv = process.env,
  factory: (env: NodeJS.ProcessEnv) => PhoneChangeService = createPhoneChangeServiceFromEnv,
  log: Pick<Console, 'error'> = console,
): PhoneChangeService {
  let service: PhoneChangeService | undefined;
  const get = (): PhoneChangeService => {
    if (service) return service;
    try {
      service = factory(env);
      return service;
    } catch (err) {
      log.error(JSON.stringify({ level: 'error', msg: 'phone_change_setup_failed', error: err instanceof Error ? err.message : 'unknown' }));
      throw new PhoneChangeError('phone_change_unavailable', 'Numara değişikliği şu anda kullanılamıyor');
    }
  };
  return {
    status: async (identity) => get().status(identity),
    start: async (identity, body) => get().start(identity, body),
    verify: async (identity, body) => get().verify(identity, body),
  };
}

/** Uretim bagimliliklari (ortamdan). WhatsApp kapaliysa gonderici `enabled: false` (uclar 503). */
export function createPhoneChangeServiceFromEnv(env: NodeJS.ProcessEnv = process.env, extra: Pick<PhoneChangeDeps, 'onPhoneChanged'> = {}): PhoneChangeService {
  const whatsapp = loadWhatsAppConfig(env);
  return createPhoneChangeService({
    config: loadOtpConfig(env),
    macer: loadOtpMacer(env),
    counters: createDynamoOtpStore(),
    pending: createDynamoPendingPhoneStore(),
    sender: createOtpSenderFromEnv(env),
    quota: whatsapp.provider === 'disabled' ? null : createDynamoWhatsAppQuota(),
    directory: createDirectoryFromEnv(env),
    phones: createDynamoPhoneIdentityStore(),
    people: personRepository,
    apartmentsOf: async (userId) => [...new Set((await queryGrantItems(userId)).map((i) => i.apartmentId).filter((a): a is string => typeof a === 'string'))],
    audit: appendAudit,
    metrics: createEmfEmitterFromEnv(env),
    now: () => new Date(),
    log: console,
    ...extra,
  });
}
