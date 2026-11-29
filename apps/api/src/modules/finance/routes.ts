import { type Context, Hono } from 'hono';
import type { Authenticator, Role } from '../../auth/claims.js';
import { type Env, authenticateWith, handleError, publicView, readJson, requireRole } from '../../http/helpers.js';
import type { CariClosure, ClosureService } from './closures.js';
import type { OffsetService } from './offsets.js';
import type { PeriodService } from './periods.js';
import type { ReportService } from './reportService.js';
import type { BudgetService } from './budgets.js';
import type { PlanService } from './plans.js';
import type { PlanRequestService } from './planRequests.js';
import type { SupplierAdvanceService } from './supplierAdvances.js';
import { type BulkJobService, jobView } from '../bulkjobs/service.js';
import { BulkTooLargeError, type FinanceContext, type FinanceService } from './service.js';
import { type SiteFeatureReader, requireFeature } from '../features/guard.js';

const READ_ROLES: readonly Role[] = ['apartment_manager', 'management_company', 'observer'];
const WRITE_ROLES: readonly Role[] = ['apartment_manager', 'management_company'];

export type FinanceRoutesDeps = {
  authenticate: Authenticator;
  service: FinanceService;
  closures?: ClosureService;
  /** Finans 2.2: avans mahsubu ve sakin mahsup talepleri. */
  offsets?: OffsetService;
  /** Finans 2.2: borc yapilandirma / taksit planlari. */
  plans?: PlanService;
  /** Finans 2.4: mali donem kapanisi. */
  periods?: PeriodService;
  /** Finans 2.4-3: raporlar ve Genel Bakis. */
  reports?: ReportService;
  /** Finans 2.4-4: butce / isletme projesi. */
  budgets?: BudgetService;
  /** Buyuk toplu tahakkuk arka plan isi (SQS). Verilmezse buyuk kapsam 422 doner. */
  jobs?: Pick<BulkJobService, 'startDues'>;
  /** Adim 1: site ozellik anahtarlari; `admin.debtRestructure` kapaliysa /plans* 403 (verilmezse kontrol yok). */
  features?: SiteFeatureReader;
  /** Finans 2.2 sonrasi: sakin yapilandirma talepleri (onay planlari `plans` ile olusturur). */
  planRequests?: PlanRequestService;
  /** Finans 2.2 sonrasi: tedarikci avansi ve avans mahsubu. */
  supplierAdvances?: SupplierAdvanceService;
};

/**
 * Uclar: GET /accounts, /summary, /dues-status, /former-accounts, /transactions?from&to&limit&cursor, /balance/:unitId
 *        POST /accounts, /dues, /payments, /expenses, /transactions/:id/reversal
 * Tasinmada cari kapama:
 *        GET  /units/:unitId/closures/preview?party&moveOutDate&userIds   (yazmaz)
 *        GET  /units/:unitId/closures, /closures/:closureId
 *        POST /units/:unitId/closures, /closures/:closureId/reverse
 * Finans 2.2 - avans mahsubu:
 *        POST /offsets/preview (yazmaz), POST /offsets, GET /offsets?accountId, GET /offsets/:id,
 *        POST /offsets/:id/reverse
 *        GET  /offset-requests?status, POST /offset-requests/:id/approve, /offset-requests/:id/reject
 * Finans 2.2 - borc yapilandirma:
 *        POST /plans/preview (yazmaz), POST /plans, GET /plans?accountId&status, GET /plans/open-items?accountId, GET /plans/:id,
 *        POST /plans/:id/accelerate, /plans/:id/pull-forward, /plans/:id/cancel
 * Finans 2.2 sonrasi - sakin yapilandirma talepleri (yalnizca yonetici + firma; KVKK):
 *        GET  /plan-requests?status, /plan-requests/settings, /plan-requests/:id
 *        PUT  /plan-requests/settings, POST /plan-requests/:id/approve, /plan-requests/:id/reject
 * Finans 2.2 sonrasi - tedarikci avansi:
 *        GET  /supplier-advances?accountId&status, /supplier-advances/:id, /supplier-advances/:id/offset-preview,
 *             /payables/:accountId/statement?from&to
 *        POST /supplier-advances, /supplier-advances/:id/offsets, /supplier-advances/:id/reverse,
 *             /supplier-advance-offsets/:offsetId/reverse
 *
 * Tenant izolasyonu: `apartmentId` YALNIZCA JWT claim'inden gelir; URL/govde ile
 * degistirilemez. Claim'de apartmentId yoksa (ornegin apartman secilmemis) 403 doner.
 */
