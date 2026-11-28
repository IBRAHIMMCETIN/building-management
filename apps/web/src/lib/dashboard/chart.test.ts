import { describe, expect, it } from 'vitest';
import type { MonthBreakdown } from '@/lib/api/financePeriods';
import { COLLECTION_SERIES, INCOME_EXPENSE_SERIES, breakdownBars, collectionRows, compactTRY, formatPct, incomeExpenseRows, meterPct, niceStep, visibleRows } from './chart';

describe('Genel Bakis grafik yardimcilari', () => {
  it('eksen adimi 1-2-5 dizisinden', () => {
    expect(niceStep(130_000)).toBe(200_000);
    expect(niceStep(450_000)).toBe(500_000);
    expect(niceStep(1_000_000)).toBe(1_000_000);
    expect(niceStep(0)).toBe(100);
  });

  it('kisa TL etiketi ve yuzde', () => {
    expect(compactTRY(0)).toBe('0');
    expect(compactTRY(1_250_000)).toBe('12,5 B');
    expect(compactTRY(150_000_000)).toBe('1,5 Mn');
    expect(formatPct(21.74)).toBe('%21,7');
    expect(formatPct(50)).toBe('%50');
  });

  it('tahakkuk / tahsilat ve gelir / gider satirlari API serilerinden birebir', () => {
    const d = {
      collectionSeries: [
        { period: '2026-10', charged: 200000, collected: 100000, collectionRatePct: 50 },
        { period: '2026-11', charged: 230000, collected: 50000, collectionRatePct: 21.74 },
      ],
      series: [
        { period: '2026-10', income: 200000, expense: 30000, result: 170000 },
        { period: '2026-11', income: 230000, expense: 20000, result: 210000 },
      ],
    };
    expect(collectionRows(d)).toEqual([
      { period: '2026-10', values: { charged: 200000, collected: 100000 } },
      { period: '2026-11', values: { charged: 230000, collected: 50000 } },
    ]);
    expect(incomeExpenseRows(d).map((r) => r.values)).toEqual([
      { income: 200000, expense: 30000 },
      { income: 230000, expense: 20000 },
    ]);
  });

  it('renk varliga bagli: para girisi iki gorunumde de seri 1, tahakkuk vurgusuz gri, gider seri 2', () => {
    expect(COLLECTION_SERIES.map((s) => [s.key, s.color])).toEqual([
      ['charged', 'var(--color-series-other)'],
      ['collected', 'var(--color-series-1)'],
    ]);
    expect(INCOME_EXPENSE_SERIES.map((s) => [s.key, s.color])).toEqual([
      ['income', 'var(--color-series-1)'],
      ['expense', 'var(--color-series-2)'],
    ]);
  });

  it('dar ekranda son 6 ay; genis ekranda tamami', () => {
    const rows = Array.from({ length: 12 }, (_, i) => i);
    expect(visibleRows(rows, 360)).toEqual([6, 7, 8, 9, 10, 11]);
    expect(visibleRows(rows, 800)).toHaveLength(12);
  });

  it('ay dagilimi: gelir ve gider ayni olcekte, en buyuk kalem tam cubuk', () => {
    const b: MonthBreakdown = {
      month: '2026-11',
      closed: false,
      income: { total: 230000, items: [{ group: 'dues', label: 'Aidat', amount: 200000, shareBp: 8696, percent: 86.96 }] },
      expense: { total: 20000, items: [{ category: 'maintenance', label: 'Asansör ve Bakım', icon: 'wrench', amount: 12000, shareBp: 6000, percent: 60 }] },
      result: 210000,
    };
    const bars = breakdownBars(b);
    expect(bars.income[0]).toMatchObject({ key: 'dues', ratio: 1, percent: 86.96 });
    expect(bars.expense[0]).toMatchObject({ key: 'maintenance', label: 'Asansör ve Bakım', ratio: 0.06 });
    expect(meterPct(130)).toBe(100);
    expect(meterPct(undefined)).toBe(0);
  });
});
