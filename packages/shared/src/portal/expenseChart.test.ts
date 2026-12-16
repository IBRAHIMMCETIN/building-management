import { describe, expect, it } from 'vitest';
import { EXPENSE_CATEGORIES, groupIban } from '../api/portal';
import { formatTRY } from '../money';
import {
  EXPENSE_CATEGORY_ICON,
  EXPENSE_CATEGORY_SERIES,
  currentIstanbulMonth,
  displayAmount,
  donutArcs,
  expenseChartSummary,
  formatPermille,
  formatShare,
  lastCompletedIstanbulMonth,
  monthLabel,
  sharePermilles,
} from './expenseChart';

const item = (category: 'heating' | 'water' | 'other' | 'electricity', amount: number, shareBp: number, label: string = category) => ({
  category,
  label,
  icon: 'x',
  amount,
  shareBp,
  percent: shareBp / 100,
});

describe('gider halka grafigi (ortak)', () => {
  it('her kategorinin kendi rengi ve ikonu var; "Diger" notr gri yuvada', () => {
    const series = EXPENSE_CATEGORIES.map((c) => EXPENSE_CATEGORY_SERIES[c]);
    expect(new Set(series).size).toBe(EXPENSE_CATEGORIES.length);
    expect(EXPENSE_CATEGORY_SERIES.other).toBe('seriesOther');
    expect(EXPENSE_CATEGORIES.every((c) => typeof EXPENSE_CATEGORY_ICON[c] === 'string')).toBe(true);
  });

  it('dilimler cevreyi bosluklarla birlikte kaplar; tek dilimde bosluk yok; cok kucuk dilim gorunur', () => {
    const arcs = donutArcs([item('heating', 5, 5000), item('water', 3, 3000), item('other', 2, 2000)], 1000, 2);
    expect(arcs).toEqual([
      { category: 'heating', offset: 0, length: 498 },
      { category: 'water', offset: 500, length: 298 },
      { category: 'other', offset: 800, length: 198 },
    ]);
    expect(donutArcs([item('heating', 1, 10000)], 1000)[0]?.length).toBe(1000);
    expect(donutArcs([item('heating', 9999, 9999), item('water', 1, 1)], 1000)[1]?.length).toBe(1);
    expect(donutArcs([], 1000)).toEqual([]);
  });

  it('tutari olan ama payi 0 taban puan olan kalem de en kucuk dilimle cizilir; dilimler cevreyi asmaz', () => {
    const arcs = donutArcs([item('heating', 999_990, 10_000), item('water', 10, 0)], 1000, 2);
    expect(arcs.map((a) => a.category)).toEqual(['heating', 'water']);
    expect(arcs[1]).toEqual({ category: 'water', offset: 997, length: 1 });
    expect(arcs[0]?.length).toBe(995);
    // Tutari da payi da olmayan kalem cizilmez.
    expect(donutArcs([item('heating', 5, 10_000), item('water', 0, 0)], 1000).map((a) => a.category)).toEqual(['heating']);
  });

  it('cok kucuk pay "%0" degil "<%0,1"', () => {
    expect(formatShare(0, 1_000)).toBe('<%0,1');
    expect(formatShare(3)).toBe('<%0,1');
    expect(formatShare(5)).toBe('%0,1');
    expect(formatShare(0)).toBe('%0');
  });

  it('Turkce yuzde, ay etiketi ve Istanbul ayi', () => {
    expect(formatShare(5000)).toBe('%50');
    expect(formatShare(3333)).toBe('%33,3');
    expect(monthLabel('2026-11')).toMatch(/Kasım 2026/);
    expect(currentIstanbulMonth(new Date('2026-11-30T22:30:00Z'))).toBe('2026-12');
  });

  it('ekran okuyucu ozeti: ay, toplam ve en buyuk kalem (renk yok)', () => {
    const data = { month: '2026-11', total: 1_000_000, empty: false, items: [item('electricity', 300_000, 3000, 'Elektrik'), item('other', 700_000, 7000, 'Diğer')] };
    expect(expenseChartSummary(data)).toBe(`Kasım 2026 giderleri toplam ${formatTRY(1_000_000)}. En büyük kalem Diğer, %70.`);
    expect(expenseChartSummary({ month: '2026-10', total: 0, empty: true, items: [] })).toBe('Ekim 2026 için henüz gider girilmedi.');
  });

  it('IBAN dortlu gruplanir', () => {
    expect(groupIban('TR330006100519786457841326')).toBe('TR33 0006 1005 1978 6457 8413 26');
    expect(groupIban('TR33 0006 1005 1978 6457 8413 26')).toBe('TR33 0006 1005 1978 6457 8413 26');
  });
});

