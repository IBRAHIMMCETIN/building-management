/**
 * Genel Bakis grafikleri (saf yardimcilar; DOM yok).
 *
 * Renk varliga baglidir, siraya degil: "para girisi" (tahsilat, gelir) her iki gorunumde
 * `--color-series-1`, gider `--color-series-2`; tahakkuk baglamdir (vurgusuz gri,
 * `--color-series-other`) - okunacak olan tahsilattir (dataviz "emphasis").
 */
import type { FinanceDashboard, MonthBreakdown } from '@/lib/api/financePeriods';

export type ChartSeries<K extends string> = { key: K; label: string; color: string };
/** `null`: deger bilinmiyor (ornegin ay ozeti hazir olmayan sitede kapali ayin tahsilati); cubuk cizilmez. */
export type ChartRow<K extends string> = { period: string; values: Record<K, number | null> };

export const COLLECTION_SERIES = [
  { key: 'charged', label: 'Tahakkuk', color: 'var(--color-series-other)' },
  { key: 'collected', label: 'Tahsilat', color: 'var(--color-series-1)' },
] as const satisfies readonly ChartSeries<'charged' | 'collected'>[];

export const INCOME_EXPENSE_SERIES = [
  { key: 'income', label: 'Gelir', color: 'var(--color-series-1)' },
  { key: 'expense', label: 'Gider', color: 'var(--color-series-2)' },
] as const satisfies readonly ChartSeries<'income' | 'expense'>[];

export function collectionRows(d: Pick<FinanceDashboard, 'collectionSeries'>): ChartRow<'charged' | 'collected'>[] {
  return d.collectionSeries.map((c) => ({ period: c.period, values: { charged: c.charged, collected: c.collected ?? null } }));
}

export function incomeExpenseRows(d: Pick<FinanceDashboard, 'series'>): ChartRow<'income' | 'expense'>[] {
  return d.series.map((s) => ({ period: s.period, values: { income: s.income, expense: s.expense } }));
}

/** Dar ekranda (yaklasik telefon) son 6 ay; etiketler okunur kalsin diye. */
export const NARROW_CHART_PX = 520;
export function visibleRows<T>(rows: readonly T[], width: number): T[] {
  return width < NARROW_CHART_PX ? rows.slice(-6) : [...rows];
}

/** Eksen adimi (kurus): 1-2-5 x 10^n. */
export function niceStep(raw: number): number {
  if (raw <= 0) return 100;
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

/** Kurus -> kisa TL etiketi (12 B, 1,5 Mn). */
export function compactTRY(kurus: number): string {
  const tl = kurus / 100;
  if (tl >= 1_000_000) return `${(tl / 1_000_000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} Mn`;
  if (tl >= 1_000) return `${(tl / 1_000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} B`;
  return tl.toLocaleString('tr-TR', { maximumFractionDigits: 0 });
}

/** "%21,7" (Turkce ondalik; tam sayida ondalik yok). */
export function formatPct(pct: number): string {
  return `%${pct.toLocaleString('tr-TR', { maximumFractionDigits: 1 })}`;
}

/** Ay dagilimi satirlari: gelir ve gider ayni olcekte (en buyuk kalem = tam cubuk). */
export type BreakdownBar = { key: string; label: string; amount: number; percent: number; ratio: number };
export function breakdownBars(b: MonthBreakdown): { income: BreakdownBar[]; expense: BreakdownBar[] } {
  const max = Math.max(1, ...b.income.items.map((i) => i.amount), ...b.expense.items.map((i) => i.amount));
  return {
    income: b.income.items.map((i) => ({ key: i.group, label: i.label, amount: i.amount, percent: i.percent, ratio: i.amount / max })),
    expense: b.expense.items.map((i) => ({ key: i.category, label: i.label, amount: i.amount, percent: i.percent, ratio: i.amount / max })),
  };
}

/** Tahsilat orani gostergesi: 0-100 arasina sikistirilmis dolu kisim (fazla tahsilat %100 cizilir). */
export const meterPct = (pct: number | undefined) => Math.max(0, Math.min(100, pct ?? 0));
