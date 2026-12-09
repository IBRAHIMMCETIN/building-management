import { ApiError } from '@bm/shared/api/errors';
import { ZodError } from 'zod';
import { adminEndpoints, openTicketCount, uploadInvoice } from './adminEndpoints';
import { createApiClient } from './createApiClient';

/* Yonetim paneli API istemcisi: yollar, sorgu / govde sozlesmesi (web istemcisiyle ayni) ve zod dogrulamasi. */

type Call = { url: string; init: RequestInit };

function fakeFetch(responses: Array<{ status: number; body?: unknown } | Error>) {
  const calls: Call[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error('beklenmeyen istek');
    if (next instanceof Error) throw next;
    const text = next.body === undefined ? '' : JSON.stringify(next.body);
    return { ok: next.status >= 200 && next.status < 300, status: next.status, text: async () => text } as unknown as Response;
  }) as unknown as typeof fetch;
  return { impl, calls };
}

function client(responses: Array<{ status: number; body?: unknown } | Error>) {
  const f = fakeFetch(responses);
  const api = createApiClient({ baseUrl: 'https://api.test', getToken: async () => 'tok', fetchImpl: f.impl });
  return { api, calls: f.calls, fetchImpl: f.impl };
}

const bodyOf = (call: Call | undefined) => (typeof call?.init.body === 'string' ? JSON.parse(call.init.body) : call?.init.body);

const DASHBOARD = {
  asOf: '2026-12-09',
  funds: { cash: 100_00, bank: 2_500_00, total: 2_600_00 },
  receivables: 900_00,
  advances: 0,
  overdue: 450_00,
  overdueUnitCount: 3,
  accruedLateFees: 0,
  formerReceivables: 0,
  payables: 0,
  thisMonth: { period: '2026-12', charged: 1_000_00, collected: 800_00, collectionRatePct: 80 },
  series: [],
  budget: null,
  lockedThrough: null,
  pending: [{ code: 'bank_unmatched', count: 2, message: 'Eşleşmemiş banka satırı' }],
};

const BOARD = {
  columns: [
    { status: 'open', count: 2, items: [] },
    { status: 'assigned', count: 1, items: [] },
    { status: 'in_progress', count: 1, items: [] },
    { status: 'on_hold', count: 1, items: [] },
    { status: 'resolved', count: 4, items: [] },
    { status: 'closed', count: 9, items: [] },
  ],
  overdueCount: 0,
  urgentOpenCount: 0,
  closedLast30Days: 9,
};

