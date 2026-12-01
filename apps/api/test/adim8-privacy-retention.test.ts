/**
 * Adim 8-4 - saklama sureleri ve anonimlestirme: ayrilistan 90 gun sonra iletisim / giris, son mali
 * hareketten 10 yil sonra ad; bakiye varsa dokunulmaz; elle anonimlestirme iki adimli ve gerekceli;
 * gunluk `privacy_retention` isi.
 */
import { describe, expect, it, vi } from 'vitest';
import type { ApartmentRole } from '../src/modules/apartment-roles/types.js';
import { type AccountSlice, type AnonymizerPorts, anonymousLabel, createAnonymizer } from '../src/modules/privacy/anonymize.js';
import { ANONYMIZE_CONFIRM_TEXT } from '../src/modules/privacy/catalog.js';
import { MAX_EXPIRE_PER_RUN, type RetentionPorts, createRetention } from '../src/modules/privacy/retention.js';
import type { Person } from '../src/modules/residents/repository.js';
import { createSchedulerWorker } from '../src/workers/scheduler-worker.js';

const APT = 'apt-1';
const NOW = new Date('2026-12-01T09:00:00.000Z');

const person = (userId: string, over: Partial<Person> = {}): Person =>
  ({
    PK: `APT#${APT}`,
    SK: `PERSON#${userId}`,
    entityType: 'PERSON',
    apartmentId: APT,
    userId,
    fullName: `Kişi ${userId}`,
    email: `${userId}@ornek.com`,
    phone: '+905321234567',
    createdAt: '2020-01-01T00:00:00.000Z',
    createdBy: 'seed',
    updatedAt: '2020-01-01T00:00:00.000Z',
    updatedBy: 'seed',
    version: 1,
    ...over,
  }) as Person;

const membership = (userId: string, status: string, startDate: string, endDate?: string) => ({ userId, status, startDate, ...(endDate ? { endDate } : {}) }) as never;

const role = (userId: string, over: Partial<ApartmentRole> = {}): ApartmentRole =>
  ({
    PK: `APT#${APT}`,
    SK: `ROLE#${userId}`,
    entityType: 'APARTMENT_ROLE',
    userId,
    apartmentId: APT,
    role: 'building_staff',
    status: 'ended',
    startDate: '2024-01-01',
    endDate: '2026-08-01',
    fullName: 'Görevli Ad',
    displayName: 'Görevli Ad - Kapıcı',
    email: 'gorevli@ornek.com',
    phone: '+905339876543',
    createdAt: '2024-01-01T00:00:00.000Z',
    createdBy: 'seed',
    updatedAt: '2024-01-01T00:00:00.000Z',
    updatedBy: 'seed',
    version: 4,
    ...over,
  }) as ApartmentRole;

function ports(data: {
  people: Person[];
  memberships?: never[];
  roles?: ApartmentRole[];
  accounts?: AccountSlice[];
  otherSiteGrants?: string[];
}) {
  const people = new Map(data.people.map((p) => [p.userId, p]));
  const writes: Parameters<AnonymizerPorts['writeErasure']>[0][] = [];
  const p = {
    getPerson: vi.fn(async (_a: string, id: string) => people.get(id)),
    listPeople: vi.fn(async () => [...people.values()]),
    listMemberships: vi.fn(async () => data.memberships ?? []),
    listRoles: vi.fn(async () => data.roles ?? []),
    listAccounts: vi.fn(async () => data.accounts ?? []),
    hasOtherSiteGrants: vi.fn(async (id: string) => (data.otherSiteGrants ?? []).includes(id)),
    writeErasure: vi.fn(async (input: Parameters<AnonymizerPorts['writeErasure']>[0]) => {
      writes.push(input);
      people.set(input.person.userId, input.person);
    }),
    releasePhone: vi.fn(async () => {}),
    expireInviteMarkers: vi.fn(async () => {}),
    deleteLogin: vi.fn(async () => {}),
    now: () => NOW,
  } satisfies AnonymizerPorts;
  return { ports: p, writes, people };
}

const account = (userId: string, balance: number, updatedAt = '2026-08-01T10:00:00.000Z'): AccountSlice => ({ accountId: `acc-${userId}`, balance, holder: { userIds: [userId] }, updatedAt });

