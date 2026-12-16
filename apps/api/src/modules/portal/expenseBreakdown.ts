/**
 * Adim 3 - sakin ana sayfasi: aylik gider dagilimi (halka grafik).
 *
 * Kaynak: P1-c hesap-ay ozeti (`MSUM#<YYYY-MM>#<hesap>`) - her defter yazimi ozeti AYNI atomik
 * yazimda gunceller; burada yalnizca tek ayin ozet kayitlari okunur (tam defter taramasi yok).
 * Site ozeti henuz hazir degilse (`MSUMSTATE.ready` yok) yalnizca o ayin islemleri (`TX#<ay>`
 * araligi) okunur; iki yol kurus kurus aynidir (`monthDeltas`). Yeni veri yazilmaz.
 *
 * Kurallar:
 *  - Gider = gider hesabinin o ayki net hareketi (borc - alacak; ters kayitlar duser). Net <= 0
 *    olan kategori gosterilmez.
 *  - Kategoriler sade ve sabittir (hesap adi / tedarikci / kisi adi ASLA donmez): Elektrik, Su,
 *    Isinma, Temizlik, Asansor ve Bakim, Guvenlik, Bahce ve Peyzaj, Diger.
 *  - Personel / kapici gideri (gizlilik) ve yonetim, diger, ozel acilmis gider hesaplari "Diger"de.
 *  - Yuzdeler 10.000 taban puan (yuzde iki ondalik) uzerinden en buyuk kalan yontemiyle dagitilir:
 *    toplam daima tam %100,00; tutarlar kurus olarak birebir (yuvarlama yok).
 *  - Ay: varsayilan SON TAMAMLANAN ay (Istanbul); acik ay gosterilmez (rakamlar ay boyunca degisir).
 *
 * Dairenin payi (daire baglami verilirse):
 *  - Her gider kaydi, kaydedilirken yoneticinin sectigi dagitim anahtariyla (`Expense.distributionKey`:
 *    esit / m2 / arsa payi; eski kayitlarda esit) TUM aktif bagimsiz bolumlere bolunur. Bu yalnizca
 *    gosterimdir: dairelere borc yazilmaz, defter degismez.
 *  - Ters kaydedilmis gider kayitlari sayilmaz. Kategori net tutari ile kayitli giderlerin farki (gider
 *    kaydi olmayan hareket, baska ayda ters kaydedilen gider) esit anahtarla bolunur; boylece tum
 *    dairelerin paylari toplami kategori net tutarina kurusu kurusuna esittir.
 *  - Her kova toplu tahakkukla ayni en buyuk kalan yontemiyle (`distributeKurus`, bolum sirasi unitId)
 *    dagitilir. Arsa payi eksik bir bolum varsa o kova esit bolunur (kayit aninda zaten dogrulanir).
 *  - `dues`: o ay dairenin carilerine yazilan aidat tahakkuklari (ters kaydedilenler haric).
 */
import type { IsoDate, Unit } from '../core/types.js';
import { ValidationError } from '../core/validation.js';
import { type MonthSummaryItem, monthDeltas, monthTotals } from '../finance/monthSummary.js';
import type { ExpenseDateQuery } from '../finance/repository.js';
import { type DuesDistributionKey, distributeKurus, unitWeight } from '../finance/service.js';
import type { Account, Expense, Transaction } from '../finance/types.js';

