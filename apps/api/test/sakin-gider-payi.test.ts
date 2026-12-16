import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createMockAuthenticator, encodeMockToken } from '../src/auth/authenticators.js';
import type { CoreRepository } from '../src/modules/core/repository.js';
import type { Unit } from '../src/modules/core/types.js';
import { ValidationError } from '../src/modules/core/validation.js';
import { staticSiteFeatureReader } from '../src/modules/features/guard.js';
import { type FinanceContext, createFinanceService } from '../src/modules/finance/service.js';
import {
  type ExpenseBreakdownDeps,
  type ExpenseCategory,
  type ExpenseShareKey,
  cachedUnitLister,
  keyedExpenseTotals,
  loadExpenseBreakdown,
  monthlyDuesFromStatement,
  shareBuckets,
  shareWeights,
  unitCategoryShares,
} from '../src/modules/portal/expenseBreakdown.js';
import { createFakeFinanceRepo } from './fakes/financeRepo.js';

/*
 * Sakin gider grafigi - dairenin payi: yonetici gideri kaydederken dagitim anahtarini secer (esit / m2 /
 * arsa payi); sakin kartinda her gider bu anahtarla tum aktif bolumlere bolunmus olarak gorunur.
 */

const APT = 'apt-1';
// 16 Aralik: icinde bulunulan ay Aralik; testler Kasim'i acikca ister.
const NOW = new Date('2026-12-16T09:00:00.000Z');
const ctx: FinanceContext = { apartmentId: APT, userId: 'manager-1' };

function unit(id: string, over: Partial<Unit> = {}): Unit {
  return {
    PK: `APT#${APT}`,
    SK: `UNIT#${id}`,
    entityType: 'UNIT',
    unitId: id,
    siteId: APT,
    blockId: 'b1',
    number: id.toUpperCase(),
    type: 'flat',
    grossAreaTenthsM2: 1000,
    exemptions: [],
    status: 'active',
    createdAt: NOW.toISOString(),
    createdBy: 'seed',
    updatedAt: NOW.toISOString(),
    updatedBy: 'seed',
    version: 1,
    ...over,
  };
}

// m2: 100 / 100 / 200 / 400 (toplam 800); arsa payi: 1/8, 1/8, 2/8, 4/8.
const UNITS = [
  unit('u1', { grossAreaTenthsM2: 1000, landShare: { numerator: 1, denominator: 8 } }),
  unit('u2', { grossAreaTenthsM2: 1000, landShare: { numerator: 1, denominator: 8 } }),
  unit('u3', { grossAreaTenthsM2: 2000, landShare: { numerator: 2, denominator: 8 } }),
  unit('u4', { grossAreaTenthsM2: 4000, landShare: { numerator: 4, denominator: 8 } }),
];

function fakeCore(units: Unit[]): Pick<CoreRepository, 'getUnit' | 'listUnits'> {
  return {
    getUnit: async (apartmentId, unitId) => units.find((u) => u.siteId === apartmentId && u.unitId === unitId),
    listUnits: async (apartmentId) => units.filter((u) => u.siteId === apartmentId),
  };
}

async function world(units: Unit[] = UNITS) {
  const fake = createFakeFinanceRepo();
  let n = 0;
  const service = createFinanceService({ repository: fake.repo, core: fakeCore(units), now: () => NOW, newId: () => `id-${String(++n).padStart(4, '0')}` });
  await service.listAccounts(ctx); // sistem ve varsayilan gider hesaplari
  // Kasaya para: gider kasadan odenir.
  await service.chargeUnit(ctx, { idempotencyKey: 'fund-dues', unitId: 'u1', liableParty: 'owner', amount: 10_000_000, date: '2026-10-01', dueDate: '2026-10-10', description: 'Fon' });
  await service.recordPayment(ctx, { idempotencyKey: 'fund-pay1', unitId: 'u1', liableParty: 'owner', method: 'cash', amount: 10_000_000 });
  const deps: ExpenseBreakdownDeps = {
    ...fake.repo,
    listUnits: async () => units,
    existingIdempotencyIds: async (apt, ids) => {
      const found = await Promise.all(ids.map(async (id) => ((await fake.repo.getIdempotency(apt, id)) ? id : undefined)));
      return new Set(found.filter((id): id is string => id !== undefined));
    },
    now: () => NOW,
  };
  return { service, deps, ...fake };
}