export function financeRoutes({ authenticate, service, closures, offsets, plans, periods, reports, budgets, jobs, features, planRequests, supplierAdvances }: FinanceRoutesDeps) {
  const r = new Hono<Env>();
  r.use('*', authenticateWith(authenticate));
  r.use('*', async (c, next) => {
    if (!c.get('claims').apartmentId) {
      return c.json({ error: 'forbidden', message: 'Aktif apartman baglami gerekli' }, 403);
    }
    await next();
  });
  r.onError(handleError);

  const ctx = (c: Context<Env>): FinanceContext => {
    const claims = c.get('claims');
    return { apartmentId: claims.apartmentId as string, userId: claims.userId };
  };

  r.get('/accounts', requireRole(READ_ROLES), async (c) => {
    const accounts = await service.listAccounts(ctx(c), c.req.query('type'));
    return c.json({ items: accounts.map(publicView) });
  });
  r.post('/accounts', requireRole(WRITE_ROLES), async (c) => {
    const account = await service.createAccount(ctx(c), await readJson(c));
    return c.json(publicView(account), 201);
  });
  r.patch('/accounts/:accountId', requireRole(WRITE_ROLES), async (c) => {
    const account = await service.updateAccount(ctx(c), c.req.param('accountId'), await readJson(c));
    return c.json(publicView(account));
  });

  // Toplu tahakkuk onizlemesi (yazmaz): paylar ve gider kalemi muafiyetleri.
  r.post('/dues/preview', requireRole(WRITE_ROLES), async (c) => c.json(await service.previewBulk(ctx(c), await readJson(c))));

  // Toplu tahakkuk arka plan isi: hemen 202 + is kimligi; ilerleme GET /api/jobs/:jobId.
  if (jobs) {
    r.post('/dues/jobs', requireRole(WRITE_ROLES), async (c) => {
      const claims = c.get('claims');
      const { job, created } = await jobs.startDues({ ...ctx(c), role: claims.role }, await readJson(c));
      return c.json({ mode: 'job', created, job: jobView(job) }, 202);
    });
  }

  r.post('/dues', requireRole(WRITE_ROLES), async (c) => {
    const body = await readJson(c);
    let result: Awaited<ReturnType<FinanceService['charge']>>;
    try {
      result = await service.charge(ctx(c), body);
    } catch (err) {
      // Buyuk kapsam istek suresini asar: ayni govdeyle arka plan isi acilir (202).
      if (err instanceof BulkTooLargeError && jobs) {
        const { job, created } = await jobs.startDues({ ...ctx(c), role: c.get('claims').role }, body);
        return c.json({ mode: 'job', created, job: jobView(job) }, 202);
      }
      throw err;
    }
    if (result.mode === 'single') {
      return c.json(
        { mode: 'single', replayed: result.replayed, transaction: publicView(result.transaction) },
        result.replayed ? 200 : 201,
      );
    }
    const { mode: _mode, ...bulk } = result;
    return c.json({ mode: 'bulk', ...bulk }, result.replayed ? 200 : 201);
  });

  r.post('/payments', requireRole(WRITE_ROLES), async (c) => {
    const result = await service.recordPayment(ctx(c), await readJson(c));
    return c.json(
      {
        replayed: result.replayed,
        payment: publicView(result.payment),
        transaction: publicView(result.transaction),
      },
      result.replayed ? 200 : 201,
    );
  });

  r.post('/expenses', requireRole(WRITE_ROLES), async (c) => {
    const result = await service.recordExpense(ctx(c), await readJson(c));
    return c.json(
      {
        replayed: result.replayed,
        expense: publicView(result.expense),
        transaction: publicView(result.transaction),
      },
      result.replayed ? 200 : 201,
    );
  });

  r.post('/transactions/:transactionId/reversal', requireRole(WRITE_ROLES), async (c) => {
    const result = await service.reverseTransaction(ctx(c), c.req.param('transactionId'), await readJson(c));
    return c.json(
      { replayed: result.replayed, transaction: publicView(result.transaction) },
      result.replayed ? 200 : 201,
    );
  });

  // ----- Faz B3.5: tedarikci borcu -----
  r.get('/payables', requireRole(READ_ROLES), async (c) =>
    c.json(await service.listPayables(ctx(c), { includeItems: c.req.query('items') !== 'false' })),
  );

  r.post('/payables/:accountId/payments', requireRole(WRITE_ROLES), async (c) => {
    const result = await service.recordPayablePayment(ctx(c), c.req.param('accountId'), await readJson(c));
    return c.json(
      { replayed: result.replayed, transaction: publicView(result.transaction), openBalance: result.openBalance },
      result.replayed ? 200 : 201,
    );
  });

  // ----- Raporlar (salt okunur) -----
  r.get('/summary', requireRole(READ_ROLES), async (c) => c.json(await service.summary(ctx(c))));

  r.get('/dues-status', requireRole(READ_ROLES), async (c) => c.json(await service.duesStatus(ctx(c))));

  // Ayrilan sakin/malik carileri (tasinmada kapama); `?all=true` kapanmis olanlar dahil.
  // Adim 4b: "Ayrilan cariler" SEKMESI `finance.separatedLedgers`e baglidir, bu okuma ucu bilerek acik
  // kalir: tasinmada cari kapama cekirdektir ve "Tahsilat ekle" penceresi ayrilan sakinin acik borcunu
  // bu listeden secer (IBAN profili gibi cekirdek akisin istisnasi).
  r.get('/former-accounts', requireRole(READ_ROLES), async (c) => c.json(await service.formerAccounts(ctx(c), { all: c.req.query('all') })));

  r.get('/transactions', requireRole(READ_ROLES), async (c) =>
    c.json(
      await service.listTransactions(ctx(c), {
        from: c.req.query('from'),
        to: c.req.query('to'),
        limit: c.req.query('limit'),
        cursor: c.req.query('cursor'),
        category: c.req.query('category'),
      }),
    ),
  );

  // P1-b: gider kayitlari tarih araliginda (GSI1 tarih dizini; sayfali).
  r.get('/expenses', requireRole(READ_ROLES), async (c) =>
    c.json(
      await service.listExpenses(ctx(c), {
        from: c.req.query('from'),
        to: c.req.query('to'),
        limit: c.req.query('limit'),
        cursor: c.req.query('cursor'),
        order: c.req.query('order'),
      }),
    ),
  );

  r.get('/balance/:unitId', requireRole(READ_ROLES), async (c) => {
    return c.json(await service.getUnitBalance(ctx(c), c.req.param('unitId')));
  });

  // ----- Tasinmada cari kapama -----
  if (closures) {
    const view = (c: CariClosure) => publicView(c);
    r.get('/units/:unitId/closures/preview', requireRole(WRITE_ROLES), async (c) =>
      c.json(
        await closures.preview(ctx(c), c.req.param('unitId'), {
          party: c.req.query('party'),
          moveOutDate: c.req.query('moveOutDate'),
          userIds: c.req.query('userIds'),
        }),
      ),
    );
    r.get('/units/:unitId/closures', requireRole(READ_ROLES), async (c) =>
      c.json({ items: (await closures.listForUnit(ctx(c), c.req.param('unitId'))).map(view) }),
    );
    r.post('/units/:unitId/closures', requireRole(WRITE_ROLES), async (c) => {
      const result = await closures.create(ctx(c), c.req.param('unitId'), await readJson(c));
      return c.json({ replayed: result.replayed, closure: view(result.closure) }, result.replayed ? 200 : 201);
    });
    r.get('/closures/:closureId', requireRole(READ_ROLES), async (c) => c.json(view(await closures.get(ctx(c), c.req.param('closureId')))));
    r.post('/closures/:closureId/reverse', requireRole(WRITE_ROLES), async (c) =>
      c.json({ closure: view(await closures.reverse(ctx(c), c.req.param('closureId'), await readJson(c))) }),
    );
  }

  // ----- Finans 2.2: avans mahsubu -----
  if (offsets) {
    // Adim 4b: "Avans mahsubu" eylemi ve sakin mahsup talepleri `finance.advanceOffset` (403 feature_disabled).
    const offsetGate = requireFeature(features, 'finance.advanceOffset');
    for (const path of ['/offsets', '/offsets/*', '/offset-requests', '/offset-requests/*']) r.use(path, offsetGate);
    r.post('/offsets/preview', requireRole(WRITE_ROLES), async (c) => c.json(await offsets.preview(ctx(c), await readJson(c))));
    r.post('/offsets', requireRole(WRITE_ROLES), async (c) => {
      const result = await offsets.create(ctx(c), await readJson(c));
      return c.json({ replayed: result.replayed, offset: publicView(result.offset) }, result.replayed ? 200 : 201);
    });
    r.get('/offsets', requireRole(READ_ROLES), async (c) =>
      c.json({ items: (await offsets.list(ctx(c), { accountId: c.req.query('accountId') })).map(publicView) }),
    );
    r.get('/offsets/:offsetId', requireRole(READ_ROLES), async (c) => c.json(publicView(await offsets.get(ctx(c), c.req.param('offsetId')))));
    r.post('/offsets/:offsetId/reverse', requireRole(WRITE_ROLES), async (c) =>
      c.json({ offset: publicView(await offsets.reverse(ctx(c), c.req.param('offsetId'), await readJson(c))) }),
    );
    r.get('/offset-requests', requireRole(READ_ROLES), async (c) =>
      c.json({ items: (await offsets.listRequests(ctx(c), { status: c.req.query('status') })).map(publicView) }),
    );
    r.post('/offset-requests/:requestId/approve', requireRole(WRITE_ROLES), async (c) => {
      const result = await offsets.approveRequest(ctx(c), c.req.param('requestId'), await readJson(c));
      return c.json({ request: publicView(result.request), offset: publicView(result.offset) }, 201);
    });
    r.post('/offset-requests/:requestId/reject', requireRole(WRITE_ROLES), async (c) =>
      c.json({ request: publicView(await offsets.rejectRequest(ctx(c), c.req.param('requestId'), await readJson(c))) }),
    );
  }

  // ----- Finans 2.2: borc yapilandirma -----
  if (plans) {
    // Adim 1: `admin.debtRestructure` kapaliysa taksit plani / muacceliyet uclari 403 feature_disabled.
    const planGate = requireFeature(features, 'admin.debtRestructure');
    r.use('/plans', planGate);
    r.use('/plans/*', planGate);
    r.post('/plans/preview', requireRole(WRITE_ROLES), async (c) => c.json(await plans.preview(ctx(c), await readJson(c))));
    r.post('/plans', requireRole(WRITE_ROLES), async (c) => {
      const result = await plans.create(ctx(c), await readJson(c));
      return c.json({ replayed: result.replayed, plan: await plans.get(ctx(c), result.plan.planId) }, result.replayed ? 200 : 201);
    });
    r.get('/plans', requireRole(READ_ROLES), async (c) =>
      c.json({ items: await plans.list(ctx(c), { accountId: c.req.query('accountId'), status: c.req.query('status') }) }),
    );
    // Sihirbaz: caridaki acik kalemler ve dondurulacak tazminat (`:planId`'den once kayitli).
    r.get('/plans/open-items', requireRole(WRITE_ROLES), async (c) => c.json(await plans.openItems(ctx(c), c.req.query('accountId'))));
    r.get('/plans/:planId', requireRole(READ_ROLES), async (c) => c.json(await plans.get(ctx(c), c.req.param('planId'))));
    r.post('/plans/:planId/accelerate', requireRole(WRITE_ROLES), async (c) =>
      c.json({ plan: await plans.accelerate(ctx(c), c.req.param('planId'), await readJson(c)) }),
    );
    r.post('/plans/:planId/pull-forward', requireRole(WRITE_ROLES), async (c) =>
      c.json({ plan: await plans.pullForward(ctx(c), c.req.param('planId'), await readJson(c)) }),
    );
    r.post('/plans/:planId/cancel', requireRole(WRITE_ROLES), async (c) =>
      c.json({ plan: await plans.cancel(ctx(c), c.req.param('planId'), await readJson(c)) }),
    );
  }

  // ----- Finans 2.2 sonrasi: sakin yapilandirma talepleri -----
  if (planRequests) {
    // Onay plan olusturur: `admin.debtRestructure` kapaliysa talep kuyrugu da kapali (403 feature_disabled).
    const gate = requireFeature(features, 'admin.debtRestructure');
    r.use('/plan-requests', gate);
    r.use('/plan-requests/*', gate);
    // KVKK: talep ve sakin notu yalnizca yonetimde (denetci gormez).
    r.get('/plan-requests', requireRole(WRITE_ROLES), async (c) => c.json(await planRequests.list(ctx(c), { status: c.req.query('status'), limit: c.req.query('limit') })));
    r.get('/plan-requests/settings', requireRole(WRITE_ROLES), async (c) => c.json(await planRequests.getSettings(ctx(c))));
    r.put('/plan-requests/settings', requireRole(WRITE_ROLES), async (c) => c.json(await planRequests.updateSettings(ctx(c), await readJson(c))));
    r.get('/plan-requests/:requestId', requireRole(WRITE_ROLES), async (c) => c.json(await planRequests.get(ctx(c), c.req.param('requestId'))));
    r.post('/plan-requests/:requestId/approve', requireRole(WRITE_ROLES), async (c) => {
      const result = await planRequests.approve(ctx(c), c.req.param('requestId'), await readJson(c));
      return c.json(result, result.replayed ? 200 : 201);
    });
    r.post('/plan-requests/:requestId/reject', requireRole(WRITE_ROLES), async (c) => c.json(await planRequests.reject(ctx(c), c.req.param('requestId'), await readJson(c))));
  }

  // ----- Finans 2.2 sonrasi: tedarikci avansi ve avans mahsubu -----
  if (supplierAdvances) {
    r.get('/supplier-advances', requireRole(READ_ROLES), async (c) =>
      c.json(await supplierAdvances.list(ctx(c), { payableAccountId: c.req.query('accountId'), status: c.req.query('status') })),
    );
    r.post('/supplier-advances', requireRole(WRITE_ROLES), async (c) => {
      const result = await supplierAdvances.create(ctx(c), await readJson(c));
      return c.json({ replayed: result.replayed, advance: await supplierAdvances.get(ctx(c), result.advance.advanceId) }, result.replayed ? 200 : 201);
    });
    r.get('/supplier-advances/:advanceId', requireRole(READ_ROLES), async (c) => c.json(await supplierAdvances.get(ctx(c), c.req.param('advanceId'))));
    r.get('/supplier-advances/:advanceId/offset-preview', requireRole(WRITE_ROLES), async (c) => c.json(await supplierAdvances.offsetPreview(ctx(c), c.req.param('advanceId'))));
    r.post('/supplier-advances/:advanceId/offsets', requireRole(WRITE_ROLES), async (c) => {
      const result = await supplierAdvances.offset(ctx(c), c.req.param('advanceId'), await readJson(c));
      return c.json({ replayed: result.replayed, offset: publicView(result.offset), advance: await supplierAdvances.get(ctx(c), result.advance.advanceId) }, result.replayed ? 200 : 201);
    });
    r.post('/supplier-advances/:advanceId/reverse', requireRole(WRITE_ROLES), async (c) => {
      const advance = await supplierAdvances.reverseAdvance(ctx(c), c.req.param('advanceId'), await readJson(c));
      return c.json({ advance: await supplierAdvances.get(ctx(c), advance.advanceId) });
    });
    r.post('/supplier-advance-offsets/:offsetId/reverse', requireRole(WRITE_ROLES), async (c) => {
      const result = await supplierAdvances.reverseOffset(ctx(c), c.req.param('offsetId'), await readJson(c));
      return c.json({ offset: publicView(result.offset), advance: await supplierAdvances.get(ctx(c), result.advance.advanceId) });
    });
    r.get('/payables/:accountId/statement', requireRole(READ_ROLES), async (c) =>
      c.json(await supplierAdvances.statement(ctx(c), c.req.param('accountId'), { from: c.req.query('from'), to: c.req.query('to') })),
    );
  }

  // Finans 2.4: mali donem kapanisi (okuma: + denetci; kapatma / yeniden acma: yonetici + firma).
  if (periods) {
    // Adim 4b: "Donem kapanisi" sekmesi `finance.periodClosing`. Kapali donem kilidi (geriye tarihli
    // kayit engeli) bu ayardan bagimsiz olarak defterde aynen uygulanir.
    const periodGate = requireFeature(features, 'finance.periodClosing');
    r.use('/periods', periodGate);
    r.use('/periods/*', periodGate);
    r.get('/periods', requireRole(READ_ROLES), async (c) => c.json(await periods.status(ctx(c))));
    r.get('/periods/:period/checklist', requireRole(READ_ROLES), async (c) => c.json(await periods.checklist(ctx(c), c.req.param('period'))));
    r.get('/periods/:period', requireRole(READ_ROLES), async (c) => c.json(await periods.get(ctx(c), c.req.param('period'))));
    r.post('/periods/:period/close', requireRole(WRITE_ROLES), async (c) => c.json(await periods.close(ctx(c), c.req.param('period'), await readJson(c))));
    r.post('/periods/:period/reopen', requireRole(WRITE_ROLES), async (c) => c.json(await periods.reopen(ctx(c), c.req.param('period'), await readJson(c))));
  }

  // Finans 2.4-3: raporlar. `?format=pdf` -> sunucu tarafi PDF (S3 onbellek + 5 dk imzali link).
  if (reports) {
    const q = (c: { req: { query(k: string): string | undefined } }) => ({
      from: c.req.query('from'),
      to: c.req.query('to'),
      year: c.req.query('year'),
      accountId: c.req.query('accountId'),
    });
    const handlers = {
      'trial-balance': (x: ReturnType<typeof ctx>, p: ReturnType<typeof q>) => reports.trialBalance(x, p),
      'income-expense': (x: ReturnType<typeof ctx>, p: ReturnType<typeof q>) => reports.incomeExpense(x, p),
      'budget-vs-actual': (x: ReturnType<typeof ctx>, p: ReturnType<typeof q>) => reports.budgetVsActual(x, p),
      'annual-statement': (x: ReturnType<typeof ctx>, p: ReturnType<typeof q>) => reports.annualStatement(x, p),
      debtors: (x: ReturnType<typeof ctx>) => reports.debtors(x),
      'funds-ledger': (x: ReturnType<typeof ctx>, p: ReturnType<typeof q>) => reports.fundsLedger(x, p),
    } as const;
    // Adim 4b: "Butce - gerceklesen" raporu butce ozelligine bagli (rota kaydindan once ara katman).
    r.use('/reports/budget-vs-actual', requireFeature(features, 'finance.budget'));
    for (const [kind, handler] of Object.entries(handlers)) {
      r.get(`/reports/${kind}`, requireRole(READ_ROLES), async (c) => {
        if (c.req.query('format') === 'pdf') return c.json(await reports.pdf(ctx(c), kind, q(c)));
        return c.json(await handler(ctx(c), q(c)));
      });
    }
    r.get('/dashboard', requireRole(READ_ROLES), async (c) => c.json(await reports.dashboard(ctx(c))));
    // Genel Bakis: ayin gelir / gider dagilimi (sabit gruplar; hesap / kisi adi yok).
    r.get('/dashboard/breakdown', requireRole(READ_ROLES), async (c) => c.json(await reports.dashboardBreakdown(ctx(c), c.req.query('month'))));
  }

  // Finans 2.4-4: butce / isletme projesi.
  if (budgets) {
    // Adim 4b: "Butce" sekmesi ve Genel Bakis butce karti `finance.budget`.
    const budgetGate = requireFeature(features, 'finance.budget');
    r.use('/budgets', budgetGate);
    r.use('/budgets/*', budgetGate);
    r.get('/budgets', requireRole(READ_ROLES), async (c) => c.json(await budgets.list(ctx(c), { year: c.req.query('year') })));
    r.post('/budgets', requireRole(WRITE_ROLES), async (c) => c.json(await budgets.create(ctx(c), await readJson(c)), 201));
    r.get('/budgets/:budgetId', requireRole(READ_ROLES), async (c) => c.json(await budgets.get(ctx(c), c.req.param('budgetId'))));
    r.put('/budgets/:budgetId', requireRole(WRITE_ROLES), async (c) => c.json(await budgets.update(ctx(c), c.req.param('budgetId'), await readJson(c))));
    r.delete('/budgets/:budgetId', requireRole(WRITE_ROLES), async (c) => c.json(await budgets.remove(ctx(c), c.req.param('budgetId'), { version: Number(c.req.query('version')) })));
    r.post('/budgets/:budgetId/approve', requireRole(WRITE_ROLES), async (c) => c.json(await budgets.approve(ctx(c), c.req.param('budgetId'), await readJson(c))));
    r.get('/budgets/:budgetId/dues-preview', requireRole(READ_ROLES), async (c) =>
      c.json(await budgets.duesPreview(ctx(c), c.req.param('budgetId'), { month: c.req.query('month') })),
    );
    r.post('/budgets/:budgetId/apply-dues-plan', requireRole(WRITE_ROLES), async (c) =>
      c.json(await budgets.applyDuesPlan(ctx(c), c.req.param('budgetId'), await readJson(c))),
    );
  }

  return r;
}