export const EXPENSE_CATEGORIES = ['electricity', 'water', 'heating', 'cleaning', 'maintenance', 'security', 'garden', 'other'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

/** Sakine gosterilen sade adlar ve ikon anahtarlari (web/mobil ikon eslemesi). */
export const EXPENSE_CATEGORY_META: Readonly<Record<ExpenseCategory, { label: string; icon: string }>> = {
  electricity: { label: 'Elektrik', icon: 'zap' },
  water: { label: 'Su', icon: 'droplets' },
  heating: { label: 'Isınma', icon: 'flame' },
  cleaning: { label: 'Temizlik', icon: 'sparkles' },
  maintenance: { label: 'Asansör ve Bakım', icon: 'wrench' },
  security: { label: 'Güvenlik', icon: 'shield' },
  garden: { label: 'Bahçe ve Peyzaj', icon: 'trees' },
  other: { label: 'Diğer', icon: 'ellipsis' },
};

/**
 * Varsayilan gider hesaplari (finance/service.ts `DEFAULT_EXPENSE_ACCOUNTS`) -> kategori.
 * Listede olmayan her gider hesabi (personel dahil) "Diger"dir: ozel hesap adlari tedarikci veya
 * kisi adi icerebilir, sakine gosterilmez.
 */
export const ACCOUNT_CATEGORY: Readonly<Record<string, ExpenseCategory>> = {
  'exp-electricity': 'electricity',
  'exp-water': 'water',
  'exp-heating': 'heating',
  'exp-cleaning': 'cleaning',
  'exp-elevator': 'maintenance',
  'exp-repair': 'maintenance',
  'exp-security': 'security',
  'exp-garden': 'garden',
  // Gizlilik: personel maasi ayri kalem olarak gosterilmez.
  'exp-staff': 'other',
  'exp-management': 'other',
  'exp-other': 'other',
};

export const categoryOf = (accountId: string): ExpenseCategory => ACCOUNT_CATEGORY[accountId] ?? 'other';

/** Gider kaydinda sakin payinin dagitim anahtari (toplu tahakkukla ayni anahtarlar). */
export type ExpenseShareKey = DuesDistributionKey;

export type ExpenseBreakdownItem = {
  category: ExpenseCategory;
  label: string;
  icon: string;
  /** Kurus; sitenin o ayki kategori gideri. */
  amount: number;
  /** Taban puan (10.000 = %100); kalemlerin toplami tam 10.000. Daire baglaminda dairenin paylarindan. */
  shareBp: number;
  /** Yuzde, iki ondalik (shareBp / 100). */
  percent: number;
  /** Dairenin bu kalemden payi (kurus); yalnizca daire baglaminda. */
  unitAmount?: number;
};

export type UnitExpenseShare = {
  unitId: string;
  /** Paylastirmaya giren aktif bagimsiz bolum sayisi. */
  unitCount: number;
  /** Kurus; dairenin kalem paylarinin toplami. */
  total: number;
  /** Kurus; o ay dairenin carilerine yazilan aidat (ters kayitlar haric). */
  dues: number;
};

export type ExpenseBreakdown = {
  month: string;
  currency: 'TRY';
  /** Kurus; kalem tutarlarinin (site) toplami. */
  total: number;
  items: ExpenseBreakdownItem[];
  /** Ozet kaynagi (tani): `summary` hesap-ay ozeti, `period` o ayin islemleri. */
  source: 'summary' | 'period';
  /** Gider yoksa true (arayuz bos durum gosterir). */
  empty: boolean;
  /** Daire baglami verildiyse dairenin payi. */
  unit?: UnitExpenseShare;
};

/**
 * En buyuk kalan yontemi: `total` paylari agirliklara oranla tam sayi olarak dagitir, toplam tam
 * `total`. Esitlikte buyuk agirlik, sonra liste sirasi onde (deterministik).
 */
export function largestRemainder(weights: readonly number[], total: number): number[] {
  const sum = weights.reduce((s, w) => s + w, 0);
  if (sum <= 0) return weights.map(() => 0);
  const raw = weights.map((w, i) => {
    const exact = BigInt(w) * BigInt(total);
    const floor = exact / BigInt(sum);
    return { i, w, floor: Number(floor), rem: exact - floor * BigInt(sum) };
  });
  let left = total - raw.reduce((s, r) => s + r.floor, 0);
  const order = [...raw].sort((a, b) => (a.rem === b.rem ? b.w - a.w || a.i - b.i : a.rem > b.rem ? -1 : 1));
  const out = raw.map((r) => r.floor);
  for (const r of order) {
    if (left <= 0) break;
    out[r.i] = (out[r.i] as number) + 1;
    left--;
  }
  return out;
}

/** Hesap -> net ayki gider haritasindan kategori -> net (kurus). */
export function categoryNets(netByAccount: ReadonlyMap<string, number>): Map<ExpenseCategory, number> {
  const byCategory = new Map<ExpenseCategory, number>();
  for (const [accountId, net] of netByAccount) {
    const c = categoryOf(accountId);
    byCategory.set(c, (byCategory.get(c) ?? 0) + net);
  }
  return byCategory;
}

/** Dairenin kategori paylari (`unitCategoryShares`) ve o ayki aidati. */
export type UnitShareInput = {
  unitId: string;
  unitCount: number;
  byCategory: ReadonlyMap<ExpenseCategory, number>;
  dues: number;
};

/** Hesap -> net ayki gider (kurus) haritasindan sakin dagilimi; `unit` verilirse dairenin payiyla. */
export function buildExpenseBreakdown(
  month: string,
  netByAccount: ReadonlyMap<string, number>,
  source: ExpenseBreakdown['source'],
  unit?: UnitShareInput,
): ExpenseBreakdown {
  const byCategory = categoryNets(netByAccount);
  // Sabit sira; net <= 0 (yalniz ters kayit vb.) kategori gosterilmez.
  const kept = EXPENSE_CATEGORIES.filter((c) => (byCategory.get(c) ?? 0) > 0).map((c) => ({
    category: c,
    amount: byCategory.get(c) as number,
    // Gosterim: negatif pay (ay disi ters kayit fazlasi) sifir gosterilir.
    unitAmount: unit ? Math.max(0, unit.byCategory.get(c) ?? 0) : 0,
  }));
  const weightOf = (k: (typeof kept)[number]) => (unit ? k.unitAmount : k.amount);
  // Buyukten kucuge; "Diger" her zaman en sonda.
  kept.sort((a, b) =>
    a.category === 'other'
      ? 1
      : b.category === 'other'
        ? -1
        : weightOf(b) - weightOf(a) || b.amount - a.amount || EXPENSE_CATEGORIES.indexOf(a.category) - EXPENSE_CATEGORIES.indexOf(b.category),
  );
  const total = kept.reduce((s, k) => s + k.amount, 0);
  const shares = largestRemainder(kept.map(weightOf), 10_000);
  const items: ExpenseBreakdownItem[] = kept.map((k, i) => ({
    category: k.category,
    ...EXPENSE_CATEGORY_META[k.category],
    amount: k.amount,
    shareBp: shares[i] as number,
    percent: (shares[i] as number) / 100,
    ...(unit ? { unitAmount: k.unitAmount } : {}),
  }));
  const result: ExpenseBreakdown = { month, currency: 'TRY', total, items, source, empty: items.length === 0 };
  if (unit) {
    result.unit = { unitId: unit.unitId, unitCount: unit.unitCount, total: kept.reduce((s, k) => s + k.unitAmount, 0), dues: unit.dues };
  }
  return result;
}

/** Ozet kayitlarindan gider hesaplarinin net ayki hareketi. */
export function netFromSummaries(items: readonly MonthSummaryItem[], expenseIds: ReadonlySet<string>, month: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const item of items) {
    if (item.month !== month || !expenseIds.has(item.accountId)) continue;
    const t = monthTotals(item);
    out.set(item.accountId, (out.get(item.accountId) ?? 0) + t.d - t.c);
  }
  return out;
}

