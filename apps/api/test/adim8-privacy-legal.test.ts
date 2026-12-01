/**
 * Adim 8-2 / 8-5 - ilk oturum aydinlatma / kabul kayitlari ve KVKK basvurulari (30 gun).
 */
import { describe, expect, it } from 'vitest';
import type { AuthClaims } from '../src/auth/claims.js';
import { createLegalService, createMemoryAckStore, legalAudienceOf } from '../src/modules/privacy/acks.js';
import { LEGAL_CATALOG } from '../src/modules/privacy/catalog.js';
import { PrivacyError } from '../src/modules/privacy/errors.js';
import { MAX_OPEN_REQUESTS_PER_USER, createMemoryPrivacyRequestStore, createPrivacyRequestService, deadlineLevel } from '../src/modules/privacy/requests.js';
import { privacyDeadlineCheck } from '../src/modules/privacy/retention.js';
import { createPrivacyService } from '../src/modules/privacy/service.js';
import { createApp } from '../src/app.js';
import { createMemoryDocumentStore } from '../src/modules/documents/store.js';

const APT = 'apt-1';
const NOW = new Date('2026-12-01T09:00:00.000Z');

const identity = (userId: string, role: AuthClaims['role'], over: Partial<AuthClaims> = {}) => ({
  userId,
  claims: { userId, role, apartmentId: APT, ...over } as AuthClaims,
});

function legalSetup() {
  const acks = createMemoryAckStore();
  const service = createLegalService({
    acks: acks.store,
    getSiteName: async () => 'Lale Sitesi',
    listResidentIds: async () => ['r1', 'r2', 'r2'],
    listRoleHolders: async () => [
      { userId: 'm1', role: 'apartment_manager' },
      { userId: 's1', role: 'building_staff' },
    ],
    listSiteIds: async () => [{ siteId: APT, name: 'Lale Sitesi' }],
    now: () => NOW,
  });
  return { service, acks };
}

const docs = (...keys: (keyof typeof LEGAL_CATALOG)[]) => keys.map((key) => ({ key, version: LEGAL_CATALOG[key].version }));

