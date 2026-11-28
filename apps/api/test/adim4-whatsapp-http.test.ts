import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createMockAuthenticator, createMockIdentityResolver, encodeMockToken } from '../src/auth/authenticators.js';
import { DataAccessError } from '../src/config/dynamodb.js';
import type { DomainEvent } from '../src/events/publisher.js';
import type { AnnouncementRepository } from '../src/modules/announcements/repository.js';
import { createAnnouncementService } from '../src/modules/announcements/service.js';
import { staticSiteFeatureReader } from '../src/modules/features/guard.js';
import { type NotificationPreferences, type PreferencesRepository, WHATSAPP_CONSENT_VERSION, createPreferencesService } from '../src/modules/notifications/preferences.js';
import type { Announcement } from '../src/modules/portal/types.js';
import { createMemoryWhatsAppStore } from '../src/modules/whatsapp/store.js';
import { parseWebhook, verifySignature } from '../src/modules/whatsapp/webhook.js';

const APT = 'apt-1';
const NOW = new Date('2026-11-28T09:00:00.000Z');
const SECRET = 'app-secret-test';
const VERIFY = 'verify-token-test';
const sign = (raw: string, secret = SECRET) => `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
const auth = (sub: string, role: string) => ({ authorization: `Bearer ${encodeMockToken({ sub, role, apartmentId: APT })}`, 'content-type': 'application/json' });

const statusBody = (statuses: { id: string; status: string; timestamp?: string; errors?: unknown[] }[]) =>
  JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: 'waba-1', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', statuses: statuses.map((s) => ({ recipient_id: '905321234567', timestamp: '1795856400', ...s })) } }] }],
  });

// ---------------------------------------------------------------------------
// Webhook
// ---------------------------------------------------------------------------

describe('WhatsApp webhook imzasi ve ayristirma', () => {
  it('X-Hub-Signature-256: gecerli / eksik / bozuk', () => {
    const raw = '{"a":1}';
    expect(verifySignature(raw, sign(raw), SECRET)).toBe('ok');
    expect(verifySignature(raw, undefined, SECRET)).toBe('missing');
    expect(verifySignature(raw, sign(raw, 'baska'), SECRET)).toBe('invalid');
    expect(verifySignature(raw, 'sha1=abc', SECRET)).toBe('invalid');
    expect(verifySignature(`${raw} `, sign(raw), SECRET)).toBe('invalid');
  });

  it('yalnizca bilinen durumlar; failed hata kodu; gelen mesajlar sayilir', () => {
    const body = JSON.parse(statusBody([{ id: 'wamid.A', status: 'read' }, { id: 'wamid.B', status: 'failed', errors: [{ code: 131026 }] }, { id: 'wamid.C', status: 'deleted' }, { id: 'bad#id', status: 'sent' }]));
    body.entry[0].changes[0].value.messages = [{ from: '905', type: 'text' }];
    expect(parseWebhook(body)).toEqual({
      statuses: [
        { messageId: 'wamid.A', status: 'read', at: '2026-11-28T09:00:00.000Z' },
        { messageId: 'wamid.B', status: 'failed', at: '2026-11-28T09:00:00.000Z', errorCode: 'meta_131026' },
      ],
      incomingMessages: 1,
    });
    expect(parseWebhook(null)).toEqual({ statuses: [], incomingMessages: 0 });
  });
});

describe('GET/POST /api/webhooks/whatsapp', () => {
  async function setup(enabled = true) {
    const store = createMemoryWhatsAppStore();
    await store.recordDelivery({ apartmentId: APT, eventId: 'DUES_REMINDER:x', userId: 'res-1', status: 'sent', template: 'yonesist_aidat_hatirlatma', messageId: 'wamid.ABC', at: NOW.toISOString() });
    const app = createApp({
      version: 'test',
      authenticate: createMockAuthenticator(),
      whatsappStore: store,
      whatsappWebhookSecrets: enabled ? async () => ({ appSecret: SECRET, verifyToken: VERIFY }) : null,
    });
    const post = (raw: string, signature?: string) =>
      app.request('/api/webhooks/whatsapp', { method: 'POST', headers: { 'content-type': 'application/json', ...(signature ? { 'x-hub-signature-256': signature } : {}) }, body: raw });
    return { app, store, post };
  }

  it('abonelik dogrulamasi: dogru jetonda challenge, yanlista 403; kapaliyken 404', async () => {
    const { app } = await setup();
    const ok = await app.request(`/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=1158201444`);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('1158201444');
    expect((await app.request('/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=yanlis&hub.challenge=1')).status).toBe(403);
    expect((await app.request(`/api/webhooks/whatsapp?hub.mode=unsubscribe&hub.verify_token=${VERIFY}&hub.challenge=1`)).status).toBe(403);
    const off = await setup(false);
    expect((await off.app.request(`/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=1`)).status).toBe(404);
    expect((await off.post('{}', sign('{}'))).status).toBe(404);
  });

  it('imzasiz istek 401, gecersiz imza 403 (govde islenmez)', async () => {
    const { post, store } = await setup();
    const raw = statusBody([{ id: 'wamid.ABC', status: 'delivered' }]);
    expect((await post(raw)).status).toBe(401);
    expect((await post(raw, sign(raw, 'saldirgan'))).status).toBe(403);
    expect(await store.getDelivery(APT, 'DUES_REMINDER:x', 'res-1')).toMatchObject({ status: 'sent' });
  });

  it('durumlar ilerler (sent -> delivered -> read); tekrarlanan ve geri giden durum etkisiz; bilinmeyen mesaj atlanir', async () => {
    const { post, store } = await setup();
    const send = async (statuses: Parameters<typeof statusBody>[0]) => {
      const raw = statusBody(statuses);
      const res = await post(raw, sign(raw));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
    };
    await send([{ id: 'wamid.ABC', status: 'delivered' }]);
    expect(await store.getDelivery(APT, 'DUES_REMINDER:x', 'res-1')).toMatchObject({ status: 'delivered' });
    await send([{ id: 'wamid.ABC', status: 'read' }, { id: 'wamid.BILINMEYEN', status: 'read' }]);
    await send([{ id: 'wamid.ABC', status: 'delivered' }]); // Meta tekrar gonderdi / gec geldi
    expect(await store.getDelivery(APT, 'DUES_REMINDER:x', 'res-1')).toMatchObject({ status: 'read' });
    const statusLog = [...store.items.keys()].filter((k) => k.startsWith('WAMSG#wamid.ABC|STATUS#'));
    expect(statusLog.sort()).toEqual(['WAMSG#wamid.ABC|STATUS#delivered', 'WAMSG#wamid.ABC|STATUS#read']);
  });

  it('teslim edilemedi (failed) hata koduyla kaydedilir', async () => {
    const { post, store } = await setup();
    const raw = statusBody([{ id: 'wamid.ABC', status: 'failed', errors: [{ code: 131026, title: 'Message undeliverable' }] }]);
    expect((await post(raw, sign(raw))).status).toBe(200);
    expect(await store.getDelivery(APT, 'DUES_REMINDER:x', 'res-1')).toMatchObject({ status: 'failed', errorCode: 'meta_131026' });
  });

  it('gecersiz JSON (imzasi dogru) 400', async () => {
    const { post } = await setup();
    expect((await post('{bozuk', sign('{bozuk'))).status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// Duyuru: WhatsApp secenegi, ozellik kapisi, teslim ozeti
// ---------------------------------------------------------------------------

function announcementApp(whatsappOn: boolean) {
  const items = new Map<string, Announcement>();
  const outbox: DomainEvent[] = [];
  const repo: AnnouncementRepository = {
    get: async (_a, id) => items.get(id),
    list: async (apt) => [...items.values()].filter((a) => a.apartmentId === apt),
    create: async (a) => {
      if (items.has(a.announcementId)) throw new DataAccessError('conflict', 'var');
      items.set(a.announcementId, a);
    },
    update: async (a, v, events = []) => {
      if (items.get(a.announcementId)?.version !== v) throw new DataAccessError('conflict', 'surum');
      items.set(a.announcementId, a);
      outbox.push(...events);
    },
  };
  let n = 0;
  const store = createMemoryWhatsAppStore();
  const app = createApp({
    version: 'test',
    authenticate: createMockAuthenticator(),
    siteFeatures: staticSiteFeatureReader({ 'channels.whatsapp': whatsappOn }),
    announcementService: createAnnouncementService({ repository: repo, core: { getBlock: async () => undefined }, now: () => NOW, newId: () => `ann${++n}` }),
    whatsappStore: store,
    whatsappWebhookSecrets: null,
  });
  const manager = auth('mgr-1', 'apartment_manager');
  const call = async (method: string, path: string, body?: unknown, headers = manager) => {
    const res = await app.request(`/api/announcements${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  return { call, outbox, store, items };
}

