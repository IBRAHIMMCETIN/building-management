import { OFFICE_ROLES, type Role } from '@bm/shared/roles';
import type { DemoHandler } from '../demoApi';
import { fail, ok } from './types';

/*
 * DEMO: mobil yonetim paneli (apartman yoneticisi, yonetim firmasi, denetci). F1-2: Özet kaynaklari
 * (finans genel bakis, talep panosu, bekleyen yapilandirma talepleri). Sonraki adimlar (talepler,
 * duyurular, giderler, onaylar, sakinler) buraya eklenir. Gercek veri DEGILDIR. Yonetim rolu
 * disindaki istekler sonraki isleyicilere birakilir (gorevlinin /api/tickets uclari: demo/work.ts).
 */

const isOffice = (role: string | undefined) => !!role && (OFFICE_ROLES as readonly Role[]).includes(role as Role);
const WRITE = new Set(['apartment_manager', 'management_company']);

function dashboard(now: Date) {
  const period = now.toISOString().slice(0, 7);
  return {
    asOf: now.toISOString().slice(0, 10),
    funds: { cash: 1_250_000, bank: 48_730_050, total: 49_980_050 },
    receivables: 6_120_000,
    advances: 310_000,
    overdue: 4_275_000,
    overdueUnitCount: 17,
    accruedLateFees: 128_450,
    formerReceivables: 0,
    payables: 920_000,
    thisMonth: { period, charged: 45_000_000, collected: 36_675_000, collectionRatePct: 81.5 },
    series: [],
    collectionSeries: [],
    budget: null,
    lockedThrough: null,
    pending: [
      { code: 'bank_unmatched', count: 6, message: 'Eşleşmemiş banka satırı' },
      { code: 'offset_requests_pending', count: 2, message: 'Bekleyen mahsup talebi' },
      { code: 'periods_unclosed', count: 1, message: 'Kapatılmamış geçmiş ay' },
    ],
  };
}

const board = {
  columns: [
    { status: 'open', count: 4, items: [] },
    { status: 'assigned', count: 3, items: [] },
    { status: 'in_progress', count: 2, items: [] },
    { status: 'on_hold', count: 1, items: [] },
    { status: 'resolved', count: 5, items: [] },
    { status: 'closed', count: 0, items: [] },
    { status: 'cancelled', count: 0, items: [] },
  ],
  overdueCount: 1,
  urgentOpenCount: 1,
  closedLast30Days: 23,
};

export function createAdminDemo(): DemoHandler {
  return ({ method, path, claims, now }) => {
    if (!isOffice(claims.role)) return undefined;
    if (method === 'GET' && path === '/api/finance/dashboard') return ok(dashboard(now));
    if (method === 'GET' && path === '/api/tickets/board') return ok(board);
    if (method === 'GET' && path === '/api/finance/plan-requests') {
      if (!WRITE.has(claims.role ?? '')) return fail(403, 'forbidden', 'Bu işlem için yetkiniz yok.');
      return ok({ items: [{ requestId: 'pr-1', status: 'pending' }], pendingCount: 1 });
    }
    return undefined;
  };
}
