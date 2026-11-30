import { describe, expect, it, vi } from 'vitest';
import { buildEvent } from '../src/events/publisher.js';
import type { Kurus } from '../src/modules/core/types.js';
import { staticSiteFeatureReader } from '../src/modules/features/guard.js';
import type { Notification } from '../src/modules/notifications/notifier.js';
import {
  type NotificationPreferences,
  type PreferencesRepository,
  WHATSAPP_CONSENT_VERSION,
  createPreferencesService,
  parsePreferences,
  whatsappView,
} from '../src/modules/notifications/preferences.js';
import type { UnitMembership } from '../src/modules/portal/types.js';
import { createWhatsAppChannel } from '../src/modules/whatsapp/channel.js';
import { maskPhone, normalizeTrMobile, toWaRecipient } from '../src/modules/whatsapp/phone.js';
import {
  PermanentWhatsAppError,
  TransientWhatsAppError,
  UnknownWhatsAppOutcomeError,
  type WhatsAppProvider,
  createMetaWhatsAppProvider,
  createMockWhatsAppProvider,
  loadWhatsAppConfig,
} from '../src/modules/whatsapp/provider.js';
import { createMemoryWhatsAppStore, nextAttempt, summarizeDeliveries } from '../src/modules/whatsapp/store.js';
import {
  WHATSAPP_TEMPLATES,
  containsPromotionalContent,
  formatDay,
  formatKurus,
  sanitizeParam,
  selectWhatsAppTemplate,
} from '../src/modules/whatsapp/templates.js';
import { createNotificationWorker } from '../src/workers/notification-worker.js';

const APT = 'apt-1';
const NOW = new Date('2026-11-28T09:00:00.000Z');
const quiet = { info: () => {}, error: () => {} };
const ctx = { siteName: 'Gül Sitesi', unitLabel: (id: string) => (id === 'u1' ? 'A Blok - 12' : 'Bağımsız bölüm') };

const note = (template: Notification['template'], data: Notification['data'], over: Partial<Notification> = {}): Notification => ({
  eventId: 'EVT:1',
  apartmentId: APT,
  userId: 'res-1',
  template,
  data,
  ...over,
});

// ---------------------------------------------------------------------------
// Telefon
// ---------------------------------------------------------------------------

