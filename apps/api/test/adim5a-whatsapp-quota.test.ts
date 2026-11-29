import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDynamoOtpStore } from '../src/auth/customAuth/store.js';
import { resetDynamoCache } from '../src/config/dynamodb.js';
import { staticSiteFeatureReader } from '../src/modules/features/guard.js';
import type { Notification } from '../src/modules/notifications/notifier.js';
import { type NotificationPreferences, WHATSAPP_CONSENT_VERSION } from '../src/modules/notifications/preferences.js';
import { createWhatsAppChannel } from '../src/modules/whatsapp/channel.js';
import { createMockWhatsAppProvider } from '../src/modules/whatsapp/provider.js';
import {
  createDynamoDeferredStore,
  createDynamoWhatsAppQuota,
  createMemoryDeferredStore,
  createMemoryWhatsAppQuota,
  istanbulDay,
  loadQuotaConfig,
  nextIstanbulDay,
  quotaKeys,
} from '../src/modules/whatsapp/quota.js';
import { createMemoryWhatsAppStore } from '../src/modules/whatsapp/store.js';
import { JOBS, type SchedulerDeps, createSchedulerWorker } from '../src/workers/scheduler-worker.js';

const APT = 'apt-1';
const NOW = new Date('2026-11-29T09:00:00.000Z');
const quiet = { info: () => {}, error: () => {} };

// ---------------------------------------------------------------------------
// Kota (bellek)
// ---------------------------------------------------------------------------

