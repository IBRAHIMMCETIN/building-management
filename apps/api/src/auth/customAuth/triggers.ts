import { randomInt } from 'node:crypto';
import { AdminListGroupsForUserCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { type MetricsEmitter, createEmfEmitterFromEnv } from '../../observability/metrics.js';
import { appendAudit, type AuditDraft } from '../../modules/audit/log.js';
import { coreRepository } from '../../modules/core/repository.js';
import { createSiteFeatureReader } from '../../modules/features/guard.js';
import { maskPhone, normalizeTrMobile } from '../../modules/whatsapp/phone.js';
import { type WhatsAppQuota, createDynamoWhatsAppQuota } from '../../modules/whatsapp/quota.js';
import { loadWhatsAppConfig } from '../../modules/whatsapp/provider.js';
import { queryGrantItems } from '../preTokenGeneration.js';
import { type OtpConfig, loadOtpConfig } from './config.js';
import { type EligibilityDeps, checkPhoneLoginEligibility } from './eligibility.js';
import { type OtpMacer, loadOtpMacer, macEquals } from './mac.js';
import { type OtpSender, createOtpSenderFromEnv } from './sender.js';
import { type OtpStore, createDynamoOtpStore, otpKeys } from './store.js';
import { redeemTicket } from './ticket.js';

/**
 * Adim 5a - Cognito ozel dogrulama tetikleyicileri (Define / Create / Verify Auth Challenge).
 *
 * Istemci `CUSTOM_WITHOUT_SRP` akisiyla (USERNAME = E.164 telefon; havuzda `phone_number` takma adi)
 * iki ozel challenge'dan gecer:
 *
 *   1. `TICKET`: `POST /api/public/auth/phone/start`'in dondurdugu imzali, numaraya bagli, tek
 *      kullanimlik bilet. Bilet olmadan kod uretilmez (IP basina sinir bu adimda: tetikleyiciler
 *      istemci IP'sini gormez).
 *   2. `OTP`: Create uygunlugu (eligibility.ts) ve numara basina sinirlari kontrol eder, 6 haneli
 *      kodu uretip WhatsApp giris kodu sablonuyla gonderir. Kodun yalnizca HMAC ozeti saklanir
 *      (`privateChallengeParameters` ve sonraki denemeler icin `challengeMetadata`). En fazla
 *      `maxAttempts` yanlis denemeden sonra oturum duser (denetim kaydi `auth.otp_locked`).
 *
 * Istemciye donen `publicChallengeParameters`:
 *   { step: 'ticket' }
 *   { step: 'otp', delivery: 'whatsapp', codeLength, expiresInSeconds, attemptsLeft, debugOtp? }
 *     `debugOtp` YALNIZCA OTP_MODE=test (Meta test hesabi, hello_world; prod'da Terraform engeller).
 *   { step: 'otp', delivery: 'unavailable' | 'rate_limited' | 'error' }  -> kod GONDERILMEDI; istemci
 *     cevap vermez, tek tip mesaj gosterir ("telefonla giris yapilamiyor, e-posta ile giris yapin" /
 *     "cok fazla deneme" / "kod gonderilemedi"). Kullanici bulunamadi ile uygun degil AYRILMAZ.
 *
 * Kullanici bulunamazsa (istemci `PreventUserExistenceErrors` acik) akis ayni bicimde ilerler ve
 * `unavailable` ile biter. Kod, numara ve IP loglara yazilmaz (yalnizca maskeli numara denetimde);
 * tek istisna OTP_MODE=test: kod `msg=otp_debug_code` ile (maskeli numarayla) loglanir.
 * Ayni numaraya iki kod arasinda en az `resendCooldownSeconds` (60 sn) beklenir.
 */

// ---------------------------------------------------------------------------
// Cognito olay tipleri (yalnizca kullanilan alanlar)
// ---------------------------------------------------------------------------

export type ChallengeResult = { challengeName: string; challengeResult: boolean; challengeMetadata?: string };

type BaseEvent = {
  version?: string;
  triggerSource?: string;
  userPoolId?: string;
  userName: string;
  request: {
    userAttributes: Record<string, string | undefined>;
    userNotFound?: boolean;
    clientMetadata?: Record<string, string>;
  };
};

export type DefineAuthChallengeEvent = BaseEvent & {
  request: BaseEvent['request'] & { session: ChallengeResult[] };
  response: { challengeName?: string; issueTokens?: boolean; failAuthentication?: boolean };
};

export type CreateAuthChallengeEvent = BaseEvent & {
  request: BaseEvent['request'] & { challengeName: string; session: ChallengeResult[] };
  response: {
    publicChallengeParameters?: Record<string, string>;
    privateChallengeParameters?: Record<string, string>;
    challengeMetadata?: string;
  };
};

export type VerifyAuthChallengeEvent = BaseEvent & {
  request: BaseEvent['request'] & { privateChallengeParameters: Record<string, string>; challengeAnswer: string };
  response: { answerCorrect?: boolean };
};

export const CUSTOM_CHALLENGE = 'CUSTOM_CHALLENGE';
export const META_TICKET = 'TICKET';
export const META_OTP_NONE = 'OTP_NONE';
const OTP_META = /^OTP:(\d{9,11}):([0-9a-f]{64})$/;

export type OtpDelivery = 'whatsapp' | 'unavailable' | 'rate_limited' | 'error';

// ---------------------------------------------------------------------------
// Bagimliliklar
// ---------------------------------------------------------------------------

export type CustomAuthDeps = {
  config: OtpConfig;
  macer: OtpMacer;
  store: OtpStore;
  sender: OtpSender;
  /** null: WhatsApp kapali (kota yok). */
  quota: WhatsAppQuota | null;
  /** Havuz kimligi verilerek uygunluk bagimliliklari (Cognito grup okumasi havuza baglidir). */
  eligibility: (userPoolId: string | undefined) => EligibilityDeps;
  audit: (draft: AuditDraft) => Promise<unknown>;
  metrics: MetricsEmitter;
  now: () => Date;
  log: Pick<Console, 'info' | 'error'>;
  /** Test: kod uretimi. */
  generateCode?: (length: number) => string;
};

const nowSec = (d: Date) => Math.floor(d.getTime() / 1000);
const istanbulDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(d);

export const randomCode = (length: number) => String(randomInt(0, 10 ** length)).padStart(length, '0');

const isOtpMeta = (m: string | undefined) => typeof m === 'string' && (m === META_OTP_NONE || m.startsWith('OTP:'));

/** Telefonla giris denetim eylemleri (platform zinciri; kod ve ham numara yazilmaz). */
export const OTP_AUDIT_ACTIONS = ['auth.otp_sent', 'auth.otp_failed', 'auth.otp_locked'] as const;
export type OtpAuditAction = (typeof OTP_AUDIT_ACTIONS)[number];

/**
 * Denetim kaydi giris akisini ASLA bozmaz: yazilamazsa loglanir (Lambda hata loglari) ve akis
 * devam eder. Kayit kullanicinin kendi islemidir: aktor = hedef = sub; numara maskeli.
 */
async function otpAudit(
  deps: Pick<CustomAuthDeps, 'audit' | 'log'>,
  action: OtpAuditAction,
  sub: string | undefined,
  phone: string | undefined,
  details: Record<string, unknown>,
): Promise<void> {
  if (!sub) return;
  try {
    await deps.audit({ action, target: { type: 'user', id: sub }, actorId: sub, details: { phone: maskPhone(phone), ...details } });
  } catch (err) {
    deps.log.error(JSON.stringify({ level: 'error', msg: 'otp_audit_failed', action, error: err instanceof Error ? err.name : 'unknown' }));
  }
}

// ---------------------------------------------------------------------------
// Define
// ---------------------------------------------------------------------------

export function createDefineAuthChallengeHandler(deps: Pick<CustomAuthDeps, 'config' | 'audit' | 'metrics' | 'log'>) {
  return async (event: DefineAuthChallengeEvent): Promise<DefineAuthChallengeEvent> => {
    const session = event.request.session ?? [];
    const challenge = () => {
      event.response = { challengeName: CUSTOM_CHALLENGE, issueTokens: false, failAuthentication: false };
      return event;
    };
    const fail = () => {
      event.response = { issueTokens: false, failAuthentication: true };
      return event;
    };

    // Sinirsiz tur yok: bilet + en fazla maxAttempts kod denemesi.
    if (session.length > deps.config.maxAttempts + 1) return fail();
    if (session.length === 0) return challenge();
    // Yalnizca ozel challenge zinciri (SRP / sifre adimlariyla karisik oturum kabul edilmez).
    if (session.some((s) => s.challengeName !== CUSTOM_CHALLENGE)) return fail();

    const last = session[session.length - 1] as ChallengeResult;
    const meta = last.challengeMetadata ?? '';
    if (meta === META_TICKET) return last.challengeResult ? challenge() : fail();
    if (meta === META_OTP_NONE) return fail();
    if (!OTP_META.test(meta)) return fail();

    if (last.challengeResult) {
      if (event.request.userNotFound) return fail();
      event.response = { issueTokens: true, failAuthentication: false };
      deps.metrics.emit({ OtpLoginSucceeded: 1 }, { msg: 'otp_login_succeeded' });
      return event;
    }

    const failures = session.filter((s) => isOtpMeta(s.challengeMetadata) && !s.challengeResult).length;
    // Kayitsiz numarada (userNotFound) kod hic gonderilmez; buraya yalnizca gercek kullanici gelir.
    const sub = event.request.userNotFound ? undefined : event.request.userAttributes.sub;
    const phone = event.request.userAttributes.phone_number;
    if (failures < deps.config.maxAttempts) {
      await otpAudit(deps, 'auth.otp_failed', sub, phone, { reason: 'wrong_code', attempt: failures, attemptsLeft: deps.config.maxAttempts - failures });
      return challenge();
    }

    deps.metrics.emit({ OtpLocked: 1 }, { msg: 'otp_locked' });
    await otpAudit(deps, 'auth.otp_locked', sub, phone, { attempts: failures });
    return fail();
  };
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

export function createCreateAuthChallengeHandler(deps: CustomAuthDeps) {
  const none = (event: CreateAuthChallengeEvent, delivery: Exclude<OtpDelivery, 'whatsapp'>): CreateAuthChallengeEvent => {
    event.response = {
      publicChallengeParameters: { step: 'otp', delivery },
      privateChallengeParameters: { step: 'none' },
      challengeMetadata: META_OTP_NONE,
    };
    return event;
  };

  return async (event: CreateAuthChallengeEvent): Promise<CreateAuthChallengeEvent> => {
    const session = event.request.session ?? [];
    const { config } = deps;

    if (session.length === 0) {
      event.response = { publicChallengeParameters: { step: 'ticket' }, privateChallengeParameters: { step: 'ticket' }, challengeMetadata: META_TICKET };
      return event;
    }

    const last = session[session.length - 1] as ChallengeResult;
    const reuse = OTP_META.exec(last.challengeMetadata ?? '');
    if (reuse) {
      // Yanlis kod sonrasi yeni deneme: ayni kod gecerli (yeni mesaj gonderilmez).
      const [, e, h] = reuse as unknown as [string, string, string];
      const failures = session.filter((s) => isOtpMeta(s.challengeMetadata) && !s.challengeResult).length;
      const expiresIn = Math.max(0, Number(e) - nowSec(deps.now()));
      event.response = {
        publicChallengeParameters: {
          step: 'otp',
          delivery: 'whatsapp',
          codeLength: String(config.codeLength),
          expiresInSeconds: String(expiresIn),
          attemptsLeft: String(Math.max(0, config.maxAttempts - failures)),
        },
        privateChallengeParameters: { step: 'otp', h, e },
        challengeMetadata: `OTP:${e}:${h}`,
      };
      return event;
    }
    if (last.challengeMetadata !== META_TICKET || !last.challengeResult) return none(event, 'unavailable');

    // --- Kod uretimi: uygunluk -> numara sinirlari -> kod -> kota -> gonderim ---
    const attrs = event.request.userAttributes;
    const user = event.request.userNotFound ? undefined : { userName: event.userName, attributes: attrs };
    const eligibility = await checkPhoneLoginEligibility(user, deps.eligibility(event.userPoolId));
    if (!eligibility.eligible) {
      deps.metrics.emit({ OtpIneligible: 1 }, { msg: 'otp_ineligible', reason: eligibility.reason });
      return none(event, 'unavailable');
    }
    const phone = normalizeTrMobile(attrs.phone_number);
    const sub = attrs.sub as string;
    if (!phone) {
      deps.metrics.emit({ OtpIneligible: 1 }, { msg: 'otp_ineligible', reason: 'invalid_phone' });
      return none(event, 'unavailable');
    }

    const now = deps.now();
    const t = nowSec(now);
    const phoneKey = otpKeys.phone(await deps.macer.mac('phone', phone));
    if (config.resendCooldownSeconds > 0) {
      const free = await deps.store.cooldown(phoneKey, otpKeys.cooldown(), { now: t, seconds: config.resendCooldownSeconds, ttl: t + config.resendCooldownSeconds + 3600 });
      if (!free) {
        deps.metrics.emit({ OtpRateLimited: 1 }, { msg: 'otp_rate_limited', scope: 'phone_cooldown' });
        return none(event, 'rate_limited');
      }
    }
    const windowStart = Math.floor(t / config.phoneWindowSeconds) * config.phoneWindowSeconds;
    const daily = await deps.store.hit(phoneKey, otpKeys.day(istanbulDay(now)), { limit: config.phoneDailyLimit, ttl: t + 2 * 86_400 });
    const short = daily.ok
      ? await deps.store.hit(phoneKey, otpKeys.window(windowStart), { limit: config.phoneWindowLimit, ttl: windowStart + config.phoneWindowSeconds + 3600 })
      : { ok: false };
    if (!daily.ok || !short.ok) {
      deps.metrics.emit({ OtpRateLimited: 1 }, { msg: 'otp_rate_limited', scope: daily.ok ? 'phone_window' : 'phone_daily' });
      return none(event, 'rate_limited');
    }

    const code = config.devFixedCode ?? (deps.generateCode ?? randomCode)(config.codeLength);
    const e = String(t + config.codeTtlSeconds);
    const h = await deps.macer.mac('code', `${sub}|${e}|${code}`);

    if (deps.quota) {
      // Giris kodu kotaya takilmaz; yalnizca sayilir (ayrilan pay biterse alarm).
      const q = await deps.quota.consume(sub, 'otp', now);
      if (q.nearLimit) deps.metrics.emit({ WhatsAppQuotaNearLimit: 1 }, { msg: 'whatsapp_quota_near_limit', day: q.day, count: q.count });
    }

    const result = await deps.sender.send(phone, code);
    if (result !== 'sent') {
      deps.metrics.emit({ OtpSendFailed: 1 }, { msg: 'otp_send_failed', result });
      await otpAudit(deps, 'auth.otp_failed', sub, phone, { reason: result === 'unavailable' ? 'channel_unavailable' : 'send_failed', channel: 'whatsapp' });
      return none(event, result === 'unavailable' ? 'unavailable' : 'error');
    }
    deps.metrics.emit({ OtpSent: 1 }, { msg: 'otp_sent' });
    await otpAudit(deps, 'auth.otp_sent', sub, phone, { channel: 'whatsapp', expiresInSeconds: config.codeTtlSeconds });
    const debug = config.mode === 'test';
    if (debug) deps.log.info(JSON.stringify({ level: 'warn', msg: 'otp_debug_code', mode: 'test', phone: maskPhone(phone), code }));

    event.response = {
      publicChallengeParameters: {
        step: 'otp',
        delivery: 'whatsapp',
        codeLength: String(config.codeLength),
        expiresInSeconds: String(config.codeTtlSeconds),
        attemptsLeft: String(config.maxAttempts),
        ...(debug ? { debugOtp: code } : {}),
      },
      privateChallengeParameters: { step: 'otp', h, e },
      challengeMetadata: `OTP:${e}:${h}`,
    };
    return event;
  };
}

// ---------------------------------------------------------------------------
// Verify
// ---------------------------------------------------------------------------

export function createVerifyAuthChallengeHandler(deps: Pick<CustomAuthDeps, 'config' | 'macer' | 'store' | 'now'>) {
  return async (event: VerifyAuthChallengeEvent): Promise<VerifyAuthChallengeEvent> => {
    const priv = event.request.privateChallengeParameters ?? {};
    const answer = event.request.challengeAnswer;
    const attrs = event.request.userAttributes ?? {};
    let correct = false;

    if (priv.step === 'ticket') {
      // Bulunamayan kullanicida bilet girilen numaraya (USERNAME) baglanir: akis ayni bicimde surer.
      const phone = event.request.userNotFound ? normalizeTrMobile(event.userName) : normalizeTrMobile(attrs.phone_number);
      correct = (await redeemTicket({ ticket: answer, phone, macer: deps.macer, store: deps.store, now: deps.now() })) === 'ok';
    } else if (priv.step === 'otp' && !event.request.userNotFound && attrs.sub) {
      const pattern = new RegExp(`^\\d{${deps.config.codeLength}}$`);
      const e = Number(priv.e);
      if (typeof answer === 'string' && pattern.test(answer) && Number.isFinite(e) && nowSec(deps.now()) < e) {
        correct = macEquals(priv.h, await deps.macer.mac('code', `${attrs.sub}|${priv.e}|${answer}`));
      }
    }

    event.response = { answerCorrect: correct };
    return event;
  };
}

// ---------------------------------------------------------------------------
// Ortamdan kurulum (Lambda giris noktasi: src/lambda-auth-challenge.ts)
// ---------------------------------------------------------------------------

let cognito: CognitoIdentityProviderClient | undefined;

export async function cognitoIsPlatformAdmin(
  userPoolId: string | undefined,
  userName: string,
  client: Pick<CognitoIdentityProviderClient, 'send'> = (cognito ??= new CognitoIdentityProviderClient({})),
): Promise<boolean> {
  const poolId = userPoolId ?? process.env.COGNITO_USER_POOL_ID;
  // Havuz bilinmiyorsa kapali-hata: platform yoneticisi olmadigi kanitlanamaz -> uygun degil sayilir.
  if (!poolId) return true;
  const out = await client.send(new AdminListGroupsForUserCommand({ UserPoolId: poolId, Username: userName, Limit: 10 }));
  return (out.Groups ?? []).some((g) => g.GroupName === 'platform_admin');
}

export function createCustomAuthDepsFromEnv(env: NodeJS.ProcessEnv = process.env, overrides: Partial<CustomAuthDeps> = {}): CustomAuthDeps {
  const now = overrides.now ?? (() => new Date());
  const features = createSiteFeatureReader({ getSite: (id) => coreRepository.getSite(id) });
  const whatsappEnabled = loadWhatsAppConfig(env).provider !== 'disabled';
  return {
    config: overrides.config ?? loadOtpConfig(env),
    macer: overrides.macer ?? loadOtpMacer(env),
    store: overrides.store ?? createDynamoOtpStore(),
    sender: overrides.sender ?? createOtpSenderFromEnv(env),
    quota: overrides.quota !== undefined ? overrides.quota : whatsappEnabled ? createDynamoWhatsAppQuota() : null,
    eligibility:
      overrides.eligibility ??
      ((userPoolId) => ({
        loadGrantItems: (userId) => queryGrantItems(userId),
        isPlatformAdmin: (userName) => cognitoIsPlatformAdmin(userPoolId, userName),
        features,
        now,
      })),
    audit: overrides.audit ?? appendAudit,
    metrics: overrides.metrics ?? createEmfEmitterFromEnv(env),
    now,
    log: overrides.log ?? console,
  };
}
