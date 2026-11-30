import { GenerateMacCommand, KMSClient } from '@aws-sdk/client-kms';
import { mockClient } from 'aws-sdk-client-mock';
import { describe, expect, it, vi } from 'vitest';
import { OTP_DEFAULTS, type OtpConfig, loadOtpConfig, loadOtpTemplate } from '../src/auth/customAuth/config.js';
import { PHONE_LOGIN_ROLES, checkPhoneLoginEligibility, type EligibilityDeps } from '../src/auth/customAuth/eligibility.js';
import { createKmsOtpMacer, createLocalOtpMacer, loadOtpMacer, macEquals } from '../src/auth/customAuth/mac.js';
import { createOtpSender, otpMessageBuilder } from '../src/auth/customAuth/sender.js';
import { createMemoryOtpStore, otpKeys } from '../src/auth/customAuth/store.js';
import { inspectTicket, issueTicket, redeemTicket } from '../src/auth/customAuth/ticket.js';
import {
  CUSTOM_CHALLENGE,
  type ChallengeResult,
  type CreateAuthChallengeEvent,
  type CustomAuthDeps,
  type DefineAuthChallengeEvent,
  META_OTP_NONE,
  META_TICKET,
  type VerifyAuthChallengeEvent,
  cognitoIsPlatformAdmin,
  createCreateAuthChallengeHandler,
  createDefineAuthChallengeHandler,
  createVerifyAuthChallengeHandler,
  randomCode,
} from '../src/auth/customAuth/triggers.js';
import type { GrantItem } from '../src/auth/preTokenGeneration.js';
import { staticSiteFeatureReader } from '../src/modules/features/guard.js';
import { publicPhoneAuthRoutes } from '../src/modules/auth-otp/routes.js';
import { PermanentWhatsAppError, createMetaWhatsAppProvider, createMockWhatsAppProvider, templateComponents } from '../src/modules/whatsapp/provider.js';
import { createMemoryWhatsAppQuota } from '../src/modules/whatsapp/quota.js';
import { WHATSAPP_TEST_TEMPLATE, authCodeMessage, staticTemplateMessage } from '../src/modules/whatsapp/templates.js';

const NOW = new Date('2026-11-29T09:00:00.000Z');
const PHONE = '+905321234567';
const SUB = 'b1f6c3a0-1111-4222-8333-444455556666';
const APT = 'apt-1';
const quiet = { info: () => {}, error: () => {} };

const residentItem = (over: Partial<GrantItem> = {}): GrantItem => ({ entityType: 'UNIT_MEMBERSHIP', apartmentId: APT, status: 'active', startDate: '2026-01-01', ...over });
const roleItem = (role: string, over: Partial<GrantItem> = {}): GrantItem => ({ entityType: 'APARTMENT_ROLE', apartmentId: APT, role, status: 'active', ...over });

type UserAttrs = Record<string, string | undefined>;
const userAttrs = (over: UserAttrs = {}): UserAttrs => ({ sub: SUB, phone_number: PHONE, phone_number_verified: 'true', ...over });

type World = {
  deps: CustomAuthDeps;
  store: ReturnType<typeof createMemoryOtpStore>;
  sent: { to: string; code: string }[];
  audits: unknown[];
  metrics: { emit: ReturnType<typeof vi.fn> };
  clock: { now: Date };
  quota: ReturnType<typeof createMemoryWhatsAppQuota>;
};

function world(
  opts: {
    grants?: GrantItem[];
    platformAdmin?: boolean;
    phoneOtp?: boolean;
    config?: Partial<OtpConfig>;
    sendResult?: 'sent' | 'unavailable' | 'error';
    code?: string;
  } = {},
): World {
  const store = createMemoryOtpStore();
  const sent: { to: string; code: string }[] = [];
  const audits: unknown[] = [];
  const metrics = { emit: vi.fn() };
  const clock = { now: NOW };
  const quota = createMemoryWhatsAppQuota({ dailyLimit: 250, otpReserve: 50 });
  const eligibility = (): EligibilityDeps => ({
    loadGrantItems: async () => opts.grants ?? [residentItem()],
    isPlatformAdmin: async () => opts.platformAdmin ?? false,
    features: staticSiteFeatureReader({ 'auth.phoneOtp': opts.phoneOtp ?? true }),
    now: () => clock.now,
  });
  const deps: CustomAuthDeps = {
    // 60 sn bekleme ayri testlerde; diger senaryolar ayni saniyede birden cok kod ister.
    config: { ...OTP_DEFAULTS, resendCooldownSeconds: 0, ...opts.config },
    macer: createLocalOtpMacer('test-key'),
    store,
    sender: {
      enabled: true,
      async send(to, code) {
        if (opts.sendResult && opts.sendResult !== 'sent') return opts.sendResult;
        sent.push({ to, code });
        return 'sent';
      },
    },
    quota,
    eligibility,
    audit: async (d) => {
      audits.push(d);
    },
    metrics,
    now: () => clock.now,
    log: quiet,
    generateCode: () => opts.code ?? '482913',
  };
  return { deps, store, sent, audits, metrics, clock, quota };
}

const base = (userNotFound = false, attrs: UserAttrs = userAttrs()) => ({
  userPoolId: 'eu-central-1_TEST',
  userName: userNotFound ? PHONE : 'u-uuid-1',
  request: { userAttributes: userNotFound ? {} : attrs, ...(userNotFound ? { userNotFound: true } : {}) },
});