describe('Adim 5a: WhatsApp gunluk kota', () => {
  it('yapilandirma: varsayilan 250 / 50; 0 kapali; ayrilan pay sinirdan kucuk olmali', () => {
    expect(loadQuotaConfig({})).toEqual({ dailyLimit: 250, otpReserve: 50 });
    expect(loadQuotaConfig({ WHATSAPP_DAILY_RECIPIENT_LIMIT: '0' })).toEqual({ dailyLimit: 0, otpReserve: 50 });
    expect(() => loadQuotaConfig({ WHATSAPP_DAILY_RECIPIENT_LIMIT: '50', WHATSAPP_OTP_RESERVE: '50' })).toThrow();
    expect(() => loadQuotaConfig({ WHATSAPP_DAILY_RECIPIENT_LIMIT: '-1' })).toThrow();
  });

  it('farkli alici sayilir; ayni kisiye ikinci mesaj kotadan dusmez', async () => {
    const q = createMemoryWhatsAppQuota({ dailyLimit: 10, otpReserve: 2 });
    expect(await q.consume('a', 'notification', NOW)).toMatchObject({ allowed: true, count: 1 });
    expect(await q.consume('a', 'notification', NOW)).toMatchObject({ allowed: true, count: 1 });
    expect(await q.consume('b', 'notification', NOW)).toMatchObject({ allowed: true, count: 2 });
  });

  it('bildirimler (sinir - ayrilan pay) ile sinirli; giris kodu her zaman gecer ve sayilir', async () => {
    const q = createMemoryWhatsAppQuota({ dailyLimit: 10, otpReserve: 2 });
    for (let i = 0; i < 8; i++) expect((await q.consume(`u${i}`, 'notification', NOW)).allowed).toBe(true);
    expect((await q.consume('u8', 'notification', NOW)).allowed).toBe(false);
    // Bugun zaten sayilan aliciya bildirim gitmeye devam eder.
    expect((await q.consume('u0', 'notification', NOW)).allowed).toBe(true);
    expect(await q.consume('otp-1', 'otp', NOW)).toMatchObject({ allowed: true, count: 9, nearLimit: true });
    expect(await q.consume('otp-2', 'otp', NOW)).toMatchObject({ allowed: true, count: 10 });
    expect((await q.consume('otp-3', 'otp', NOW)).allowed).toBe(true);
  });

  it('Istanbul gunu: 21:30 UTC ertesi gundur; kota gunluk sifirlanir', async () => {
    const late = new Date('2026-11-29T21:30:00.000Z');
    expect(istanbulDay(late)).toBe('2026-11-30');
    expect(nextIstanbulDay(NOW)).toBe('2026-11-30');
    const q = createMemoryWhatsAppQuota({ dailyLimit: 2, otpReserve: 1 });
    expect((await q.consume('a', 'notification', NOW)).allowed).toBe(true);
    expect((await q.consume('b', 'notification', NOW)).allowed).toBe(false);
    expect((await q.consume('b', 'notification', late)).allowed).toBe(true);
  });

  it('sinir 0: kota uygulanmaz', async () => {
    const q = createMemoryWhatsAppQuota({ dailyLimit: 0, otpReserve: 50 });
    for (let i = 0; i < 300; i++) expect((await q.consume(`u${i}`, 'notification', NOW)).allowed).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// DynamoDB uygulamalari
// ---------------------------------------------------------------------------

describe('Adim 5a: DynamoDB kota / erteleme / OTP sayaclari', () => {
  const ddb = mockClient(DynamoDBDocumentClient);
  beforeEach(() => {
    ddb.reset();
    resetDynamoCache();
    process.env.DYNAMODB_TABLE_NAME = 'bm-test-table';
    process.env.AWS_REGION = 'eu-north-1';
    process.env.DYNAMODB_ENDPOINT = '';
  });

  it('kota: kullanici kaydi (yeni) + kosullu sayac ADD tek islemde; giris kodunda kosul yok', async () => {
    const q = createDynamoWhatsAppQuota({ dailyLimit: 250, otpReserve: 50 });
    ddb.on(TransactWriteCommand).resolves({});
    ddb.on(GetCommand).resolves({ Item: { count: 230 } });
    expect(await q.consume('u1', 'notification', NOW)).toEqual({ allowed: true, day: '2026-11-29', count: 230, nearLimit: true });
    const items = ddb.commandCalls(TransactWriteCommand)[0]!.args[0].input.TransactItems!;
    expect(items[0]!.Put).toMatchObject({ Item: { PK: 'WAQUOTA#2026-11-29', SK: 'U#u1', kind: 'notification' }, ConditionExpression: 'attribute_not_exists(PK)' });
    expect(items[1]!.Update).toMatchObject({ Key: { PK: 'WAQUOTA#2026-11-29', SK: 'COUNT' }, ConditionExpression: 'attribute_not_exists(#n) OR #n < :cap' });
    expect(items[1]!.Update!.ExpressionAttributeValues).toMatchObject({ ':cap': 200 });

    await q.consume('u2', 'otp', NOW);
    const otp = ddb.commandCalls(TransactWriteCommand)[1]!.args[0].input.TransactItems![1]!.Update!;
    expect(otp.ConditionExpression).toBeUndefined();
  });

  it('kota: kullanici bugun sayildiysa izin; sayac doluysa red', async () => {
    const q = createDynamoWhatsAppQuota({ dailyLimit: 250, otpReserve: 50 });
    ddb.on(TransactWriteCommand).rejects(new TransactionCanceledException({ message: 'x', $metadata: {}, CancellationReasons: [{ Code: 'ConditionalCheckFailed' }, { Code: 'None' }] }));
    expect(await q.consume('u1', 'notification', NOW)).toEqual({ allowed: true, day: '2026-11-29' });
    ddb.on(TransactWriteCommand).rejects(new TransactionCanceledException({ message: 'x', $metadata: {}, CancellationReasons: [{ Code: 'None' }, { Code: 'ConditionalCheckFailed' }] }));
    expect(await q.consume('u2', 'notification', NOW)).toMatchObject({ allowed: false, count: 200 });
  });

  it('erteleme: yeni kayit (mukerrer false), sayfali sorgu', async () => {
    const store = createDynamoDeferredStore();
    const record = { apartmentId: APT, eventId: 'EVT:1', userId: 'u1', message: { name: 'yonesist_duyuru' as const, language: 'tr' as const, params: ['a', 'b'] }, firstDeferredOn: '2026-11-29' };
    ddb.on(PutCommand).resolves({});
    expect(await store.put('2026-11-30', record)).toBe(true);
    expect(ddb.commandCalls(PutCommand)[0]!.args[0].input.Item).toMatchObject({ ...quotaKeys.deferred('2026-11-30', record), entityType: 'WHATSAPP_DEFERRED' });
    ddb.on(PutCommand).rejects(new ConditionalCheckFailedException({ message: 'x', $metadata: {} }));
    expect(await store.put('2026-11-30', record)).toBe(false);

    ddb
      .on(QueryCommand)
      .resolvesOnce({ Items: [{ ...record, PK: 'x', SK: 'y' }], LastEvaluatedKey: { PK: 'x', SK: 'y' } })
      .resolvesOnce({ Items: [{ ...record, userId: 'u2', PK: 'x', SK: 'z' }] });
    const list = await store.list('2026-11-30');
    expect(list.map((r) => r.userId)).toEqual(['u1', 'u2']);
    expect(ddb.commandCalls(QueryCommand)[0]!.args[0].input.ExpressionAttributeValues).toEqual({ ':pk': 'WADEFER#2026-11-30' });
  });

  it('OTP sayaci: kosullu ADD + TTL; dolu -> ok false. Bilet: attribute_not_exists, ikinci kez false', async () => {
    const store = createDynamoOtpStore();
    ddb.on(UpdateCommand).resolves({ Attributes: { count: 2 } });
    expect(await store.hit('OTPTHR#ph#abc', 'W#100', { limit: 3, ttl: 5000 })).toEqual({ ok: true, count: 2 });
    expect(ddb.commandCalls(UpdateCommand)[0]!.args[0].input).toMatchObject({
      Key: { PK: 'OTPTHR#ph#abc', SK: 'W#100' },
      ConditionExpression: 'attribute_not_exists(#count) OR #count < :limit',
      ExpressionAttributeValues: { ':one': 1, ':limit': 3, ':ttl': 5000, ':et': 'OTP_THROTTLE' },
    });
    ddb.on(UpdateCommand).rejects(new ConditionalCheckFailedException({ message: 'x', $metadata: {} }));
    expect(await store.hit('OTPTHR#ph#abc', 'W#100', { limit: 3, ttl: 5000 })).toEqual({ ok: false, count: 3 });

    ddb.on(PutCommand).resolvesOnce({}).rejectsOnce(new ConditionalCheckFailedException({ message: 'x', $metadata: {} }));
    expect(await store.consumeOnce('OTPTKT#n1', 'USED', { ttl: 1 })).toBe(true);
    expect(await store.consumeOnce('OTPTKT#n1', 'USED', { ttl: 1 })).toBe(false);
    expect(ddb.commandCalls(PutCommand)[0]!.args[0].input.ConditionExpression).toBe('attribute_not_exists(PK)');
  });
});

// ---------------------------------------------------------------------------
// Kanal: erteleme ve serbest birakma
// ---------------------------------------------------------------------------

const core = {
  getSite: async () => ({ name: 'Gül Sitesi' }),
  listUnits: async () => [{ unitId: 'u1', blockId: 'b1', number: '12' }],
  listBlocks: async () => [{ blockId: 'b1', name: 'A Blok' }],
} as never;

const consented = (phone = '+905321234567'): NotificationPreferences => ({
  email: { enabled: true },
  push: { enabled: true },
  whatsapp: { enabled: true, phone, consentVersion: WHATSAPP_CONSENT_VERSION, consentAt: NOW.toISOString() },
});

const reminder = (userId: string, eventId = 'EVT:1'): Notification => ({
  eventId,
  apartmentId: APT,
  userId,
  template: 'dues_reminder_upcoming',
  data: { unitId: 'u1', amount: 150050, dueDate: '2026-12-10' },
  category: 'finance',
});

function setup(opts: { dailyLimit?: number; otpReserve?: number; users?: string[]; feature?: { value: boolean } } = {}) {
  const users = opts.users ?? ['r1', 'r2', 'r3'];
  const prefs = new Map(users.map((u, i) => [u, consented(`+90532123450${i}`)]));
  const store = createMemoryWhatsAppStore();
  const provider = createMockWhatsAppProvider({ log: quiet });
  const quota = createMemoryWhatsAppQuota({ dailyLimit: opts.dailyLimit ?? 3, otpReserve: opts.otpReserve ?? 1 });
  const deferred = createMemoryDeferredStore();
  const metrics = { emit: vi.fn() };
  const clock = { now: NOW };
  const feature = opts.feature ?? { value: true };
  const channel = createWhatsAppChannel({
    provider,
    store,
    features: { resolve: async (id) => ({ ...(await staticSiteFeatureReader().resolve(id)), 'channels.whatsapp': feature.value }) },
    preferences: { get: async (u) => structuredClone(prefs.get(u) ?? { email: { enabled: true }, push: { enabled: true } }) },
    core,
    quota,
    deferred,
    metrics,
    concurrency: 1,
    now: () => clock.now,
    log: quiet,
  });
  return { channel, store, provider, quota, deferred, metrics, clock, feature };
}

describe('Adim 5a: WhatsApp kanali gunluk kota', () => {
  it('kota dolunca kalan alicilar ertesi gune ertelenir; e-posta akisi etkilenmez (hata yok)', async () => {
    const s = setup();
    const outcome = await s.channel.deliver(APT, 'EVT:1', [reminder('r1'), reminder('r2'), reminder('r3')]);
    expect(outcome).toMatchObject({ considered: 3, sent: 2, deferred: 1, failed: 0, retry: 0 });
    expect(s.provider.sent).toHaveLength(2);
    const next = await s.deferred.list('2026-11-30');
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({ apartmentId: APT, eventId: 'EVT:1', userId: 'r3', category: 'finance', firstDeferredOn: '2026-11-29', message: { name: 'yonesist_aidat_hatirlatma' } });
    expect(s.metrics.emit).toHaveBeenCalledWith(expect.objectContaining({ WhatsAppDeferred: 1 }), expect.anything());
    // Ertelenen aliciya teslim kaydi yazilmaz (ertesi gun gonderilecek).
    expect(await s.store.getDelivery(APT, 'EVT:1', 'r3')).toBeUndefined();
  });

  it('kotaya takilmayan atlama nedenleri kotadan dusmez (riza yok)', async () => {
    const s = setup({ users: ['r1'] });
    const outcome = await s.channel.deliver(APT, 'EVT:1', [reminder('yabanci'), reminder('r1')]);
    expect(outcome).toMatchObject({ sent: 1, deferred: 0, skipped: { no_consent: 1 } });
    expect(s.quota.counted.get('2026-11-29')?.size).toBe(1);
  });

  it('ertesi gun serbest birakma: gonderir, teslim kaydi yazar; ikinci calisma mukerrer gondermez', async () => {
    const s = setup();
    await s.channel.deliver(APT, 'EVT:1', [reminder('r1'), reminder('r2'), reminder('r3')]);
    s.clock.now = new Date('2026-11-30T06:00:00.000Z');
    const r = await s.channel.releaseDeferred('2026-11-30');
    expect(r).toMatchObject({ considered: 1, sent: 1, deferred: 0 });
    expect(s.provider.sent).toHaveLength(3);
    expect(await s.store.getDelivery(APT, 'EVT:1', 'r3')).toMatchObject({ status: 'sent' });
    const again = await s.channel.releaseDeferred('2026-11-30');
    expect(again).toMatchObject({ considered: 1, sent: 0, alreadySent: 1 });
    expect(s.provider.sent).toHaveLength(3);
  });

  it('serbest birakma gunu de kota doluysa tekrar ertelenir; ilk erteleme gunu korunur', async () => {
    const s = setup({ dailyLimit: 2, otpReserve: 1, users: ['r1', 'r2', 'r3'] });
    await s.channel.deliver(APT, 'EVT:1', [reminder('r1'), reminder('r2')]);
    s.clock.now = new Date('2026-11-30T06:00:00.000Z');
    await s.channel.deliver(APT, 'EVT:2', [reminder('r3', 'EVT:2')]);
    const r = await s.channel.releaseDeferred('2026-11-30');
    expect(r).toMatchObject({ sent: 0, deferred: 1 });
    expect((await s.deferred.list('2026-12-01'))[0]).toMatchObject({ userId: 'r2', firstDeferredOn: '2026-11-29' });
  });

  it('site WhatsApp i kapattiysa ertelenen mesaj gonderilmez', async () => {
    const s = setup();
    await s.channel.deliver(APT, 'EVT:1', [reminder('r1'), reminder('r2'), reminder('r3')]);
    s.feature.value = false;
    s.clock.now = new Date('2026-11-30T06:00:00.000Z');
    expect(await s.channel.releaseDeferred('2026-11-30')).toMatchObject({ considered: 1, sent: 0 });
    expect(s.provider.sent).toHaveLength(2);
  });

  it('kota verilmezse eski davranis (erteleme yok)', async () => {
    const store = createMemoryWhatsAppStore();
    const provider = createMockWhatsAppProvider({ log: quiet });
    const channel = createWhatsAppChannel({
      provider,
      store,
      features: staticSiteFeatureReader({ 'channels.whatsapp': true }),
      preferences: { get: async () => consented() },
      core,
      now: () => NOW,
      log: quiet,
    });
    const outcome = await channel.deliver(APT, 'EVT:1', [reminder('a'), reminder('b'), reminder('c'), reminder('d')]);
    expect(outcome).toMatchObject({ sent: 4, deferred: 0 });
    expect(await channel.releaseDeferred('2026-11-30')).toMatchObject({ considered: 0 });
  });
});

// ---------------------------------------------------------------------------
// Scheduler isi
// ---------------------------------------------------------------------------

describe('Adim 5a: scheduler whatsapp_deferred', () => {
  const worker = (whatsapp: SchedulerDeps['whatsapp']) =>
    createSchedulerWorker({
      core: { listSiteIds: async () => [APT], getSite: async () => undefined } as never,
      metrics: { emit: () => {} },
      now: () => NOW,
      log: quiet,
      payments: null,
      payouts: null,
      invoices: null,
      whatsapp,
    });

  it('is listesinde', () => {
    expect(JOBS).toContain('whatsapp_deferred');
  });

  it('mesajin Istanbul gunu icin serbest birakir; site dongusune girmez', async () => {
    const releaseDeferred = vi.fn(async () => ({ considered: 2, sent: 2, failed: 0, retry: 0, alreadySent: 0, deferred: 0, skipped: {} }));
    const w = worker({ releaseDeferred });
    const out = await w.runJob({ job: 'whatsapp_deferred', scheduledTime: '2026-11-30T06:00:00Z' });
    expect(releaseDeferred).toHaveBeenCalledWith('2026-11-30');
    expect(out).toEqual([{ apartmentId: '_whatsapp', status: 'done', detail: expect.objectContaining({ date: '2026-11-30', sent: 2 }) }]);
  });

  it('WhatsApp kapali -> skipped; hata -> failed (SQS tekrar dener)', async () => {
    expect(await worker(null).runJob({ job: 'whatsapp_deferred', scheduledTime: '2026-11-30T06:00:00Z' })).toEqual([
      { apartmentId: '_whatsapp', status: 'skipped', reason: 'whatsapp_disabled' },
    ]);
    const failing = worker({ releaseDeferred: async () => Promise.reject(new Error('meta')) });
    const res = await failing({ Records: [{ messageId: 'm1', body: JSON.stringify({ job: 'whatsapp_deferred', scheduledTime: '2026-11-30T06:00:00Z' }) }] });
    expect(res.batchItemFailures).toEqual([{ itemIdentifier: 'm1' }]);
  });
});
