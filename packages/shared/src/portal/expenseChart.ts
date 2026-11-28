import type { ExpenseBreakdown, ExpenseCategory } from '../api/portal';
import { formatTRY } from '../money';

/*
 * Adim 3 - sakin ana sayfasi "Aidatınız nereye gidiyor?" halka grafigi: web ve mobilin ortak, saf
 * yardimcilari (DOM / RN yok). Web: apps/web/src/lib/portal/expenseChart.ts (CSS degiskeni renkleri),
 * mobil: apps/mobile/src/components/portal/ExpenseDonutCard.tsx (tema token renkleri).
 */

/** Grafik seri yuvasi: web `--color-series-1..7` / `--color-series-other`, mobil `series1..7` / `seriesOther`. */
export type ExpenseSeries = 'series1' | 'series2' | 'series3' | 'series4' | 'series5' | 'series6' | 'series7' | 'seriesOther';

/**
 * Renk kategoriye baglidir, siraya degil: ay degisince veya bir kategori o ay yoksa ayni kategori ayni
 * renkte kalir. 7 kategorik renk + notr gri "Diger" (validate_palette ile acik ve koyu temada dogrulandi).
 */
export const EXPENSE_CATEGORY_SERIES: Readonly<Record<ExpenseCategory, ExpenseSeries>> = {
  electricity: 'series1',
  water: 'series2',
  heating: 'series3',
  cleaning: 'series4',
  maintenance: 'series5',
  security: 'series6',
  garden: 'series7',
  other: 'seriesOther',
};

/** Kategori ikonu (lucide adi; API'nin `icon` alaniyla ayni). Web lucide-react, mobil lucide-react-native. */
export const EXPENSE_CATEGORY_ICON = {
  electricity: 'zap',
  water: 'droplets',
  heating: 'flame',
  cleaning: 'sparkles',
  maintenance: 'wrench',
  security: 'shield',
  garden: 'trees',
  other: 'ellipsis',
} as const satisfies Readonly<Record<ExpenseCategory, string>>;
export type ExpenseIconName = (typeof EXPENSE_CATEGORY_ICON)[ExpenseCategory];

/** Istanbul saatine gore bu ay (YYYY-AA). */
export function currentIstanbulMonth(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit' }).format(now).slice(0, 7);
}

/** "2026-11" -> "Kasım 2026" */
export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** "%12,5" bicimi (Turkce ondalik virgul; tam sayida ondalik yok). */
export function formatShare(shareBp: number): string {
  const v = shareBp / 100;
  return `%${new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 }).format(Math.round(v * 10) / 10)}`;
}

export type DonutArc = {
  category: ExpenseCategory;
  /** Halka uzerindeki baslangic (cevre uzunlugu birimi). */
  offset: number;
  /** Cizilen uzunluk (bosluk dusulmus). */
  length: number;
};

/**
 * Halka dilimleri (`stroke-dasharray` ile cizilir; web SVG ve react-native-svg ayni). Dilimler arasinda
 * `gap` kadar bosluk (yuzey rengi gorunur); tek dilimde bosluk yok. Cok kucuk dilim de en az 1 birim gorunur.
 */
export function donutArcs(items: ExpenseBreakdown['items'], circumference: number, gap = 2): DonutArc[] {
  const total = items.reduce((s, i) => s + i.shareBp, 0);
  if (total <= 0) return [];
  const useGap = items.filter((i) => i.shareBp > 0).length > 1 ? gap : 0;
  let start = 0;
  return items
    .filter((i) => i.shareBp > 0)
    .map((i) => {
      const full = (i.shareBp / total) * circumference;
      const arc = { category: i.category, offset: start, length: Math.max(1, full - useGap) };
      start += full;
      return arc;
    });
}

/**
 * Ekran okuyucu icin grafigin tek cumlelik ozeti (renk tek basina anlam tasimaz; her kalem ayrica
 * listede adi, yuzdesi ve tutariyla yazilidir). En buyuk kalem tutara gore secilir ("Diğer" dahil).
 */
export function expenseChartSummary(data: Pick<ExpenseBreakdown, 'month' | 'total' | 'empty' | 'items'>): string {
  const month = monthLabel(data.month);
  if (data.empty || data.items.length === 0) return `${month} için henüz gider girilmedi.`;
  const top = data.items.reduce((a, b) => (b.amount > a.amount ? b : a));
  return `${month} giderleri toplam ${formatTRY(data.total)}. En büyük kalem ${top.label}, ${formatShare(top.shareBp)}.`;
}
