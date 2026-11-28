/**
 * Genel Bakis (yonetici ana sayfasi): 12 aylik tahakkuk / tahsilat serisi (`collectionSeries`, kapali
 * aylarin tahsilati dahil) ve ayin gelir / gider dagilimi (`GET /api/finance/dashboard/breakdown`):
 * sabit gruplar, hesap / kisi adi yok, roller ve kiraci (apartman) yalitimi.
 */
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import type { AuthClaims } from '../src/auth/claims.js';
import type { Block, Site, Unit } from '../src/modules/core/types.js';
import { ValidationError } from '../src/modules/core/validation.js';
import { createMemoryDocumentStore } from '../src/modules/documents/store.js';
import type { BudgetReader } from '../src/modules/finance/budgetModel.js';
import { INCOME_GROUPS, INCOME_GROUP_LABELS, buildMonthBreakdown, incomeGroupOf } from '../src/modules/finance/dashboardBreakdown.js';
import { EXPENSE_CATEGORIES } from '../src/modules/portal/expenseBreakdown.js';
import {
  EXPENSE_CATEGORIES as SHARED_EXPENSE_CATEGORIES,
  INCOME_GROUPS as SHARED_INCOME_GROUPS,
  INCOME_GROUP_LABELS as SHARED_INCOME_GROUP_LABELS,
} from '../../../packages/shared/src/api/breakdownCategories.js';
import { monthDeltas, paymentDelta } from '../src/modules/finance/monthSummary.js';
import { type PeriodCheckSources, createPeriodService } from '../src/modules/finance/periods.js';
import { createReportService } from '../src/modules/finance/reportService.js';
import { type FinanceContext, createFinanceService } from '../src/modules/finance/service.js';
import type { Transaction } from '../src/modules/finance/types.js';
import { createFakeFinanceRepo } from './fakes/financeRepo.js';
import { createFakeFiscalRepo } from './fakes/fiscalRepo.js';

const APT = 'apt-1';
const OTHER = 'apt-2';
const ctx: FinanceContext = { apartmentId: APT, userId: 'mgr-1' };

function unit(apt: string, id: string): Unit {
  return {
    PK: `APT#${apt}`,
    SK: `UNIT#${id}`,
    entityType: 'UNIT',
    unitId: id,
    siteId: apt,
    blockId: 'b1',
    number: id.toUpperCase(),
    type: 'flat',
    grossAreaTenthsM2: 1000,
    exemptions: [],
    status: 'active',
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'seed',
    updatedAt: '2026-01-01T00:00:00.000Z',
    updatedBy: 'seed',
    version: 1,
  } as Unit;
}