describe('adim 8-4 - otomatik saklama asamalari', () => {
  it('ayrilistan 90 gun gecmeden dokunulmaz; gectikten sonra iletisim / giris silinir, ad kalir', async () => {
    const t = ports({
      people: [person('gone'), person('recent'), person('current')],
      memberships: [
        membership('gone', 'ended', '2023-01-01', '2026-08-01'), // 122 gun once
        membership('recent', 'ended', '2023-01-01', '2026-10-01'), // 61 gun once
        membership('current', 'active', '2023-01-01'),
      ],
      accounts: [account('gone', 0), account('recent', 0), account('current', 5000)],
    });
    const anonymizer = createAnonymizer(t.ports);
    expect(await anonymizer.runSite(APT)).toEqual({ contact: 1, name: 0, failed: 0 });
    expect(t.writes).toHaveLength(1);
    const written = t.writes[0]!;
    expect(written.person.userId).toBe('gone');
    expect(written.person.email).toBeUndefined();
    expect(written.person.phone).toBeUndefined();
    expect(written.person.fullName).toBe('Kişi gone');
    expect(written.expectedVersion).toBe(1);
    expect(written.person.version).toBe(2);
    expect(written.audit).toMatchObject({ action: 'person.anonymized', systemActor: true, details: { stage: 'contact', mode: 'auto', departedOn: '2026-08-01' } });
    // Denetimde kisisel veri yok.
    expect(JSON.stringify(written.audit)).not.toMatch(/ornek\.com|\+90532|Kişi gone/);
    expect(t.ports.releasePhone).toHaveBeenCalledWith('+905321234567', 'gone');
    expect(t.ports.deleteLogin).toHaveBeenCalledWith('gone');
    // Idempotent: ikinci tur ayni kisiye tekrar dokunmaz.
    expect(await anonymizer.runSite(APT)).toEqual({ contact: 0, name: 0, failed: 0 });
  });

  it('ayrilan carisinde bakiye varsa hicbir asama baslamaz', async () => {
    const t = ports({ people: [person('debtor')], memberships: [membership('debtor', 'ended', '2010-01-01', '2012-01-01')], accounts: [account('debtor', 12_500, '2012-01-01')] });
    const anonymizer = createAnonymizer(t.ports);
    const a = await anonymizer.assess(APT, person('debtor'));
    expect(a).toMatchObject({ current: false, departedOn: '2012-01-01', balance: 12_500 });
    expect(anonymizer.dueStage(a)).toBeUndefined();
    expect(await anonymizer.runSite(APT)).toEqual({ contact: 0, name: 0, failed: 0 });
  });

  it('son mali hareketten 10 yil sonra ad anonimlesir (iletisim de silinir); ekip rolundeki ad / iletisim temizlenir', async () => {
    const t = ports({
      people: [person('old')],
      memberships: [membership('old', 'ended', '2010-01-01', '2016-06-01')],
      roles: [role('old', { endDate: '2016-06-01', startDate: '2014-01-01' })],
      accounts: [account('old', 0, '2016-06-15T10:00:00.000Z')],
    });
    const anonymizer = createAnonymizer(t.ports);
    expect(await anonymizer.runSite(APT)).toEqual({ contact: 0, name: 1, failed: 0 });
    const w = t.writes[0]!;
    expect(w.person.fullName).toBe(anonymousLabel('old'));
    expect(w.person.fullName).toMatch(/^Anonim kişi · [0-9A-F]{6}$/);
    expect(w.person.email).toBeUndefined();
    expect(w.roles).toHaveLength(1);
    const cleaned = w.roles[0]!.record;
    expect(cleaned).not.toHaveProperty('email');
    expect(cleaned).not.toHaveProperty('phone');
    expect(cleaned).not.toHaveProperty('fullName');
    expect(cleaned).not.toHaveProperty('displayName');
    expect(cleaned.version).toBe(5);
    expect(w.roles[0]!.expectedVersion).toBe(4);
  });

  it('baska sitede guncel yetkisi olan kisinin giris hesabi silinmez', async () => {
    const t = ports({ people: [person('multi')], memberships: [membership('multi', 'ended', '2023-01-01', '2026-01-01')], otherSiteGrants: ['multi'] });
    await createAnonymizer(t.ports).runSite(APT);
    expect(t.writes).toHaveLength(1);
    expect(t.ports.deleteLogin).not.toHaveBeenCalled();
  });

  it('ayrilan kisiler listesi: takvim ve 30 gun icinde silinecek sayisi', async () => {
    const t = ports({
      people: [person('a'), person('b'), person('c')],
      memberships: [membership('a', 'ended', '2023-01-01', '2026-09-15'), membership('b', 'ended', '2023-01-01', '2026-11-20'), membership('c', 'active', '2023-01-01')],
      accounts: [account('a', 0), account('b', 3000)],
    });
    const list = await createAnonymizer(t.ports).listDeparted(APT);
    expect(list.items.map((i) => i.userId)).toEqual(['b', 'a']);
    expect(list.items[1]).toMatchObject({ contactEraseOn: '2026-12-14' });
    // Borclu kiside tarih yok (otomatik silme baslamaz).
    expect(list.items[0]!.contactEraseOn).toBeUndefined();
    expect(list.dueIn30Days).toBe(1);
  });
});