describe('duyuruda WhatsApp (channels.whatsapp)', () => {
  it('ozellik kapaliyken whatsapp:true 403 feature_disabled; whatsappsiz duyuru etkilenmez', async () => {
    const { call } = announcementApp(false);
    const denied = await call('POST', '', { title: 'Su kesintisi', body: 'Yarın', whatsapp: true });
    expect(denied.status).toBe(403);
    expect(denied.json).toMatchObject({ error: 'feature_disabled', feature: 'channels.whatsapp' });
    expect((await call('POST', '', { title: 'Su kesintisi', body: 'Yarın' })).status).toBe(201);
    expect((await call('GET', '/ann1/whatsapp')).status).toBe(403);
  });

  it('acikken secim kaydedilir, yayin olayina tasinir; reklamli baslik 400', async () => {
    const { call, outbox } = announcementApp(true);
    expect((await call('POST', '', { title: 'Büyük kampanya!', body: 'x', whatsapp: true })).json).toMatchObject({ error: 'validation_error' });
    const created = await call('POST', '', { title: 'Asansör arızası', body: 'B blok asansörü çalışmıyor.', whatsapp: true, urgent: true });
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({ whatsapp: true, urgent: true });
    expect((await call('POST', '/ann1/approve', { version: 1 })).status).toBe(200);
    expect(outbox[0]?.payload).toMatchObject({ announcementId: 'ann1', whatsapp: true, urgent: true });
  });

  it('taslakta WhatsApp kapatilabilir; reklam kontrolu duzenlemede de calisir', async () => {
    const { call } = announcementApp(true);
    await call('POST', '', { title: 'Toplantı', body: 'Cuma', whatsapp: true });
    expect((await call('PATCH', '/ann1', { version: 1, title: 'www.site.com toplantı' })).status).toBe(400);
    const off = await call('PATCH', '/ann1', { version: 1, whatsapp: false });
    expect(off.status).toBe(200);
    expect(off.json).not.toHaveProperty('whatsapp');
  });

  it('teslim ozeti: yalnizca sayilar (kisi / numara yok)', async () => {
    const { call, store } = announcementApp(true);
    await call('POST', '', { title: 'Su kesintisi', body: 'Yarın', whatsapp: true });
    await call('POST', '/ann1/approve', { version: 1 });
    const eventId = 'ANNOUNCEMENT_PUBLISHED:ann1';
    const at = NOW.toISOString();
    await store.recordDelivery({ apartmentId: APT, eventId, userId: 'r1', status: 'sent', messageId: 'wamid.1', at });
    await store.recordDelivery({ apartmentId: APT, eventId, userId: 'r2', status: 'sent', messageId: 'wamid.2', at });
    await store.advanceStatus({ apartmentId: APT, eventId, userId: 'r2' }, 'read', { at });
    await store.recordDelivery({ apartmentId: APT, eventId, userId: 'r3', status: 'skipped', reason: 'no_consent', at });
    const res = await call('GET', '/ann1/whatsapp');
    expect(res.status).toBe(200);
    expect(res.json).toEqual({
      announcementId: 'ann1',
      requested: true,
      summary: { total: 3, sent: 1, delivered: 0, read: 1, failed: 0, skipped: 1, skippedReasons: { no_consent: 1 } },
    });
    expect(JSON.stringify(res.json)).not.toMatch(/r1|r2|r3|wamid|\+90/);
    expect((await call('GET', '/ann1/whatsapp', undefined, auth('res-1', 'resident'))).status).toBe(403);
  });
});

