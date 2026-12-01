import { describe, expect, it, vi } from 'vitest';
import { staticSiteFeatureReader } from '../src/modules/features/guard.js';
import { InviteError } from '../src/modules/resident-invites/errors.js';
import { createResidentInviteService, type InviteDeps } from '../src/modules/resident-invites/service.js';
import { createMemoryInviteStore } from '../src/modules/resident-invites/store.js';
import { createWhatsAppChannel } from '../src/modules/whatsapp/channel.js';
import { createMockWhatsAppProvider, loadWhatsAppTemplateMode, withTemplateTestMode } from '../src/modules/whatsapp/provider.js';
import { createMemoryDeferredStore, createMemoryWhatsAppQuota } from '../src/modules/whatsapp/quota.js';
import { createMemoryWhatsAppStore } from '../src/modules/whatsapp/store.js';
import { WHATSAPP_TEMPLATES, inviteMessage, phoneChangedMessage } from '../src/modules/whatsapp/templates.js';

const NOW = new Date('2026-11-30T09:00:00.000Z');
const APT = 'site-1';
const MGR = 'mgr-1';
const quiet = { info: () => {}, error: () => {} };

function channelWorld(opts: { dailyLimit?: number } = {}) {
  const provider = createMockWhatsAppProvider({ log: quiet });
  const store = createMemoryWhatsAppStore();
  const quota = createMemoryWhatsAppQuota({ dailyLimit: opts.dailyLimit ?? 250, otpReserve: 0 });
  const deferred = createMemoryDeferredStore();
  const preferences = { get: vi.fn(async () => ({})) };
  const channel = createWhatsAppChannel({
    provider,
    store,
    features: staticSiteFeatureReader({ 'channels.whatsapp': false }),
    preferences: preferences as never,
    core: { getSite: async () => undefined, listUnits: async () => [], listBlocks: async () => [] } as never,
    quota,
    deferred,
    concurrency: 1,
    now: () => NOW,
    log: quiet,
  });
  return { channel, provider, store, quota, deferred, preferences };
}

describe('Adim 6-5: sablonlar ve test modu', () => {
  it('davet ve numara degisti sablonlari: site adi tek parametre', () => {
    expect(WHATSAPP_TEMPLATES.yonesist_davet.params).toEqual(['siteName']);
    expect(inviteMessage('Lale Sitesi')).toEqual({ name: 'yonesist_davet', language: 'tr', params: ['Lale Sitesi'] });
    expect(phoneChangedMessage('Lale\nSitesi')).toEqual({ name: 'yonesist_numara_degisti', language: 'tr', params: ['Lale Sitesi'] });
  });

  it('WHATSAPP_TEMPLATE_MODE: varsayilan production; test yalnizca saglayici aciksa', () => {
    expect(loadWhatsAppTemplateMode({})).toBe('production');
    expect(loadWhatsAppTemplateMode({ WHATSAPP_TEMPLATE_MODE: 'test', WHATSAPP_PROVIDER: 'meta' })).toBe('test');
    expect(() => loadWhatsAppTemplateMode({ WHATSAPP_TEMPLATE_MODE: 'test' })).toThrow(/WHATSAPP_TEMPLATE_MODE=test/);
    expect(() => loadWhatsAppTemplateMode({ WHATSAPP_TEMPLATE_MODE: 'x', WHATSAPP_PROVIDER: 'meta' })).toThrow(/Gecersiz/);
  });

  it('test modu: sablonlu mesaj hello_world olarak gider, gercek ad loglanir', async () => {
    const inner = createMockWhatsAppProvider({ log: quiet });
    const infos: string[] = [];
    const p = withTemplateTestMode(inner, { info: (m: string) => infos.push(m) });
    await p.send({ to: '+905321234567', message: inviteMessage('Lale Sitesi') });
    expect(inner.sent[0]?.message).toEqual({ kind: 'static', name: 'hello_world', language: 'en_US' });
    expect(JSON.parse(infos[0] as string)).toMatchObject({ msg: 'whatsapp_template_test_mode', template: 'yonesist_davet' });
  });
});

