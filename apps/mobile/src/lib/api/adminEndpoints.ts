import {
  type AnnouncementStatusFilter,
  type CreateAnnouncementInput,
  type UpdateAnnouncementInput,
  announcementSchema,
  announcementWhatsAppSchema,
} from '@bm/shared/api/announcements';
import { signedDownloadSchema } from '@bm/shared/api/documents';
import { ApiError } from '@bm/shared/api/errors';
import { PLAN_REQUEST_STATUSES } from '@bm/shared/api/planRequests';
import { ticketSchema } from '@bm/shared/api/tickets';
import { TICKET_STATUSES, type TicketCategory, type TicketPriority } from '@bm/shared/tickets/model';
import { z } from 'zod';
import type { ApiClient } from './createApiClient';

/*
 * Mobil yonetim paneli (apartman yoneticisi, yonetim firmasi, denetci) uclari. Sozlesmeler web
 * istemcisiyle ayni (apps/web/src/lib/api: financePeriods.ts `dashboardSchema`, finance.ts,
 * documents.ts, restructure.ts, bank.ts, tickets.ts `boardSchema`, announcements.ts, units.ts);
 * ortak semalar @bm/shared'den. Web'deki semalar paylasilmadigi icin burada aynisi tanimlidir:
 * sozlesme kaymasi zod dogrulamasinda erken yakalanir.
 * Talep atama / durum / yorum / foto uclari `workEndpoints.ts` ile ortaktir (yetkiyi API belirler).
 * Tum tutarlar kurus cinsinden tam sayi; yazma isteklerinde `idempotencyKey` (gider) veya
 * `version` / `expectedVersion` (iyimser kilit) zorunludur.
 */

const enc = encodeURIComponent;
const kurus = z.number().int();
const party = z.enum(['owner', 'occupant']);

// ---------------------------------------------------------------------------
// Finans: Genel Bakis (GET /api/finance/dashboard)
// ---------------------------------------------------------------------------

const monthCollectionSchema = z.object({ period: z.string(), charged: kurus, collected: kurus, collectionRatePct: z.number().optional() });

export const PENDING_CODES = ['bank_unmatched', 'payment_review', 'offset_requests_pending', 'meter_pending', 'periods_unclosed', 'periods_never_closed'] as const;

export const financeDashboardSchema = z.object({
  asOf: z.string(),
  funds: z.object({ cash: kurus, bank: kurus, total: kurus }),
  receivables: kurus,
  advances: kurus,
  overdue: kurus,
  overdueUnitCount: z.number().int(),
  accruedLateFees: kurus,
  formerReceivables: kurus,
  payables: kurus,
  thisMonth: monthCollectionSchema,
  series: z.array(z.object({ period: z.string(), income: kurus, expense: kurus, result: kurus })),
  collectionSeries: z.array(monthCollectionSchema.extend({ collected: kurus.optional() })).default([]),
  budget: z.object({ year: z.number().int(), expenseBudgetYtd: kurus, expenseActualYtd: kurus, utilizationPct: z.number().optional() }).nullable(),
  lockedThrough: z.string().nullable(),
  // Bilinmeyen kod (API yeni bir is turu eklerse) dusurulmez; ekranda genel satir olarak gorunur.
  pending: z.array(z.object({ code: z.string(), count: z.number().int(), message: z.string() })),
});
export type FinanceDashboard = z.infer<typeof financeDashboardSchema>;
export type PendingWork = FinanceDashboard['pending'][number];

// ---------------------------------------------------------------------------
// Finans: hesaplar, ozet, giderler
// ---------------------------------------------------------------------------

