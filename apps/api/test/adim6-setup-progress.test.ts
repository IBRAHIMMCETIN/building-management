import { describe, expect, it, vi } from 'vitest';
import { claimsFromRecord } from '../src/auth/claims.js';
import type { ApartmentRole } from '../src/modules/apartment-roles/types.js';
import { defaultSiteSettings } from '../src/modules/core/service.js';
import { type Site, toKurus } from '../src/modules/core/types.js';
import { resolveFeatures, simpleModeFeatures, withSetupFeatures } from '../src/modules/features/catalog.js';
import { createSiteFeatureReader } from '../src/modules/features/guard.js';
import { withSetupGrantCheck } from '../src/modules/site-setup/guard.js';
import { type SetupProgressDeps, type SetupWriter, createSetupProgressService } from '../src/modules/site-setup/progress.js';
import { createSiteSetupReader } from '../src/workers/notification-worker.js';

const NOW = new Date('2026-11-30T09:00:00.000Z');
const APT = 'site-1';
const ADMIN = 'admin-1';
const MGR = 'mgr-1';

function makeSite(over: Partial<Site> = {}): Site {
  return {
    PK: `APT#${APT}`,
    SK: 'SITE',
    entityType: 'SITE',
    status: 'active',
    siteId: APT,
    tenantId: 't-1',
    name: 'Lale Sitesi',
    type: 'site',
    address: { line1: 'Cd. 1', district: 'Kayapınar', city: 'Diyarbakır' },
    fiscalYearStartMonth: 1,
    settings: { ...defaultSiteSettings(), features: simpleModeFeatures() },
    setup: { status: 'in_progress', startedAt: '2026-11-30T08:00:00Z', startedBy: ADMIN },
    createdAt: '2026-11-30T08:00:00Z',
    createdBy: ADMIN,
    updatedAt: '2026-11-30T08:00:00Z',
    updatedBy: ADMIN,
    version: 1,
    ...over,
  } as Site;
}

const role = (userId: string, over: Partial<ApartmentRole> = {}): ApartmentRole =>
  ({ PK: `APT#${APT}`, SK: `ROLE#${userId}#apartment_manager`, entityType: 'APARTMENT_ROLE', userId, apartmentId: APT, role: 'apartment_manager', status: 'active', startDate: '2026-11-30', createdAt: '', createdBy: '', updatedAt: '', updatedBy: '', version: 3, ...over }) as ApartmentRole;

function world(opts: { site?: Site; roles?: ApartmentRole[]; units?: number; owners?: number; balances?: number; iban?: boolean; invites?: number; loggedIn?: number; notInvited?: number } = {}) {
  let site = opts.site ?? makeSite();
  const saved: { site: Site; expected: number; action: string }[] = [];
  const completed: { site: Site; grants: { record: ApartmentRole; expectedVersion: number }[]; details: unknown }[] = [];
  const units = Array.from({ length: opts.units ?? 0 }, (_, i) => ({ unitId: `u${i}`, status: 'active' }));
  const memberships = Array.from({ length: opts.owners ?? 0 }, (_, i) => ({ unitId: `u${i}`, userId: `p${i}`, relation: 'owner' as const, status: 'active' as const, startDate: '2026-01-01' }));
  const writer: SetupWriter = {
    async saveSetup(next, expected, draft) {
      saved.push({ site: next, expected, action: draft.action });
      site = next;
    },
    async complete(next, _expected, grants, draft) {
      completed.push({ site: next, grants, details: draft.details });
      site = next;
    },
  };
  const deps: Partial<SetupProgressDeps> = {
    getSite: async () => site,
    listUnits: async () => units,
    listMemberships: async () => memberships,
    listRoles: async () => opts.roles ?? [role(ADMIN, { setupGrant: true })],
    listImports: async () => (opts.balances ? [{ status: 'completed', totals: { balances: opts.balances } }] : []),
    listBankProfiles: async () => (opts.iban ? [{ residentVisible: true }] : []),
    inviteStats: async () => ({ invited: opts.invites ?? 0, loggedIn: opts.loggedIn ?? 0, notInvited: opts.notInvited ?? 0 }),
    writer,
    now: () => NOW,
  };
  return { service: createSetupProgressService(deps), saved, completed, current: () => site };
}