describe('telefon numarasi normalizasyonu (+90 E.164)', () => {
  it.each(['0532 123 45 67', '5321234567', '+90 532 123 45 67', '90 532 123 4567', '(0532) 123-45-67', '0090 532 123 45 67'])('%s -> +905321234567', (v) => {
    expect(normalizeTrMobile(v)).toBe('+905321234567');
  });

  it.each(['0212 123 45 67', '532123456', '+1 555 123 4567', '', 'abc', '05321234567890', undefined, 5321234567])('gecersiz: %s', (v) => {
    expect(normalizeTrMobile(v)).toBeUndefined();
  });

  it('Meta alicisi + olmadan; maske son dort hane disini gizler', () => {
    expect(toWaRecipient('+905321234567')).toBe('905321234567');
    expect(() => toWaRecipient('+12025550123')).toThrow();
    expect(maskPhone('+905321234567')).toBe('+90 5** *** 45 67');
    expect(maskPhone(undefined)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Sablonlar
// ---------------------------------------------------------------------------

describe('WhatsApp sablonlari', () => {
  it('her sablonun degisken sayisi metindeki {{n}} sayisina esit; muhasebe terimi yok', () => {
    for (const [name, t] of Object.entries(WHATSAPP_TEMPLATES)) {
      const vars = [...t.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
      expect(vars, name).toEqual(t.params.map((_, i) => i + 1));
      expect(t.body.toLocaleLowerCase('tr'), name).not.toMatch(/tahakkuk|mahsup|mizan|alacak|cari|borçlu/);
    }
  });

  it('Meta onay kurali: govde degiskenle baslamaz / bitmez, iki degisken yan yana degil', () => {
    for (const [name, t] of Object.entries(WHATSAPP_TEMPLATES)) {
      expect(t.body, name).not.toMatch(/^\s*\{\{\d+\}\}/);
      expect(t.body, name).not.toMatch(/\{\{\d+\}\}[\s.!?:;,]*$/);
      expect(t.body, name).not.toMatch(/\{\{\d+\}\}[\s\-–,.:;]*\{\{\d+\}\}/);
    }
  });

  it('aidat hatirlatma: site, sakinin kendi dairesi, kurus -> TL, Turkce tarih', () => {
    expect(selectWhatsAppTemplate(note('dues_reminder_upcoming', { unitId: 'u1', amount: 150050, dueDate: '2026-12-10' }), ctx)).toEqual({
      name: 'yonesist_aidat_hatirlatma',
      language: 'tr',
      params: ['Gül Sitesi', 'A Blok - 12', '1.500,50 TL', '10.12.2026'],
    });
  });

  it('odeme alindi / gecikme / yeni aidat / toplu ozet', () => {
    expect(selectWhatsAppTemplate(note('payment_received', { unitId: 'u1', amount: 75000, receiptNumber: 'MKB-000012', paidAt: '2026-11-05' }), ctx)).toMatchObject({
      name: 'yonesist_odeme_alindi',
      params: ['Gül Sitesi', 'A Blok - 12', '750,00 TL', '05.11.2026', 'MKB-000012'],
    });
    for (const t of ['dues_reminder_overdue_1', 'dues_reminder_overdue_7'] as const) {
      expect(selectWhatsAppTemplate(note(t, { unitId: 'u1', amount: 100, dueDate: '2026-11-10' }), ctx)).toMatchObject({ name: 'yonesist_gecikme_bildirimi' });
    }
    expect(selectWhatsAppTemplate(note('due_generated', { unitId: 'u1', amount: 120000, dueDate: '2026-12-10', description: 'Aralık' }), ctx)).toMatchObject({ name: 'yonesist_aidat_yeni' });
    expect(
      selectWhatsAppTemplate(note('dues_batch_summary', { total: 300000, dueDate: '2026-12-10', items: [{ unitId: 'u1', amount: 150000 }, { unitId: 'u2', amount: 150000 }] }), ctx),
    ).toMatchObject({ name: 'yonesist_aidat_yeni', params: ['Gül Sitesi', '2 bağımsız bölümünüz', '3.000,00 TL', '10.12.2026'] });
  });

  it('duyuru yalnizca yonetici WhatsApp sectiyse; acil sablonu; reklamli baslik engellenir', () => {
    expect(selectWhatsAppTemplate(note('announcement_published', { announcementId: 'a1', title: 'Su kesintisi' }), ctx)).toEqual({ skip: 'not_requested' });
    expect(selectWhatsAppTemplate(note('announcement_published', { announcementId: 'a1', title: 'Su kesintisi', whatsapp: 1 }), ctx)).toMatchObject({
      name: 'yonesist_duyuru',
      params: ['Gül Sitesi', 'Su kesintisi'],
    });
    expect(selectWhatsAppTemplate(note('announcement_published', { announcementId: 'a1', title: 'Asansör arızası', whatsapp: 1, urgent: 1 }), ctx)).toMatchObject({ name: 'yonesist_duyuru_acil' });
    expect(selectWhatsAppTemplate(note('announcement_published', { announcementId: 'a1', title: 'Kafede %50 indirim', whatsapp: 1 }), ctx)).toEqual({ skip: 'blocked_content' });
  });

  it('sablonu olmayan bildirim (ariza, rezervasyon) WhatsApp a gitmez', () => {
    expect(selectWhatsAppTemplate(note('ticket_created', { ticketId: 't1' }), ctx)).toEqual({ skip: 'no_template' });
    expect(selectWhatsAppTemplate(note('reservation_approved', {}), ctx)).toEqual({ skip: 'no_template' });
  });

  it('reklam kontrolu: kampanya / yuzde / baglanti yakalanir, site dili yakalanmaz', () => {
    for (const t of ['KAMPANYA başladı', 'Büyük FIRSAT', 'www.ornek.com', 'https://x.co/a', '%30 indirim', 'Satılık daire', 'Çekiliş sonuçları', 'tıklayın']) {
      expect(containsPromotionalContent(t), t).toBe(true);
    }
    for (const t of ['Kazan dairesi bakımı', 'Son ödeme günü yaklaşıyor', 'Su kesintisi', 'Asansör arızası giderildi', 'Genel kurul toplantısı']) {
      expect(containsPromotionalContent(t), t).toBe(false);
    }
  });

  it('parametre kurali: satir sonu / sekme / bosluk temizlenir, uzunluk sinirli, bos -> "-"', () => {
    expect(sanitizeParam('Su\nkesintisi\t\t yarın     sabah')).toBe('Su kesintisi yarın sabah');
    expect(sanitizeParam('')).toBe('-');
    expect(sanitizeParam('x'.repeat(100), 20)).toHaveLength(20);
    expect(formatKurus(5)).toBe('0,05 TL');
    expect(formatDay('2026-11-28T21:30:00.000Z')).toBe('29.11.2026');
  });
});

// ---------------------------------------------------------------------------
// Saglayici
// ---------------------------------------------------------------------------

type Call = { url: string; init: { headers: Record<string, string>; body: string } };
function fakeFetch(status: number, payload: unknown, calls: Call[] = []) {
  return Object.assign(
    async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
      calls.push({ url, init });
      return { status, json: async () => payload };
    },
    { calls },
  );
}
const msg = { name: 'yonesist_duyuru' as const, language: 'tr' as const, params: ['Gül Sitesi', 'Su kesintisi'] };

describe('Meta Cloud API saglayicisi', () => {
  it('sablon mesaji: dogru uc, Bearer anahtar, + olmadan alici, tr dili, sirali parametreler', async () => {
    const f = fakeFetch(200, { messages: [{ id: 'wamid.X1' }] });
    const p = createMetaWhatsAppProvider({ phoneNumberId: '1234567890', accessToken: async () => 'tok', fetch: f });
    expect(await p.send({ to: '+905321234567', message: msg })).toEqual({ messageId: 'wamid.X1' });
    const call = f.calls[0] as Call;
    expect(call.url).toBe('https://graph.facebook.com/v26.0/1234567890/messages');
    expect(call.init.headers.authorization).toBe('Bearer tok');
    expect(JSON.parse(call.init.body)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '905321234567',
      type: 'template',
      template: {
        name: 'yonesist_duyuru',
        language: { code: 'tr' },
        components: [{ type: 'body', parameters: [{ type: 'text', text: 'Gül Sitesi' }, { type: 'text', text: 'Su kesintisi' }] }],
      },
    });
  });

  it('hata siniflari: 429 / 5xx / hiz siniri gecici; alici reddi kalici; ag hatasi bilinmeyen; 190 yapilandirma (gecici)', async () => {
    const send = (status: number, payload: unknown) =>
      createMetaWhatsAppProvider({ phoneNumberId: '1234567890', accessToken: async () => 'tok', fetch: fakeFetch(status, payload) }).send({ to: '+905321234567', message: msg });
    await expect(send(429, {})).rejects.toBeInstanceOf(TransientWhatsAppError);
    await expect(send(503, {})).rejects.toBeInstanceOf(TransientWhatsAppError);
    await expect(send(400, { error: { code: 131056 } })).rejects.toBeInstanceOf(TransientWhatsAppError);
    await expect(send(400, { error: { code: 131026 } })).rejects.toBeInstanceOf(PermanentWhatsAppError);
    await expect(send(404, { error: { code: 132001 } })).rejects.toMatchObject({ name: 'PermanentWhatsAppError', code: 'http_404_132001' });
    await expect(send(401, { error: { code: 190 } })).rejects.toBeInstanceOf(TransientWhatsAppError);
    await expect(send(200, {})).rejects.toBeInstanceOf(UnknownWhatsAppOutcomeError);
    const broken = createMetaWhatsAppProvider({
      phoneNumberId: '1234567890',
      accessToken: async () => 'tok',
      fetch: async () => {
        throw new Error('ETIMEDOUT');
      },
    });
    await expect(broken.send({ to: '+905321234567', message: msg })).rejects.toBeInstanceOf(UnknownWhatsAppOutcomeError);
    const noToken = createMetaWhatsAppProvider({ phoneNumberId: '1234567890', accessToken: async () => undefined, fetch: fakeFetch(200, {}) });
    await expect(noToken.send({ to: '+905321234567', message: msg })).rejects.toMatchObject({ code: 'missing_access_token' });
  });

  it('mock saglayici ag cagrisi yapmaz; varsayilan disabled; gecersiz / eksik yapilandirma reddedilir', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const mock = createMockWhatsAppProvider({ log: quiet, newId: () => 'n1' });
    expect(await mock.send({ to: '+905321234567', message: msg })).toEqual({ messageId: 'wamid.mock.n1' });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    expect(loadWhatsAppConfig({})).toEqual({ provider: 'disabled' });
    expect(loadWhatsAppConfig({ WHATSAPP_PROVIDER: 'mock' })).toEqual({ provider: 'mock' });
    expect(() => loadWhatsAppConfig({ WHATSAPP_PROVIDER: 'twilio' })).toThrow(/Gecersiz WHATSAPP_PROVIDER/);
    expect(() => loadWhatsAppConfig({ WHATSAPP_PROVIDER: 'meta', WHATSAPP_SECRET_ARN: 'arn:x' })).toThrow(/PHONE_NUMBER_ID/);
    expect(loadWhatsAppConfig({ WHATSAPP_PROVIDER: 'meta', WHATSAPP_SECRET_ARN: 'arn:x', WHATSAPP_PHONE_NUMBER_ID: '123456' })).toEqual({
      provider: 'meta',
      phoneNumberId: '123456',
      graphVersion: 'v26.0',
      secretArn: 'arn:x',
    });
  });
});

// ---------------------------------------------------------------------------
// Tercih / acik riza
// ---------------------------------------------------------------------------

function memoryPrefs(initial: Record<string, NotificationPreferences> = {}) {
  const store = new Map(Object.entries(structuredClone(initial)));
  const base = (): NotificationPreferences => ({ email: { enabled: true }, push: { enabled: true } });
  const repository: PreferencesRepository = {
    get: async (u) => structuredClone(store.get(u) ?? base()),
    patch: async (u, p) => {
      const cur = store.get(u) ?? base();
      if (p.whatsapp) {
        const w = p.whatsapp;
        cur.whatsapp = {
          ...(cur.whatsapp ?? { enabled: false }),
          ...w.categories,
          ...(w.enabled === undefined ? {} : { enabled: w.enabled }),
          ...(w.phone ? { phone: w.phone } : {}),
          ...(w.consentVersion ? { consentVersion: w.consentVersion } : {}),
          ...(w.consentAt ? { consentAt: w.consentAt } : {}),
        };
      }
      store.set(u, cur);
    },
  };
  return { repository, store };
}

const consented = (over: Partial<NonNullable<NotificationPreferences['whatsapp']>> = {}): NotificationPreferences => ({
  email: { enabled: true },
  push: { enabled: true },
  whatsapp: { enabled: true, phone: '+905321234567', consentVersion: WHATSAPP_CONSENT_VERSION, consentAt: NOW.toISOString(), ...over },
});

describe('WhatsApp acik rizasi (tercihler)', () => {
  it('varsayilan kapali: kayit yoksa GET yanitinda whatsapp alani yok (eski istemciler etkilenmez)', async () => {
    const { repository } = memoryPrefs();
    const service = createPreferencesService({ repository, now: () => NOW });
    expect(await service.get('u')).toEqual({ email: { enabled: true }, push: { enabled: true } });
    expect(whatsappView(await service.get('u'))).toMatchObject({ enabled: false, consentCurrent: false, currentConsentVersion: WHATSAPP_CONSENT_VERSION });
  });

  it('acmak guncel riza surumu ve numara ister; numara E.164 saklanir, yanitta maskeli', async () => {
    const { repository, store } = memoryPrefs();
    const service = createPreferencesService({ repository, now: () => NOW });
    await expect(service.update('u', { whatsapp: { enabled: true, phone: '0532 123 45 67' } })).rejects.toMatchObject({ field: 'whatsapp.consentVersion' });
    await expect(service.update('u', { whatsapp: { enabled: true, consentVersion: WHATSAPP_CONSENT_VERSION } })).rejects.toMatchObject({ field: 'whatsapp.phone' });
    await expect(service.update('u', { whatsapp: { enabled: true, phone: '0212 123 45 67', consentVersion: WHATSAPP_CONSENT_VERSION } })).rejects.toMatchObject({ field: 'whatsapp.phone' });
    const out = await service.update('u', { whatsapp: { enabled: true, phone: '0532 123 45 67', consentVersion: WHATSAPP_CONSENT_VERSION } });
    expect(out.whatsapp).toMatchObject({ enabled: true, phone: '+90 5** *** 45 67', consentVersion: WHATSAPP_CONSENT_VERSION, consentAt: NOW.toISOString() });
    expect(store.get('u')?.whatsapp?.phone).toBe('+905321234567');
  });

  it('numara yalnizca acma istegiyle degisir; kapatma serbest; kategori secimi', async () => {
    const { repository, store } = memoryPrefs({ u: consented() });
    const service = createPreferencesService({ repository, now: () => NOW });
    await expect(service.update('u', { whatsapp: { phone: '0533 000 00 00' } })).rejects.toMatchObject({ field: 'whatsapp.phone' });
    await service.update('u', { whatsapp: { announcements: false } });
    expect(store.get('u')?.whatsapp).toMatchObject({ enabled: true, announcements: false });
    await service.update('u', { whatsapp: { enabled: false } });
    expect(store.get('u')?.whatsapp?.enabled).toBe(false);
    // Kayitli numarayla yeniden acma: numara tekrar istenmez.
    await service.update('u', { whatsapp: { enabled: true, consentVersion: WHATSAPP_CONSENT_VERSION } });
    expect(store.get('u')?.whatsapp).toMatchObject({ enabled: true, phone: '+905321234567' });
  });

  it('govde dogrulamasi: bilinmeyen WhatsApp alani reddedilir', () => {
    expect(() => parsePreferences({ whatsapp: { sms: true } })).toThrow(/Bilinmeyen alan/);
    expect(parsePreferences({ whatsapp: { finance: false } })).toEqual({ whatsapp: { finance: false } });
  });
});

// ---------------------------------------------------------------------------
// Kanal
// ---------------------------------------------------------------------------

const core = {
  getSite: async () => ({ name: 'Gül Sitesi' }),
  listUnits: async () => [{ unitId: 'u1', blockId: 'b1', number: '12' }],
  listBlocks: async () => [{ blockId: 'b1', name: 'A Blok' }],
} as never;

type MockProvider = ReturnType<typeof createMockWhatsAppProvider>;

function channelSetup(opts: { feature?: boolean; prefs?: Record<string, NotificationPreferences>; provider?: WhatsAppProvider } = {}) {
  const store = createMemoryWhatsAppStore();
  const provider = opts.provider ?? createMockWhatsAppProvider({ log: quiet });
  const { repository } = memoryPrefs(opts.prefs ?? { 'res-1': consented() });
  const metrics = { emit: vi.fn() };
  const channel = createWhatsAppChannel({
    provider,
    store,
    features: staticSiteFeatureReader({ 'channels.whatsapp': opts.feature ?? true }),
    preferences: repository,
    core,
    metrics,
    now: () => NOW,
    log: quiet,
  });
  return { channel, store, provider, metrics, sent: () => (provider as MockProvider).sent ?? [] };
}

const reminder = (userId = 'res-1') => note('dues_reminder_upcoming', { unitId: 'u1', amount: 150050, dueDate: '2026-12-10' }, { userId, category: 'finance' });

describe('WhatsApp kanali', () => {
  it('channels.whatsapp kapali sitede hicbir sey yapilmaz (kayit / gonderim yok)', async () => {
    const s = channelSetup({ feature: false });
    expect(await s.channel.deliver(APT, 'EVT:1', [reminder()])).toBeUndefined();
    expect(s.sent()).toHaveLength(0);
    expect(s.store.items.size).toBe(0);
  });

  it('acik riza veren sakine onayli sablonla gider; teslim kaydi + mesaj dizini yazilir', async () => {
    const s = channelSetup();
    expect(await s.channel.deliver(APT, 'EVT:1', [reminder()])).toMatchObject({ sent: 1, failed: 0, retry: 0 });
    expect(s.sent()[0]).toEqual({
      to: '+905321234567',
      message: { name: 'yonesist_aidat_hatirlatma', language: 'tr', params: ['Gül Sitesi', 'Daire 12', '1.500,50 TL', '10.12.2026'] },
    });
    const d = await s.store.getDelivery(APT, 'EVT:1', 'res-1');
    expect(d).toMatchObject({ status: 'sent', template: 'yonesist_aidat_hatirlatma' });
    expect(await s.store.findMessage(d?.messageId as string)).toEqual({ apartmentId: APT, eventId: 'EVT:1', userId: 'res-1' });
    expect(s.metrics.emit).toHaveBeenCalledWith(expect.objectContaining({ WhatsAppSent: 1 }), expect.anything());
  });

  it('izin / numara / kategori yoksa guvenle atlanir ve nedeniyle kaydedilir', async () => {
    const s = channelSetup({
      prefs: {
        'no-consent': { email: { enabled: true }, push: { enabled: true } },
        'old-consent': consented({ consentVersion: 'eski' }),
        'no-phone': consented({ phone: undefined }),
        'bad-phone': consented({ phone: '+12025550123' }),
        'opted-out': consented({ finance: false }),
      },
    });
    const out = await s.channel.deliver(APT, 'EVT:1', ['no-consent', 'old-consent', 'no-phone', 'bad-phone', 'opted-out'].map((u) => reminder(u)));
    expect(out?.sent).toBe(0);
    expect(out?.skipped).toEqual({ no_consent: 2, no_phone: 1, invalid_phone: 1, opted_out: 1 });
    expect(s.sent()).toHaveLength(0);
    expect(summarizeDeliveries(await s.store.listDeliveries(APT, 'EVT:1'))).toMatchObject({
      total: 5,
      skipped: 5,
      skippedReasons: { no_consent: 2, no_phone: 1, invalid_phone: 1, opted_out: 1 },
    });
  });

  it('sablonu olmayan / WhatsApp istenmeyen bildirimde kayit yok', async () => {
    const s = channelSetup();
    expect(await s.channel.deliver(APT, 'EVT:1', [note('ticket_created', {})])).toBeUndefined();
    expect(await s.channel.deliver(APT, 'EVT:2', [note('announcement_published', { announcementId: 'a', title: 'x' })])).toMatchObject({ considered: 0, sent: 0 });
    expect(s.store.items.size).toBe(0);
  });

  it('idempotency: ayni olay yeniden islenirse ikinci mesaj gitmez', async () => {
    const s = channelSetup();
    await s.channel.deliver(APT, 'EVT:1', [reminder()]);
    expect(await s.channel.deliver(APT, 'EVT:1', [reminder()])).toMatchObject({ sent: 0, alreadySent: 1 });
    expect(s.sent()).toHaveLength(1);
  });

  it('gecici hata: deneme serbest birakilir, olay sonunda hata; sonraki teslimde bir kez gider', async () => {
    const send = vi.fn().mockRejectedValueOnce(new TransientWhatsAppError('http_429', 'x')).mockResolvedValue({ messageId: 'wamid.OK' });
    const s = channelSetup({ provider: { name: 'meta', send } });
    await expect(s.channel.deliver(APT, 'EVT:1', [reminder()])).rejects.toBeInstanceOf(TransientWhatsAppError);
    expect(await s.store.getDelivery(APT, 'EVT:1', 'res-1')).toBeUndefined();
    expect(await s.channel.deliver(APT, 'EVT:1', [reminder()])).toMatchObject({ sent: 1 });
    expect(await s.channel.deliver(APT, 'EVT:1', [reminder()])).toMatchObject({ sent: 0, alreadySent: 1 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('kalici red failed kaydedilir (tekrar yok); sonucu bilinmeyen gonderim tekrar edilmez', async () => {
    const reject = channelSetup({ provider: { name: 'meta', send: vi.fn().mockRejectedValue(new PermanentWhatsAppError('http_400_131026', 'x')) } });
    expect(await reject.channel.deliver(APT, 'EVT:1', [reminder()])).toMatchObject({ failed: 1 });
    expect(await reject.store.getDelivery(APT, 'EVT:1', 'res-1')).toMatchObject({ status: 'failed', errorCode: 'http_400_131026' });

    const unknownSend = vi.fn().mockRejectedValue(new UnknownWhatsAppOutcomeError('timeout'));
    const unknown = channelSetup({ provider: { name: 'meta', send: unknownSend } });
    expect(await unknown.channel.deliver(APT, 'EVT:1', [reminder()])).toMatchObject({ failed: 1 });
    expect(await unknown.channel.deliver(APT, 'EVT:1', [reminder()])).toMatchObject({ alreadySent: 1 });
    expect(unknownSend).toHaveBeenCalledTimes(1);
  });

  it('deneme kilidi: serbest birakilmamis deneme varken yeni deneme yok', () => {
    expect(nextAttempt([])).toBe(1);
    expect(nextAttempt(['WATRY#e#u#A1'])).toBeUndefined();
    expect(nextAttempt(['WATRY#e#u#A1', 'WATRY#e#u#R1'])).toBe(2);
    expect(nextAttempt(['WATRY#e#u#A1', 'WATRY#e#u#R1', 'WATRY#e#u#A2'])).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Worker: yedek kanallar bozulmaz
// ---------------------------------------------------------------------------

describe('notification worker + WhatsApp', () => {
  const memberships = [
    { userId: 'res-1', unitId: 'u1', apartmentId: APT, relation: 'tenant', residesInUnit: true, status: 'active', startDate: '2026-01-01' },
  ] as UnitMembership[];
  const event = buildEvent(
    {
      eventId: 'PAYMENT_RECEIVED:p1',
      type: 'PAYMENT_RECEIVED',
      apartmentId: APT,
      actorId: 'mgr',
      payload: { paymentId: 'p1', transactionId: 't1', receiptNumber: 'MKB-000001', unitId: 'u1', liableParty: 'occupant', amount: 150050 as Kurus, method: 'cash', paidAt: '2026-11-05' },
    },
    () => NOW,
  );
  const sqs = { Records: [{ messageId: 'm1', body: JSON.stringify(event) }] };

  function worker(whatsapp: ReturnType<typeof channelSetup>['channel'] | null) {
    const emails: Notification[] = [];
    const processed = new Set<string>();
    const handler = createNotificationWorker({
      memberships: { list: async () => memberships },
      core: { listUnits: async () => [] },
      notifier: { channel: 't', send: async (n) => void emails.push(n) },
      push: null,
      whatsapp,
      isProcessed: async (_a, id) => processed.has(id),
      markProcessed: async (_a, id) => void processed.add(id),
      now: () => NOW,
      log: quiet,
    });
    return { handler, emails, processed };
  }

  it('WhatsApp acikken e-posta da gider (ek kanal); odeme makbuzu WhatsApp sablonu', async () => {
    const s = channelSetup();
    const w = worker(s.channel);
    expect((await w.handler(sqs)).batchItemFailures).toEqual([]);
    expect(w.emails).toHaveLength(1);
    expect(s.sent()[0]?.message.name).toBe('yonesist_odeme_alindi');
  });

  it('WhatsApp ozelligi kapali / kanal yok: e-posta akisi aynen surer', async () => {
    for (const ch of [channelSetup({ feature: false }).channel, null]) {
      const w = worker(ch);
      expect((await w.handler(sqs)).batchItemFailures).toEqual([]);
      expect(w.emails).toHaveLength(1);
      expect(w.processed.has('PAYMENT_RECEIVED:p1')).toBe(true);
    }
  });

  it('WhatsApp gecici hatasi olayi yeniden dener; ikinci turda WhatsApp bir kez tamamlanir', async () => {
    const send = vi.fn().mockRejectedValueOnce(new TransientWhatsAppError('http_503', 'x')).mockResolvedValue({ messageId: 'wamid.OK2' });
    const s = channelSetup({ provider: { name: 'meta', send } });
    const w = worker(s.channel);
    expect((await w.handler(sqs)).batchItemFailures).toEqual([{ itemIdentifier: 'm1' }]);
    expect(w.processed.has('PAYMENT_RECEIVED:p1')).toBe(false);
    expect((await w.handler(sqs)).batchItemFailures).toEqual([]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(await s.store.getDelivery(APT, 'PAYMENT_RECEIVED:p1', 'res-1')).toMatchObject({ status: 'sent', messageId: 'wamid.OK2' });
  });
});