/** Ayin islemlerinden (ayni kural, `monthDeltas`) gider hesaplarinin net hareketi. */
export function netFromTransactions(transactions: readonly Transaction[], expenseIds: ReadonlySet<string>, month: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const v of monthDeltas(transactions).values()) {
    if (v.month !== month || !expenseIds.has(v.accountId)) continue;
    out.set(v.accountId, (out.get(v.accountId) ?? 0) + v.d - v.c);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Dairenin payi
// ---------------------------------------------------------------------------

export type ExpenseShareRecord = Pick<Expense, 'expenseAccountId' | 'transactionId' | 'distributionKey'> & { amount: number };

/** Kayitli giderlerin kategori x anahtar toplamlari (ters kaydedilenler ve site disi hesaplar haric). */
export function keyedExpenseTotals(
  records: readonly ExpenseShareRecord[],
  expenseIds: ReadonlySet<string>,
  reversedTx: ReadonlySet<string>,
): Map<ExpenseCategory, Map<ExpenseShareKey, number>> {
  const out = new Map<ExpenseCategory, Map<ExpenseShareKey, number>>();
  for (const r of records) {
    if (!expenseIds.has(r.expenseAccountId) || reversedTx.has(r.transactionId)) continue;
    const c = categoryOf(r.expenseAccountId);
    const key: ExpenseShareKey = r.distributionKey ?? 'equal';
    const bucket = out.get(c) ?? new Map<ExpenseShareKey, number>();
    bucket.set(key, (bucket.get(key) ?? 0) + r.amount);
    out.set(c, bucket);
  }
  return out;
}

/**
 * Kategori net tutarini anahtar kovalarina boler: kayitli giderler kendi anahtariyla; kalan fark esit
 * kovaya eklenir (negatif olabilir). Her kategoride kovalarin toplami net tutara esittir.
 */
export function shareBuckets(
  nets: ReadonlyMap<ExpenseCategory, number>,
  keyed: ReadonlyMap<ExpenseCategory, ReadonlyMap<ExpenseShareKey, number>>,
): Map<ExpenseCategory, Map<ExpenseShareKey, number>> {
  const out = new Map<ExpenseCategory, Map<ExpenseShareKey, number>>();
  for (const [c, net] of nets) {
    const bucket = new Map<ExpenseShareKey, number>(keyed.get(c) ?? []);
    const residual = net - [...bucket.values()].reduce((s, v) => s + v, 0);
    if (residual !== 0) bucket.set('equal', (bucket.get('equal') ?? 0) + residual);
    for (const [k, v] of bucket) if (v === 0) bucket.delete(k);
    out.set(c, bucket);
  }
  return out;
}

/** Bolum agirliklari; anahtar kullanilamazsa (arsa payi eksik, toplam 0) esit agirlik. */
export function shareWeights(units: readonly Unit[], key: ExpenseShareKey): bigint[] {
  if (key !== 'equal') {
    try {
      const w = units.map((u) => unitWeight(u, key));
      if (w.every((x) => x >= 0n) && w.reduce((a, b) => a + b, 0n) > 0n) return w;
    } catch {
      // Arsa payi tanimsiz bolum: asagida esit.
    }
  }
  return units.map(() => 1n);
}

/** Isaretli en buyuk kalan: negatif kova ayni oranla eksiye bolunur. */
function signedDistribute(total: number, weights: bigint[]): number[] {
  if (total === 0 || weights.length === 0) return weights.map(() => 0);
  const out = distributeKurus(Math.abs(total), weights);
  return total < 0 ? out.map((v) => -v) : out;
}

/**
 * Dairenin her kategorideki payi (kurus). `units`: paylastirmaya giren aktif bolumler. Her kova tum
 * bolumlere ayri ayri dagitilir (sira unitId; toplu tahakkukla ayni) ve dairenin satiri alinir.
 * Daire listede yoksa undefined.
 */
export function unitCategoryShares(
  buckets: ReadonlyMap<ExpenseCategory, ReadonlyMap<ExpenseShareKey, number>>,
  units: readonly Unit[],
  unitId: string,
): Map<ExpenseCategory, number> | undefined {
  const sorted = [...units].sort((a, b) => a.unitId.localeCompare(b.unitId));
  const idx = sorted.findIndex((u) => u.unitId === unitId);
  if (idx < 0) return undefined;
  const weights = new Map<ExpenseShareKey, bigint[]>();
  const out = new Map<ExpenseCategory, number>();
  for (const [c, bucket] of buckets) {
    let share = 0;
    for (const [key, total] of bucket) {
      let w = weights.get(key);
      if (!w) {
        w = shareWeights(sorted, key);
        weights.set(key, w);
      }
      share += signedDistribute(total, w)[idx] ?? 0;
    }
    out.set(c, share);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Okuma
// ---------------------------------------------------------------------------

export type ExpenseBreakdownDeps = {
  listAccounts(apartmentId: string): Promise<Pick<Account, 'accountId' | 'type' | 'siteId'>[]>;
  listMonthSummaries?(apartmentId: string, fromMonth: string, toMonth?: string): Promise<MonthSummaryItem[]>;
  getMonthSummaryState?(apartmentId: string): Promise<{ ready?: boolean } | undefined>;
  listTransactions(apartmentId: string, query?: { from?: string; to?: string; consistent?: boolean }): Promise<{ items: Transaction[] }>;
  /** Daire payi: aktif bagimsiz bolumler (yoksa yalnizca site toplami doner). */
  listUnits?(apartmentId: string): Promise<Unit[]>;
  /** Daire payi: ayin gider kayitlari (tarih dizini) ve dagitim anahtarlari. */
  listExpensesByDate?(apartmentId: string, q: ExpenseDateQuery): Promise<{ items: Expense[]; cursor?: string }>;
  /** Ters kayit isaretleri (`REV_<islem>` idempotency kayitlari). */
  existingIdempotencyIds?(apartmentId: string, ids: readonly string[]): Promise<Set<string>>;
  now?: () => Date;
};

/** Dairenin payi istenirse: daire ve o ayki aidat toplami. */
export type ExpenseBreakdownScope = {
  unitId: string;
  monthlyDues?: (month: string, range: { from: IsoDate; to: IsoDate }) => Promise<number>;
};

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
export const MAX_MONTHS_BACK = 24;
const EXPENSE_PAGE = 500;
/** Ayda en fazla 20.000 gider kaydi okunur; fazlasi (olagan disi) esit kovaya duser. */
const MAX_EXPENSE_PAGES = 40;

const istanbulMonth = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit' }).format(d).slice(0, 7);

function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Son tamamlanan ay (Istanbul). */
export const lastCompletedMonth = (now: Date): string => addMonths(istanbulMonth(now), -1);

/**
 * Yonetici Genel Bakis (finance/reportService): `month` verilmezse bu ay (Istanbul). Gelecek ay ve 24
 * aydan eski ay reddedilir. Sakin grafigi `resolveResidentMonth` kullanir (acik ay yok).
 */
export function resolveMonth(month: string | undefined, now: Date): string {
  const current = istanbulMonth(now);
  if (month === undefined || month === '') return current;
  if (!MONTH.test(month)) throw new ValidationError('month YYYY-AA olmalidir', 'month');
  if (month > current) throw new ValidationError('Gelecek ay icin gider dagilimi yok', 'month');
  if (month < addMonths(current, -MAX_MONTHS_BACK)) throw new ValidationError(`En fazla ${MAX_MONTHS_BACK} ay oncesi gosterilebilir`, 'month');
  return month;
}

/**
 * Sakin gider grafigi: `month` verilmezse son tamamlanan ay (Istanbul). Acik ay (rakamlar ay boyunca
 * degisir), gelecek ay ve 24 aydan eski ay reddedilir.
 */
export function resolveResidentMonth(month: string | undefined, now: Date): string {
  const current = istanbulMonth(now);
  if (month === undefined || month === '') return addMonths(current, -1);
  if (month === current) throw new ValidationError('Icinde bulunulan ayin gider dagilimi ay bitince gosterilir', 'month');
  return resolveMonth(month, now);
}

const lastDay = (month: string): IsoDate => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

async function monthExpenses(deps: ExpenseBreakdownDeps, apartmentId: string, month: string): Promise<Expense[]> {
  if (!deps.listExpensesByDate) return [];
  const out: Expense[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_EXPENSE_PAGES; page++) {
    const res = await deps.listExpensesByDate(apartmentId, { from: `${month}-01`, to: lastDay(month), limit: EXPENSE_PAGE, oldestFirst: true, ...(cursor ? { cursor } : {}) });
    for (const e of res.items) if (e.siteId === apartmentId && e.date.startsWith(month)) out.push(e);
    if (!res.cursor) break;
    cursor = res.cursor;
  }
  return out;
}

async function loadUnitShare(
  deps: ExpenseBreakdownDeps,
  apartmentId: string,
  month: string,
  netByAccount: ReadonlyMap<string, number>,
  expenseIds: ReadonlySet<string>,
  scope: ExpenseBreakdownScope,
): Promise<UnitShareInput | undefined> {
  if (!deps.listUnits) return undefined;
  const range = { from: `${month}-01` as IsoDate, to: lastDay(month) };
  const [units, dues] = await Promise.all([deps.listUnits(apartmentId), scope.monthlyDues ? scope.monthlyDues(month, range) : Promise.resolve(0)]);
  const active = units.filter((u) => u.siteId === apartmentId && u.status === 'active');
  if (!active.some((u) => u.unitId === scope.unitId)) return undefined;
  const nets = categoryNets(netByAccount);
  const hasExpense = [...nets.values()].some((v) => v !== 0);
  const records = hasExpense ? await monthExpenses(deps, apartmentId, month) : [];
  let reversedTx = new Set<string>();
  if (records.length && deps.existingIdempotencyIds) {
    const found = await deps.existingIdempotencyIds(apartmentId, records.map((r) => `REV_${r.transactionId}`));
    reversedTx = new Set(records.filter((r) => found.has(`REV_${r.transactionId}`)).map((r) => r.transactionId));
  }
  const buckets = shareBuckets(nets, keyedExpenseTotals(records, expenseIds, reversedTx));
  const byCategory = unitCategoryShares(buckets, active, scope.unitId) ?? new Map<ExpenseCategory, number>();
  return { unitId: scope.unitId, unitCount: active.length, byCategory, dues };
}

export async function loadExpenseBreakdown(
  deps: ExpenseBreakdownDeps,
  apartmentId: string,
  monthInput?: string,
  scope?: ExpenseBreakdownScope,
): Promise<ExpenseBreakdown> {
  const month = resolveResidentMonth(monthInput, (deps.now ?? (() => new Date()))());
  const accounts = await deps.listAccounts(apartmentId);
  const expenseIds = new Set(accounts.filter((a) => a.type === 'expense' && a.siteId === apartmentId).map((a) => a.accountId));
  let net: Map<string, number>;
  let source: ExpenseBreakdown['source'] = 'summary';
  if (expenseIds.size === 0) {
    net = new Map();
  } else if (deps.listMonthSummaries && deps.getMonthSummaryState && (await deps.getMonthSummaryState(apartmentId))?.ready) {
    const items = await deps.listMonthSummaries(apartmentId, month, month);
    net = netFromSummaries(items, expenseIds, month);
  } else {
    const { items } = await deps.listTransactions(apartmentId, { from: `${month}-01`, to: lastDay(month), consistent: true });
    net = netFromTransactions(items.filter((t) => t.siteId === apartmentId), expenseIds, month);
    source = 'period';
  }
  const unit = scope ? await loadUnitShare(deps, apartmentId, month, net, expenseIds, scope) : undefined;
  return buildExpenseBreakdown(month, net, source, unit);
}

/** Sakin portali: dairenin o ayki aidati = ekstredeki aidat tahakkuklari (ters kaydedilenler haric). */
export function monthlyDuesFromStatement(statement: { accounts: { entries: { kind?: string; reversed?: boolean; debit: number }[] }[] }): number {
  return statement.accounts.flatMap((a) => a.entries).filter((e) => e.kind === 'dues_charge' && !e.reversed).reduce((s, e) => s + e.debit, 0);
}

/** Bolum listesi onbellegi (Lambda kapsayicisi basina; sakin ana sayfasi her acilista tum bolumleri okumaz). */
export function cachedUnitLister(listUnits: (apartmentId: string) => Promise<Unit[]>, { ttlMs = 60_000, now = Date.now }: { ttlMs?: number; now?: () => number } = {}) {
  const cache = new Map<string, { at: number; value: Promise<Unit[]> }>();
  return (apartmentId: string): Promise<Unit[]> => {
    const hit = cache.get(apartmentId);
    if (hit && now() - hit.at < ttlMs) return hit.value;
    const value = listUnits(apartmentId);
    cache.set(apartmentId, { at: now(), value });
    // Hata onbellekte kalmaz.
    value.catch(() => cache.delete(apartmentId));
    return value;
  };
}
