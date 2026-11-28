import { describe, expect, it } from 'vitest';
import { operationsPending } from '@/lib/tickets/pending';
import { buildPending } from './pending';

const TODAY = '2026-11-28';

describe('Genel Bakis bekleyen isler', () => {
  it('acil once, sonra bekleyen, sonra takip; finans kodlari dogru ekrana', () => {
    const items = buildPending({
      today: TODAY,
      finance: [
        { code: 'periods_never_closed', count: 1, message: 'Henüz dönem kapanışı yapılmadı' },
        { code: 'bank_unmatched', count: 4, message: 'Eşleşmemiş banka satırı' },
      ],
      ops: operationsPending({ urgentOpen: 2, slaOverdue: 1, maintenanceOverdue: 3 }),
      equipment: [{ expired: true }, { expired: false }, { expired: false }],
    });
    expect(items.map((i) => [i.key, i.tone])).toEqual([
      ['tickets_urgent', 'danger'],
      ['tickets_sla', 'danger'],
      ['equipment_expired', 'danger'],
      ['maintenance_overdue', 'warning'],
      ['bank_unmatched', 'warning'],
      ['periods_never_closed', 'info'],
      ['equipment_expiring', 'info'],
    ]);
    expect(items.find((i) => i.key === 'bank_unmatched')).toMatchObject({ to: '/admin/finance?tab=bank', count: 4 });
    // "Hic kapanis yok" bir sayi degildir.
    expect(items.find((i) => i.key === 'periods_never_closed')?.count).toBeUndefined();
    expect(items.find((i) => i.key === 'equipment_expiring')?.count).toBe(2);
  });

  it('onaylar: taksit talebi, rezervasyon ve ucret iadesi, suresi dolup karar bekleyen ihale', () => {
    const items = buildPending({
      today: TODAY,
      planRequests: { pendingCount: 2 },
      reservations: { total: 3, reversals: [{}] },
      tenders: [
        { status: 'collecting', deadlinePassed: true },
        { status: 'published', deadlinePassed: true, decision: { quoteId: 'q1' } },
        { status: 'collecting', deadlinePassed: false },
        { status: 'cancelled', deadlinePassed: true },
      ],
    });
    expect(items.map((i) => [i.key, i.count, i.to])).toEqual([
      ['plan_requests', 2, '/admin/finance?tab=plans'],
      ['reservations_pending', 3, '/admin/reservations'],
      ['reservations_reversal', 1, '/admin/reservations'],
      ['tenders_decision', 1, '/admin/tenders'],
    ]);
  });

  it('bos kaynaklar kalem uretmez; okunmamis kaynak (undefined) listeyi bozmaz', () => {
    expect(buildPending({ today: TODAY, planRequests: { pendingCount: 0 }, reservations: { total: 0, reversals: [] }, tenders: [], equipment: [] })).toEqual([]);
    expect(buildPending({ today: TODAY })).toEqual([]);
  });

  it('genel kurul: cagrisi gonderilmemis yaklasan toplanti son guna gore; cagrisi gitmis / uzak / gecmis toplanti yok', () => {
    const items = buildPending({
      today: TODAY,
      assemblies: [
        // Toplanti 20 Aralik -> guvenli son gun 4 Aralik: 6 gun.
        { status: 'planned', scheduledAt: '2026-12-20T16:00:00.000Z', calls: [] },
        // Toplanti 15 Aralik -> son gun 29 Kasim: 1 gun -> acil.
        { status: 'planned', scheduledAt: '2026-12-15T16:00:00.000Z' },
        { status: 'planned', scheduledAt: '2026-12-10T16:00:00.000Z', calls: [{}] },
        { status: 'planned', scheduledAt: '2027-03-01T16:00:00.000Z' },
        { status: 'cancelled', scheduledAt: '2026-12-12T16:00:00.000Z' },
        { status: 'planned', scheduledAt: '2026-11-01T16:00:00.000Z' },
      ],
      consents: [
        { status: 'open', expiresOn: '2026-12-05' },
        { status: 'open', expiresOn: '2027-02-01' },
        { status: 'closed', expiresOn: '2026-12-01' },
      ],
    });
    expect(items.map((i) => [i.tone, i.message, i.detail])).toEqual([
      ['danger', 'Çağrısı gönderilmemiş genel kurul', 'Toplantı 15 Ara 2026; çağrı için 1 gün kaldı'],
      ['warning', 'Çağrısı gönderilmemiş genel kurul', 'Toplantı 20 Ara 2026; çağrı için 6 gün kaldı'],
      ['warning', 'Süresi dolmak üzere olan yazılı rıza', '14 gün içinde son kayıt günü'],
    ]);
    expect(items.every((i) => i.to === '/admin/assemblies')).toBe(true);
  });

  it('kalemlerde kisi adi yok: yalnizca sabit metin, sayi ve tarih', () => {
    const items = buildPending({
      today: TODAY,
      finance: [{ code: 'offset_requests_pending', count: 1, message: 'Bekleyen mahsup talebi' }],
      reservations: { total: 1, reversals: [{ residentName: 'Ahmet Yılmaz' }] },
    });
    expect(JSON.stringify(items)).not.toContain('Ahmet');
  });
});