describe('adim 8-4 - elle anonimlestirme (iki adim)', () => {
  const departed = () =>
    ports({ people: [person('x'), person('m1')], memberships: [membership('x', 'ended', '2023-01-01', '2026-11-01')], accounts: [account('x', 0)] });
  const ctx = { apartmentId: APT, userId: 'm1' };
  const body = (token: string, over: Record<string, unknown> = {}) => ({ reason: 'Veri sahibinin silme başvurusu', confirmText: ANONYMIZE_CONFIRM_TEXT, confirmToken: token, ...over });

  it('onizleme -> onay: tam anonimlestirme ve gerekceli denetim', async () => {
    const t = departed();
    const anonymizer = createAnonymizer(t.ports);
    const preview = await anonymizer.preview(APT, 'x');
    expect(preview).toMatchObject({ eligible: true, blockers: [] });
    const out = await anonymizer.manual(ctx, 'x', body(preview.confirmToken));
    expect(out).toEqual({ userId: 'x', stage: 'full', loginDeleted: true });
    expect(t.writes[0]!.person.fullName).toBe(anonymousLabel('x'));
    expect(t.writes[0]!.audit).toMatchObject({ actorId: 'm1', reason: 'Veri sahibinin silme başvurusu', details: { stage: 'full', mode: 'manual' } });
    expect(t.writes[0]!.audit).not.toHaveProperty('systemActor');
    // Tekrar: zaten anonim -> engellenir.
    const again = await anonymizer.preview(APT, 'x');
    expect(again.eligible).toBe(false);
  });

  it('gerekce, onay ifadesi, jeton ve kendi kaydi kontrolleri', async () => {
    const t = departed();
    const anonymizer = createAnonymizer(t.ports);
    const { confirmToken } = await anonymizer.preview(APT, 'x');
    await expect(anonymizer.manual(ctx, 'x', body(confirmToken, { reason: 'kısa' }))).rejects.toThrow();
    await expect(anonymizer.manual(ctx, 'x', body(confirmToken, { confirmText: 'evet' }))).rejects.toMatchObject({ code: 'confirm_mismatch' });
    await expect(anonymizer.manual(ctx, 'x', body('eski-jeton'))).rejects.toMatchObject({ code: 'conflict', httpStatus: 409 });
    await expect(anonymizer.manual(ctx, 'm1', body(confirmToken))).rejects.toMatchObject({ code: 'blocked' });
    await expect(anonymizer.preview(APT, 'yok')).rejects.toMatchObject({ httpStatus: 404 });
    expect(t.writes).toHaveLength(0);
  });

  it('guncel uyelik veya bakiye varsa engellenir', async () => {
    const t = ports({
      people: [person('live'), person('debt')],
      memberships: [membership('live', 'active', '2023-01-01'), membership('debt', 'ended', '2023-01-01', '2026-01-01')],
      accounts: [account('debt', -2500)],
    });
    const anonymizer = createAnonymizer(t.ports);
    for (const id of ['live', 'debt']) {
      const p = await anonymizer.preview(APT, id);
      expect(p.eligible).toBe(false);
      await expect(anonymizer.manual(ctx, id, body(p.confirmToken))).rejects.toMatchObject({ code: 'blocked', httpStatus: 409 });
    }
    expect(t.writes).toHaveLength(0);
  });
});