describe('Adim 6-5: kanalin dogrudan gonderimi', () => {
  it('riza / channels.whatsapp kapisi yok; teslim kaydi yazilir; ikinci kez gonderilmez', async () => {
    const w = channelWorld();
    const r = await w.channel.sendDirect(APT, 'INVITE:u1:1', [{ userId: 'u1', phone: '0532 123 45 67', message: inviteMessage('Lale') }]);
    expect(r).toMatchObject({ considered: 1, sent: 1 });
    expect(w.preferences.get).not.toHaveBeenCalled();
    expect(w.provider.sent[0]?.to).toBe('+905321234567');
    expect(await w.store.getDelivery(APT, 'INVITE:u1:1', 'u1')).toMatchObject({ status: 'sent', template: 'yonesist_davet' });
    expect(await w.channel.sendDirect(APT, 'INVITE:u1:1', [{ userId: 'u1', phone: '05321234567', message: inviteMessage('Lale') }])).toMatchObject({ alreadySent: 1, sent: 0 });
  });

  it('gecersiz numara atlanir; kota dolunca ertesi gune numarasiyla ertelenir ve oradan gider', async () => {
    const w = channelWorld({ dailyLimit: 1 });
    expect(await w.channel.sendDirect(APT, 'E0', [{ userId: 'u0', phone: '0212 111 22 33', message: inviteMessage('Lale') }])).toMatchObject({ skipped: { invalid_phone: 1 } });
    await w.channel.sendDirect(APT, 'E1', [{ userId: 'u1', phone: '05321234567', message: inviteMessage('Lale') }]);
    const r = await w.channel.sendDirect(APT, 'E2', [{ userId: 'u2', phone: '05331234567', message: inviteMessage('Lale') }]);
    expect(r.deferred).toBe(1);
    const [day] = [...w.deferred.days.keys()];
    const record = [...(w.deferred.days.get(day as string)?.values() ?? [])][0];
    expect(record).toMatchObject({ userId: 'u2', phone: '+905331234567', message: { name: 'yonesist_davet' } });
  });
});

// ---------------------------------------------------------------------------
// Davet servisi
// ---------------------------------------------------------------------------

function inviteWorld(opts: { phoneOtp?: boolean; channel?: boolean; people?: number } = {}) {
  const cw = channelWorld();
  const invites = createMemoryInviteStore();
  const audits: unknown[] = [];
  const clock = { now: NOW };
  const n = opts.people ?? 3;
  const people = [
    ...Array.from({ length: n }, (_, i) => ({ userId: `u${i}`, fullName: `Sakin ${i}`, phone: `+90532${String(i).padStart(7, '0')}` })),
    { userId: 'nophone', fullName: 'Telefonsuz', phone: undefined },
    { userId: 'former', fullName: 'Ayrilan', phone: '+905320009999' },
  ];
  const memberships = [
    ...Array.from({ length: n }, (_, i) => ({ userId: `u${i}`, relation: 'owner' as const, status: 'active' as const, startDate: '2026-01-01' })),
    { userId: 'nophone', relation: 'tenant' as const, status: 'active' as const, startDate: '2026-01-01' },
    { userId: 'former', relation: 'tenant' as const, status: 'inactive' as const, startDate: '2025-01-01', endDate: '2026-06-01' },
  ];
  const deps: Partial<InviteDeps> & Pick<InviteDeps, 'channel' | 'deliveries' | 'features'> = {
    invites,
    channel: () => (opts.channel === false ? null : cw.channel),
    deliveries: () => cw.store,
    features: staticSiteFeatureReader({ 'auth.phoneOtp': opts.phoneOtp ?? true }),
    getSite: async () => ({ name: 'Lale Sitesi' }),
    listPeople: async () => people,
    listMemberships: async () => memberships,
    audit: async (d) => void audits.push(d),
    now: () => clock.now,
    log: quiet,
  };
  return { service: createResidentInviteService(deps), invites, audits, clock, cw };
}

