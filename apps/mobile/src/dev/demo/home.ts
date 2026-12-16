import { recentMonths } from '@bm/shared/api/portal';
import { currentIstanbulMonth, lastCompletedIstanbulMonth } from '@bm/shared/portal/expenseChart';
import type { DemoHandler } from '../demoApi';
import { ok } from './types';

/*
 * DEMO: sakin ana sayfasi (Adim 3) - havale bilgileri (IBAN + odeme referans kodu), son odemeler ve
 * sitenin aylik gider dagilimi (halka grafik). Makbuzlar demoApi.ts'teki hesap hareketleriyle ayni
 * aylar ve numaralar. Son 10 ayin giderleri var; daha eskisi bos (bos durum gorulsun). Gercek veri DEGILDIR.
 */

const day = 86_400_000;
const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const monthStart = (now: Date, monthsAgo: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 1));

/** Sade kategoriler (API: modules/portal/expenseBreakdown.ts); personel gideri "Diğer" icinde. */
const CATEGORIES = [
  { category: 'heating', label: 'Isınma', icon: 'flame', base: 4_215_000 },
  { category: 'electricity', label: 'Elektrik', icon: 'zap', base: 1_870_050 },
  { category: 'maintenance', label: 'Asansör ve Bakım', icon: 'wrench', base: 1_240_000 },
  { category: 'cleaning', label: 'Temizlik', icon: 'sparkles', base: 980_000 },
  { category: 'water', label: 'Su', icon: 'droplets', base: 612_340 },
  { category: 'security', label: 'Güvenlik', icon: 'shield', base: 450_000 },
  { category: 'garden', label: 'Bahçe ve Peyzaj', icon: 'trees', base: 185_000 },
  { category: 'other', label: 'Diğer', icon: 'ellipsis', base: 1_320_000 },
] as const;

/** Yuzdeler 10.000 taban puan, en buyuk kalan yontemi (toplam tam %100). */
function shares(amounts: number[]): number[] {
  const total = amounts.reduce((s, a) => s + a, 0);
  const raw = amounts.map((a) => (a / total) * 10_000);
  const out = raw.map(Math.floor);
  let left = 10_000 - out.reduce((s, v) => s + v, 0);
  const order = raw.map((v, i) => ({ i, rem: v - Math.floor(v) })).sort((a, b) => b.rem - a.rem);
  for (const { i } of order) {
    if (left <= 0) break;
    out[i] = (out[i] ?? 0) + 1;
    left--;
  }
  return out;
}

const DEMO_UNITS = 120;

function breakdown(month: string, now: Date) {
  const index = recentMonths(currentIstanbulMonth(now), 24).indexOf(month);
  // Demo dairesi 120 daireli sitede; o ayin aidati sabit.
  const unit = (total: number) => ({ unitId: 'u-demo-7', unitCount: DEMO_UNITS, total, dues: 150_000 });
  if (index < 0 || index >= 10) return { month, currency: 'TRY', total: 0, empty: true, items: [], source: 'summary', unit: unit(0) };
  // Kis aylarinda isinma artar; diger kalemler aydan aya biraz oynar.
  const m = Number(month.slice(5));
  const winter = [11, 12, 1, 2, 3].includes(m) ? 1 : 0.35;
  const rows = CATEGORIES.map((c, i) => ({ ...c, amount: c.category === 'heating' ? Math.round(c.base * winter) : c.base + ((m + i) % 4) * 25_000 }));
  // Bu ay henuz bahce gideri yok (kategori o ay gosterilmez; renkler kaymaz).
  const items = index === 0 ? rows.filter((r) => r.category !== 'garden') : rows;
  // Dairenin payi: demo giderleri esit bolunur (kurus asagi yuvarlanir; demo).
  const unitAmounts = items.map((r) => Math.floor(r.amount / DEMO_UNITS));
  const bp = shares(unitAmounts);
  const total = items.reduce((s, r) => s + r.amount, 0);
  const out = items
    .map((r, i) => ({ category: r.category, label: r.label, icon: r.icon, amount: r.amount, unitAmount: unitAmounts[i] ?? 0, shareBp: bp[i] ?? 0, percent: (bp[i] ?? 0) / 100 }))
    .sort((a, b) => (a.category === 'other' ? 1 : b.category === 'other' ? -1 : b.amount - a.amount));
  return { month, currency: 'TRY', total, empty: false, items: out, source: 'summary', unit: unit(unitAmounts.reduce((s, v) => s + v, 0)) };
}

function receipts(now: Date) {
  const items = [2, 3, 4, 5].map((i) => {
    const start = monthStart(now, i);
    return {
      paymentId: `pay-${i}`,
      receiptNumber: `MKB-${start.getUTCFullYear()}-${String(140 - i).padStart(4, '0')}`,
      paidAt: isoDate(new Date(start.getTime() + 6 * day)),
      amount: 150_000,
      method: i === 4 ? 'cash' : 'bank_transfer',
      liableParty: 'owner',
      status: 'valid',
    };
  });
  return { unitId: 'u-demo-7', items };
}

const reference = {
  unitId: 'u-demo-7',
  unitLabel: 'A Blok · Daire 7',
  bank: { iban: 'TR330006100519786457841326', accountHolderName: 'Gül Sitesi Yönetimi', bankName: 'Ziraat Bankası' },
  references: [{ liableParty: 'owner', label: 'Kat maliki', code: 'K7M2QA' }],
};

export function createHomeDemo(): DemoHandler {
  return ({ method, path, query, now }) => {
    if (method !== 'GET') return undefined;
    if (path === '/api/portal/my-payment-reference') return ok(reference);
    if (path === '/api/portal/my-receipts') return ok(receipts(now));
    if (path === '/api/portal/expense-breakdown') return ok(breakdown(query.month || lastCompletedIstanbulMonth(now), now));
    return undefined;
  };
}