const defineEvent = (session: ChallengeResult[], userNotFound = false, attrs: UserAttrs = userAttrs()): DefineAuthChallengeEvent =>
  ({ ...base(userNotFound, attrs), request: { ...base(userNotFound, attrs).request, session }, response: {} }) as DefineAuthChallengeEvent;

const createEvent = (session: ChallengeResult[], userNotFound = false, attrs: UserAttrs = userAttrs()): CreateAuthChallengeEvent =>
  ({ ...base(userNotFound, attrs), request: { ...base(userNotFound, attrs).request, challengeName: CUSTOM_CHALLENGE, session }, response: {} }) as CreateAuthChallengeEvent;

const verifyEvent = (priv: Record<string, string>, answer: string, userNotFound = false, attrs: UserAttrs = userAttrs()): VerifyAuthChallengeEvent =>
  ({ ...base(userNotFound, attrs), request: { ...base(userNotFound, attrs).request, privateChallengeParameters: priv, challengeAnswer: answer }, response: {} }) as VerifyAuthChallengeEvent;

/** Cognito'nun yaptigi gibi: Define -> Create -> (istemci cevabi) Verify, oturuma sonucu ekle. */
async function flow(w: World, answers: ((pub: Record<string, string>) => string | null)[], opts: { userNotFound?: boolean; attrs?: Record<string, string | undefined> } = {}) {
  const define = createDefineAuthChallengeHandler(w.deps);
  const create = createCreateAuthChallengeHandler(w.deps);
  const verify = createVerifyAuthChallengeHandler(w.deps);
  const attrs = opts.attrs ?? userAttrs();
  const session: ChallengeResult[] = [];
  const publics: Record<string, string>[] = [];
  for (const answer of answers) {
    const d = await define(defineEvent([...session], opts.userNotFound, attrs));
    if (d.response.issueTokens || d.response.failAuthentication) return { define: d.response, session, publics };
    const c = await create(createEvent([...session], opts.userNotFound, attrs));
    const pub = c.response.publicChallengeParameters ?? {};
    publics.push(pub);
    const value = answer(pub);
    if (value === null) return { define: d.response, session, publics };
    const v = await verify(verifyEvent(c.response.privateChallengeParameters ?? {}, value, opts.userNotFound, attrs));
    session.push({ challengeName: CUSTOM_CHALLENGE, challengeResult: v.response.answerCorrect === true, challengeMetadata: c.response.challengeMetadata });
  }
  const d = await define(defineEvent([...session], opts.userNotFound, attrs));
  return { define: d.response, session, publics };
}

const ticketFor = async (w: World, phone = PHONE) => (await issueTicket({ phone, macer: w.deps.macer, ttlSeconds: 300, now: w.clock.now })).ticket;

// ---------------------------------------------------------------------------
// Yapilandirma, MAC, bilet
// ---------------------------------------------------------------------------

describe('Adim 5a: yapilandirma', () => {
  it('varsayilanlar: 6 hane, 5 dk, 3 deneme, 15 dk da 3, gunde 10, IP saatte 20', () => {
    expect(loadOtpConfig({})).toMatchObject({
      codeLength: 6,
      codeTtlSeconds: 300,
      maxAttempts: 3,
      phoneWindowSeconds: 900,
      phoneWindowLimit: 3,
      phoneDailyLimit: 10,
      ipHourlyLimit: 20,
      ticketTtlSeconds: 300,
    });
  });

  it('ortamdan okunur; aralik disi deger reddedilir', () => {
    expect(loadOtpConfig({ OTP_CODE_LENGTH: '8', OTP_PHONE_DAILY_LIMIT: '5' })).toMatchObject({ codeLength: 8, phoneDailyLimit: 5 });
    expect(() => loadOtpConfig({ OTP_CODE_LENGTH: '3' })).toThrow();
    expect(() => loadOtpConfig({ OTP_CODE_TTL_SECONDS: 'abc' })).toThrow();
  });

  it('sabit gelistirme kodu yalnizca mock saglayiciyla ve dogru uzunlukta', () => {
    expect(loadOtpConfig({ OTP_DEV_FIXED_CODE: '111111', WHATSAPP_PROVIDER: 'mock' }).devFixedCode).toBe('111111');
    expect(() => loadOtpConfig({ OTP_DEV_FIXED_CODE: '111111', WHATSAPP_PROVIDER: 'meta' })).toThrow();
    expect(() => loadOtpConfig({ OTP_DEV_FIXED_CODE: '111111' })).toThrow();
    expect(() => loadOtpConfig({ OTP_DEV_FIXED_CODE: '1111', WHATSAPP_PROVIDER: 'mock' })).toThrow();
  });

  it('OTP_MODE: varsayilan production; test yalnizca WhatsApp saglayicisi aciksa; bilinmeyen deger hata', () => {
    expect(loadOtpConfig({})).toMatchObject({ mode: 'production', resendCooldownSeconds: 60 });
    expect(loadOtpConfig({ OTP_MODE: 'test', WHATSAPP_PROVIDER: 'meta' }).mode).toBe('test');
    expect(loadOtpConfig({ OTP_MODE: 'test', WHATSAPP_PROVIDER: 'mock' }).mode).toBe('test');
    expect(() => loadOtpConfig({ OTP_MODE: 'test' })).toThrow(/OTP_MODE=test/);
    expect(() => loadOtpConfig({ OTP_MODE: 'debug', WHATSAPP_PROVIDER: 'meta' })).toThrow(/Gecersiz OTP_MODE/);
    expect(loadOtpConfig({ OTP_RESEND_COOLDOWN_SECONDS: '0' }).resendCooldownSeconds).toBe(0);
    expect(() => loadOtpConfig({ OTP_RESEND_COOLDOWN_SECONDS: '901' })).toThrow();
  });

  it('giris kodu sablonu: varsayilan yonesist_giris_kodu / tr; ortamdan degisir; gecersiz ad / dil hata', () => {
    expect(loadOtpTemplate({})).toEqual({ name: 'yonesist_giris_kodu', language: 'tr' });
    expect(loadOtpTemplate({ WHATSAPP_OTP_TEMPLATE_NAME: 'yonesist_otp', WHATSAPP_OTP_TEMPLATE_LANG: 'en_US' })).toEqual({ name: 'yonesist_otp', language: 'en_US' });
    expect(() => loadOtpTemplate({ WHATSAPP_OTP_TEMPLATE_NAME: 'Yonesist-OTP' })).toThrow();
    expect(() => loadOtpTemplate({ WHATSAPP_OTP_TEMPLATE_LANG: 'turkish' })).toThrow();
  });

  it('rastgele kod istenen uzunlukta, bastaki sifirlar korunur', () => {
    for (let i = 0; i < 50; i++) expect(randomCode(6)).toMatch(/^\d{6}$/);
  });
});