describe('Adim 6-2: kurulum kontrol listesi', () => {
  it('canli sitede liste yok (mode: live)', async () => {
    const w = world({ site: makeSite({ setup: undefined }) });
    expect(await w.service.progress(APT)).toEqual({ mode: 'live' });
  });

  it('bos kurulum: daireler ve yonetici zorunlu; platform kurulum yetkisi yonetici sayilmaz', async () => {
    const p = await world().service.progress(APT);
    if (p.mode !== 'setup') throw new Error('setup bekleniyordu');
    expect(p.steps.map((s) => s.key)).toEqual(['units', 'people', 'openingBalances', 'accountChart', 'duesPlan', 'bank', 'team', 'residentInvite']);
    expect(p.steps.find((s) => s.key === 'team')).toMatchObject({ status: 'todo', required: true, confirmable: false, detail: { managers: 0 } });
    expect(p.canComplete).toBe(false);
    expect(p.blockers).toEqual(['units', 'people', 'openingBalances', 'accountChart', 'duesPlan', 'bank', 'team']);
  });

  it('adimlar mevcut veriden kendiliginden tamamlanir', async () => {
    const site = makeSite({ settings: { ...defaultSiteSettings(), monthlyDuesPlan: { enabled: true, totalAmount: toKurus(1_500_000), distributionKey: 'equal', liableParty: 'occupant' } } });
    const p = await world({ site, units: 3, owners: 3, balances: 2, iban: true, roles: [role(ADMIN, { setupGrant: true }), role(MGR)] }).service.progress(APT);
    if (p.mode !== 'setup') throw new Error('setup bekleniyordu');
    const status = Object.fromEntries(p.steps.map((s) => [s.key, s.status]));
    expect(status).toMatchObject({ units: 'done', people: 'done', openingBalances: 'done', duesPlan: 'done', bank: 'done', team: 'done', accountChart: 'todo' });
    expect(p.blockers).toEqual(['accountChart']);
  });

  it('maliki olmayan daire sayilir; bos birakilabilen adim gerekceyle onaylanir ve geri alinir (denetimli)', async () => {
    const w = world({ units: 3, owners: 2 });
    let p = await w.service.progress(APT);
    if (p.mode !== 'setup') throw new Error();
    expect(p.steps.find((s) => s.key === 'people')?.detail).toMatchObject({ unitsWithoutOwner: 1 });
    p = await w.service.confirm(MGR, APT, 'people', { note: 'B-4 malik bilgisi bekleniyor' });
    if (p.mode !== 'setup') throw new Error();
    expect(p.steps.find((s) => s.key === 'people')).toMatchObject({ status: 'confirmed', confirmation: { by: MGR, note: 'B-4 malik bilgisi bekleniyor' } });
    expect(w.saved[0]).toMatchObject({ action: 'site.setup_step_confirmed', expected: 1 });
    p = await w.service.reopen(MGR, APT, 'people');
    if (p.mode !== 'setup') throw new Error();
    expect(p.steps.find((s) => s.key === 'people')?.status).toBe('todo');
    expect(w.saved[1]?.action).toBe('site.setup_step_reopened');
  });

  it('daireler ve yonetici onayla gecilemez; bilinmeyen adim reddedilir; canli sitede onay yok', async () => {
    const w = world();
    await expect(w.service.confirm(MGR, APT, 'team', {})).rejects.toMatchObject({ field: 'step' });
    await expect(w.service.confirm(MGR, APT, 'units', {})).rejects.toMatchObject({ field: 'step' });
    await expect(w.service.confirm(MGR, APT, 'x', {})).rejects.toMatchObject({ field: 'step' });
    await expect(world({ site: makeSite({ setup: undefined }) }).service.confirm(MGR, APT, 'bank', {})).rejects.toMatchObject({ code: 'conflict' });
  });
});

