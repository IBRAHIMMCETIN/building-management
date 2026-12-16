import { type DonutArc, EXPENSE_CATEGORY_SERIES, donutArcs } from '@bm/shared/portal/expenseChart';
import type { ExpenseBreakdown, ExpenseCategory } from '@/lib/api/portal';

/**
 * Adim 3 - gider halka grafigi. Saf yardimcilar ortak pakette (mobil ayni seri / ikon eslemesini
 * kullanir); burada yalnizca web renkleri (theme.css `--color-series-*`).
 */
export {
  EXPENSE_CATEGORY_ICON,
  EXPENSE_CATEGORY_SERIES,
  currentIstanbulMonth,
  displayAmount,
  expenseChartSummary,
  formatPermille,
  formatShare,
  lastCompletedIstanbulMonth,
  monthLabel,
  sharePermilles,
  type ExpenseIconName,
} from '@bm/shared/portal/expenseChart';

const SERIES_VAR = {
  series1: 'var(--color-series-1)',
  series2: 'var(--color-series-2)',
  series3: 'var(--color-series-3)',
  series4: 'var(--color-series-4)',
  series5: 'var(--color-series-5)',
  series6: 'var(--color-series-6)',
  series7: 'var(--color-series-7)',
  seriesOther: 'var(--color-series-other)',
} as const;

/** Renk kategoriye baglidir, siraya degil (filtre / ay degisince ayni kategori ayni renkte kalir). */
export const CATEGORY_COLOR: Readonly<Record<ExpenseCategory, string>> = Object.fromEntries(
  Object.entries(EXPENSE_CATEGORY_SERIES).map(([category, series]) => [category, SERIES_VAR[series]]),
) as Record<ExpenseCategory, string>;

export type DonutSegment = DonutArc & { color: string };

/**
 * Halka dilimleri: `stroke-dasharray` ile cizilir. Dilimler arasinda `gap` kadar bosluk (yuzey
 * rengi gorunur); tek dilimde bosluk yok. Cok kucuk dilim de en az 1 birim gorunur.
 */
export function donutSegments(items: ExpenseBreakdown['items'], circumference: number, gap = 2): DonutSegment[] {
  return donutArcs(items, circumference, gap).map((a) => ({ ...a, color: CATEGORY_COLOR[a.category] }));
}