function world(nowIso = '2026-11-25T09:00:00.000Z') {
  const now = new Date(nowIso);
  const fake = createFakeFinanceRepo(APT);
  const fiscal = createFakeFiscalRepo(fake.docs);
  const aptUnits = [unit(APT, 'u1'), unit(APT, 'u2')];
  const units = new Map([
    [APT, aptUnits],
    [OTHER, [unit(OTHER, 'x1')]],
  ]);
  const listTransactions = vi.spyOn(fake.repo, 'listTransactions');
  const unitsOf = (apt: string) => units.get(apt) ?? [];
  const core = { getUnit: async (apt: string, id: string) => unitsOf(apt).find((u) => u.unitId === id), listUnits: async (apt: string) => unitsOf(apt) };
  let n = 0;
  const finance = createFinanceService({ repository: fake.repo, core, now: () => now, newId: () => `id${String(++n).padStart(4, '0')}` });
  const sources: PeriodCheckSources = {
    meterPeriods: async () => [],
    reviewPayments: async () => 0,
    unmatchedBankLines: async () => 0,
    pendingOffsetRequests: async () => 0,
    lateFeeSettings: async () => ({ monthlyBasisPoints: 0 }),
  };
  const periods = createPeriodService({ finance: fake.repo, fiscal: fiscal.repo, sources, now: () => now });
  const reports = createReportService({
    finance: fake.repo,
    fiscal: fiscal.repo,
    budgets: { approvedFor: async () => undefined } as unknown as BudgetReader,
    ledger: finance,
    core: {
      getSite: async (apt: string) => ({ siteId: apt, name: 'Örnek Site' }) as Site,
      listUnits: async (apt: string) => unitsOf(apt),
      listBlocks: async () => [{ blockId: 'b1', name: 'A Blok' }] as Block[],
    },
    sources,
    store: createMemoryDocumentStore().store,
    now: () => now,
  });
  let k = 0;
  const charge = (unitId: string, date: string, amount: number, incomeAccountId?: string, c: FinanceContext = ctx) =>
    finance.chargeUnit(c, {
      idempotencyKey: `dues-key-${++k}`,
      unitId,
      liableParty: 'owner',
      amount,
      date,
      dueDate: date,
      description: `Aidat ${date}`,
      ...(incomeAccountId ? { incomeAccountId } : {}),
    });
  const pay = (unitId: string, paidAt: string, amount: number, c: FinanceContext = ctx) =>
    finance.recordPayment(c, { idempotencyKey: `pay-key-${++k}`, unitId, liableParty: 'owner', amount, method: 'cash', paidAt });
  const expense = (date: string, amount: number, expenseAccountId: string) =>
    finance.recordExpense(ctx, { idempotencyKey: `exp-key-${++k}`, expenseAccountId, amount, date, description: 'ABC Temizlik Ltd. Ahmet Yılmaz' });
  const close = async (period: string) =>
    periods.close(ctx, period, { expectedLockVersion: (await fiscal.repo.getLock(APT))?.version ?? 0, acknowledgeWarnings: [] });

  /** Eylul-Kasim 2026: iki daire, tahsilat ve giderler. */
  async function seed() {
    for (const m of ['09', '10', '11']) {
      await charge('u1', `2026-${m}-01`, 100000);
      await charge('u2', `2026-${m}-01`, 100000);
    }
    await pay('u1', '2026-09-10', 100000);
    await pay('u2', '2026-10-05', 100000);
    await pay('u1', '2026-11-10', 50000);
    await charge('u1', '2026-11-02', 30000, 'income-heating');
    await expense('2026-10-15', 30000, 'exp-cleaning');
    await expense('2026-11-03', 12000, 'exp-elevator');
    await expense('2026-11-04', 8000, 'exp-staff');
  }
  return { fake, finance, reports, seed, close, charge, pay, units: aptUnits, listTransactions };
}

const SEP_TO_NOV = [
  { period: '2026-09', charged: 200000, collected: 100000, collectionRatePct: 50 },
  { period: '2026-10', charged: 200000, collected: 100000, collectionRatePct: 50 },
  { period: '2026-11', charged: 230000, collected: 50000, collectionRatePct: 21.74 },
];

