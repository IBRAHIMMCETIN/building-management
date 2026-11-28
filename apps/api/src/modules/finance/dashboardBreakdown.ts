/**
 * Genel Bakis (yonetici) - ayin gelir / gider dagilimi: `GET /api/finance/dashboard/breakdown?month=`.
 *
 * Kaynak, gelir-gider raporuyla ayni ay hareketleridir (kapali ay anlik goruntuden, acik ay hesap-ay
 * ozetinden; tam defter taramasi ve yazim yok). Ekran ortak bir ekranda acik kalabilir, bu yuzden
 * hesap / tedarikci / kisi adi DONMEZ:
 *  - Gider: sakin gider grafigiyle (Adim 3, `portal/expenseBreakdown.ts`) ayni sabit kategoriler ve
 *    en buyuk kalan yuzdeleri (personel ve ozel acilmis gider hesaplari "Diger"de).
 *  - Gelir: sabit gruplar - Aidat, Gecikme tazminati, Isinma / yakit, Demirbas, Diger gelirler.
 * Net <= 0 olan kalem gosterilmez. `total` ve `result` gercek net toplamlardir (gelir-gider raporu ve
 * 12 aylik seriyle ayni); yuzdeler gosterilen kalemler uzerinden, toplami tam 10.000 taban puan.
 */
import { type ExpenseBreakdownItem, buildExpenseBreakdown, largestRemainder } from '../portal/expenseBreakdown.js';
import { SYSTEM_ACCOUNTS } from './service.js';

export const INCOME_GROUPS = ['dues', 'late_fee', 'heating', 'fixtures', 'other'] as const;
export type IncomeGroup = (typeof INCOME_GROUPS)[number];

export const INCOME_GROUP_LABELS: Readonly<Record<IncomeGroup, string>> = {
  dues: 'Aidat',
  late_fee: 'Gecikme tazminatı',
  heating: 'Isınma / yakıt',
  fixtures: 'Demirbaş',
  other: 'Diğer gelirler',
};

/** Hazir gelir hesaplari -> grup; listede olmayan her gelir hesabi (ozel adli dahil) "Diger gelirler". */
const INCOME_GROUP_OF: Readonly<Record<string, IncomeGroup>> = {
  [SYSTEM_ACCOUNTS.incomeDues]: 'dues',
  [SYSTEM_ACCOUNTS.incomeLateFee]: 'late_fee',
  'income-heating': 'heating',
  'income-fixtures': 'fixtures',
};

export const incomeGroupOf = (accountId: string): IncomeGroup => INCOME_GROUP_OF[accountId] ?? 'other';

export type IncomeBreakdownItem = { group: IncomeGroup; label: string; amount: number; shareBp: number; percent: number };

export type MonthBreakdown = {
  month: string;
  /** Ay donem kapanisiyla kilitli mi (rakamlar kesin). */
  closed: boolean;
  income: { total: number; items: IncomeBreakdownItem[] };
  expense: { total: number; items: ExpenseBreakdownItem[] };
  /** Gelir - gider (kurus). */
  result: number;
};

const sum = (m: ReadonlyMap<string, number>) => [...m.values()].reduce((s, v) => s + v, 0);

/** Hesap -> ayin net geliri / gideri (kurus) haritalarindan dagilim. */
export function buildMonthBreakdown(
  month: string,
  incomeByAccount: ReadonlyMap<string, number>,
  expenseByAccount: ReadonlyMap<string, number>,
  closed: boolean,
): MonthBreakdown {
  const byGroup = new Map<IncomeGroup, number>();
  for (const [accountId, net] of incomeByAccount) byGroup.set(incomeGroupOf(accountId), (byGroup.get(incomeGroupOf(accountId)) ?? 0) + net);
  const kept = INCOME_GROUPS.filter((g) => (byGroup.get(g) ?? 0) > 0).map((g) => ({ group: g, amount: byGroup.get(g) as number }));
  // Buyukten kucuge; "Diger gelirler" her zaman en sonda.
  kept.sort((a, b) => (a.group === 'other' ? 1 : b.group === 'other' ? -1 : b.amount - a.amount || INCOME_GROUPS.indexOf(a.group) - INCOME_GROUPS.indexOf(b.group)));
  const shares = largestRemainder(
    kept.map((k) => k.amount),
    10_000,
  );
  const incomeItems = kept.map((k, i) => ({ group: k.group, label: INCOME_GROUP_LABELS[k.group], amount: k.amount, shareBp: shares[i] as number, percent: (shares[i] as number) / 100 }));
  const expense = buildExpenseBreakdown(month, expenseByAccount, 'summary');
  const incomeTotal = sum(incomeByAccount);
  const expenseTotal = sum(expenseByAccount);
  return {
    month,
    closed,
    income: { total: incomeTotal, items: incomeItems },
    expense: { total: expenseTotal, items: expense.items },
    result: incomeTotal - expenseTotal,
  };
}
