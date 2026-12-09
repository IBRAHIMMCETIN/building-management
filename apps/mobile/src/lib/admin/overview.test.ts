import { buildPendingItems, formatPct, formatPeriod, meterPct } from './overview';

describe('Özet bicimleri', () => {
  it('donem adi, Turkce yuzde ve cubuk dolulugu', () => {
    expect(formatPeriod('2026-12')).toBe('Aralık 2026');
    expect(formatPeriod('2026-01')).toBe('Ocak 2026');
    expect(formatPeriod('gecersiz')).toBe('gecersiz');
    expect(formatPct(81.5)).toBe('%81,5');
    expect(formatPct(87.26)).toBe('%87,3');
    expect(formatPct(100)).toBe('%100');
    expect(meterPct(112.4)).toBe(100);
    expect(meterPct(-3)).toBe(0);
    expect(meterPct(49.6)).toBe(50);
  });
});

describe('bekleyen isler', () => {
  const dashboard = {
    pending: [
      { code: 'periods_unclosed', count: 2, message: 'Kapatılmamış geçmiş ay' },
      { code: 'bank_unmatched', count: 6, message: 'Eşleşmemiş banka satırı' },
      { code: 'meter_pending', count: 0, message: 'Onay bekleyen sayaç dönemi' },
      { code: 'yeni_is', count: 1, message: 'Yeni iş türü' },
    ],
  };

  it('acil talepler once, sonra onaylar, sonra bilgi; sifir sayilar dusulur', () => {
    const items = buildPendingItems({ dashboard, board: { overdueCount: 1, urgentOpenCount: 0 }, planRequestsPending: 3 });
    expect(items.map((i) => i.key)).toEqual(['tickets_overdue', 'bank_unmatched', 'plan_requests_pending', 'periods_unclosed', 'yeni_is']);
  });

  it('hedefler: banka / mahsup mobil Finans sekmesi, talepler İşlemler, digerleri web paneli', () => {
    const items = buildPendingItems({
      dashboard: { pending: [...dashboard.pending, { code: 'offset_requests_pending', count: 1, message: 'Bekleyen mahsup talebi' }] },
      board: { overdueCount: 0, urgentOpenCount: 2 },
    });
    const target = (key: string) => items.find((i) => i.key === key)?.target;
    expect(target('bank_unmatched')).toEqual({ kind: 'tab', href: '/admin/finance', params: { tab: 'approvals' } });
    expect(target('offset_requests_pending')).toEqual({ kind: 'tab', href: '/admin/finance', params: { tab: 'approvals' } });
    expect(target('tickets_urgent')).toEqual({ kind: 'tab', href: '/admin/operations' });
    expect(target('periods_unclosed')).toEqual({ kind: 'web', path: '/admin/finance' });
    expect(target('yeni_is')).toEqual({ kind: 'web', path: '/admin/finance' });
  });

  it('kaynak yoksa (yukleniyor / hata / denetci) yalnizca mevcut kaynaklar', () => {
    expect(buildPendingItems({})).toEqual([]);
    expect(buildPendingItems({ board: { overdueCount: 0, urgentOpenCount: 0 } })).toEqual([]);
    expect(buildPendingItems({ planRequestsPending: 0 })).toEqual([]);
  });
});