describe('Genel Bakis tahakkuk / tahsilat serisi', () => {
  it('12 ay; her ay `thisMonth` ile ayni hesap; tahakkuk olmayan ayda oran yok', async () => {
    const w = world();
    await w.seed();
    const d = await w.reports.dashboard(ctx);
    expect(d.collectionSeries).toHaveLength(12);
    expect(d.collectionSeries[0]).toEqual({ period: '2025-12', charged: 0, collected: 0 });
    expect(d.collectionSeries.slice(-3)).toEqual(SEP_TO_NOV);
    expect(d.collectionSeries.at(-1)).toEqual(d.thisMonth);
    expect(d.collectionSeries.map((c) => c.period)).toEqual(d.series.map((s) => s.period));
  });

  it('kapali aylarin tahsilati kasa/banka ay ozetlerinden; ozet hazir degilse kapali ayda tahsilat bilinmiyor', async () => {
    const w = world();
    await w.seed();
    await w.close('2026-09');
    await w.close('2026-10');
    const summaryPath = await w.reports.dashboard(ctx);
    expect(summaryPath.lockedThrough).toBe('2026-10-31');
    expect(summaryPath.collectionSeries.slice(-3)).toEqual(SEP_TO_NOV);
    // Ozet hazir degilse (eski site, backfill oncesi): acik ay islemlerden ayni; kapali ay icin tam
    // tarama yapilmaz, tahsilat "bilinmiyor" (`collected` yok), tahakkuk anlik goruntuden.
    w.fake.monthStates.delete(APT);
    const legacy = await w.reports.dashboard(ctx);
    expect(legacy.series).toEqual(summaryPath.series);
    expect(legacy.collectionSeries.slice(-3)).toEqual([{ period: '2026-09', charged: 200000 }, { period: '2026-10', charged: 200000 }, SEP_TO_NOV[2]]);
  });

  it('okuma hacmi sinirli: kapali aylar icin yalnizca ay x kasa/banka anahtari; bolum sayisi artsa da ayni', async () => {
    const w = world();
    await w.seed();
    // 40 ek bolum: her biri bir cari (alacak) hesabi acar; kapali ay okumasi bunlardan etkilenmemeli.
    for (let i = 0; i < 40; i++) {
      w.units.push(unit(APT, `x${i}`));
      await w.charge(`x${i}`, '2026-09-01', 1000);
    }
    await w.close('2026-09');
    await w.close('2026-10');
    const ranges: [string, string | undefined][] = [];
    const keySets: { month: string; accountId: string }[][] = [];
    const list = w.fake.repo.listMonthSummaries?.bind(w.fake.repo);
    const get = w.fake.repo.getMonthSummaries?.bind(w.fake.repo);
    w.fake.repo.listMonthSummaries = async (apt, from, to) => {
      ranges.push([from, to]);
      return (await list?.(apt, from, to)) ?? [];
    };
    w.fake.repo.getMonthSummaries = async (apt, keys) => {
      keySets.push([...keys]);
      return (await get?.(apt, keys)) ?? [];
    };
    const txCalls = w.listTransactions.mock.calls.length;
    const d = await w.reports.dashboard(ctx);
    expect(d.collectionSeries.find((c) => c.period === '2026-09')).toEqual({ period: '2026-09', charged: 240000, collected: 100000, collectionRatePct: 41.67 });
    expect(d.series.at(-1)).toMatchObject({ period: '2026-11', income: 230000, expense: 20000 });
    // Ay araligi taramasi yok (acilis okunmaz); islem listesi okunmaz.
    expect(ranges).toEqual([]);
    expect(w.listTransactions.mock.calls.length).toBe(txCalls);
    // Yalnizca gelir / gider / kasa / banka hesaplarinin (ay, hesap) anahtarlari: cari (bolum) hesabi yok.
    const typeOf = new Map([...w.fake.accounts.values()].filter((a) => a.siteId === APT).map((a) => [a.accountId, a.type]));
    const relevant = [...typeOf.values()].filter((t) => ['income', 'expense', 'cash', 'bank'].includes(t)).length;
    const all = keySets.flat();
    expect(all.every((k) => ['income', 'expense', 'cash', 'bank'].includes(typeOf.get(k.accountId) ?? ''))).toBe(true);
    expect(all.length).toBeLessThanOrEqual(12 * relevant);
    expect([...typeOf.values()].filter((t) => t === 'receivable').length).toBeGreaterThan(40);
    // Kapali aylarin tahsilati: tek toplu okuma, (kapali ay sayisi) x (kasa + banka) anahtar.
    const closedBatch = keySets.find((ks) => ks.every((k) => k.month === '2026-09' || k.month === '2026-10'));
    expect(closedBatch).toHaveLength(2 * 2);
    expect(new Set(closedBatch?.map((k) => k.accountId))).toEqual(new Set(['cash', 'bank']));
  });

  it('tahsilatin ters kaydi tahsilattan duser (ozet ve islem yolu ayni)', async () => {
    const w = world();
    await w.seed();
    const extra = await w.pay('u2', '2026-11-12', 40000);
    expect((await w.reports.dashboard(ctx)).thisMonth.collected).toBe(90000);
    const rev = await w.finance.reverseTransaction(ctx, extra.transaction.transactionId, { reason: 'Hatali kayit', date: '2026-11-20' });
    expect(rev.transaction).toMatchObject({ kind: 'reversal', reversedKind: 'payment' });
    const summaryPath = await w.reports.dashboard(ctx);
    expect(summaryPath.thisMonth).toEqual({ period: '2026-11', charged: 230000, collected: 50000, collectionRatePct: 21.74 });
    expect(summaryPath.collectionSeries.at(-1)).toEqual(summaryPath.thisMonth);
    // Kasa ay ozetinde net tahsilat girisi (p) 50.000.
    expect(w.fake.monthSummaries.get(`${APT}|2026-11|cash`)?.p).toBe(50000);
    w.fake.monthStates.delete(APT);
    expect((await w.reports.dashboard(ctx)).thisMonth).toEqual(summaryPath.thisMonth);
    // Kapandiktan sonra da (kasa/banka ay ozetinden) ayni.
    w.fake.monthStates.set(APT, { PK: `APT#${APT}`, SK: 'MSUMSTATE', entityType: 'MONTH_SUMMARY_STATE', siteId: APT, ready: true, source: 'new_site', readyAt: '2026-01-01T00:00:00.000Z' });
    await w.close('2026-09');
    await w.close('2026-10');
    expect((await w.reports.dashboard(ctx)).collectionSeries.slice(-3)).toEqual([SEP_TO_NOV[0], SEP_TO_NOV[1], summaryPath.thisMonth]);
  });

  it('ay ozeti kurali: tahsilat ters kaydi p dusurur; diger ters kayitlar ve tahakkuk p degistirmez', () => {
    const line = (accountId: string, side: 'debit' | 'credit', amount: number) => ({ accountId, side, amount }) as Transaction['lines'][number];
    const tx = (kind: Transaction['kind'], lines: Transaction['lines'], reversedKind?: Transaction['kind']) =>
      ({ kind, date: '2026-11-05', lines, ...(reversedKind ? { reversedKind } : {}) }) as Transaction;
    const deltas = monthDeltas([
      tx('payment', [line('cash', 'debit', 1000), line('recv-u1', 'credit', 1000)]),
      tx('reversal', [line('cash', 'credit', 400), line('recv-u1', 'debit', 400)], 'payment'),
      tx('reversal', [line('cash', 'credit', 300), line('exp-cleaning', 'debit', 300)], 'expense'),
      tx('dues_charge', [line('recv-u1', 'debit', 500), line('income-dues', 'credit', 500)]),
    ]);
    expect(deltas.get('2026-11|cash')).toMatchObject({ d: 1000, c: 700, p: 600 });
    expect(deltas.get('2026-11|recv-u1')?.p).toBe(0);
    expect(paymentDelta({ kind: 'reversal' }, { side: 'credit', amount: 10 })).toBe(0);
  });
});