describe('Adim 6-5: sakin davetleri', () => {
  it('liste: guncel sakinler, maskeli numara, telefonsuz ayri; ayrilan sakin yok', async () => {
    const w = inviteWorld();
    const l = await w.service.list(APT);
    expect(l.items.map((i) => i.userId).sort()).toEqual(['nophone', 'u0', 'u1', 'u2']);
    expect(l.items.find((i) => i.userId === 'u0')).toMatchObject({ status: 'not_invited', eligible: true, relations: ['owner'] });
    expect(l.items.find((i) => i.userId === 'u0')?.phone).not.toContain('5320000000');
    expect(l.items.find((i) => i.userId === 'nophone')).toMatchObject({ status: 'no_phone', eligible: false });
    expect(l.summary).toMatchObject({ total: 4, eligible: 3, invited: 0 });
    expect(l.attestation.text).toContain('WhatsApp');
  });

  it('beyan zorunlu; telefonla giris kapaliysa 403; WhatsApp kapaliysa 503', async () => {
    await expect(inviteWorld().service.send({ apartmentId: APT, userId: MGR }, {})).rejects.toBeInstanceOf(InviteError);
    await expect(inviteWorld({ phoneOtp: false }).service.send({ apartmentId: APT, userId: MGR }, { attestation: true })).rejects.toMatchObject({ feature: 'auth.phoneOtp' });
    await expect(inviteWorld({ channel: false }).service.send({ apartmentId: APT, userId: MGR }, { attestation: true })).rejects.toMatchObject({ code: 'whatsapp_unavailable', httpStatus: 503 });
  });

  it('gonderim: davet sablonu giris numarasina; beyan denetime; durum gonderildi -> girdi', async () => {
    const w = inviteWorld();
    const r = await w.service.send({ apartmentId: APT, userId: MGR }, { attestation: true });
    expect(r).toMatchObject({ processed: 3, sent: 3, remaining: 0 });
    expect(w.cw.provider.sent.map((s) => s.message.name)).toEqual(['yonesist_davet', 'yonesist_davet', 'yonesist_davet']);
    expect(w.audits[0]).toMatchObject({ apartmentId: APT, action: 'person.whatsapp_invite', actorId: MGR, details: { requested: 3, sent: 3, attestation: { by: MGR, version: expect.any(String) } } });
    await w.invites.markSeen('u1', NOW);
    const l = await w.service.list(APT);
    expect(l.items.find((i) => i.userId === 'u0')).toMatchObject({ status: 'sent', sentCount: 1, eligible: false, nextAllowedAt: '2026-12-07T09:00:00.000Z' });
    expect(l.items.find((i) => i.userId === 'u1')?.status).toBe('logged_in');
    expect(await w.service.countInvited(APT)).toBe(3);
  });

  it('kisi basina 7 gunde bir: erken tekrar gonderilmez, 7 gun sonra gider; giris yapan tekrar davet edilmez', async () => {
    const w = inviteWorld();
    await w.service.send({ apartmentId: APT, userId: MGR }, { attestation: true });
    expect(await w.service.send({ apartmentId: APT, userId: MGR }, { attestation: true })).toMatchObject({ processed: 0, sent: 0 });
    await w.invites.markSeen('u2', NOW);
    w.clock.now = new Date(NOW.getTime() + 7 * 86_400_000);
    const r = await w.service.send({ apartmentId: APT, userId: MGR }, { attestation: true });
    expect(r).toMatchObject({ processed: 2, sent: 2 });
  });

  it('istek basina en fazla 50 kisi; kalan bildirilir; userIds ile secim', async () => {
    const w = inviteWorld({ people: 60 });
    expect(await w.service.send({ apartmentId: APT, userId: MGR }, { attestation: true })).toMatchObject({ processed: 50, remaining: 10 });
    expect(await w.service.send({ apartmentId: APT, userId: MGR }, { attestation: true, userIds: ['u55'] })).toMatchObject({ processed: 1, remaining: 0 });
  });

  it('numara degisti: ESKI numaraya bilgi; ayni / eksik numarada gonderilmez; hata akisi bozmaz', async () => {
    const w = inviteWorld();
    await w.service.notifyPhoneChanged({ apartmentId: APT, userId: 'u0', oldPhone: '05320000000', newPhone: '+905339998877' });
    expect(w.cw.provider.sent).toEqual([{ to: '+905320000000', message: { name: 'yonesist_numara_degisti', language: 'tr', params: ['Lale Sitesi'] } }]);
    await w.service.notifyPhoneChanged({ apartmentId: APT, userId: 'u0', oldPhone: '+905339998877', newPhone: '05339998877' });
    await w.service.notifyPhoneChanged({ apartmentId: undefined, userId: 'u0', oldPhone: '05320000000', newPhone: '05339998877' });
    expect(w.cw.provider.sent).toHaveLength(1);
    const broken = createResidentInviteService({ channel: () => ({ sendDirect: async () => Promise.reject(new Error('meta')) }), deliveries: () => null, features: staticSiteFeatureReader(), getSite: async () => undefined, log: quiet });
    await expect(broken.notifyPhoneChanged({ apartmentId: APT, userId: 'u0', oldPhone: '05320000000', newPhone: '05339998877' })).resolves.toBeUndefined();
  });
});

describe('Adim 6-5: ilk oturum isareti', () => {
  it('baglam listesi acilisinda kullanici basina bir kez yazilir', async () => {
    const { createMeService } = await import('../src/modules/me/service.js');
    const markSeen = vi.fn(async () => {});
    const me = createMeService({ loadGrantItems: async () => [], loadNames: async () => ({ sites: new Map(), units: new Map() }), now: () => NOW, markSeen });
    const identity = { userId: 'u1', groups: [], claims: null };
    await me.contexts(identity);
    await me.contexts(identity);
    expect(markSeen).toHaveBeenCalledTimes(1);
    expect(markSeen).toHaveBeenCalledWith('u1');
  });
});

describe('Adim 6 UX: davet ozeti (kurulum adimi icin)', () => {
  it('giris yapan, davet edilen ve bekleyen sakinler ayri sayilir; ayrilan ve telefonsuz sayilmaz', async () => {
    const w = inviteWorld();
    expect(await w.service.stats(APT)).toEqual({ invited: 0, loggedIn: 0, notInvited: 3 });
    await w.invites.markSeen('u0', NOW);
    await w.service.send({ apartmentId: APT, userId: MGR }, { attestation: true, userIds: ['u1'] });
    expect(await w.service.stats(APT)).toEqual({ invited: 1, loggedIn: 1, notInvited: 1 });
    await w.invites.markSeen('u2', NOW);
    await w.invites.markSeen('u1', NOW);
    expect(await w.service.stats(APT)).toMatchObject({ loggedIn: 3, notInvited: 0 });
  });
});