describe('adminEndpoints', () => {
  it('finans genel bakis: yol ve sema (collectionSeries varsayilani)', async () => {
    const { api, calls } = client([{ status: 200, body: DASHBOARD }]);
    const res = await adminEndpoints.financeDashboard(api);
    expect(calls[0]?.url).toBe('https://api.test/api/finance/dashboard');
    expect(res.thisMonth.collectionRatePct).toBe(80);
    expect(res.collectionSeries).toEqual([]);
  });

  it('sozlesme kaymasi (kurus yerine ondalik) zod hatasi verir', async () => {
    const { api } = client([{ status: 200, body: { ...DASHBOARD, overdue: 12.5 } }]);
    await expect(adminEndpoints.financeDashboard(api)).rejects.toBeInstanceOf(ZodError);
  });

  it('talep panosu ve acik talep sayisi (cozuldu / kapali sayilmaz)', async () => {
    const { api, calls } = client([{ status: 200, body: BOARD }]);
    const board = await adminEndpoints.ticketBoard(api);
    expect(calls[0]?.url).toBe('https://api.test/api/tickets/board');
    expect(openTicketCount(board)).toBe(5);
  });

  it('bekleyen yapilandirma talepleri: yalnizca sayi icin tek kayit istenir', async () => {
    const { api, calls } = client([{ status: 200, body: { items: [{ requestId: 'pr-1', status: 'pending', note: 'x' }], pendingCount: 4 } }]);
    const res = await adminEndpoints.planRequests(api);
    expect(calls[0]?.url).toBe('https://api.test/api/finance/plan-requests?status=pending&limit=1');
    expect(res.pendingCount).toBe(4);
  });

  it('hesaplar: tur verilmezse sorgu yok; verilirse ?type=', async () => {
    const account = { accountId: 'acc-1', type: 'expense', name: 'Temizlik', status: 'active', balance: 0 };
    const { api, calls } = client([
      { status: 200, body: { items: [account] } },
      { status: 200, body: { items: [account] } },
    ]);
    await adminEndpoints.financeAccounts(api, undefined);
    await adminEndpoints.financeAccounts(api, 'expense');
    expect(calls[0]?.url).toBe('https://api.test/api/finance/accounts');
    expect(calls[1]?.url).toBe('https://api.test/api/finance/accounts?type=expense');
  });

  it('gider listesi sayfali; gider kaydi idempotency anahtari ve kurus tutarla gonderilir', async () => {
    const { api, calls } = client([
      { status: 200, body: { items: [], pageTotal: 0, nextCursor: 'c2' } },
      { status: 201, body: { replayed: false, expense: { expenseId: 'ex-1', amount: 150050 } } },
    ]);
    const page = await adminEndpoints.expenses(api, { from: '2026-12-01', limit: 20, order: 'desc' });
    expect(page.nextCursor).toBe('c2');
    expect(calls[0]?.url).toBe('https://api.test/api/finance/expenses?from=2026-12-01&limit=20&order=desc');

    const input = { idempotencyKey: 'k-1', expenseAccountId: 'exp-1', creditAccountId: 'bank-1', amount: 150050, date: '2026-12-09', description: 'Asansör bakımı', invoiceUpload: { uploadId: 'up-1', fileName: 'fis.jpg' } };
    const res = await adminEndpoints.recordExpense(api, input);
    expect(res.expense.expenseId).toBe('ex-1');
    expect(calls[1]?.init.method).toBe('POST');
    expect(bodyOf(calls[1])).toEqual(input);
  });

  it('mahsup talepleri: durum filtresi, onay ve gerekceli ret', async () => {
    const request = { requestId: 'or-1', userId: 'u', unitId: 'unit-1', sourceAccountId: 's', targetAccountId: 't', amount: 5000, status: 'pending', createdAt: '2026-12-01T00:00:00Z' };
    const { api, calls } = client([
      { status: 200, body: { items: [request] } },
      { status: 200, body: { request: { ...request, status: 'approved' }, offset: { offsetId: 'of-1' } } },
      { status: 200, body: { request: { ...request, status: 'rejected' } } },
    ]);
    await adminEndpoints.offsetRequests(api, 'pending');
    await adminEndpoints.approveOffsetRequest(api, 'or/1', {});
    await adminEndpoints.rejectOffsetRequest(api, 'or-1', 'Belge eksik');
    expect(calls[0]?.url).toBe('https://api.test/api/finance/offset-requests?status=pending');
    expect(calls[1]?.url).toBe('https://api.test/api/finance/offset-requests/or%2F1/approve');
    expect(bodyOf(calls[2])).toEqual({ reason: 'Belge eksik' });
  });

  it('banka satiri: kuyruk sorgusu, oneriden eslestirme ve yok sayma (iyimser kilit)', async () => {
    const line = { lineId: 'ln-1', bankAccountId: 'bank-1', statementId: 'st-1', date: '2026-12-02', direction: 'in', amount: 150000, description: 'AİDAT D7', status: 'unmatched', version: 3 };
    const { api, calls } = client([
      { status: 200, body: { items: [line] } },
      { status: 200, body: { replayed: false, line: { ...line, status: 'matched', version: 4 } } },
      { status: 200, body: { replayed: false, line: { ...line, status: 'ignored', version: 4 } } },
    ]);
    await adminEndpoints.bankQueue(api, { bankAccountId: 'bank-1', status: 'unmatched', limit: 25 });
    await adminEndpoints.matchBankLine(api, 'ln-1', { bankAccountId: 'bank-1', expectedVersion: 3, allocations: [{ accountId: 'rcv-7-occ', amount: 150000 }], source: 'suggestion', confidence: 0.9 });
    await adminEndpoints.ignoreBankLine(api, 'ln-1', { bankAccountId: 'bank-1', expectedVersion: 3, reason: 'Virman' });
    expect(calls[0]?.url).toBe('https://api.test/api/bank/queue?bankAccountId=bank-1&status=unmatched&limit=25');
    expect(calls[1]?.url).toBe('https://api.test/api/bank/lines/ln-1/match');
    expect(bodyOf(calls[1])).toMatchObject({ expectedVersion: 3, allocations: [{ accountId: 'rcv-7-occ', amount: 150000 }] });
    expect(calls[2]?.url).toBe('https://api.test/api/bank/lines/ln-1/ignore');
  });

  it('duyurular: durum filtresi ve yayinlama (surum)', async () => {
    const a = { announcementId: 'an-1', title: 'Su kesintisi', body: 'Yarın 10-12 arası.', status: 'draft', version: 2, createdAt: '2026-12-09T08:00:00Z' };
    const { api, calls } = client([
      { status: 200, body: { items: [] } },
      { status: 500, body: { error: 'internal', message: 'Sunucu hatası' } },
    ]);
    await adminEndpoints.announcements(api, 'all');
    expect(calls[0]?.url).toBe('https://api.test/api/announcements?status=all');
    await expect(adminEndpoints.approveAnnouncement(api, a.announcementId, a.version)).rejects.toBeInstanceOf(ApiError);
    expect(calls[1]?.url).toBe('https://api.test/api/announcements/an-1/approve');
    expect(bodyOf(calls[1])).toEqual({ version: 2 });
  });

  it('sakinler: kisi listesi ve daire borclari', async () => {
    const { api, calls } = client([
      { status: 200, body: { items: [{ userId: 'u1', fullName: 'Ayşe Yılmaz', phone: '+90555***0101' }] } },
      { status: 200, body: { asOf: '2026-12-09', items: [{ unitId: 'u-7', unitNumber: '7', blockId: 'A', owner: { balance: 0, overdue: 0 }, occupant: { balance: 150000, overdue: 150000 }, balance: 150000, overdue: 150000, daysOverdue: 12, status: 'overdue' }] } },
    ]);
    const people = await adminEndpoints.residents(api);
    const dues = await adminEndpoints.duesStatus(api);
    expect(people.items[0]?.fullName).toBe('Ayşe Yılmaz');
    expect(dues.items[0]?.lateFee).toBe(0);
    expect(calls.map((c) => c.url)).toEqual(['https://api.test/api/residents', 'https://api.test/api/finance/dues-status']);
  });
});