describe('Genel Bakis ayin gelir / gider dagilimi', () => {
  it('saf olusturucu: gruplar, en buyuk once ve "Diger" sonda, yuzdeler tam %100, net <= 0 kalem yok', () => {
    const b = buildMonthBreakdown(
      '2026-11',
      new Map([
        ['income-dues', 200000],
        ['income-late-fee', 1000],
        ['ozel-gelir', 4000],
        ['income-fixtures', -500],
      ]),
      new Map([
        ['exp-electricity', 30000],
        ['exp-staff', 20000],
        ['exp-heating', 50000],
      ]),
      false,
    );
    expect(b.income.items.map((i) => [i.group, i.label, i.amount])).toEqual([
      ['dues', 'Aidat', 200000],
      ['late_fee', 'Gecikme tazminatı', 1000],
      ['other', 'Diğer gelirler', 4000],
    ]);
    expect(b.income.items.reduce((s, i) => s + i.shareBp, 0)).toBe(10_000);
    expect(b.income.total).toBe(204500);
    expect(b.expense.items.map((i) => [i.category, i.amount])).toEqual([
      ['heating', 50000],
      ['electricity', 30000],
      ['other', 20000],
    ]);
    expect(b.expense.items.reduce((s, i) => s + i.shareBp, 0)).toBe(10_000);
    expect(b.result).toBe(204500 - 100000);
    expect(incomeGroupOf('income-heating')).toBe('heating');
    expect(Object.keys(INCOME_GROUP_LABELS)).toEqual(['dues', 'late_fee', 'heating', 'fixtures', 'other']);
  });

  it('web / mobil ortak paketle esit: gelir gruplari, etiketleri ve gider kategorileri (API ortak paketi import etmez)', () => {
    expect([...SHARED_INCOME_GROUPS]).toEqual([...INCOME_GROUPS]);
    expect(SHARED_INCOME_GROUP_LABELS).toEqual(INCOME_GROUP_LABELS);
    expect([...SHARED_EXPENSE_CATEGORIES]).toEqual([...EXPENSE_CATEGORIES]);
  });

  it('bu ay varsayilan; personel gideri "Diger"de; hesap ve kisi adi donmez; kapali ay isaretli', async () => {
    const w = world();
    await w.seed();
    const nov = await w.reports.dashboardBreakdown(ctx);
    expect(nov).toMatchObject({ month: '2026-11', closed: false, result: 230000 - 20000 });
    expect(nov.income).toEqual({
      total: 230000,
      items: [
        { group: 'dues', label: 'Aidat', amount: 200000, shareBp: 8696, percent: 86.96 },
        { group: 'heating', label: 'Isınma / yakıt', amount: 30000, shareBp: 1304, percent: 13.04 },
      ],
    });
    expect(nov.expense.total).toBe(20000);
    expect(nov.expense.items.map((i) => [i.category, i.label, i.amount])).toEqual([
      ['maintenance', 'Asansör ve Bakım', 12000],
      ['other', 'Diğer', 8000],
    ]);
    const json = JSON.stringify(nov);
    for (const name of ['Personel', 'Kapıcı', 'Asansör Bakımı', 'Aidat Gelirleri', 'ABC Temizlik', 'Ahmet', 'exp-', 'income-']) expect(json).not.toContain(name);

    await w.close('2026-09');
    await w.close('2026-10');
    const oct = await w.reports.dashboardBreakdown(ctx, '2026-10');
    expect(oct).toMatchObject({ month: '2026-10', closed: true, income: { total: 200000 }, expense: { total: 30000 }, result: 170000 });
    expect(oct.expense.items).toMatchObject([{ category: 'cleaning', amount: 30000, shareBp: 10_000 }]);
  });

  it('gecersiz, gelecek ve 24 aydan eski ay reddedilir', async () => {
    const w = world();
    await expect(w.reports.dashboardBreakdown(ctx, 'abc')).rejects.toBeInstanceOf(ValidationError);
    await expect(w.reports.dashboardBreakdown(ctx, '2026-12')).rejects.toBeInstanceOf(ValidationError);
    await expect(w.reports.dashboardBreakdown(ctx, '2024-10')).rejects.toBeInstanceOf(ValidationError);
    expect(await w.reports.dashboardBreakdown(ctx, '2024-11')).toMatchObject({ month: '2024-11', income: { total: 0, items: [] }, expense: { total: 0, items: [] } });
  });
});

