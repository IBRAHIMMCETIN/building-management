import { describe, expect, it, vi } from 'vitest';
import type { ApartmentRole } from '../src/modules/apartment-roles/types.js';
import { defaultSiteSettings } from '../src/modules/core/service.js';
import { type Site, isSiteInSetup } from '../src/modules/core/types.js';
import { resolveFeatures, simpleModeFeatures, withSetupFeatures } from '../src/modules/features/catalog.js';
import { staticSiteFeatureReader } from '../src/modules/features/guard.js';
import { createResidentInviteService } from '../src/modules/resident-invites/service.js';
import { createMemoryInviteStore } from '../src/modules/resident-invites/store.js';
import { type SetupWriter, createSetupProgressService } from '../src/modules/site-setup/progress.js';
import { createWhatsAppChannel } from '../src/modules/whatsapp/channel.js';
import { createMockWhatsAppProvider } from '../src/modules/whatsapp/provider.js';
import { createMemoryDeferredStore, createMemoryWhatsAppQuota } from '../src/modules/whatsapp/quota.js';
import { createMemoryWhatsAppStore } from '../src/modules/whatsapp/store.js';
import { createSiteSetupReader } from '../src/workers/notification-worker.js';

/**
 * Adim 6-6: kurulumun bastan sona akisi tek senaryoda (servisler ayni bellek ici veriyi paylasir):
 * kontrol listesi -> gerekceli onaylar -> sakin daveti (WhatsApp) -> ilk giris -> "Kurulumu tamamla" -> canli site.
 */
const NOW = new Date('2026-11-30T09:00:00.000Z');
const APT = 'site-1';
const ADMIN = 'admin-1';
const MGR = 'mgr-1';
const quiet = { info: () => {}, error: () => {} };

const role = (userId: string, over: Partial<ApartmentRole> = {}): ApartmentRole =>
  ({ PK: `APT#${APT}`, SK: `ROLE#${userId}#apartment_manager`, entityType: 'APARTMENT_ROLE', userId, apartmentId: APT, role: 'apartment_manager', status: 'active', startDate: '2026-11-30', createdAt: '', createdBy: '', updatedAt: '', updatedBy: '', version: 1, ...over }) as ApartmentRole;

function lifecycleWorld() {
  let site = {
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
  } as Site;
  const units = [0, 1].map((i) => ({ unitId: `u${i}`, status: 'active' }));
  const memberships = [0, 1].map((i) => ({ unitId: `u${i}`, userId: `p${i}`, relation: 'owner' as const, status: 'active' as const, startDate: '2026-01-01' }));
  const people = [0, 1].map((i) => ({ userId: `p${i}`, fullName: `Sakin ${i}`, phone: `+90532000000${i}` }));
  const audits: { action: string }[] = [];

  const provider = createMockWhatsAppProvider({ log: quiet });
  const store = createMemoryWhatsAppStore();
  const channel = createWhatsAppChannel({
    provider,
    store,
    features: staticSiteFeatureReader({ 'channels.whatsapp': false }),
    preferences: { get: vi.fn(async () => ({})) } as never,
    core: { getSite: async () => undefined, listUnits: async () => [], listBlocks: async () => [] } as never,
    quota: createMemoryWhatsAppQuota({ dailyLimit: 250, otpReserve: 0 }),
    deferred: createMemoryDeferredStore(),
    concurrency: 1,
    now: () => NOW,
    log: quiet,
  });
  const inviteStore = createMemoryInviteStore();
  const invites = createResidentInviteService({
    invites: inviteStore,
    channel: () => channel,
    deliveries: () => store,
    features: staticSiteFeatureReader({ 'auth.phoneOtp': true }),
    getSite: async () => site,
    listPeople: async () => people,
    listMemberships: async () => memberships,
    audit: async (d) => void audits.push(d as { action: string }),
    now: () => NOW,
    log: quiet,
  });
  const writer: SetupWriter = {
    async saveSetup(next, _expected, draft) {
      audits.push({ action: draft.action });
      site = next;
    },
    async complete(next, _expected, _grants, draft) {
      audits.push({ action: draft.action });
      site = next;
    },
  };
  const progress = createSetupProgressService({
    getSite: async () => site,
    listUnits: async () => units,
    listMemberships: async () => memberships,
    listRoles: async () => [role(ADMIN, { setupGrant: true }), role(MGR)],
    listImports: async () => [],
    listBankProfiles: async () => [],
    inviteStats: (id) => invites.stats(id),
    writer,
    now: () => NOW,
  });
  return { progress, invites, inviteStore, provider, audits, site: () => site };
}