describe('Adim 6-3: kurulumu tamamla', () => {
  const ready = () => {
    const w = world({ units: 2, owners: 2, roles: [role(ADMIN, { setupGrant: true }), role(MGR)] });
    return w;
  };

  it('eksik adim varken tamamlanamaz', async () => {
    await expect(ready().service.complete(MGR, APT)).rejects.toMatchObject({ code: 'conflict' });
  });

  it('tamamlaninca site canli, platform kurulum yetkisi atomik olarak biter; gercek yonetici dokunulmaz', async () => {
    const w = ready();
    for (const key of ['openingBalances', 'accountChart', 'duesPlan', 'bank']) await w.service.confirm(MGR, APT, key, {});
    const r = await w.service.complete(MGR, APT);
    expect(r).toMatchObject({ setup: { status: 'completed', completedBy: MGR }, endedSetupGrants: 1 });
    const c = w.completed[0]!;
    expect(c.site.setup).toMatchObject({ status: 'completed', completedAt: NOW.toISOString() });
    expect(c.grants).toEqual([
      { record: expect.objectContaining({ userId: ADMIN, setupGrant: true, status: 'inactive', endDate: '2026-11-30', endReason: 'Kurulum tamamlandı', version: 4 }), expectedVersion: 3 },
    ]);
    expect(c.details).toMatchObject({ endedSetupGrants: [ADMIN], confirmed: ['openingBalances', 'accountChart', 'duesPlan', 'bank'] });
    expect(await w.service.progress(APT)).toMatchObject({ mode: 'live', setup: { status: 'completed' } });
    await expect(w.service.complete(MGR, APT)).rejects.toMatchObject({ code: 'conflict' });
  });
});

describe('Adim 6-3: kurulum yetkisi token korumasi', () => {
  it('setup_grant claim i okunur', () => {
    expect(claimsFromRecord({ sub: ADMIN, role: 'apartment_manager', apartmentId: APT, setup_grant: 'true' })).toMatchObject({ setupGrant: true });
    expect(claimsFromRecord({ sub: MGR, role: 'apartment_manager', apartmentId: APT })).not.toHaveProperty('setupGrant');
  });

  it('isaretli token her istekte yetkiye karsi dogrulanir; isaretsiz token kontrol edilmez', async () => {
    const check = vi.fn(async () => false);
    const c = {} as never;
    const marked = withSetupGrantCheck(() => ({ userId: ADMIN, role: 'apartment_manager', apartmentId: APT, setupGrant: true }), check);
    expect(await marked(c)).toBeNull();
    check.mockResolvedValueOnce(true);
    expect(await marked(c)).toMatchObject({ userId: ADMIN });
    const plain = withSetupGrantCheck(() => ({ userId: MGR, role: 'apartment_manager', apartmentId: APT }), check);
    check.mockClear();
    expect(await plain(c)).toMatchObject({ userId: MGR });
    expect(check).not.toHaveBeenCalled();
    expect(await withSetupGrantCheck(() => ({ userId: ADMIN, role: 'observer', apartmentId: APT, setupGrant: true }), async () => true)(c)).toBeNull();
  });
});

describe('Adim 6-2: kurulumda toplu aktarim ve bildirim kapisi', () => {
  it('sade modda kapali toplu aktarim kurulum suresince acik sayilir', async () => {
    expect(resolveFeatures(simpleModeFeatures())['modules.bulkImport']).toBe(false);
    expect(withSetupFeatures(resolveFeatures(simpleModeFeatures()), true)['modules.bulkImport']).toBe(true);
    const reader = createSiteFeatureReader({ getSite: async () => makeSite(), ttlMs: 0 });
    expect((await reader.resolve(APT))['modules.bulkImport']).toBe(true);
    const live = createSiteFeatureReader({ getSite: async () => makeSite({ setup: { status: 'completed', startedAt: '', startedBy: ADMIN } }), ttlMs: 0 });
    expect((await live.resolve(APT))['modules.bulkImport']).toBe(false);
  });

  it('bildirim worker i kurulum durumunu okur (onbellekli)', async () => {
    const getSite = vi.fn(async () => makeSite());
    const inSetup = createSiteSetupReader(getSite);
    expect(await inSetup(APT)).toBe(true);
    expect(await inSetup(APT)).toBe(true);
    expect(getSite).toHaveBeenCalledTimes(1);
    expect(await createSiteSetupReader(async () => undefined)(APT)).toBe(false);
  });
});

