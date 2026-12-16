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

/**
 * Son tamamlanan ay (Istanbul): sakin gider grafigi acik ayi gostermez, rakamlar ay boyunca degisir.
 * 15 Aralik -> "2026-11"; 1 Ocak 00:30 (Istanbul) -> onceki yilin Aralik'i.
 */
export function lastCompletedIstanbulMonth(now: Date = new Date()): string {
  const [y, m] = currentIstanbulMonth(now).split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Kalemin ekranda gosterilen tutari: daire baglami varsa dairenin payi (`unitAmount`), yoksa (eski
 * API) sitenin toplam gideri.
 */
export const displayAmount = (data: Pick<ExpenseBreakdown, 'unit'>, item: ExpenseBreakdown['items'][number]): number =>
  data.unit ? (item.unitAmount ?? 0) : item.amount;

/** "2026-11" -> "Kasım 2026" */
export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/**
 * "%12,5" bicimi (Turkce ondalik virgul; tam sayida ondalik yok). Tutari olan ama payi %0,1'e
 * yuvarlanmayan kalem "%0" degil "<%0,1" yazilir (`amount` verilirse; payi 0 taban puan olsa bile).
 */
export function formatShare(shareBp: number, amount?: number): string {
  const rounded = Math.round((shareBp / 100) * 10) / 10;
  if (rounded === 0 && (shareBp > 0 || (amount ?? 0) > 0)) return `<%${new Intl.NumberFormat('tr-TR').format(0.1)}`;
  return formatPercent(rounded);
}

/** "%12,5" / "%50"; `fixed`: her zaman tek ondalik ("%100,0", liste toplami). */
function formatPercent(value: number, fixed = false): string {
  return `%${new Intl.NumberFormat('tr-TR', { minimumFractionDigits: fixed ? 1 : 0, maximumFractionDigits: 1 }).format(value)}`;
}

/**
 * Adim 4b: ekranda gosterilen yuzdeler binde birim (%0,1 adim) olarak Largest Remainder ile dagitilir;
 * boylece listedeki yuzdelerin toplami tam %100,0 olur (tek tek yuvarlamada %99,9 / %100,1 cikabiliyordu).
 * Toplam taban puan 10.000 ise sonuc toplami 1.000'dir. Esitlikte onceki kalem kazanir (deterministik).
 */
export function sharePermilles(items: readonly { shareBp: number }[]): number[] {
  const total = items.reduce((sum, i) => sum + Math.max(0, i.shareBp), 0);
  if (total <= 0) return items.map(() => 0);
  const target = Math.round(total / 10);
  const raw = items.map((i) => (Math.max(0, i.shareBp) * target) / total);
  const out = raw.map((r) => Math.floor(r));
  let rest = target - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, idx) => ({ idx, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac || a.idx - b.idx);
  for (const { idx } of order) {
    if (rest <= 0) break;
    out[idx] = (out[idx] ?? 0) + 1;
    rest -= 1;
  }
  return out;
}

/**
 * Binde birim pay -> "%12,5" (kalem satiri, `formatShare` ile ayni bicim). Tutari olan ama payi 0'a
 * dusen kalem "<%0,1". `fixed`: liste toplami icin tek ondalikli ("%100,0").
 */
export function formatPermille(permille: number, amount?: number, fixed = false): string {
  if (permille === 0 && (amount ?? 0) > 0) return `<%${new Intl.NumberFormat('tr-TR').format(0.1)}`;
  return formatPercent(permille / 10, fixed);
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
 * `gap` kadar bosluk (yuzey rengi gorunur); tek dilimde bosluk yok. Tutari olan her kalem cizilir: payi
 * cok kucuk (0 taban puan dahil) kalem en az 1 birim gorunur ve kendi yerini alir (yer, diger dilimlerden
 * orantili dusulur; dilimler ust uste binmez, toplam cevreyi asmaz).
 */
export function donutArcs(items: ExpenseBreakdown['items'], circumference: number, gap = 2): DonutArc[] {
  const shown = items.filter((i) => i.shareBp > 0 || (i.unitAmount ?? i.amount) > 0);
  if (shown.length === 0) return [];
  const useGap = shown.length > 1 ? gap : 0;
  const minFull = 1 + useGap;
  const total = shown.reduce((s, i) => s + i.shareBp, 0);
  const tiny = (i: (typeof shown)[number]) => total <= 0 || (i.shareBp / total) * circumference < minFull;
  const tinyCount = shown.filter(tiny).length;
  const restBp = shown.filter((i) => !tiny(i)).reduce((s, i) => s + i.shareBp, 0);
  const rest = circumference - tinyCount * minFull;
  let start = 0;
  return shown.map((i) => {
    const full = tiny(i) ? minFull : (i.shareBp / restBp) * rest;
    const arc = { category: i.category, offset: start, length: Math.max(1, full - useGap) };
    start += full;
    return arc;
  });
}

/**
 * Ekran okuyucu icin grafigin tek cumlelik ozeti (renk tek basina anlam tasimaz; her kalem ayrica
 * listede adi, yuzdesi ve tutariyla yazilidir). En buyuk kalem tutara gore secilir ("Diğer" dahil).
 */
export function expenseChartSummary(data: Pick<ExpenseBreakdown, 'month' | 'total' | 'empty' | 'items' | 'unit'>): string {
  const month = monthLabel(data.month);
  if (data.empty || data.items.length === 0) return `${month} için henüz gider girilmedi.`;
  if (data.unit) {
    const unitTop = data.items.reduce((a, b) => ((b.unitAmount ?? 0) > (a.unitAmount ?? 0) ? b : a));
    return `${month} giderlerinden dairenize düşen pay ${formatTRY(data.unit.total)}. En büyük kalem ${unitTop.label}, ${formatShare(unitTop.shareBp, unitTop.unitAmount)}.`;
  }
  const top = data.items.reduce((a, b) => (b.amount > a.amount ? b : a));
  return `${month} giderleri toplam ${formatTRY(data.total)}. En büyük kalem ${top.label}, ${formatShare(top.shareBp, top.amount)}.`;
}