describe('Adim 4b: ekrandaki yuzdeler tam %100,0', () => {
  it('Largest Remainder: tek tek yuvarlamada %99,9 / %100,1 cikan dagilim tam 1000 binde', () => {
    // Uc esit pay: tek tek yuvarlama %33,3 x 3 = %99,9 olurdu.
    const pm = sharePermilles([{ shareBp: 3334 }, { shareBp: 3333 }, { shareBp: 3333 }]);
    expect(pm.reduce((a, b) => a + b, 0)).toBe(1000);
    expect(pm).toEqual([334, 333, 333]);
    // Tek tek yuvarlama %16,7 x 6 = %100,2 olurdu.
    const six = sharePermilles(Array.from({ length: 6 }, (_, i) => ({ shareBp: i < 4 ? 1667 : 1666 })));
    expect(six.reduce((a, b) => a + b, 0)).toBe(1000);
  });

  it('mevcut ornek degismez; bos / sifir liste guvenli; toplam tek ondalikli', () => {
    expect(sharePermilles([{ shareBp: 5000 }, { shareBp: 3333 }, { shareBp: 1667 }])).toEqual([500, 333, 167]);
    expect(sharePermilles([])).toEqual([]);
    expect(sharePermilles([{ shareBp: 0 }])).toEqual([0]);
    expect(formatPermille(500)).toBe('%50');
    expect(formatPermille(333)).toBe('%33,3');
    expect(formatPermille(0, 50)).toBe('<%0,1');
    expect(formatPermille(1000, undefined, true)).toBe('%100,0');
  });
});

describe('dairenin payi: son tamamlanan ay ve daire ozeti', () => {
  it('son tamamlanan ay Istanbul saatine gore; acik ay degil', () => {
    expect(lastCompletedIstanbulMonth(new Date('2026-12-16T12:00:00Z'))).toBe('2026-11');
    // 31 Aralik 22:30 UTC = 1 Ocak 01:30 Istanbul: acik ay Ocak, son tamamlanan Aralik.
    expect(lastCompletedIstanbulMonth(new Date('2026-12-31T22:30:00Z'))).toBe('2026-12');
    expect(lastCompletedIstanbulMonth(new Date('2027-01-15T09:00:00Z'))).toBe('2026-12');
  });

  it('daire baglami varsa tutar ve ozet dairenin payindan; yoksa site toplami', () => {
    const items = [
      { ...item('electricity', 1_500_000, 6250, 'Elektrik'), unitAmount: 5_000 },
      { ...item('heating', 600_000, 2500, 'Isınma'), unitAmount: 2_000 },
      { ...item('other', 300_000, 1250, 'Diğer'), unitAmount: 1_000 },
    ];
    const unit = { unitId: 'u1', unitCount: 300, total: 8_000, dues: 100_000 };
    const data = { month: '2026-11', total: 2_400_000, empty: false, items, unit };
    expect(items.map((i) => displayAmount(data, i))).toEqual([5_000, 2_000, 1_000]);
    expect(displayAmount({}, items[0] as (typeof items)[number])).toBe(1_500_000);
    expect(expenseChartSummary(data)).toBe(`Kasım 2026 giderlerinden dairenize düşen pay ${formatTRY(8_000)}. En büyük kalem Elektrik, %62,5.`);
    // Site toplamli eski yanit degismez.
    expect(expenseChartSummary({ ...data, unit: undefined })).toMatch(/^Kasım 2026 giderleri toplam /);
  });
});