const base = { description: 'Gider', date: '2026-11-10' };

describe('gider kaydi: dagitim anahtari', () => {
  it('secilen anahtar gider kaydinda saklanir; varsayilan esit (alan yazilmaz); gecersiz anahtar 400', async () => {
    const t = await world();
    const area = await t.service.recordExpense(ctx, { ...base, idempotencyKey: 'exp-area-1', expenseAccountId: 'exp-heating', amount: 80_000, distributionKey: 'area' });
    expect(area.expense.distributionKey).toBe('area');
    const plain = await t.service.recordExpense(ctx, { ...base, idempotencyKey: 'exp-equal-1', expenseAccountId: 'exp-electricity', amount: 40_000 });
    expect(plain.expense.distributionKey).toBeUndefined();
    const explicit = await t.service.recordExpense(ctx, { ...base, idempotencyKey: 'exp-equal-2', expenseAccountId: 'exp-electricity', amount: 40_000, distributionKey: 'equal' });
    expect(explicit.expense.distributionKey).toBeUndefined();
    await expect(
      t.service.recordExpense(ctx, { ...base, idempotencyKey: 'exp-bad-01', expenseAccountId: 'exp-electricity', amount: 1_000, distributionKey: 'meter' }),
    ).rejects.toBeInstanceOf(ValidationError);
    // Ayni istek ayni anahtarla: tekrar (replay); anahtar degisirse farkli istek (409).
    const again = await t.service.recordExpense(ctx, { ...base, idempotencyKey: 'exp-area-1', expenseAccountId: 'exp-heating', amount: 80_000, distributionKey: 'area' });
    expect(again.replayed).toBe(true);
    await expect(
      t.service.recordExpense(ctx, { ...base, idempotencyKey: 'exp-area-1', expenseAccountId: 'exp-heating', amount: 80_000, distributionKey: 'equal' }),
    ).rejects.toMatchObject({ code: 'idempotency_conflict' });
  });

  it('arsa payi: tum aktif bolumlerde arsa payi yoksa alan hatasi (distributionKey), hicbir sey yazilmaz', async () => {
    const t = await world([...UNITS, unit('u5')]);
    const before = t.posted.length;
    const err = await t.service
      .recordExpense(ctx, { ...base, idempotencyKey: 'exp-land-1', expenseAccountId: 'exp-elevator', amount: 50_000, distributionKey: 'land_share' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ValidationError);
    expect(err).toMatchObject({ field: 'distributionKey' });
    expect(t.posted.length).toBe(before);
    // Pasif bolum sayilmaz.
    const ok = await world([...UNITS, unit('u5', { status: 'inactive' })]);
    const r = await ok.service.recordExpense(ctx, { ...base, idempotencyKey: 'exp-land-2', expenseAccountId: 'exp-elevator', amount: 50_000, distributionKey: 'land_share' });
    expect(r.expense.distributionKey).toBe('land_share');
  });
});

describe('sakin karti: dairenin payi', () => {
  it('her gider kendi anahtariyla bolunur; ters kayit dusulur; ay disi ters kayit esit; paylar toplami site toplami', async () => {
    const t = await world();
    // Elektrik 10.000 TL esit -> daire basi 2.500 TL.
    await t.service.recordExpense(ctx, { ...base, idempotencyKey: 'exp-elec-1', expenseAccountId: 'exp-electricity', amount: 1_000_000 });
    // Isinma (merkezi dogalgaz) 8.000 TL m2 -> 1.000 / 1.000 / 2.000 / 4.000 TL.
    await t.service.recordExpense(ctx, { ...base, idempotencyKey: 'exp-heat-1', expenseAccountId: 'exp-heating', amount: 800_000, distributionKey: 'area' });
    // Temizlik ayni ay icinde ters kaydedildi: kartta yok.
    const clean = await t.service.recordExpense(ctx, { ...base, idempotencyKey: 'exp-clean1', expenseAccountId: 'exp-cleaning', amount: 300_000 });
    await t.service.reverseTransaction(ctx, clean.transaction.transactionId, { reason: 'Hatali kayit', date: '2026-11-20' });
    // Su m2 ile kaydedildi ama Aralik'ta ters kaydedildi: Kasim ozetinde duruyor, kaydi sayilmaz -> fark esit.
    const water = await t.service.recordExpense(ctx, { ...base, idempotencyKey: 'exp-water1', expenseAccountId: 'exp-water', amount: 400_000, distributionKey: 'area' });
    await t.service.reverseTransaction(ctx, water.transaction.transactionId, { reason: 'Mukerrer fatura', date: '2026-12-02' });

    const b = await loadExpenseBreakdown(t.deps, APT, '2026-11', { unitId: 'u4', monthlyDues: async () => 150_000 });
    expect(b.month).toBe('2026-11');
    expect(b.total).toBe(2_200_000);
    expect(b.items.map((i) => [i.category, i.amount, i.unitAmount])).toEqual([
      ['heating', 800_000, 400_000],
      ['electricity', 1_000_000, 250_000],
      ['water', 400_000, 100_000],
    ]);
    expect(b.unit).toEqual({ unitId: 'u4', unitCount: 4, total: 750_000, dues: 150_000 });
    expect(b.items.reduce((s, i) => s + i.shareBp, 0)).toBe(10_000);
    // 400 / 250 / 100 bin: 5333,3 / 3333,3 / 1333,3 -> esit kalanda buyuk agirlik onde.
    expect(b.items.map((i) => i.shareBp)).toEqual([5334, 3333, 1333]);

    // Tum dairelerin paylari toplami site toplamina kurusu kurusuna esit.
    const totals = await Promise.all(UNITS.map(async (u) => (await loadExpenseBreakdown(t.deps, APT, '2026-11', { unitId: u.unitId })).unit?.total ?? 0));
    expect(totals).toEqual([450_000, 450_000, 550_000, 750_000]);
    expect(totals.reduce((s, v) => s + v, 0)).toBe(b.total);
    // Kisi / tedarikci / hesap adi donmez.
    expect(JSON.stringify(b)).not.toMatch(/exp-|Hatali|Mukerrer/);
  });

  it('daire aktif bolumler arasinda degilse daire payi donmez (site toplami)', async () => {
    const t = await world();
    await t.service.recordExpense(ctx, { ...base, idempotencyKey: 'exp-elec-2', expenseAccountId: 'exp-electricity', amount: 100_000 });
    const b = await loadExpenseBreakdown(t.deps, APT, '2026-11', { unitId: 'yok' });
    expect(b.unit).toBeUndefined();
    expect(b.items[0]).not.toHaveProperty('unitAmount');
    // Daire baglami yoksa (eski cagri) ayni.
    expect((await loadExpenseBreakdown(t.deps, APT, '2026-11')).unit).toBeUndefined();
  });

  it('gider yoksa bos durum ama dairenin aidati doner', async () => {
    const t = await world();
    const b = await loadExpenseBreakdown(t.deps, APT, '2026-11', { unitId: 'u2', monthlyDues: async (month, range) => (month === '2026-11' && range.to === '2026-11-30' ? 99_900 : -1) });
    expect(b).toMatchObject({ empty: true, items: [], unit: { unitId: 'u2', unitCount: 4, total: 0, dues: 99_900 } });
  });

  it('icinde bulunulan ay da gosterilir ve varsayilandir; gelecek ay istenemez', async () => {
    const t = await world();
    await t.service.recordExpense(ctx, { ...base, date: '2026-12-05', idempotencyKey: 'exp-dec-01', expenseAccountId: 'exp-electricity', amount: 400_000 });
    const b = await loadExpenseBreakdown(t.deps, APT, '', { unitId: 'u1' });
    expect(b.month).toBe('2026-12');
    expect(b.unit).toMatchObject({ total: 100_000 });
    expect((await loadExpenseBreakdown(t.deps, APT, '2026-12', { unitId: 'u1' })).items[0]).toMatchObject({ category: 'electricity', unitAmount: 100_000 });
    await expect(loadExpenseBreakdown(t.deps, APT, '2027-01', { unitId: 'u1' })).rejects.toThrow(/Gelecek/);
  });
});

describe('dairenin payi: saf kurallar', () => {
  const ids = new Set(['exp-electricity', 'exp-heating', 'exp-staff']);
  const rec = (expenseAccountId: string, amount: number, distributionKey?: 'equal' | 'area' | 'land_share', transactionId = `tx-${expenseAccountId}-${amount}`) => ({
    expenseAccountId,
    amount,
    transactionId,
    ...(distributionKey ? { distributionKey } : {}),
  });

  it('kovalar: kayitli giderler kendi anahtariyla; fark (negatif dahil) esit kovaya; site disi hesap sayilmaz', () => {
    const keyed = keyedExpenseTotals(
      [rec('exp-heating', 600, 'area'), rec('exp-heating', 100), rec('exp-electricity', 50, 'land_share', 'tx-rev'), rec('exp-baska-site', 999)],
      ids,
      new Set(['tx-rev']),
    );
    expect(keyed.get('heating')).toEqual(new Map([['area', 600], ['equal', 100]]));
    expect(keyed.has('electricity')).toBe(false);
    const buckets = shareBuckets(
      new Map<ExpenseCategory, number>([
        ['heating', 650],
        ['electricity', 40],
      ]),
      keyed,
    );
    // Isinma: 650 net, 700 kayitli -> esit kovaya -50.
    expect(buckets.get('heating')).toEqual(new Map([['area', 600], ['equal', 50]]));
    expect(buckets.get('electricity')).toEqual(new Map([['equal', 40]]));
    const shares = UNITS.map((u) => unitCategoryShares(buckets, UNITS, u.unitId)?.get('heating') ?? 0);
    expect(shares.reduce((s, v) => s + v, 0)).toBe(650);
  });

  it('arsa payi eksik bolum varsa o kova esit bolunur; agirlik sirasi unitId', () => {
    const mixed = [unit('b'), unit('a', { landShare: { numerator: 1, denominator: 2 } })];
    expect(shareWeights(mixed, 'land_share')).toEqual([1n, 1n]);
    expect(shareWeights([unit('x', { grossAreaTenthsM2: 855 })], 'area')).toEqual([855n]);
    const buckets = new Map<ExpenseCategory, Map<ExpenseShareKey, number>>([['electricity', new Map<ExpenseShareKey, number>([['land_share', 3]])]]);
    // Sira unitId: a once; 3 kurus -> a 2, b 1.
    expect(unitCategoryShares(buckets, mixed, 'a')?.get('electricity')).toBe(2);
    expect(unitCategoryShares(buckets, mixed, 'b')?.get('electricity')).toBe(1);
    expect(unitCategoryShares(buckets, mixed, 'c')).toBeUndefined();
  });

  it('aylik aidat: ekstredeki aidat tahakkuklari, ters kaydedilen ve diger hareketler haric', () => {
    const entries = [
      { kind: 'dues_charge', debit: 100_000 },
      { kind: 'dues_charge', debit: 50_000, reversed: true },
      { kind: 'late_fee', debit: 1_000 },
      { kind: 'opening_balance', debit: 70_000 },
      { kind: 'payment', debit: 0 },
    ];
    expect(monthlyDuesFromStatement({ accounts: [{ entries }, { entries: [{ kind: 'dues_charge', debit: 25_000 }] }] })).toBe(125_000);
  });

  it('bolum listesi onbellegi: sure icinde tek okuma; hata onbellekte kalmaz', async () => {
    let clock = 0;
    let calls = 0;
    let fail = false;
    const list = cachedUnitLister(
      async () => {
        calls++;
        if (fail) throw new Error('db');
        return UNITS;
      },
      { ttlMs: 1_000, now: () => clock },
    );
    await list(APT);
    await list(APT);
    expect(calls).toBe(1);
    clock = 1_500;
    fail = true;
    await expect(list(APT)).rejects.toThrow('db');
    fail = false;
    await list(APT);
    expect(calls).toBe(3);
  });
});

describe('GET /api/portal/expense-breakdown?unitId', () => {
  it('daire secimi servise iletilir', async () => {
    const seen: unknown[] = [];
    const app = createApp({
      version: 'test',
      authenticate: createMockAuthenticator(),
      mfaPolicy: { mode: 'off', graceDays: 7 },
      siteFeatures: staticSiteFeatureReader({ 'resident.expenseChart': true }),
      portalService: {} as never,
      expenseBreakdown: async (c, month, unitId) => {
        seen.push([c.apartmentId, month, unitId]);
        return { month: '2026-10', currency: 'TRY', total: 0, items: [], source: 'summary', empty: true };
      },
    });
    const headers = { authorization: `Bearer ${encodeMockToken({ sub: 'r1', role: 'resident', apartmentId: APT })}` };
    const res = await app.request('/api/portal/expense-breakdown?month=2026-10&unitId=u7', { headers });
    expect(res.status).toBe(200);
    expect(seen).toEqual([[APT, '2026-10', 'u7']]);
  });
});