describe('Adim 6-2: kurulumdaki sitede bildirim gonderilmez', () => {
  it('olay islenmis sayilir, hicbir kanaldan gonderim yok', async () => {
    const { createNotificationWorker } = await import('../src/workers/notification-worker.js');
    const { buildEvent } = await import('../src/events/publisher.js');
    const { staticSiteFeatureReader } = await import('../src/modules/features/guard.js');
    const sent: unknown[] = [];
    const processed: unknown[] = [];
    const list = vi.fn(async () => []);
    const worker = createNotificationWorker({
      memberships: { list } as never,
      roles: { list: async () => [] } as never,
      features: staticSiteFeatureReader(),
      notifier: { channel: 'test', send: async (n) => void sent.push(n) },
      push: null,
      whatsapp: null,
      siteInSetup: async () => true,
      isProcessed: async () => false,
      markProcessed: async (_apt, _id, info) => void processed.push(info),
      now: () => NOW,
      log: { info: () => {}, error: () => {} },
    });
    const event = buildEvent({ eventId: 'ANN:1', type: 'ANNOUNCEMENT_PUBLISHED', apartmentId: APT, actorId: MGR, payload: { announcementId: 'a1', title: 'Su kesintisi', blockIds: [] } } as never);
    expect(await worker({ Records: [{ messageId: 'm1', body: JSON.stringify(event) }] })).toEqual({ batchItemFailures: [] });
    expect(sent).toEqual([]);
    expect(list).not.toHaveBeenCalled();
    expect(processed).toEqual([{ type: 'ANNOUNCEMENT_PUBLISHED', recipients: 0 }]);
  });
});

describe('Adim 6-4 / 6-5: platform ozeti ve davet adimi', () => {
  it('davet gonderildiyse sakin daveti adimi tamam; platform ozeti yalnizca sayilar', async () => {
    const w = world({ units: 4, owners: 3, invites: 2, roles: [role(ADMIN, { setupGrant: true }), role(MGR)] });
    const p = await w.service.progress(APT);
    if (p.mode !== 'setup') throw new Error();
    expect(p.steps.find((s) => s.key === 'residentInvite')).toMatchObject({ status: 'done', detail: { invited: 2 } });
    const s = await w.service.platformSummary(APT);
    expect(s).toEqual({ siteId: APT, stepsDone: 3, stepsTotal: 8, canComplete: false, units: 4, people: 3, unitsWithoutOwner: 1, managers: 1, invited: 2 });
    expect(JSON.stringify(s)).not.toMatch(/Lale|p0|mgr-1|admin-1/);
    expect(await world({ site: makeSite({ setup: undefined }) }).service.platformSummary(APT)).toBeUndefined();
  });
});

describe('Adim 6 UX: davet gidecek kimse kalmadiysa davet adimi kendiliginden tamam', () => {
  it('herkes giris yaptiysa tamam; davet bekleyen varsa yapilacak; hic sakin yoksa yapilacak', async () => {
    const stepOf = async (o: { loggedIn?: number; notInvited?: number; invites?: number }) => {
      const p = await world({ units: 1, owners: 1, ...o }).service.progress(APT);
      if (p.mode !== 'setup') throw new Error();
      return p.steps.find((s) => s.key === 'residentInvite');
    };
    expect(await stepOf({ loggedIn: 1, notInvited: 0 })).toMatchObject({ status: 'done', detail: { invited: 0, loggedIn: 1, notInvited: 0 } });
    expect((await stepOf({ loggedIn: 1, notInvited: 2 }))?.status).toBe('todo');
    expect((await stepOf({}))?.status).toBe('todo');
    expect((await stepOf({ invites: 1, notInvited: 5 }))?.status).toBe('done');
  });
});