const stepStatus = async (w: ReturnType<typeof lifecycleWorld>) => {
  const p = await w.progress.progress(APT);
  if (p.mode !== 'setup') throw new Error('site kurulumda olmali');
  return { p, status: Object.fromEntries(p.steps.map((s) => [s.key, s.status])) };
};

describe('Adim 6-6: kurulum yasam dongusu (uctan uca)', () => {
  it('liste -> onaylar -> davet -> ilk giris -> tamamla -> canli site; kapilar kalkar', async () => {
    const w = lifecycleWorld();
    const setupReader = createSiteSetupReader(async () => w.site(), 0);

    // 1) Baslangic: daireler, kisiler ve yonetici hazir; bos kalabilecek adimlar bekliyor.
    let { p, status } = await stepStatus(w);
    expect(status).toMatchObject({ units: 'done', people: 'done', team: 'done', residentInvite: 'todo' });
    expect(p.blockers).toEqual(['openingBalances', 'accountChart', 'duesPlan', 'bank']);
    expect(await setupReader(APT)).toBe(true);
    expect(withSetupFeatures(resolveFeatures(simpleModeFeatures()), isSiteInSetup(w.site()))['modules.bulkImport']).toBe(true);

    // 2) Gerekceli onaylar (denetimli) -> tamamlanabilir; davet istege bagli oldugu icin engel degil.
    for (const key of ['openingBalances', 'accountChart', 'duesPlan', 'bank']) await w.progress.confirm(MGR, APT, key, { note: 'Pilot: sonra girilecek' });
    ({ p, status } = await stepStatus(w));
    expect(p.canComplete).toBe(true);
    expect(status.residentInvite).toBe('todo');

    // 3) Sakin daveti: beyanla iki kisiye WhatsApp; adim kendiliginden tamam.
    const sent = await w.invites.send({ apartmentId: APT, userId: MGR }, { attestation: true });
    expect(sent).toMatchObject({ processed: 2, sent: 2, remaining: 0 });
    expect(w.provider.sent.map((s) => s.to).sort()).toEqual(['+905320000000', '+905320000001']);
    ({ status } = await stepStatus(w));
    expect(status.residentInvite).toBe('done');

    // 4) Ilk giris: liste "Giris yapti" gosterir; ayni kisiye yeniden davet gitmez.
    await w.inviteStore.markSeen('p0', NOW);
    const list = await w.invites.list(APT);
    expect(list.items.find((i) => i.userId === 'p0')).toMatchObject({ status: 'logged_in', eligible: false });
    expect(await w.invites.send({ apartmentId: APT, userId: MGR }, { attestation: true })).toMatchObject({ processed: 0 });

    // 5) Tamamla: site canli; kurulum yetkisi biter; bildirim ve ozellik kapilari kalkar.
    const done = await w.progress.complete(MGR, APT);
    expect(done).toMatchObject({ setup: { status: 'completed' }, endedSetupGrants: 1 });
    expect(await w.progress.progress(APT)).toMatchObject({ mode: 'live' });
    expect(await setupReader(APT)).toBe(false);
    expect(withSetupFeatures(resolveFeatures(simpleModeFeatures()), isSiteInSetup(w.site()))['modules.bulkImport']).toBe(false);

    // Denetim izi: her onay, davet ve tamamlama kaydi sirasiyla.
    expect(w.audits.map((a) => a.action)).toEqual([
      'site.setup_step_confirmed',
      'site.setup_step_confirmed',
      'site.setup_step_confirmed',
      'site.setup_step_confirmed',
      'person.whatsapp_invite',
      'site.setup_completed',
    ]);
  });
});
