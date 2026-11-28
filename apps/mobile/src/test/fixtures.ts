/** API yanit ornekleri (sozlesme @bm/shared zod semalariyla ayni). */

export const summary = (over: Record<string, unknown> = {}) => ({
  unitId: 'u-3',
  unitLabel: 'A Blok · Daire 3',
  relationLabel: 'Malik',
  asOf: '2026-11-28T09:00:00.000Z',
  status: 'overdue',
  balance: 300000,
  debt: 300000,
  advance: 0,
  totalCharged: 2100000,
  totalPaid: 1800000,
  overdueAmount: 150000,
  accruedLateFee: 7350,
  oldestOverdueDueDate: '2026-10-10',
  daysOverdue: 49,
  openCount: 2,
  nextDue: { dueDate: '2026-12-10', amount: 150000, description: 'Aralık aidatı' },
  lastPayment: { paidAt: '2026-09-07', amount: 150000, receiptNumber: 'MKB-2026-0138' },
  ...over,
});

/** `count` satirli malik carisi: tahakkuk ve tahsilat donusumlu, en eski once (API sirasi). */
export const statement = (count: number) => {
  const entries = Array.from({ length: count }, (_, i) => {
    const collection = i % 2 === 1;
    const day = String((i % 27) + 1).padStart(2, '0');
    const month = String(Math.floor(i / 27) + 1).padStart(2, '0');
    return {
      date: `2025-${month}-${day}`,
      transactionId: `tx-${String(i).padStart(3, '0')}`,
      entryType: collection ? 'COLLECTION' : 'ACCRUAL',
      description: collection ? `Ödeme ${i}` : `Aidat ${i}`,
      ...(collection ? { receiptNumber: `MKB-${i}`, paymentId: `pay-${i}` } : { dueDate: `2025-${month}-${day}` }),
      debit: collection ? 0 : 150000,
      credit: collection ? 150000 : 0,
      balance: 0,
    };
  });
  return {
    unitId: 'u-3',
    period: { from: '2025-01-01', to: '2026-11-28' },
    accounts: [{ liableParty: 'owner', label: 'Malik', openingBalance: 0, totalDebit: 0, totalCredit: 0, closingBalance: 0, entries }],
    closingBalance: 0,
  };
};

export const announcements = (n: number) => ({
  items: Array.from({ length: n }, (_, i) => ({
    announcementId: `an-${i + 1}`,
    title: `Duyuru ${i + 1}`,
    body: `Duyuru ${i + 1} metni.\nİkinci satır.`,
    publishAt: `2026-11-${String(20 - i).padStart(2, '0')}T06:00:00.000Z`,
  })),
});

export const ticket = (id: string, status: string, actions: string[] = []) => ({
  ticketId: id,
  number: `T-${id}`,
  title: `Talep ${id}`,
  description: 'Açıklama',
  category: 'plumbing',
  priority: 'normal',
  location: { kind: 'unit', unitId: 'u-3' },
  status,
  source: 'portal',
  createdAt: '2026-11-25T08:00:00.000Z',
  dueAt: '2026-11-30T08:00:00.000Z',
  actions,
  version: 1,
});

export const quote = (enabled: boolean, totalDue = 307350) => ({
  unitId: 'u-3',
  currency: 'TRY',
  onlinePaymentEnabled: enabled,
  requiresGsmNumber: false,
  asOf: '2026-11-28T09:00:00.000Z',
  lateFeeMonthlyBasisPoints: 500,
  parties: [],
  totalDue,
});

/** Ana sayfa: havale bilgileri (IBAN + odeme referans kodu). `bank: null`: yonetim IBAN girmemis. */
export const paymentReference = (over: Record<string, unknown> = {}) => ({
  unitId: 'u-3',
  unitLabel: 'A Blok · Daire 3',
  bank: { iban: 'TR330006100519786457841326', accountHolderName: 'Gül Sitesi Yönetimi', bankName: 'Ziraat Bankası' },
  references: [{ liableParty: 'owner', label: 'Kat maliki', code: 'K7M2QA' }],
  ...over,
});

/** Ana sayfa: makbuzlar (en yeni once; biri iptal edilmis). */
export const receipts = () => ({
  unitId: 'u-3',
  items: [
    { paymentId: 'p4', receiptNumber: 'MKB-2026-0140', paidAt: '2026-11-05', amount: 99_000, method: 'card', liableParty: 'owner', status: 'reversed' },
    { paymentId: 'p3', receiptNumber: 'MKB-2026-0138', paidAt: '2026-10-06', amount: 150_000, method: 'bank_transfer', liableParty: 'owner', status: 'valid' },
    { paymentId: 'p2', receiptNumber: 'MKB-2026-0112', paidAt: '2026-09-04', amount: 150_000, method: 'cash', liableParty: 'owner', status: 'valid' },
    { paymentId: 'p1', receiptNumber: 'MKB-2026-0090', paidAt: '2026-08-07', amount: 120_000, method: 'bank_transfer', liableParty: 'owner', status: 'valid' },
    { paymentId: 'p0', receiptNumber: 'MKB-2026-0070', paidAt: '2026-07-07', amount: 150_000, method: 'bank_transfer', liableParty: 'owner', status: 'valid' },
  ],
});

/** Adim 3: aylik gider dagilimi (yuzdeler toplami tam 10.000 taban puan; "Diğer" en sonda). */
export const expenseBreakdown = (month: string, empty = false) =>
  empty
    ? { month, currency: 'TRY', total: 0, empty: true, items: [], source: 'summary' }
    : {
        month,
        currency: 'TRY',
        total: 1_000_000,
        empty: false,
        source: 'summary',
        items: [
          { category: 'heating', label: 'Isınma', icon: 'flame', amount: 500_000, shareBp: 5000, percent: 50 },
          { category: 'electricity', label: 'Elektrik', icon: 'zap', amount: 333_333, shareBp: 3333, percent: 33.33 },
          { category: 'other', label: 'Diğer', icon: 'ellipsis', amount: 166_667, shareBp: 1667, percent: 16.67 },
        ],
      };