describe('adim 8-2 - aydinlatma / kabul kayitlari', () => {
  it('kitle: platform yoneticisi, destek oturumu, kurulum yetkisi ve sitesiz baglamdan onay istenmez', () => {
    expect(legalAudienceOf(identity('u', 'resident').claims)).toBe('resident');
    expect(legalAudienceOf(identity('u', 'security_guard').claims)).toBe('staff');
    expect(legalAudienceOf(identity('u', 'management_company').claims)).toBe('manager');
    expect(legalAudienceOf(identity('u', 'platform_admin').claims)).toBeUndefined();
    expect(legalAudienceOf(identity('u', 'apartment_manager', { supportSessionId: 's' }).claims)).toBeUndefined();
    expect(legalAudienceOf(identity('u', 'apartment_manager', { setupGrant: true } as Partial<AuthClaims>).claims)).toBeUndefined();
    expect(legalAudienceOf({ userId: 'u', role: 'resident' } as AuthClaims)).toBeUndefined();
    expect(legalAudienceOf(null)).toBeUndefined();
  });

  it('sakin yalnizca KVKK okur; yonetici KVKK + kullanim kosullari + veri isleme sozlesmesi', async () => {
    const { service } = legalSetup();
    const resident = await service.status(identity('r1', 'resident'));
    expect(resident.audience).toBe('resident');
    expect(resident.siteName).toBe('Lale Sitesi');
    expect(resident.pending.map((p) => p.key)).toEqual(['kvkk']);
    const manager = await service.status(identity('m1', 'apartment_manager'));
    expect(manager.pending.map((p) => [p.key, p.acknowledgement])).toEqual([
      ['kvkk', 'read'],
      ['terms', 'accept'],
      ['dpa', 'accept'],
    ]);
    const admin = await service.status({ userId: 'p', claims: null });
    expect(admin).toEqual({ audience: null, pending: [], acknowledgements: [] });
  });

  it('onay kaydi + denetim; tekrar onay yeni kayit yazmaz; bekleyen kalmaz', async () => {
    const { service, acks } = legalSetup();
    const after = await service.acknowledge(identity('m1', 'apartment_manager'), { documents: docs('kvkk', 'terms', 'dpa'), channel: 'mobile' });
    expect(after.pending).toEqual([]);
    expect(after.acknowledgements.map((a) => a.key).sort()).toEqual(['dpa', 'kvkk', 'terms']);
    expect(acks.audits).toHaveLength(1);
    expect(acks.audits[0]).toMatchObject({ action: 'legal.acknowledged', actorId: 'm1', details: { channel: 'mobile' } });
    // Kullanici + site aynasi (site istatistigi icin).
    expect([...acks.items.values()].filter((r) => r.entityType === 'LEGAL_ACK')).toHaveLength(3);
    expect([...acks.items.values()].filter((r) => r.entityType === 'LEGAL_ACK_SITE')).toHaveLength(3);
    await service.acknowledge(identity('m1', 'apartment_manager'), { documents: docs('kvkk') });
    expect([...acks.items.values()].filter((r) => r.entityType === 'LEGAL_ACK')).toHaveLength(3);
  });

  it('eski surum 409 legal_version_outdated; istenmeyen metin ve bos liste reddedilir', async () => {
    const { service } = legalSetup();
    await expect(service.acknowledge(identity('r1', 'resident'), { documents: [{ key: 'kvkk', version: '2026-11-28-taslak-2' }] })).rejects.toMatchObject({
      code: 'legal_version_outdated',
      httpStatus: 409,
    });
    await expect(service.acknowledge(identity('r1', 'resident'), { documents: docs('terms') })).rejects.toMatchObject({ code: 'not_required' });
    await expect(service.acknowledge(identity('r1', 'resident'), { documents: [] })).rejects.toThrow(/documents/);
    await expect(service.acknowledge({ userId: 'p', claims: null }, { documents: docs('kvkk') })).rejects.toBeInstanceOf(PrivacyError);
  });

  it('baska sitedeki onay bu siteyi karsilamaz', async () => {
    const { service } = legalSetup();
    await service.acknowledge({ userId: 'r1', claims: { userId: 'r1', role: 'resident', apartmentId: 'apt-2' } as AuthClaims }, { documents: docs('kvkk') });
    expect((await service.status(identity('r1', 'resident'))).pending.map((p) => p.key)).toEqual(['kvkk']);
  });

  it('site istatistigi: sakin / ekip / yonetici okuma ve yonetici kabul oranlari (tekil kisi)', async () => {
    const { service } = legalSetup();
    await service.acknowledge(identity('r1', 'resident'), { documents: docs('kvkk') });
    await service.acknowledge(identity('s1', 'building_staff'), { documents: docs('kvkk') });
    await service.acknowledge(identity('m1', 'apartment_manager'), { documents: docs('kvkk', 'terms') });
    const stats = await service.siteStats(APT, 'Lale Sitesi');
    expect(stats).toEqual({
      siteId: APT,
      siteName: 'Lale Sitesi',
      residents: { total: 2, done: 1 },
      staff: { total: 1, done: 1 },
      managers: { total: 1, done: 1 },
      // Sozlesme kabul edilmeden kabul tamam sayilmaz.
      managerAcceptances: { total: 1, done: 0 },
    });
    expect((await service.platformStats()).items).toHaveLength(1);
  });
});

function requestSetup() {
  const mem = createMemoryPrivacyRequestStore();
  let clock = NOW;
  let seq = 0;
  const service = createPrivacyRequestService({
    store: mem.store,
    getPersonName: async (_apt, userId) => (userId === 'r1' ? 'Ayşe Yılmaz' : undefined),
    listSites: async () => [{ siteId: APT, name: 'Lale Sitesi' }],
    siteExists: async (apt) => apt === APT,
    now: () => clock,
    newId: () => `req-${++seq}`,
  });
  return { service, mem, setNow: (d: Date) => (clock = d) };
}

const ctx = { apartmentId: APT, userId: 'r1' };
const manager = { apartmentId: APT, userId: 'm1' };