describe('uploadInvoice (imzali S3 linkine fis)', () => {
  const file = { blob: {} as Blob, fileName: 'fis.jpg', contentType: 'image/jpeg', size: 200_000 };
  const upload = { uploadId: 'up-1', fileName: 'fis.jpg', uploadUrl: 'https://s3.test/put', method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, maxBytes: 10_485_760, expiresAt: '2026-12-09T09:05:00Z' };

  it('link alinir, dosya PUT edilir; yukleme kimligi doner', async () => {
    const { api, calls, fetchImpl } = client([{ status: 201, body: upload }, { status: 200 }]);
    await expect(uploadInvoice(api, file, fetchImpl)).resolves.toEqual({ uploadId: 'up-1', fileName: 'fis.jpg' });
    expect(calls[0]?.url).toBe('https://api.test/api/documents/invoice-uploads');
    expect(bodyOf(calls[0])).toEqual({ fileName: 'fis.jpg', contentType: 'image/jpeg', size: 200_000 });
    expect(calls[1]?.url).toBe('https://s3.test/put');
    expect(calls[1]?.init).toMatchObject({ method: 'PUT', headers: { 'Content-Type': 'image/jpeg' } });
    expect((calls[1]?.init.headers as Record<string, string>).authorization).toBeUndefined();
  });

  it('desteklenmeyen tur ve 10 MB ustu dosya istek gondermeden reddedilir', async () => {
    const { api, calls, fetchImpl } = client([]);
    await expect(uploadInvoice(api, { ...file, contentType: 'image/gif' }, fetchImpl)).rejects.toBeInstanceOf(ApiError);
    await expect(uploadInvoice(api, { ...file, size: 11 * 1024 * 1024 }, fetchImpl)).rejects.toThrow('10 MB');
    expect(calls).toHaveLength(0);
  });

  it('S3 hatasi ve baglanti hatasi anlasilir mesajla doner', async () => {
    const a = client([{ status: 201, body: upload }, { status: 403 }]);
    await expect(uploadInvoice(a.api, file, a.fetchImpl)).rejects.toMatchObject({ status: 403, message: 'Fiş yüklenemedi (403).' });
    const b = client([{ status: 201, body: upload }, new TypeError('Network request failed')]);
    await expect(uploadInvoice(b.api, file, b.fetchImpl)).rejects.toMatchObject({ message: 'Fiş yüklenemedi: bağlantı hatası.' });
  });
});