describe('Adim 5a: HMAC', () => {
  it('yerel macer amaca gore ayrisir ve deterministiktir', async () => {
    const m = createLocalOtpMacer('k');
    expect(await m.mac('phone', PHONE)).toBe(await m.mac('phone', PHONE));
    expect(await m.mac('phone', PHONE)).not.toBe(await m.mac('ip', PHONE));
    expect(await m.mac('code', 'x')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('KMS: GenerateMac HMAC_SHA_256, amac onekli mesaj', async () => {
    const kms = mockClient(KMSClient);
    kms.on(GenerateMacCommand).resolves({ Mac: new Uint8Array(32).fill(7) });
    const m = createKmsOtpMacer({ keyId: 'arn:aws:kms:eu-central-1:123456789012:key/abc', client: kms as unknown as KMSClient });
    expect(await m.mac('ticket', 'body')).toBe('07'.repeat(32));
    const input = kms.commandCalls(GenerateMacCommand)[0]?.args[0].input;
    expect(input?.MacAlgorithm).toBe('HMAC_SHA_256');
    expect(Buffer.from(input?.Message as Uint8Array).toString()).toBe('otp:v1|ticket|body');
  });

  it('prod ortaminda KMS anahtari zorunlu', () => {
    expect(() => loadOtpMacer({ NODE_ENV: 'production' })).toThrow();
    expect(loadOtpMacer({}).kind).toBe('local');
  });

  it('macEquals sabit zamanli karsilastirir, eksik / farkli uzunluk false', () => {
    expect(macEquals('ab', 'ab')).toBe(true);
    expect(macEquals('ab', 'ac')).toBe(false);
    expect(macEquals('ab', 'abc')).toBe(false);
    expect(macEquals(undefined, 'ab')).toBe(false);
  });
});

describe('Adim 5a: baslatma bileti', () => {
  const macer = createLocalOtpMacer('t');

  it('numaraya bagli, sureli, tek kullanimlik', async () => {
    const store = createMemoryOtpStore();
    const { ticket, expiresAt } = await issueTicket({ phone: PHONE, macer, ttlSeconds: 300, now: NOW });
    expect(expiresAt).toBe('2026-11-29T09:05:00.000Z');
    expect(ticket).not.toContain(PHONE);
    expect(ticket).not.toContain('5321234567');
    expect(await redeemTicket({ ticket, phone: PHONE, macer, store, now: NOW })).toBe('ok');
    expect(await redeemTicket({ ticket, phone: PHONE, macer, store, now: NOW })).toBe('used');
  });

  it('baska numara, degistirilmis imza, bozuk bicim -> invalid; sure dolmus -> expired', async () => {
    const { ticket } = await issueTicket({ phone: PHONE, macer, ttlSeconds: 300, now: NOW });
    expect((await inspectTicket({ ticket, phone: '+905339998877', macer, now: NOW })).verdict).toBe('invalid');
    expect((await inspectTicket({ ticket: `${ticket.slice(0, -2)}00`, phone: PHONE, macer, now: NOW })).verdict).toBe('invalid');
    expect((await inspectTicket({ ticket: 'abc', phone: PHONE, macer, now: NOW })).verdict).toBe('invalid');
    expect((await inspectTicket({ ticket: 42, phone: PHONE, macer, now: NOW })).verdict).toBe('invalid');
    expect((await inspectTicket({ ticket, phone: undefined, macer, now: NOW })).verdict).toBe('invalid');
    expect((await inspectTicket({ ticket, phone: PHONE, macer, now: new Date(NOW.getTime() + 301_000) })).verdict).toBe('expired');
  });

  it('baska anahtarla imzalanan bilet gecersiz', async () => {
    const { ticket } = await issueTicket({ phone: PHONE, macer: createLocalOtpMacer('other'), ttlSeconds: 300, now: NOW });
    expect((await inspectTicket({ ticket, phone: PHONE, macer, now: NOW })).verdict).toBe('invalid');
  });
});

// ---------------------------------------------------------------------------
// Uygunluk
// ---------------------------------------------------------------------------

describe('Adim 5a: telefonla giris uygunlugu', () => {
  const deps = (grants: GrantItem[], over: Partial<EligibilityDeps> = {}): EligibilityDeps => ({
    loadGrantItems: async () => grants,
    isPlatformAdmin: async () => false,
    features: staticSiteFeatureReader({ 'auth.phoneOtp': true }),
    now: () => NOW,
    ...over,
  });
  const user = (attrs = userAttrs()) => ({ userName: 'u-uuid-1', attributes: attrs });

  it('kapsam: sakin, bina gorevlisi, guvenlik', () => {
    expect([...PHONE_LOGIN_ROLES]).toEqual(['resident', 'building_staff', 'security_guard']);
  });

  it.each([
    ['sakin', [residentItem()]],
    ['bina gorevlisi', [roleItem('building_staff')]],
    ['guvenlik', [roleItem('security_guard')]],
  ])('%s uygun', async (_, grants) => {
    expect(await checkPhoneLoginEligibility(user(), deps(grants))).toEqual({ eligible: true, apartmentIds: [APT] });
  });

  it('kullanici yok / telefon dogrulanmamis', async () => {
    expect(await checkPhoneLoginEligibility(undefined, deps([residentItem()]))).toEqual({ eligible: false, reason: 'not_found' });
    expect(await checkPhoneLoginEligibility(user(userAttrs({ phone_number_verified: 'false' })), deps([residentItem()]))).toMatchObject({ reason: 'phone_unverified' });
    expect(await checkPhoneLoginEligibility(user(userAttrs({ phone_number: undefined })), deps([residentItem()]))).toMatchObject({ reason: 'phone_unverified' });
  });

  it.each(['apartment_manager', 'management_company', 'observer'])('TOTP rolu (%s) baska sitede olsa bile reddedilir', async (role) => {
    const grants = [residentItem(), roleItem(role, { apartmentId: 'apt-2' })];
    expect(await checkPhoneLoginEligibility(user(), deps(grants))).toEqual({ eligible: false, reason: 'mfa_role' });
  });

  it('platform yoneticisi (Cognito grubu) reddedilir', async () => {
    expect(await checkPhoneLoginEligibility(user(), deps([residentItem()], { isPlatformAdmin: async () => true }))).toEqual({ eligible: false, reason: 'mfa_role' });
  });

  it('aktif uyelik yok: pasif / suresi bitmis / ileri tarihli', async () => {
    for (const g of [residentItem({ status: 'ended' }), residentItem({ endDate: '2026-10-31' }), residentItem({ startDate: '2027-01-01' })]) {
      expect(await checkPhoneLoginEligibility(user(), deps([g]))).toEqual({ eligible: false, reason: 'no_membership' });
    }
  });

  it('auth.phoneOtp hicbir sitede acik degil -> feature_off; en az birinde acik -> o siteler', async () => {
    expect(await checkPhoneLoginEligibility(user(), deps([residentItem()], { features: staticSiteFeatureReader({ 'auth.phoneOtp': false }) }))).toEqual({
      eligible: false,
      reason: 'feature_off',
    });
    const features = { resolve: async (id: string) => ({ ...(await staticSiteFeatureReader().resolve(id)), 'auth.phoneOtp': id === 'apt-2' }) };
    const grants = [residentItem(), residentItem({ apartmentId: 'apt-2' })];
    expect(await checkPhoneLoginEligibility(user(), deps(grants, { features }))).toEqual({ eligible: true, apartmentIds: ['apt-2'] });
  });
});

describe('Adim 5a: Cognito platform yoneticisi kontrolu', () => {
  it('grup listesinde platform_admin varsa true; havuz bilinmiyorsa kapali-hata (true)', async () => {
    const client = { send: vi.fn(async () => ({ Groups: [{ GroupName: 'platform_admin' }] })) };
    expect(await cognitoIsPlatformAdmin('pool', 'u', client as never)).toBe(true);
    const none = { send: vi.fn(async () => ({ Groups: [] })) };
    expect(await cognitoIsPlatformAdmin('pool', 'u', none as never)).toBe(false);
    const prev = process.env.COGNITO_USER_POOL_ID;
    delete process.env.COGNITO_USER_POOL_ID;
    expect(await cognitoIsPlatformAdmin(undefined, 'u', none as never)).toBe(true);
    if (prev !== undefined) process.env.COGNITO_USER_POOL_ID = prev;
  });
});

// ---------------------------------------------------------------------------
// Tetikleyiciler
// ---------------------------------------------------------------------------

describe('Adim 5a: giris akisi (Define / Create / Verify)', () => {
  it('basarili akis: bilet -> WhatsApp kodu -> token; kod duz metin saklanmaz', async () => {
    const w = world();
    const ticket = await ticketFor(w);
    const r = await flow(w, [() => ticket, (pub) => (pub.delivery === 'whatsapp' ? w.sent[0]!.code : null)]);
    expect(r.define).toEqual({ issueTokens: true, failAuthentication: false });
    expect(r.publics[0]).toEqual({ step: 'ticket' });
    expect(r.publics[1]).toEqual({ step: 'otp', delivery: 'whatsapp', codeLength: '6', expiresInSeconds: '300', attemptsLeft: '3' });
    expect(w.sent).toEqual([{ to: PHONE, code: '482913' }]);
    expect(r.session.map((s) => s.challengeMetadata?.split(':')[0])).toEqual([META_TICKET, 'OTP']);
    expect(JSON.stringify(r.session)).not.toContain('482913');
    expect(w.metrics.emit).toHaveBeenCalledWith({ OtpSent: 1 }, expect.anything());
    expect(w.metrics.emit).toHaveBeenCalledWith({ OtpLoginSucceeded: 1 }, expect.anything());
    // Giris kodu gunluk kotaya sayilir.
    expect(w.quota.counted.get('2026-11-29')?.has(SUB)).toBe(true);
  });

  it('ilk Define challenge ister; ilk Create bilet ister', async () => {
    const w = world();
    expect((await createDefineAuthChallengeHandler(w.deps)(defineEvent([]))).response).toEqual({ challengeName: CUSTOM_CHALLENGE, issueTokens: false, failAuthentication: false });
    expect((await createCreateAuthChallengeHandler(w.deps)(createEvent([]))).response).toMatchObject({ publicChallengeParameters: { step: 'ticket' }, challengeMetadata: META_TICKET });
  });

  it('gecersiz bilet: kod uretilmez, oturum duser', async () => {
    const w = world();
    const r = await flow(w, [() => 'bozuk.bilet']);
    expect(r.define.failAuthentication).toBe(true);
    expect(w.sent).toHaveLength(0);
  });

  it('baska numaraya verilmis bilet kabul edilmez', async () => {
    const w = world();
    const ticket = await ticketFor(w, '+905339998877');
    const r = await flow(w, [() => ticket]);
    expect(r.define.failAuthentication).toBe(true);
    expect(w.sent).toHaveLength(0);
  });

  it('ayni bilet ikinci giriste kullanilamaz', async () => {
    const w = world();
    const ticket = await ticketFor(w);
    await flow(w, [() => ticket, () => w.sent[0]!.code]);
    const again = await flow(w, [() => ticket]);
    expect(again.define.failAuthentication).toBe(true);
    expect(w.sent).toHaveLength(1);
  });

  it('yanlis kod: ayni kod gecerli kalir, yeni mesaj gonderilmez, kalan hak azalir; dogru kodla girer', async () => {
    const w = world();
    const ticket = await ticketFor(w);
    const r = await flow(w, [() => ticket, () => '000000', () => '111111', () => w.sent[0]!.code]);
    expect(r.define.issueTokens).toBe(true);
    expect(r.publics.slice(1).map((p) => p.attemptsLeft)).toEqual(['3', '2', '1']);
    expect(w.sent).toHaveLength(1);
  });

  it('3 yanlis kod: oturum kilitlenir; gonderim, her yanlis kod ve kilit maskeli numarayla denetlenir', async () => {
    const w = world();
    const ticket = await ticketFor(w);
    const r = await flow(w, [() => ticket, () => '000000', () => '000001', () => '000002']);
    expect(r.define.failAuthentication).toBe(true);
    expect(w.metrics.emit).toHaveBeenCalledWith({ OtpLocked: 1 }, expect.anything());
    const user = { target: { type: 'user', id: SUB }, actorId: SUB };
    const phone = '+90 5** *** 45 67';
    expect(w.audits).toEqual([
      { action: 'auth.otp_sent', ...user, details: { phone, channel: 'whatsapp', expiresInSeconds: 300 } },
      { action: 'auth.otp_failed', ...user, details: { phone, reason: 'wrong_code', attempt: 1, attemptsLeft: 2 } },
      { action: 'auth.otp_failed', ...user, details: { phone, reason: 'wrong_code', attempt: 2, attemptsLeft: 1 } },
      { action: 'auth.otp_locked', ...user, details: { phone, attempts: 3 } },
    ]);
    // Kod ve ham numara denetim kaydina girmez.
    const raw = JSON.stringify(w.audits);
    expect(raw).not.toContain('5321234567');
    expect(raw).not.toContain('482913');
  });

  it('basarili giris: yalnizca auth.otp_sent denetlenir', async () => {
    const w = world();
    const ticket = await ticketFor(w);
    await flow(w, [() => ticket, () => w.sent[0]!.code]);
    expect((w.audits as { action: string }[]).map((a) => a.action)).toEqual(['auth.otp_sent']);
  });

  it('gonderim hatasi auth.otp_failed (send_failed) olarak denetlenir', async () => {
    const w = world({ sendResult: 'error' });
    const ticket = await ticketFor(w);
    await flow(w, [() => ticket, () => null]);
    expect(w.audits).toEqual([
      { action: 'auth.otp_failed', target: { type: 'user', id: SUB }, actorId: SUB, details: { phone: '+90 5** *** 45 67', reason: 'send_failed', channel: 'whatsapp' } },
    ]);
  });

  it('denetim yazilamazsa giris akisi bozulmaz (kod gider, dogru kodla girer; kilit yine calisir)', async () => {
    const w = world();
    w.deps.audit = async () => {
      throw new Error('ddb');
    };
    const ticket = await ticketFor(w);
    const ok = await flow(w, [() => ticket, () => '000000', () => w.sent[0]!.code]);
    expect(ok.define.issueTokens).toBe(true);
    const ticket2 = await ticketFor(w);
    const locked = await flow(w, [() => ticket2, () => '000000', () => '000001', () => '000002']);
    expect(locked.define.failAuthentication).toBe(true);
  });

  it('suresi dolan kod kabul edilmez', async () => {
    const w = world();
    const ticket = await ticketFor(w);
    const define = createDefineAuthChallengeHandler(w.deps);
    const create = createCreateAuthChallengeHandler(w.deps);
    const verify = createVerifyAuthChallengeHandler(w.deps);
    const c1 = await create(createEvent([]));
    const v1 = await verify(verifyEvent(c1.response.privateChallengeParameters!, ticket));
    const session: ChallengeResult[] = [{ challengeName: CUSTOM_CHALLENGE, challengeResult: v1.response.answerCorrect!, challengeMetadata: c1.response.challengeMetadata }];
    expect((await define(defineEvent(session))).response.challengeName).toBe(CUSTOM_CHALLENGE);
    const c2 = await create(createEvent(session));
    w.clock.now = new Date(NOW.getTime() + 301_000);
    const v2 = await verify(verifyEvent(c2.response.privateChallengeParameters!, w.sent[0]!.code));
    expect(v2.response.answerCorrect).toBe(false);
  });

  it('kod bicimi disi cevaplar (harf, eksik hane) dogrudan yanlis', async () => {
    const w = world();
    const verify = createVerifyAuthChallengeHandler(w.deps);
    const e = String(Math.floor(NOW.getTime() / 1000) + 300);
    const h = await w.deps.macer.mac('code', `${SUB}|${e}|482913`);
    expect((await verify(verifyEvent({ step: 'otp', h, e }, '482913'))).response.answerCorrect).toBe(true);
    for (const bad of ['48291', '4829130', 'abcdef', '', ' 482913']) {
      expect((await verify(verifyEvent({ step: 'otp', h, e }, bad))).response.answerCorrect, bad).toBe(false);
    }
    // Baska kullanicinin (sub) ozeti tutmaz.
    expect((await verify(verifyEvent({ step: 'otp', h, e }, '482913', false, userAttrs({ sub: 'other' })))).response.answerCorrect).toBe(false);
  });

  it('Define: sifre / SRP adimiyla karisik oturum ve sinirsiz tur reddedilir', async () => {
    const w = world();
    const define = createDefineAuthChallengeHandler(w.deps);
    const srp = await define(defineEvent([{ challengeName: 'SRP_A', challengeResult: true }]));
    expect(srp.response.failAuthentication).toBe(true);
    const long = Array.from({ length: 5 }, () => ({ challengeName: CUSTOM_CHALLENGE, challengeResult: false, challengeMetadata: `OTP:1800000000:${'a'.repeat(64)}` }));
    expect((await define(defineEvent(long))).response.failAuthentication).toBe(true);
    expect((await define(defineEvent([{ challengeName: CUSTOM_CHALLENGE, challengeResult: true, challengeMetadata: 'BASKA' }]))).response.failAuthentication).toBe(true);
  });

  describe('tek tip davranis: kod gonderilmez, istemci ayni yaniti alir', () => {
    const cases: [string, Parameters<typeof world>[0], { userNotFound?: boolean; attrs?: Record<string, string | undefined> }][] = [
      ['kayitsiz numara', {}, { userNotFound: true }],
      ['telefon dogrulanmamis', {}, { attrs: userAttrs({ phone_number_verified: 'false' }) }],
      ['apartman yoneticisi', { grants: [residentItem(), roleItem('apartment_manager')] }, {}],
      ['platform yoneticisi', { platformAdmin: true }, {}],
      ['uyelik yok', { grants: [] }, {}],
      ['auth.phoneOtp kapali', { phoneOtp: false }, {}],
    ];
    it.each(cases)('%s -> delivery unavailable, token yok', async (_, worldOpts, flowOpts) => {
      const w = world(worldOpts);
      const ticket = await ticketFor(w);
      const r = await flow(w, [() => ticket, () => '482913'], flowOpts);
      expect(r.publics[1]).toEqual({ step: 'otp', delivery: 'unavailable' });
      expect(r.session[1]?.challengeMetadata).toBe(META_OTP_NONE);
      expect(r.define.failAuthentication).toBe(true);
      expect(w.sent).toHaveLength(0);
      // Kod gonderilmeyen akista denetim kaydi yok (kayitsiz numara / uygun olmayan kullanici ayirt edilmez).
      expect(w.audits).toEqual([]);
    });
  });

  it('kayitsiz numarada bilet asamasi da ayni bicimde gecer (varlik sizdirilmaz)', async () => {
    const w = world();
    const ticket = await ticketFor(w);
    const r = await flow(w, [() => ticket, () => null], { userNotFound: true });
    expect(r.session[0]?.challengeResult).toBe(true);
    expect(r.publics[1]).toEqual({ step: 'otp', delivery: 'unavailable' });
  });

  it('numara basina kisa pencere siniri: 4. kod istemi rate_limited', async () => {
    const w = world();
    const deliveries: string[] = [];
    for (let i = 0; i < 4; i++) {
      const ticket = await ticketFor(w);
      const r = await flow(w, [() => ticket, () => null]);
      deliveries.push(r.publics[1]!.delivery!);
    }
    expect(deliveries).toEqual(['whatsapp', 'whatsapp', 'whatsapp', 'rate_limited']);
    expect(w.sent).toHaveLength(3);
    expect(w.metrics.emit).toHaveBeenCalledWith({ OtpRateLimited: 1 }, expect.objectContaining({ scope: 'phone_window' }));
    // Sayac anahtarinda ham numara yok.
    expect([...w.store.counts.keys()].join()).not.toContain('5321234567');
  });

  it('numara basina gunluk sinir: pencereler degisse de gunde 10', async () => {
    const w = world({ config: { phoneWindowLimit: 100 } });
    const deliveries: string[] = [];
    for (let i = 0; i < 11; i++) {
      w.clock.now = new Date(NOW.getTime() + i * 60_000);
      const ticket = await ticketFor(w);
      const r = await flow(w, [() => ticket, () => null]);
      deliveries.push(r.publics[1]!.delivery!);
    }
    expect(deliveries.filter((d) => d === 'whatsapp')).toHaveLength(10);
    expect(deliveries.at(-1)).toBe('rate_limited');
    expect(w.metrics.emit).toHaveBeenCalledWith({ OtpRateLimited: 1 }, expect.objectContaining({ scope: 'phone_daily' }));
  });

  it('gonderim hatasi -> delivery error (metrik); saglayici yok -> unavailable', async () => {
    for (const [result, delivery] of [
      ['error', 'error'],
      ['unavailable', 'unavailable'],
    ] as const) {
      const w = world({ sendResult: result });
      const ticket = await ticketFor(w);
      const r = await flow(w, [() => ticket, () => null]);
      expect(r.publics[1]).toEqual({ step: 'otp', delivery });
      expect(w.metrics.emit).toHaveBeenCalledWith({ OtpSendFailed: 1 }, expect.anything());
    }
  });

  it('sabit gelistirme kodu kullanilir', async () => {
    const w = world({ config: { devFixedCode: '123456' } });
    const ticket = await ticketFor(w);
    const r = await flow(w, [() => ticket, () => '123456']);
    expect(r.define.issueTokens).toBe(true);
    expect(w.sent[0]?.code).toBe('123456');
  });

  it('ayni numaraya 60 sn icinde ikinci kod istemi rate_limited (sayaclar tuketilmez); 60 sn sonra gider', async () => {
    const w = world({ config: { resendCooldownSeconds: 60 } });
    const deliveries: string[] = [];
    for (const offset of [0, 59_000, 60_000]) {
      w.clock.now = new Date(NOW.getTime() + offset);
      const ticket = await ticketFor(w);
      const r = await flow(w, [() => ticket, () => null]);
      deliveries.push(r.publics[1]!.delivery!);
    }
    expect(deliveries).toEqual(['whatsapp', 'rate_limited', 'whatsapp']);
    expect(w.sent).toHaveLength(2);
    expect(w.metrics.emit).toHaveBeenCalledWith({ OtpRateLimited: 1 }, expect.objectContaining({ scope: 'phone_cooldown' }));
    // Bekleme kaydinda da ham numara yok.
    expect([...w.store.lastAt.keys()].join()).not.toContain('5321234567');
  });

  it('OTP_MODE=production: debugOtp yok, kod loga yazilmaz', async () => {
    const w = world();
    const infos: string[] = [];
    w.deps.log = { info: (m: string) => infos.push(m), error: () => {} };
    const ticket = await ticketFor(w);
    const r = await flow(w, [() => ticket, () => null]);
    expect(r.publics[1]).not.toHaveProperty('debugOtp');
    expect(infos.join()).not.toContain('482913');
  });

  it('OTP_MODE=test: kod istemciye debugOtp olarak doner, maskeli numarayla loglanir ve onunla giris yapilir', async () => {
    const w = world({ config: { mode: 'test' } });
    const infos: string[] = [];
    w.deps.log = { info: (m: string) => infos.push(m), error: () => {} };
    const ticket = await ticketFor(w);
    const r = await flow(w, [() => ticket, (pub) => pub.debugOtp ?? 'yok']);
    expect(r.publics[1]).toMatchObject({ step: 'otp', delivery: 'whatsapp', debugOtp: '482913' });
    expect(r.define.issueTokens).toBe(true);
    const line = JSON.parse(infos.find((m) => m.includes('otp_debug_code')) as string);
    expect(line).toMatchObject({ msg: 'otp_debug_code', mode: 'test', code: '482913' });
    expect(line.phone).not.toContain('5321234567');
  });

  it('OTP_MODE=test: gonderim basarisizsa debugOtp donmez', async () => {
    const w = world({ config: { mode: 'test' }, sendResult: 'error' });
    const ticket = await ticketFor(w);
    const r = await flow(w, [() => ticket, () => null]);
    expect(r.publics[1]).toEqual({ step: 'otp', delivery: 'error' });
  });

  it('kota esige yaklasinca WhatsAppQuotaNearLimit metrigi', async () => {
    const w = world();
    w.deps.quota = createMemoryWhatsAppQuota({ dailyLimit: 10, otpReserve: 2 });
    for (let i = 0; i < 9; i++) await w.deps.quota.consume(`u${i}`, 'otp', NOW);
    const ticket = await ticketFor(w);
    await flow(w, [() => ticket, () => null]);
    expect(w.metrics.emit).toHaveBeenCalledWith({ WhatsAppQuotaNearLimit: 1 }, expect.anything());
  });
});

// ---------------------------------------------------------------------------
// WhatsApp giris kodu mesaji
// ---------------------------------------------------------------------------

describe('Adim 5a: WhatsApp giris kodu sablonu', () => {
  it('govde parametresi + kodu kopyala dugmesi', () => {
    expect(templateComponents(authCodeMessage('482913'))).toEqual([
      { type: 'body', parameters: [{ type: 'text', text: '482913' }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '482913' }] },
    ]);
    expect(() => authCodeMessage('12ab')).toThrow();
  });

  it('Meta istegi: yonesist_giris_kodu, tr', async () => {
    const calls: { body: string }[] = [];
    const fetch = async (_url: string, init: { body: string }) => {
      calls.push(init);
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.OTP' }] }), text: async () => '' };
    };
    const p = createMetaWhatsAppProvider({ phoneNumberId: '1234567890', accessToken: async () => 'tok', fetch: fetch as never });
    await p.send({ to: PHONE, message: authCodeMessage('482913') });
    expect(JSON.parse(calls[0]!.body).template).toMatchObject({ name: 'yonesist_giris_kodu', language: { code: 'tr' } });
  });

  it('production modu: ortamdaki sablon adi / dili, govde + kodu kopyala dugmesi', () => {
    const build = otpMessageBuilder('production', { name: 'yonesist_otp', language: 'tr' });
    const m = build('482913');
    expect(m).toEqual({ kind: 'auth', name: 'yonesist_otp', language: 'tr', code: '482913' });
    expect(templateComponents(m)).toHaveLength(2);
  });

  it('test modu: parametresiz hello_world (en_US); Meta isteginde components yok, kod mesajda yok', async () => {
    const build = otpMessageBuilder('test');
    expect(build('482913')).toEqual(staticTemplateMessage(WHATSAPP_TEST_TEMPLATE));
    expect(() => build('12ab')).toThrow();
    const calls: { url: string; body: string }[] = [];
    const fetch = async (url: string, init: { body: string }) => {
      calls.push({ url, body: init.body });
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.HELLO' }] }), text: async () => '' };
    };
    const p = createMetaWhatsAppProvider({ phoneNumberId: '1502166632976211', graphVersion: 'v25.0', accessToken: async () => 'tok', fetch: fetch as never });
    expect(await createOtpSender(p, quiet, build).send('+905318832179', '482913')).toBe('sent');
    expect(calls[0]!.url).toBe('https://graph.facebook.com/v25.0/1502166632976211/messages');
    const body = JSON.parse(calls[0]!.body);
    expect(body).toMatchObject({ to: '905318832179', type: 'template', template: { name: 'hello_world', language: { code: 'en_US' } } });
    expect(body.template).not.toHaveProperty('components');
    expect(calls[0]!.body).not.toContain('482913');
  });

  it('gonderici: basari sent, saglayici hatasi error (kod loglanmaz), saglayici yok unavailable', async () => {
    const mock = createMockWhatsAppProvider({ log: quiet });
    expect(await createOtpSender(mock, quiet).send(PHONE, '482913')).toBe('sent');
    expect(mock.sent[0]?.message).toEqual(authCodeMessage('482913'));
    const errors: string[] = [];
    const failing = { name: 'meta' as const, send: async () => Promise.reject(new PermanentWhatsAppError('131026', 'x')) };
    expect(await createOtpSender(failing, { error: (m: string) => errors.push(m) }).send(PHONE, '482913')).toBe('error');
    expect(errors.join()).not.toContain('482913');
    expect(await createOtpSender(null).send(PHONE, '482913')).toBe('unavailable');
  });
});

// ---------------------------------------------------------------------------
// Baslatma ucu
// ---------------------------------------------------------------------------

describe('Adim 5a: POST /api/public/auth/phone/start', () => {
  const setup = (over: Partial<OtpConfig> = {}) => {
    const store = createMemoryOtpStore();
    const macer = createLocalOtpMacer('test-key');
    const metrics = { emit: vi.fn() };
    const app = publicPhoneAuthRoutes({ config: { ...OTP_DEFAULTS, ...over }, macer, store, metrics, now: () => NOW });
    const post = (body: unknown, ip = '203.0.113.7') =>
      app.request('/start', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: typeof body === 'string' ? body : JSON.stringify(body) });
    return { app, store, macer, metrics, post };
  };

  it('gecerli numaraya bilet doner (kayitli olup olmadigi soylenmez), no-store', async () => {
    const s = setup();
    const res = await s.post({ phone: '0532 123 45 67' });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as { username: string; ticket: string; expiresAt: string };
    expect(body.username).toBe(PHONE);
    expect(body.expiresAt).toBe('2026-11-29T09:05:00.000Z');
    expect((await inspectTicket({ ticket: body.ticket, phone: PHONE, macer: s.macer, now: NOW })).verdict).toBe('ok');
  });

  it('gecersiz numara 400', async () => {
    const s = setup();
    for (const phone of ['0212 123 45 67', 'abc', '', undefined]) {
      const res = await s.post({ phone });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: 'validation_error', field: 'phone' });
    }
    expect((await s.post('{bozuk')).status).toBe(400);
  });

  it('IP basina saatlik sinir: 21. istek 429 + Retry-After; baska IP etkilenmez; ham IP saklanmaz', async () => {
    const s = setup();
    for (let i = 0; i < 20; i++) expect((await s.post({ phone: PHONE })).status).toBe(200);
    const res = await s.post({ phone: PHONE });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThanOrEqual(60);
    expect(await res.json()).toMatchObject({ error: 'rate_limited' });
    expect(s.metrics.emit).toHaveBeenCalledWith({ OtpRateLimited: 1 }, expect.objectContaining({ scope: 'ip' }));
    expect((await s.post({ phone: PHONE }, '198.51.100.9')).status).toBe(200);
    expect([...s.store.counts.keys()].join()).not.toContain('203.0.113.7');
    expect([...s.store.counts.keys()].every((k) => k.startsWith(otpKeys.ip('').slice(0, 10)))).toBe(true);
  });

  it('buyuk govde 413; bilinmeyen yol 404', async () => {
    const s = setup();
    expect((await s.post({ phone: PHONE, pad: 'x'.repeat(3000) })).status).toBe(413);
    expect((await s.app.request('/baska', { method: 'POST' })).status).toBe(404);
  });

  it('yapilandirma eksikse 503 (prod ortaminda KMS anahtari yok)', async () => {
    const prev = { NODE_ENV: process.env.NODE_ENV, OTP_MAC_KEY_ID: process.env.OTP_MAC_KEY_ID };
    process.env.NODE_ENV = 'production';
    delete process.env.OTP_MAC_KEY_ID;
    try {
      const app = publicPhoneAuthRoutes({ store: createMemoryOtpStore(), now: () => NOW });
      const res = await app.request('/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: PHONE }) });
      expect(res.status).toBe(503);
    } finally {
      process.env.NODE_ENV = prev.NODE_ENV;
      if (prev.OTP_MAC_KEY_ID !== undefined) process.env.OTP_MAC_KEY_ID = prev.OTP_MAC_KEY_ID;
    }
  });
});