// ---------------------------------------------------------------------------
// /api/me/whatsapp
// ---------------------------------------------------------------------------

describe('/api/me/whatsapp (sakin izni)', () => {
  function meApp(whatsappOn: boolean) {
    const store = new Map<string, NotificationPreferences>();
    const repository: PreferencesRepository = {
      get: async (u) => structuredClone(store.get(u) ?? { email: { enabled: true }, push: { enabled: true } }),
      patch: async (u, p) => {
        const cur = store.get(u) ?? { email: { enabled: true }, push: { enabled: true } };
        if (p.whatsapp) {
          const w = p.whatsapp;
          cur.whatsapp = { ...(cur.whatsapp ?? { enabled: false }), ...w.categories, ...(w.enabled === undefined ? {} : { enabled: w.enabled }), ...(w.phone ? { phone: w.phone } : {}), ...(w.consentVersion ? { consentVersion: w.consentVersion } : {}), ...(w.consentAt ? { consentAt: w.consentAt } : {}) };
        }
        store.set(u, cur);
      },
    };
    const app = createApp({
      version: 'test',
      authenticate: createMockAuthenticator(),
      identify: createMockIdentityResolver(),
      siteFeatures: staticSiteFeatureReader({ 'channels.whatsapp': whatsappOn, 'resident.notificationPrefs': false }),
      notificationPreferences: createPreferencesService({ repository, now: () => NOW }),
      whatsappWebhookSecrets: null,
    });
    const call = (method: string, path: string, body?: unknown) =>
      app.request(`/api/me${path}`, { method, headers: auth('res-1', 'resident'), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { call, store };
  }

  it('ozellik kapaliyken 403 feature_disabled (tercih ucunda whatsapp alani da)', async () => {
    const { call } = meApp(false);
    const res = await call('GET', '/whatsapp');
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'feature_disabled', feature: 'channels.whatsapp' });
    expect((await call('PUT', '/whatsapp', { enabled: false })).status).toBe(403);
  });

  it('sade sitede (tercih ekrani kapali) izin verilir / geri alinir; numara maskeli doner', async () => {
    const { call, store } = meApp(true);
    expect(await (await call('GET', '/whatsapp')).json()).toEqual({ enabled: false, currentConsentVersion: WHATSAPP_CONSENT_VERSION, consentCurrent: false });
    expect((await call('PUT', '/whatsapp', { enabled: true, phone: '0532 123 45 67' })).status).toBe(400);
    const on = await call('PUT', '/whatsapp', { enabled: true, phone: '0532 123 45 67', consentVersion: WHATSAPP_CONSENT_VERSION });
    expect(on.status).toBe(200);
    expect(await on.json()).toEqual({
      enabled: true,
      phone: '+90 5** *** 45 67',
      consentVersion: WHATSAPP_CONSENT_VERSION,
      consentAt: NOW.toISOString(),
      currentConsentVersion: WHATSAPP_CONSENT_VERSION,
      consentCurrent: true,
    });
    expect(store.get('res-1')?.whatsapp?.phone).toBe('+905321234567');
    expect(await (await call('PUT', '/whatsapp', { enabled: false })).json()).toMatchObject({ enabled: false, consentCurrent: false });
    // Tercih ekrani sade sitede kapali kalir.
    expect((await call('GET', '/notification-preferences')).status).toBe(403);
  });
});