describe('adim 8-5 - KVKK basvurulari', () => {
  it('sure seviyesi: 20. gun uyari, 30. gun gecikme', () => {
    const at = (days: number) => new Date(NOW.getTime() + days * 86_400_000);
    expect(deadlineLevel(NOW.toISOString(), at(19))).toEqual({ daysElapsed: 19, daysLeft: 11, level: 'ok' });
    expect(deadlineLevel(NOW.toISOString(), at(20)).level).toBe('warning');
    expect(deadlineLevel(NOW.toISOString(), at(30))).toEqual({ daysElapsed: 30, daysLeft: 0, level: 'overdue' });
    expect(deadlineLevel(NOW.toISOString(), new Date(NOW.getTime() - 1000)).daysElapsed).toBe(0);
  });

  it('sakin basvurusu: 30 gun son tarih, denetim, kisi basi acik basvuru siniri', async () => {
    const { service, mem } = requestSetup();
    const r = await service.create(ctx, { type: 'correction', description: 'Telefonum yanlış kayıtlı.' });
    expect(r).toMatchObject({ requestId: 'req-1', status: 'received', channel: 'app', userId: 'r1', dueAt: '2026-12-31T09:00:00.000Z' });
    expect(mem.audits[0]).toMatchObject({ action: 'privacy.request_created', details: { type: 'correction', channel: 'app' } });
    // Denetim kaydinda basvuru metni (kisisel veri olabilir) yok.
    expect(JSON.stringify(mem.audits[0])).not.toContain('Telefonum');
    for (let i = 1; i < MAX_OPEN_REQUESTS_PER_USER; i++) await service.create(ctx, { type: 'info', description: 'Bilgi istiyorum.' });
    await expect(service.create(ctx, { type: 'info', description: 'Bir tane daha.' })).rejects.toMatchObject({ code: 'rate_limited', httpStatus: 429 });
    await expect(service.create({ ...ctx, userId: 'r2' }, { type: 'sil', description: 'Gecersiz tur' })).rejects.toThrow();
    await expect(service.create({ ...ctx, userId: 'r2' }, { type: 'info', description: 'kısa' })).rejects.toThrow();
  });

  it('yonetici yaniti: surum kosullu; sonuclandirma 10+ karakter yanit ister; kapanan basvuru degismez', async () => {
    const { service, mem } = requestSetup();
    const r = await service.create(ctx, { type: 'erasure', description: 'Verilerimin silinmesini istiyorum.' });
    const review = await service.respond(manager, r.requestId, { status: 'in_review', expectedVersion: 1 });
    expect(review).toMatchObject({ status: 'in_review', version: 2 });
    expect(review.respondedAt).toBeUndefined();
    await expect(service.respond(manager, r.requestId, { status: 'answered', expectedVersion: 2, response: 'Tamam' })).rejects.toThrow(/10 karakter/);
    await expect(service.respond(manager, r.requestId, { status: 'answered', expectedVersion: 1, response: 'Kaydınız anonimleştirildi.' })).rejects.toMatchObject({
      code: 'conflict',
    });
    const done = await service.respond(manager, r.requestId, { status: 'answered', expectedVersion: 2, response: 'Kaydınız anonimleştirildi.' });
    expect(done).toMatchObject({ status: 'answered', respondedBy: 'm1', respondedAt: NOW.toISOString() });
    await expect(service.respond(manager, r.requestId, { status: 'rejected', expectedVersion: 3, response: 'Yeniden açılamaz.' })).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(service.respond(manager, 'yok', { status: 'in_review', expectedVersion: 1 })).rejects.toMatchObject({ httpStatus: 404 });
    expect(mem.audits.at(-1)).toMatchObject({ action: 'privacy.request_responded', details: { status: 'answered', type: 'erasure', daysElapsed: 0 } });
    // Sakinin listesi yalnizca kendi basvurulari; yonetici listesinde ad gorunur.
    expect(await service.listMine(APT, 'r2')).toEqual([]);
    expect((await service.listForSite(APT)).items[0]).toMatchObject({ requesterName: 'Ayşe Yılmaz' });
  });

  it('platform: elle kayit (gecmis tarihli), gelecek tarih reddi, sure siralamasi ve metrik', async () => {
    const { service, setNow } = requestSetup();
    const manual = await service.createManual('admin', {
      apartmentId: APT,
      type: 'info',
      description: 'KEP ile gelen bilgi talebi.',
      requesterName: 'Mehmet Kaya',
      requesterContact: 'kep adresi',
      receivedAt: '2026-11-01',
    });
    expect(manual).toMatchObject({ channel: 'manual', createdAt: '2026-11-01T09:00:00.000Z', dueAt: '2026-12-01T09:00:00.000Z', requesterName: 'Mehmet Kaya' });
    await expect(service.createManual('admin', { apartmentId: APT, type: 'info', description: 'Gelecek tarih', requesterName: 'X Y', receivedAt: '2027-01-01' })).rejects.toThrow(
      /gelecekte/,
    );
    await expect(service.createManual('admin', { apartmentId: 'yok', type: 'info', description: 'Site yok', requesterName: 'X Y' })).rejects.toMatchObject({ httpStatus: 404 });
    setNow(new Date('2026-11-21T09:00:00.000Z'));
    await service.create(ctx, { type: 'info', description: 'Uygulamadan gelen talep.' });
    setNow(NOW);
    const all = await service.listAll();
    expect(all.items.map((i) => [i.channel, i.level])).toEqual([
      ['manual', 'overdue'],
      ['app', 'ok'],
    ]);
    expect(all.items[0]).toMatchObject({ siteName: 'Lale Sitesi', daysLeft: 0 });

    const metrics: Record<string, number>[] = [];
    const errors: string[] = [];
    const summary = await privacyDeadlineCheck(service, { emit: (m) => metrics.push(m) }, { info: () => {}, error: (m: string) => errors.push(m) });
    expect(summary).toEqual({ open: 2, warning: 0, overdue: 1 });
    expect(metrics[0]).toEqual({ PrivacyRequestsOpen: 2, PrivacyRequestsDueSoon: 0, PrivacyRequestsOverdue: 1 });
    expect(errors[0]).toContain('privacy_requests_overdue');
    // Alarm logunda kisisel veri yok (yalnizca kimlikler).
    expect(errors[0]).not.toContain('Mehmet');
  });
});

