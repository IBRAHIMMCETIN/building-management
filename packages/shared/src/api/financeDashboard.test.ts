import { describe, expect, it } from 'vitest';
import { INCOME_GROUPS, INCOME_GROUP_LABELS, monthBreakdownSchema } from './financeDashboard';

const item = (amount: number, shareBp: number) => ({ amount, shareBp, percent: shareBp / 100 });

describe('Genel Bakis ay dagilimi semasi', () => {
  it('bilinen gruplar / kategoriler oldugu gibi gecer', () => {
    const parsed = monthBreakdownSchema.parse({
      month: '2026-11',
      closed: false,
      income: { total: 230000, items: [{ group: 'dues', label: 'Aidat', ...item(200000, 8696) }, { group: 'heating', label: 'Isınma / yakıt', ...item(30000, 1304) }] },
      expense: { total: 20000, items: [{ category: 'maintenance', label: 'Asansör ve Bakım', icon: 'wrench', ...item(20000, 10000) }] },
      result: 210000,
    });
    expect(parsed.income.items.map((i) => [i.group, i.label])).toEqual([
      ['dues', 'Aidat'],
      ['heating', 'Isınma / yakıt'],
    ]);
    expect(parsed.expense.items[0]).toMatchObject({ category: 'maintenance', icon: 'wrench' });
  });

  it('istemcinin tanimadigi grup / kategori "Diger"e katlanir; ayni anahtarlar birlesir, Diger en sonda', () => {
    const parsed = monthBreakdownSchema.parse({
      month: '2026-11',
      closed: true,
      income: {
        total: 1000,
        items: [
          { group: 'parking', label: 'Otopark', ...item(300, 3000) },
          { group: 'other', label: 'Diğer gelirler', ...item(200, 2000) },
          { group: 'dues', label: 'Aidat', ...item(500, 5000) },
        ],
      },
      expense: { total: 100, items: [{ category: 'insurance', label: 'Sigorta', icon: 'umbrella', ...item(100, 10000) }] },
      result: 900,
    });
    expect(parsed.income.items).toEqual([
      { group: 'dues', label: 'Aidat', amount: 500, shareBp: 5000, percent: 50 },
      { group: 'other', label: INCOME_GROUP_LABELS.other, amount: 500, shareBp: 5000, percent: 50 },
    ]);
    expect(parsed.expense.items).toEqual([{ category: 'other', label: 'Diğer', icon: 'ellipsis', amount: 100, shareBp: 10000, percent: 100 }]);
  });

  it('gruplar sabit sirada ve her birinin etiketi var', () => {
    expect(INCOME_GROUPS).toEqual(['dues', 'late_fee', 'heating', 'fixtures', 'other']);
    for (const g of INCOME_GROUPS) expect(INCOME_GROUP_LABELS[g]).toBeTruthy();
  });
});