function retentionPorts(over: Partial<RetentionPorts> = {}) {
  const p = {
    anonymizer: { runSite: vi.fn(async () => ({ contact: 1, name: 0, failed: 0 })) },
    listExpiredGate: vi.fn(async () => [{ PK: 'APT#apt-1', SK: 'GLOG#2025-01-01#1' }]),
    listExpiredInvites: vi.fn(async () => []),
    expire: vi.fn(async (keys: { PK: string; SK: string }[]) => keys.length),
    listTicketsForPhotoPurge: vi.fn(async () => ['t1', 't2']),
    purgeTicketPhotos: vi.fn(async (_a: string, id: string) => {
      if (id === 't2') throw new Error('s3');
      return 3;
    }),
    markTicketPhotosPurged: vi.fn(async () => {}),
    audit: vi.fn(async () => undefined),
    now: () => NOW,
    ...over,
  } satisfies RetentionPorts;
  return p;
}

describe('adim 8-4 - gunluk saklama turu', () => {
  it('kisiler, kapi kayitlari, davetler ve ariza fotograflari; kesim tarihleri ve tek denetim kaydi', async () => {
    const p = retentionPorts();
    const result = await createRetention(p).runSite(APT);
    expect(result).toEqual({ contactErased: 1, anonymized: 0, failed: 1, gateExpired: 1, invitesExpired: 0, ticketPhotosPurged: 3, ticketsPurged: 1 });
    expect(p.listExpiredGate).toHaveBeenCalledWith(APT, '2025-12-01T09:00:00.000Z', MAX_EXPIRE_PER_RUN);
    expect(p.listExpiredInvites).toHaveBeenCalledWith(APT, '2025-12-01T09:00:00.000Z');
    expect(p.listTicketsForPhotoPurge).toHaveBeenCalledWith(APT, '2024-12-01T09:00:00.000Z');
    expect(p.markTicketPhotosPurged).toHaveBeenCalledTimes(1);
    expect(p.audit).toHaveBeenCalledTimes(1);
    expect(p.audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'privacy.retention_run', systemActor: true }));
  });

  it('degisiklik yoksa denetim kaydi yazilmaz', async () => {
    const p = retentionPorts({
      anonymizer: { runSite: vi.fn(async () => ({ contact: 0, name: 0, failed: 0 })) },
      listExpiredGate: vi.fn(async () => []),
      listTicketsForPhotoPurge: vi.fn(async () => []),
    });
    await createRetention(p).runSite(APT);
    expect(p.expire).not.toHaveBeenCalled();
    expect(p.audit).not.toHaveBeenCalled();
  });
});

describe('adim 8-4 - scheduler privacy_retention', () => {
  it('pasif ve kurulumdaki siteler dahil her sitede calisir; sonunda basvuru sure kontrolu', async () => {
    const sites: Record<string, { siteId: string; status: string } | undefined> = {
      'apt-1': { siteId: 'apt-1', status: 'active' },
      'apt-2': { siteId: 'apt-2', status: 'inactive' },
    };
    const core = { listSiteIds: vi.fn(async () => ['apt-1', 'apt-2', 'apt-gone']), getSite: vi.fn(async (id: string) => sites[id]) };
    const retention = { runSite: vi.fn(async (_apartmentId: string) => ({ contactErased: 0, anonymized: 0, failed: 0, gateExpired: 0, invitesExpired: 0, ticketPhotosPurged: 0, ticketsPurged: 0 })) };
    const requests = { deadlineSummary: vi.fn(async () => ({ open: 2, warning: 1, overdue: 0, overdueIds: [] })) };
    const emitted: Record<string, number>[] = [];
    const worker = createSchedulerWorker({
      core: core as never,
      privacy: { retention, requests },
      metrics: { emit: (m) => emitted.push(m) },
      fanout: null,
      now: () => NOW,
      log: { info: () => {}, error: () => {} },
    });
    const out = await worker({ Records: [{ messageId: 'm1', body: JSON.stringify({ job: 'privacy_retention', scheduledTime: '2026-12-01T01:40:00Z' }) }] });
    expect(out).toEqual({ batchItemFailures: [] });
    expect(retention.runSite.mock.calls.map((c) => c[0])).toEqual(['apt-1', 'apt-2']);
    expect(requests.deadlineSummary).toHaveBeenCalledTimes(1);
    expect(emitted).toContainEqual({ PrivacyRequestsOpen: 2, PrivacyRequestsDueSoon: 1, PrivacyRequestsOverdue: 0 });
  });
});