describe('Genel Bakis API uclari', () => {
  async function app() {
    const w = world();
    await w.seed();
    // Baska apartmanin kendi defteri: yalnizca kendi token'iyla gorunur.
    const other: FinanceContext = { apartmentId: OTHER, userId: 'mgr-2' };
    await w.charge('x1', '2026-11-01', 777700, undefined, other);
    await w.pay('x1', '2026-11-05', 111100, other);
    const a = createApp({
      version: 'test',
      financeService: w.finance,
      reportService: w.reports,
      authenticate: (c) => {
        const raw = c.req.header('x-test-claims');
        return raw ? (JSON.parse(raw) as AuthClaims) : null;
      },
    });
    return async (path: string, role: string, apartmentId = APT) => {
      const res = await a.request(path, { headers: { 'x-test-claims': JSON.stringify({ userId: 'u-x', role, apartmentId }) } });
      return { status: res.status, json: (await res.json()) as Record<string, any> };
    };
  }

  it('yonetici, yonetim firmasi ve denetci okur; sakin, gorevli ve guvenlik okuyamaz', async () => {
    const get = await app();
    for (const role of ['apartment_manager', 'management_company', 'observer']) {
      const b = await get('/api/finance/dashboard/breakdown?month=2026-11', role);
      expect(b).toMatchObject({ status: 200, json: { month: '2026-11', income: { total: 230000 }, expense: { total: 20000 } } });
      const d = await get('/api/finance/dashboard', role);
      expect(d.status).toBe(200);
      expect(d.json.collectionSeries.at(-1)).toEqual(SEP_TO_NOV[2]);
    }
    for (const role of ['resident', 'building_staff', 'security_guard']) {
      expect((await get('/api/finance/dashboard/breakdown', role)).status).toBe(403);
    }
    expect((await get('/api/finance/dashboard/breakdown?month=2026-13', 'apartment_manager')).status).toBe(400);
  });

  it('kiraci yalitimi: apartman token claim\'inden; baska apartmanin rakamlari karismaz', async () => {
    const get = await app();
    const mine = await get('/api/finance/dashboard/breakdown?month=2026-11', 'apartment_manager');
    const theirs = await get('/api/finance/dashboard/breakdown?month=2026-11', 'apartment_manager', OTHER);
    expect(mine.json.income.total).toBe(230000);
    expect(theirs.json).toMatchObject({ income: { total: 777700 }, expense: { total: 0, items: [] }, result: 777700 });
    // Sorgu parametresiyle baska apartman istenemez (parametre yok sayilir; kapsam JWT'den).
    const spoof = await get(`/api/finance/dashboard/breakdown?month=2026-11&apartmentId=${OTHER}`, 'apartment_manager');
    expect(spoof.json.income.total).toBe(230000);
    const theirDashboard = await get('/api/finance/dashboard', 'observer', OTHER);
    expect(theirDashboard.json.collectionSeries.at(-1)).toEqual({ period: '2026-11', charged: 777700, collected: 111100, collectionRatePct: 14.29 });
  });
});