describe('adim 8 - /api/privacy ve /api/admin/privacy rotalari', () => {
  function app(role: AuthClaims['role'], over: Partial<AuthClaims> = {}) {
    const { service: legal } = legalSetup();
    const { service: requests } = requestSetup();
    const docs = createMemoryDocumentStore();
    const anonymizer = { listDeparted: async () => ({ items: [], dueIn30Days: 0 }), preview: async () => ({}), manual: async () => ({}) } as never;
    const exporter = { exportsLeft: async () => 3, run: async () => ({}), collect: async () => ({}) } as never;
    const privacyService = createPrivacyService({ legal, requests, exporter, anonymizer, store: () => docs.store, getSiteName: async () => 'Lale Sitesi', now: () => NOW });
    const userId = role === 'resident' ? 'r1' : role === 'platform_admin' ? 'admin' : 'm1';
    const a = createApp({ version: 't', authenticate: () => ({ userId, role, ...(role === 'platform_admin' ? {} : { apartmentId: APT }), ...over }), privacyService });
    const call = async (path: string, init?: { method?: string; body?: unknown }) => {
      const res = await a.request(path, {
        method: init?.method ?? 'GET',
        headers: { 'content-type': 'application/json' },
        ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      });
      return { status: res.status, json: (await res.json().catch(() => null)) as Record<string, unknown> | null, cache: res.headers.get('cache-control') };
    };
    return { call, docs };
  }

  it('sakin: kendi ozeti ve basvurusu; yonetici uclari 403', async () => {
    const { call } = app('resident');
    const me = await call('/api/privacy/me');
    expect(me).toMatchObject({ status: 200, json: { acknowledgements: [], requests: [], exportsLeftToday: 3 }, cache: 'no-store' });
    expect((await call('/api/privacy/me/requests', { method: 'POST', body: { type: 'info', description: 'Hangi verilerim var?' } })).status).toBe(201);
    for (const path of ['/api/privacy/legal-stats', '/api/privacy/notice', '/api/privacy/requests', '/api/privacy/people', '/api/privacy/people/x/anonymize']) {
      expect((await call(path)).status).toBe(403);
    }
    expect((await call('/api/admin/privacy/requests')).status).toBe(403);
  });

  it('yonetici: istatistik, pano PDF (onbellekli) ve basvuru listesi', async () => {
    const { call, docs } = app('apartment_manager');
    expect((await call('/api/privacy/legal-stats')).json).toMatchObject({ siteId: APT, residents: { total: 2 } });
    const notice = await call('/api/privacy/notice');
    expect(notice).toMatchObject({ status: 200, json: { fileName: 'KVKK-aydinlatma-duyurusu.pdf', contentType: 'application/pdf' } });
    await call('/api/privacy/notice');
    const keys = [...docs.objects.keys()];
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(new RegExp(`^apartments/${APT}/documents/kvkk-duyuru-[0-9a-f]{16}\\.pdf$`));
    expect((await call('/api/privacy/requests')).json).toEqual({ items: [] });
  });

  it('platform: tum basvurular ve elle kayit; site rolu erisemez', async () => {
    const admin = app('platform_admin');
    const created = await admin.call('/api/admin/privacy/requests', {
      method: 'POST',
      body: { apartmentId: APT, type: 'erasure', description: 'Dilekçe ile silme talebi.', requesterName: 'Mehmet Kaya' },
    });
    expect(created.status).toBe(201);
    expect((await admin.call('/api/admin/privacy/requests')).json).toMatchObject({ items: [{ channel: 'manual', level: 'ok' }] });
    expect((await admin.call('/api/admin/privacy/legal-stats')).status).toBe(200);
    expect((await app('apartment_manager').call('/api/admin/privacy/requests')).status).toBe(403);
  });
});