export const ACCOUNT_TYPES = ['cash', 'bank', 'receivable', 'payable', 'income', 'expense', 'equity'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const financeAccountSchema = z.object({
  accountId: z.string(),
  type: z.enum(ACCOUNT_TYPES),
  name: z.string(),
  status: z.enum(['active', 'inactive']),
  balance: kurus,
  system: z.boolean().optional(),
  code: z.string().optional(),
  unitId: z.string().optional(),
  liableParty: party.optional(),
});
export type FinanceAccount = z.infer<typeof financeAccountSchema>;

export const financeSummarySchema = z.object({
  asOf: z.string(),
  cash: kurus,
  bank: kurus,
  totalFunds: kurus,
  receivables: kurus,
  overdue: kurus,
  overdueUnitCount: z.number().int(),
  fundsAccounts: z.array(z.object({ accountId: z.string(), name: z.string(), type: z.enum(['cash', 'bank']), balance: kurus })),
}).loose();
export type FinanceSummary = z.infer<typeof financeSummarySchema>;

export const expenseSchema = z.object({
  expenseId: z.string(),
  expenseAccountId: z.string(),
  creditAccountId: z.string(),
  amount: kurus,
  date: z.string(),
  description: z.string(),
  supplier: z.string().optional(),
  invoiceNumber: z.string().optional(),
  invoice: z.object({ fileName: z.string() }).loose().optional(),
  transactionId: z.string(),
  link: z.object({ type: z.enum(['ticket', 'maintenance', 'tender']), id: z.string(), label: z.string() }).optional(),
  createdAt: z.string(),
  createdBy: z.string(),
}).loose();
export type Expense = z.infer<typeof expenseSchema>;

export const expensePageSchema = z.object({ items: z.array(expenseSchema), nextCursor: z.string().optional(), pageTotal: kurus });
export type ExpenseQuery = { from?: string; to?: string; limit?: number; cursor?: string; order?: 'asc' | 'desc' };

export type RecordExpenseInput = {
  idempotencyKey: string;
  expenseAccountId: string;
  /** cash | bank (pesin) veya `payable` (vadeli, tedarikci borcu). */
  creditAccountId: string;
  amount: number;
  date: string;
  description: string;
  supplier?: string;
  invoiceNumber?: string;
  invoiceUpload?: { uploadId: string; fileName: string };
  /** Butce asiminda gerekce (Finans 2.4). */
  overrunReason?: string;
  /** Sakin gider grafiginde dairelere bolunme anahtari (gosterim); gonderilmezse esit. */
  distributionKey?: 'equal' | 'area' | 'land_share';
};

export const expenseResultSchema = z.object({ replayed: z.boolean(), expense: z.object({ expenseId: z.string(), amount: kurus }).loose() });

/** Fatura / fis yukleme linki (pdf, jpeg, png, webp, heic; en fazla 10 MB). */
export const invoiceUploadSchema = z.object({
  uploadId: z.string(),
  fileName: z.string(),
  uploadUrl: z.string(),
  method: z.literal('PUT'),
  headers: z.record(z.string(), z.string()),
  maxBytes: z.number().int(),
  expiresAt: z.string(),
});
export type InvoiceUpload = z.infer<typeof invoiceUploadSchema>;
export const INVOICE_CONTENT_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'] as const;
export const MAX_INVOICE_BYTES = 10 * 1024 * 1024;
export type InvoiceFile = { blob: Blob; fileName: string; contentType: string; size: number };

// ---------------------------------------------------------------------------
// Onaylar: mahsup talepleri, yapilandirma talepleri, banka satirlari
// ---------------------------------------------------------------------------

export const OFFSET_REQUEST_STATUSES = ['pending', 'approved', 'rejected'] as const;
export const offsetRequestSchema = z.object({
  requestId: z.string(),
  userId: z.string(),
  unitId: z.string(),
  sourceAccountId: z.string(),
  targetAccountId: z.string(),
  amount: kurus,
  note: z.string().optional(),
  status: z.enum(OFFSET_REQUEST_STATUSES),
  decision: z.object({ at: z.string(), by: z.string(), reason: z.string(), offsetId: z.string().optional(), amount: kurus.optional() }).optional(),
  createdAt: z.string(),
});
export type OffsetRequest = z.infer<typeof offsetRequestSchema>;
export type ApproveOffsetRequestInput = { amount?: number; consent?: { thirdParty: true; note: string }; reason?: string };

export const planRequestListSchema = z.object({
  items: z.array(z.object({ requestId: z.string(), status: z.enum(PLAN_REQUEST_STATUSES) }).loose()),
  pendingCount: z.number().int(),
});

export const bankAccountSchema = z.object({ accountId: z.string(), name: z.string(), balance: kurus, system: z.boolean() }).loose();
export type BankAccount = z.infer<typeof bankAccountSchema>;

export const bankSuggestionSchema = z.object({
  kind: z.enum(['reference', 'payer', 'unit', 'name']),
  confidence: z.number(),
  reasons: z.array(z.string()),
  allocations: z.array(
    z.object({ accountId: z.string(), unitId: z.string(), liableParty: party, amount: kurus, unitLabel: z.string(), partyLabel: z.string(), former: z.boolean().default(false) }),
  ),
});
export type BankSuggestion = z.infer<typeof bankSuggestionSchema>;

export const BANK_LINE_STATUSES = ['unmatched', 'matched', 'ignored'] as const;
export const bankLineSchema = z.object({
  lineId: z.string(),
  bankAccountId: z.string(),
  statementId: z.string(),
  date: z.string(),
  direction: z.enum(['in', 'out']),
  amount: kurus,
  description: z.string(),
  counterpartyName: z.string().optional(),
  counterpartyIbanMasked: z.string().optional(),
  bankReference: z.string().optional(),
  status: z.enum(BANK_LINE_STATUSES),
  version: z.number().int(),
  suggestion: bankSuggestionSchema.optional(),
}).loose();
export type BankLine = z.infer<typeof bankLineSchema>;

export type BankQueueQuery = { bankAccountId: string; status?: (typeof BANK_LINE_STATUSES)[number]; cursor?: string; limit?: number };
export type MatchBankLineInput = {
  bankAccountId: string;
  expectedVersion: number;
  allocations: { accountId: string; amount: number }[];
  reason?: string;
  source?: 'suggestion' | 'manual';
  confidence?: number;
};
export type BankDecisionInput = { bankAccountId: string; expectedVersion: number; reason: string };

const bankMatchResultSchema = z.object({
  replayed: z.boolean(),
  line: bankLineSchema,
  payments: z.array(z.object({ paymentId: z.string(), receiptNumber: z.string(), amount: kurus })).optional(),
});
const bankDecisionResultSchema = z.object({ replayed: z.boolean(), line: bankLineSchema });

// ---------------------------------------------------------------------------
// Talepler (pano + yonetici yazma uclari) ve duyurular
// ---------------------------------------------------------------------------

export const ticketBoardSchema = z.object({
  columns: z.array(z.object({ status: z.enum(TICKET_STATUSES), count: z.number().int(), items: z.array(ticketSchema) })),
  overdueCount: z.number().int(),
  urgentOpenCount: z.number().int(),
  closedLast30Days: z.number().int(),
  settings: z.object({ staffSelfAssign: z.boolean(), autoCloseDays: z.number().int() }).loose().optional(),
});
export type TicketBoard = z.infer<typeof ticketBoardSchema>;

/** Cozum bekleyen (SLA isleyen) durumlar; web KpiStrip `openTicketCount` ile ayni kural. */
const OPEN_TICKET_STATUSES = new Set<string>(['open', 'assigned', 'in_progress', 'on_hold']);
export const openTicketCount = (board: Pick<TicketBoard, 'columns'>): number =>
  board.columns.filter((c) => OPEN_TICKET_STATUSES.has(c.status)).reduce((s, c) => s + c.count, 0);

export type CreateTicketInput = {
  idempotencyKey: string;
  title: string;
  description: string;
  category: TicketCategory;
  priority?: TicketPriority;
  location: { kind: 'unit'; unitId: string } | { kind: 'common'; area: string; blockId?: string };
  photos?: string[];
};
export type UpdateTicketInput = { version: number; title?: string; description?: string; category?: TicketCategory; priority?: TicketPriority };

// ---------------------------------------------------------------------------
// Sakinler: daireler, kisiler, daire borclari
// ---------------------------------------------------------------------------

export const blockSchema = z.object({ blockId: z.string(), name: z.string(), status: z.enum(['active', 'inactive']) }).loose();
export const unitSchema = z.object({ unitId: z.string(), blockId: z.string(), number: z.string(), floor: z.number().int().optional(), status: z.enum(['active', 'inactive']) }).loose();
export const personSchema = z.object({ userId: z.string(), fullName: z.string(), email: z.string().optional(), phone: z.string().optional() });
export type Person = z.infer<typeof personSchema>;

/** Guncel daire uyelikleri (`current=true`): kisi - daire iliskisi (malik / kiraci). */
export const membershipSchema = z.object({
  userId: z.string(),
  unitId: z.string(),
  relation: z.enum(['owner', 'tenant']),
  residesInUnit: z.boolean().default(false),
  startDate: z.string().optional(),
  status: z.enum(['active', 'inactive']),
  isCurrent: z.boolean().default(true),
}).loose();
export type Membership = z.infer<typeof membershipSchema>;

const partyDues = z.object({ balance: kurus, overdue: kurus }).loose();
export const DUES_STATUSES = ['overdue', 'pending', 'paid', 'advance', 'none'] as const;
export const duesStatusSchema = z.object({
  asOf: z.string(),
  items: z.array(
    z.object({
      unitId: z.string(),
      unitNumber: z.string(),
      blockId: z.string(),
      owner: partyDues,
      occupant: partyDues,
      balance: kurus,
      overdue: kurus,
      lateFee: kurus.default(0),
      daysOverdue: z.number().int(),
      status: z.enum(DUES_STATUSES),
      lastPaymentDate: z.string().optional(),
    }).loose(),
  ),
});
export type UnitDues = z.infer<typeof duesStatusSchema>['items'][number];

export const unitBalanceSchema = z.object({
  unitId: z.string(),
  owner: z.object({ balance: kurus, debt: kurus, credit: kurus }),
  occupant: z.object({ balance: kurus, debt: kurus, credit: kurus }),
}).loose();

// ---------------------------------------------------------------------------

export const adminEndpoints = {
  // Finans
  financeDashboard: (api: ApiClient, signal?: AbortSignal) => api.get('/api/finance/dashboard', { signal, schema: financeDashboardSchema }),
  financeSummary: (api: ApiClient, signal?: AbortSignal) => api.get('/api/finance/summary', { signal, schema: financeSummarySchema }),
  financeAccounts: (api: ApiClient, type: AccountType | undefined, signal?: AbortSignal) =>
    api.get('/api/finance/accounts', { signal, query: { type }, schema: z.object({ items: z.array(financeAccountSchema) }) }),
  expenses: (api: ApiClient, q: ExpenseQuery, signal?: AbortSignal) => api.get('/api/finance/expenses', { signal, query: q, schema: expensePageSchema }),
  recordExpense: (api: ApiClient, input: RecordExpenseInput) => api.post('/api/finance/expenses', input, { schema: expenseResultSchema }),
  invoiceUploadUrl: (api: ApiClient, input: { fileName: string; contentType: string; size: number }) =>
    api.post('/api/documents/invoice-uploads', input, { schema: invoiceUploadSchema }),
  invoiceForTransaction: (api: ApiClient, transactionId: string) =>
    api.get(`/api/documents/invoices/by-transaction/${enc(transactionId)}`, { schema: signedDownloadSchema }),

  // Onaylar
  offsetRequests: (api: ApiClient, status: (typeof OFFSET_REQUEST_STATUSES)[number] | undefined, signal?: AbortSignal) =>
    api.get('/api/finance/offset-requests', { signal, query: status ? { status } : undefined, schema: z.object({ items: z.array(offsetRequestSchema) }) }),
  approveOffsetRequest: (api: ApiClient, requestId: string, input: ApproveOffsetRequestInput) =>
    api.post(`/api/finance/offset-requests/${enc(requestId)}/approve`, input, { schema: z.object({ request: offsetRequestSchema }).loose() }),
  rejectOffsetRequest: (api: ApiClient, requestId: string, reason: string) =>
    api.post(`/api/finance/offset-requests/${enc(requestId)}/reject`, { reason }, { schema: z.object({ request: offsetRequestSchema }) }),
  /** Yalnizca yazma rolleri (denetciye API 403 doner; cagrilmaz). */
  planRequests: (api: ApiClient, signal?: AbortSignal) =>
    api.get('/api/finance/plan-requests', { signal, query: { status: 'pending', limit: 1 }, schema: planRequestListSchema }),
  bankAccounts: (api: ApiClient, signal?: AbortSignal) => api.get('/api/bank/accounts', { signal, schema: z.object({ items: z.array(bankAccountSchema) }) }),
  bankQueue: (api: ApiClient, q: BankQueueQuery, signal?: AbortSignal) =>
    api.get('/api/bank/queue', { signal, query: q, schema: z.object({ items: z.array(bankLineSchema), cursor: z.string().optional() }) }),
  bankLineSuggestions: (api: ApiClient, bankAccountId: string, lineId: string, signal?: AbortSignal) =>
    api.get(`/api/bank/lines/${enc(lineId)}/suggestions`, { signal, query: { bankAccountId }, schema: z.object({ line: bankLineSchema, suggestions: z.array(bankSuggestionSchema) }) }),
  matchBankLine: (api: ApiClient, lineId: string, input: MatchBankLineInput) =>
    api.post(`/api/bank/lines/${enc(lineId)}/match`, input, { schema: bankMatchResultSchema }),
  ignoreBankLine: (api: ApiClient, lineId: string, input: BankDecisionInput) =>
    api.post(`/api/bank/lines/${enc(lineId)}/ignore`, input, { schema: bankDecisionResultSchema }),

  // Talepler (atama / durum / yorum: workEndpoints)
  ticketBoard: (api: ApiClient, signal?: AbortSignal) => api.get('/api/tickets/board', { signal, schema: ticketBoardSchema }),
  createTicket: (api: ApiClient, input: CreateTicketInput) => api.post('/api/tickets', input, { schema: z.object({ ticket: ticketSchema, replayed: z.boolean() }) }),
  updateTicket: (api: ApiClient, id: string, input: UpdateTicketInput) => api.patch(`/api/tickets/${enc(id)}`, input, { schema: z.object({ ticket: ticketSchema }) }),

  // Duyurular
  announcements: (api: ApiClient, status: AnnouncementStatusFilter, signal?: AbortSignal) =>
    api.get('/api/announcements', { signal, query: { status }, schema: z.object({ items: z.array(announcementSchema) }) }),
  announcement: (api: ApiClient, id: string, signal?: AbortSignal) => api.get(`/api/announcements/${enc(id)}`, { signal, schema: announcementSchema }),
  createAnnouncement: (api: ApiClient, input: CreateAnnouncementInput) => api.post('/api/announcements', input, { schema: announcementSchema }),
  updateAnnouncement: (api: ApiClient, id: string, input: UpdateAnnouncementInput) => api.patch(`/api/announcements/${enc(id)}`, input, { schema: announcementSchema }),
  approveAnnouncement: (api: ApiClient, id: string, version: number) => api.post(`/api/announcements/${enc(id)}/approve`, { version }, { schema: announcementSchema }),
  archiveAnnouncement: (api: ApiClient, id: string, version: number) => api.post(`/api/announcements/${enc(id)}/archive`, { version }, { schema: announcementSchema }),
  announcementWhatsApp: (api: ApiClient, id: string, signal?: AbortSignal) => api.get(`/api/announcements/${enc(id)}/whatsapp`, { signal, schema: announcementWhatsAppSchema }),

  // Sakinler
  blocks: (api: ApiClient, apartmentId: string, signal?: AbortSignal) => api.get(`/api/sites/${enc(apartmentId)}/blocks`, { signal, schema: z.object({ items: z.array(blockSchema) }) }),
  units: (api: ApiClient, apartmentId: string, signal?: AbortSignal) => api.get(`/api/sites/${enc(apartmentId)}/units`, { signal, schema: z.object({ items: z.array(unitSchema) }).loose() }),
  memberships: (api: ApiClient, signal?: AbortSignal) =>
    api.get('/api/memberships', { signal, query: { current: 'true' }, schema: z.object({ items: z.array(membershipSchema) }) }),
  residents: (api: ApiClient, signal?: AbortSignal) => api.get('/api/residents', { signal, schema: z.object({ items: z.array(personSchema) }) }),
  duesStatus: (api: ApiClient, signal?: AbortSignal) => api.get('/api/finance/dues-status', { signal, schema: duesStatusSchema }),
  unitBalance: (api: ApiClient, unitId: string, signal?: AbortSignal) => api.get(`/api/finance/balance/${enc(unitId)}`, { signal, schema: unitBalanceSchema }),
};

/**
 * Fis / faturayi imzali S3 linkine yukler (dosya API'den gecmez): once link alinir, sonra PUT.
 * Donen `{ uploadId, fileName }` gider kaydina (`invoiceUpload`) eklenir.
 */
export async function uploadInvoice(api: ApiClient, file: InvoiceFile, fetchImpl: typeof fetch): Promise<{ uploadId: string; fileName: string }> {
  if (!(INVOICE_CONTENT_TYPES as readonly string[]).includes(file.contentType)) {
    throw new ApiError(422, { error: 'unprocessable', message: 'Desteklenmeyen dosya türü (PDF, JPEG, PNG, WEBP, HEIC).' });
  }
  if (file.size > MAX_INVOICE_BYTES) throw new ApiError(422, { error: 'unprocessable', message: 'Dosya en fazla 10 MB olabilir.' });
  const upload = await adminEndpoints.invoiceUploadUrl(api, { fileName: file.fileName, contentType: file.contentType, size: file.size });
  let res: Response;
  try {
    res = await fetchImpl(upload.uploadUrl, { method: 'PUT', headers: upload.headers, body: file.blob });
  } catch {
    throw new ApiError(0, { error: 'upload_failed', message: 'Fiş yüklenemedi: bağlantı hatası.' });
  }
  if (!res.ok) throw new ApiError(res.status, { error: 'upload_failed', message: `Fiş yüklenemedi (${res.status}).` });
  return { uploadId: upload.uploadId, fileName: upload.fileName };
}
