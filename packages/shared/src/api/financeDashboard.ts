import { z } from 'zod';
import { EXPENSE_CATEGORIES, type ExpenseCategory, INCOME_GROUPS, INCOME_GROUP_LABELS, type IncomeGroup } from './breakdownCategories';

/**
 * Yonetici Genel Bakis: ayin gelir / gider dagilimi (`GET /api/finance/dashboard/breakdown?month=`).
 * Sabit kalemler `breakdownCategories.ts`te (API esitligi orada). Hesap / kisi adi yoktur, yalnizca
 * sabit kalem adlari.
 *
 * Sema ileriye uyumludur: istemcinin tanimadigi yeni bir gelir grubu / gider kategorisi "Diger"e
 * katlanir (kart hata vermez; toplam ve paylar korunur).
 */
export { INCOME_GROUPS, INCOME_GROUP_LABELS, type IncomeGroup };

const kurus = z.number().int();
const share = { label: z.string(), amount: kurus, shareBp: z.number().int(), percent: z.number() };

type Share = { label: string; amount: number; shareBp: number; percent: number };

/** Taninmayan anahtari `fallback`e katlar (ayni anahtarli kalemler birlesir), "Diger" en sonda kalir. */
export function foldUnknown<K extends string, T extends Share>(items: readonly T[], keyOf: (item: T) => string, known: readonly K[], fallback: K, fallbackLabel: string): (T & { key: K })[] {
  const out = new Map<K, T & { key: K }>();
  for (const item of items) {
    const raw = keyOf(item);
    const key = (known as readonly string[]).includes(raw) ? (raw as K) : fallback;
    const label = key === fallback ? fallbackLabel : item.label;
    const cur = out.get(key);
    out.set(
      key,
      cur
        ? { ...cur, label, amount: cur.amount + item.amount, shareBp: cur.shareBp + item.shareBp, percent: (cur.shareBp + item.shareBp) / 100 }
        : { ...item, key, label },
    );
  }
  return [...out.values()].sort((a, b) => Number(a.key === fallback) - Number(b.key === fallback));
}

export const monthBreakdownSchema = z.object({
  month: z.string(),
  closed: z.boolean(),
  income: z.object({
    total: kurus,
    items: z
      .array(z.object({ group: z.string(), ...share }))
      .transform((items) => foldUnknown(items, (i) => i.group, INCOME_GROUPS, 'other', INCOME_GROUP_LABELS.other).map(({ key, ...i }) => ({ ...i, group: key as IncomeGroup }))),
  }),
  expense: z.object({
    total: kurus,
    items: z
      .array(z.object({ category: z.string(), icon: z.string(), ...share }))
      .transform((items) =>
        foldUnknown(items, (i) => i.category, EXPENSE_CATEGORIES, 'other', 'Diğer').map(({ key, ...i }) => ({ ...i, category: key as ExpenseCategory, ...(key === 'other' ? { icon: 'ellipsis' } : {}) })),
      ),
  }),
  result: kurus,
});
export type MonthBreakdown = z.infer<typeof monthBreakdownSchema>;
