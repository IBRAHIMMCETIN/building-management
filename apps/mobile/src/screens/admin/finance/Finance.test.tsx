import { formatTRY } from '@bm/shared/money';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { openDocument } from '@/lib/openExternal';
import { type Routes, renderApp } from '@/test/renderApp';
import { AdminFinanceScreen } from './AdminFinanceScreen';
import { BankLineScreen } from './BankLineScreen';
import { NewExpenseScreen } from './NewExpenseScreen';
import { OffsetRequestScreen } from './OffsetRequestScreen';

/* Yonetim Finans: hesaplar ve giderler, fis fotografli gider kaydi, banka satiri ve mahsup onaylari, denetci. */

const mockPush = jest.fn();
const mockBack = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, back: mockBack, replace: jest.fn() }) }));
jest.mock('@/lib/openExternal', () => ({
  ...jest.requireActual('@/lib/openExternal'),
  openInAppBrowser: jest.fn(async () => 'opened'),
  openDocument: jest.fn(async (load: () => Promise<unknown>) => void (await load())),
}));

const mockLaunchCamera = jest.fn();
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: async () => ({ granted: true, canAskAgain: false }),
  launchCameraAsync: (...args: unknown[]) => mockLaunchCamera(...args),
  launchImageLibraryAsync: async () => ({ canceled: true, assets: null }),
}));
jest.mock('expo-image-manipulator', () => {
  const ctx: { resize: jest.Mock; renderAsync: jest.Mock } = { resize: jest.fn(() => ctx), renderAsync: jest.fn(async () => ({ saveAsync: jest.fn(async () => ({ uri: 'file:///fis.jpg', width: 1600, height: 1200 })) })) };
  return { ImageManipulator: { manipulate: jest.fn(() => ctx) }, SaveFormat: { JPEG: 'jpeg' } };
});

const MANAGER = 'apartment_manager@dev.local';
const OBSERVER = 'observer@dev.local';

const FUNDS = [
  { accountId: 'cash', name: 'Kasa', type: 'cash', balance: 120_000 },
  { accountId: 'bank-1', name: 'Ziraat Bankası', type: 'bank', balance: 4_800_000 },
];
const SUMMARY = { asOf: '2026-12-09', cash: 120_000, bank: 4_800_000, totalFunds: 4_920_000, receivables: 0, overdue: 0, overdueUnitCount: 0, fundsAccounts: FUNDS };
const ACCOUNTS = {
  items: [
    { accountId: 'exp-clean', type: 'expense', name: 'Temizlik', status: 'active', balance: 0 },
    { accountId: 'exp-elevator', type: 'expense', name: 'Asansör bakımı', status: 'active', balance: 0 },
    { accountId: 'exp-old', type: 'expense', name: 'Eski kalem', status: 'inactive', balance: 0 },
  ],
};
const EXPENSES = {
  items: [
    { expenseId: 'ex-3', expenseAccountId: 'exp-elevator', creditAccountId: 'bank-1', amount: 450_000, date: '2026-12-08', description: 'Asansör aylık bakım', supplier: 'Kone', invoice: { fileName: 'fatura.pdf' }, transactionId: 'tx-3', createdAt: '2026-12-08T09:00:00Z', createdBy: 'm' },
    { expenseId: 'ex-2', expenseAccountId: 'exp-clean', creditAccountId: 'cash', amount: 85_000, date: '2026-12-06', description: 'Temizlik malzemesi', transactionId: 'tx-2', createdAt: '2026-12-06T09:00:00Z', createdBy: 'm' },
  ],
  pageTotal: 535_000,
};
const UPLOAD = { uploadId: 'inv-1', fileName: 'fis.jpg', uploadUrl: 'https://s3.test/inv-1', method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, maxBytes: 10_485_760, expiresAt: '2026-12-09T10:05:00Z' };

const formRoutes = (over: Routes = {}): Routes => ({ 'GET /api/finance/accounts': ACCOUNTS, 'GET /api/finance/summary': SUMMARY, ...over });

let fetchSpy: jest.SpyInstance;
beforeEach(() => {
  mockPush.mockClear();
  mockBack.mockClear();
  (openDocument as jest.Mock).mockClear();
  mockLaunchCamera.mockReset();
  mockLaunchCamera.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///raw.heic', width: 4032, height: 3024 }] });
  // lib/photos.ts: kucultulen dosyanin boyutu global fetch(uri).blob() ile olculur.
  fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ blob: async () => ({ size: 2048 }) } as unknown as Response);
});
afterEach(() => fetchSpy.mockRestore());

async function fillExpense() {
  await fireEvent.press(await screen.findByRole('radio', { name: 'Asansör bakımı' }));
  await fireEvent.press(screen.getByRole('radio', { name: /^Ziraat Bankası, bakiye/ }));
  await fireEvent.changeText(screen.getByLabelText('Tutar (TL)'), '4.500,00');
}

describe('yeni gider', () => {
  it('fis fotografiyla: once S3 yukleme, sonra kurus tutar ve idempotency anahtariyla kayit', async () => {
    const { calls } = await renderApp(<NewExpenseScreen />, {
      email: MANAGER,
      withUnit: false,
      routes: formRoutes({
        'POST /api/documents/invoice-uploads': { status: 201, body: UPLOAD },
        'PUT https://s3.test/inv-1': { status: 200 },
        'POST /api/finance/expenses': { status: 201, body: { replayed: false, expense: { expenseId: 'ex-9', amount: 450_000 } } },
      }),
    });
    await fillExpense();
    // Kategori secimi bos aciklamayi kalem adiyla doldurur; pasif kalem listelenmez.
    expect(screen.getByLabelText('Açıklama').props.value).toBe('Asansör bakımı');
    expect(screen.queryByRole('radio', { name: 'Eski kalem' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Fotoğraf çek' }));
    expect(await screen.findByLabelText('Eklenen fotoğraf 1: kaldır')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Gideri kaydet' }));

    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(calls.find((c) => c.path === '/api/documents/invoice-uploads')?.body).toEqual({ fileName: expect.stringMatching(/^fis-\d{4}-\d{2}-\d{2}\.jpg$/), contentType: 'image/jpeg', size: 2048 });
    expect(calls.some((c) => c.method === 'PUT' && c.path === 'https://s3.test/inv-1')).toBe(true);
    expect(calls.find((c) => c.path === '/api/finance/expenses')?.body).toEqual({
      idempotencyKey: expect.any(String),
      expenseAccountId: 'exp-elevator',
      creditAccountId: 'bank-1',
      amount: 450_000,
      date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      description: 'Asansör bakımı',
      invoiceUpload: { uploadId: 'inv-1', fileName: 'fis.jpg' },
    });
  });

  it('ag hatasi sonrasi tekrar: fis yeniden yuklenmez, ayni anahtar; degisiklikten sonra yeni anahtar', async () => {
    let attempt = 0;
    const { calls } = await renderApp(<NewExpenseScreen />, {
      email: MANAGER,
      withUnit: false,
      routes: formRoutes({
        'POST /api/documents/invoice-uploads': { status: 201, body: UPLOAD },
        'PUT https://s3.test/inv-1': { status: 200 },
        'POST /api/finance/expenses': () => {
          attempt += 1;
          if (attempt <= 2) return { status: 503, body: { error: 'unavailable', message: 'Servis geçici olarak kullanılamıyor' } };
          return { status: 201, body: { replayed: false, expense: { expenseId: 'ex-9', amount: 460_000 } } };
        },
      }),
    });
    await fillExpense();
    await fireEvent.press(screen.getByRole('button', { name: 'Fotoğraf çek' }));
    await screen.findByLabelText('Eklenen fotoğraf 1: kaldır');
    await fireEvent.press(screen.getByRole('button', { name: 'Gideri kaydet' }));
    expect(await screen.findByText('Servis geçici olarak kullanılamıyor')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Gideri kaydet' }));
    await waitFor(() => expect(calls.filter((c) => c.path === '/api/finance/expenses')).toHaveLength(2));

    await fireEvent.changeText(screen.getByLabelText('Tutar (TL)'), '4.600,00');
    await fireEvent.press(screen.getByRole('button', { name: 'Gideri kaydet' }));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());

    const keys = calls.filter((c) => c.path === '/api/finance/expenses').map((c) => (c.body as { idempotencyKey: string }).idempotencyKey);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[1]);
    expect(calls.filter((c) => c.path === '/api/documents/invoice-uploads')).toHaveLength(1);
  });

  it('yetersiz bakiye tutar alaninda kaynak bakiyesiyle; dogrulama hatasinda istek yok', async () => {
    const { calls } = await renderApp(<NewExpenseScreen />, {
      email: MANAGER,
      withUnit: false,
      routes: formRoutes({ 'POST /api/finance/expenses': { status: 422, body: { error: 'insufficient_funds', message: 'Kasa/banka bakiyesi bu gider icin yetersiz' } } }),
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Gideri kaydet' }));
    expect(screen.getByText('Gider kalemi seçin.')).toBeTruthy();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await fillExpense();
    await fireEvent.press(screen.getByRole('button', { name: 'Gideri kaydet' }));
    expect(await screen.findByText(`Ziraat Bankası bakiyesi yetersiz (mevcut: ${formatTRY(4_800_000)}). Farklı kaynak seçin.`)).toBeTruthy();
  });

  it('denetci gider ekleyemez', async () => {
    await renderApp(<NewExpenseScreen />, { email: OBSERVER, withUnit: false, routes: formRoutes() });
    expect(await screen.findByText('Gider kaydı yalnızca yönetim yetkisiyle eklenebilir.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Gideri kaydet' })).toBeNull();
  });
});

describe('Finans sekmesi', () => {
  const routes = (over: Routes = {}): Routes => ({
    ...formRoutes(),
    'GET /api/finance/expenses': EXPENSES,
    'GET /api/finance/offset-requests': { items: [{ requestId: 'or-1', userId: 'u', unitId: 'u-7', sourceAccountId: 's', targetAccountId: 't', amount: 75_000, note: 'Fazla ödemem', status: 'pending', createdAt: '2026-12-08T10:00:00Z' }] },
    'GET /api/bank/accounts': { items: [{ accountId: 'bank-1', name: 'Ziraat Bankası', balance: 4_800_000, system: false }] },
    'GET /api/bank/queue': {
      items: [
        { lineId: 'ln-1', bankAccountId: 'bank-1', statementId: 'st', date: '2026-12-07', direction: 'in', amount: 150_000, description: 'AIDAT', counterpartyName: 'AYŞE YILMAZ', status: 'unmatched', version: 1 },
        { lineId: 'ln-3', bankAccountId: 'bank-1', statementId: 'st', date: '2026-12-08', direction: 'out', amount: 450_000, description: 'KONE', status: 'unmatched', version: 1 },
      ],
    },
    ...over,
  });

  it('yonetici: hesap bakiyeleri, giderler (kalem / kaynak adi), fis acma ve gider ekleme', async () => {
    const { calls } = await renderApp(<AdminFinanceScreen />, {
      email: MANAGER,
      withUnit: false,
      routes: routes({ 'GET /api/documents/invoices/by-transaction/tx-3': { url: 'https://s3.test/f.pdf', fileName: 'fatura.pdf', contentType: 'application/pdf', expiresAt: '2026-12-09T10:05:00Z' } }),
    });
    expect(await screen.findByLabelText(`Ziraat Bankası: ${formatTRY(4_800_000)}`)).toBeTruthy();
    expect(screen.getByLabelText(`Toplam: ${formatTRY(4_920_000)}`)).toBeTruthy();
    expect(await screen.findByText('Asansör aylık bakım')).toBeTruthy();
    expect(await screen.findByText(/Asansör bakımı · Ziraat Bankası · Kone$/)).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Asansör aylık bakım fişini aç' }));
    await waitFor(() => expect(calls.some((c) => c.path === '/api/documents/invoices/by-transaction/tx-3')).toBe(true));
    expect(screen.queryByRole('button', { name: 'Temizlik malzemesi fişini aç' })).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Gider ekle' }));
    expect(mockPush).toHaveBeenCalledWith('/admin/expense/new');
  });

  it('onaylar: mahsup talebi ve gelen banka satiri; cikan satir web paneline', async () => {
    await renderApp(<AdminFinanceScreen initialTab="approvals" />, { email: MANAGER, withUnit: false, routes: routes() });
    await fireEvent.press(await screen.findByRole('button', { name: new RegExp(`^Daire · ${formatTRY(75_000)}`) }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/admin/offset-request/[id]', params: { id: 'or-1' } });
    await fireEvent.press(await screen.findByRole('button', { name: new RegExp(`^${formatTRY(150_000)} · AYŞE YILMAZ`) }));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/admin/bank-line/[id]', params: { id: 'ln-1', bankAccountId: 'bank-1' } });
    expect(screen.getByRole('link', { name: /^1 çıkan satır/ })).toBeTruthy();
  });

  it('denetci: bakiyeler, giderler ve kuyruklar okunur; "Gider ekle" yok', async () => {
    await renderApp(<AdminFinanceScreen />, { email: OBSERVER, withUnit: false, routes: routes() });
    expect(await screen.findByText('Asansör aylık bakım')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Gider ekle' })).toBeNull();
  });

  it('gider listesi okunamazsa yalnizca liste hata verir', async () => {
    await renderApp(<AdminFinanceScreen />, { email: MANAGER, withUnit: false, routes: routes({ 'GET /api/finance/expenses': { status: 500, body: { error: 'internal', message: 'Sunucu hatası' } } }) });
    expect(await screen.findByText('Giderler okunamadı: Sunucu hatası')).toBeTruthy();
    expect(screen.getByLabelText(`Kasa: ${formatTRY(120_000)}`)).toBeTruthy();
  });
});

describe('banka satiri', () => {
  const line = { lineId: 'ln-1', bankAccountId: 'bank-1', statementId: 'st', date: '2026-12-07', direction: 'in', amount: 150_000, description: 'AIDAT YNS-7K2Q', counterpartyName: 'AYŞE YILMAZ', status: 'unmatched', version: 4 };
  const suggestion = { kind: 'reference', confidence: 1, reasons: ['Ödeme referans kodu: YNS-7K2Q'], allocations: [{ accountId: 'rcv-7-occ', unitId: 'u-7', liableParty: 'occupant', amount: 150_000, unitLabel: 'A Blok · Daire 7', partyLabel: 'Kiracı' }] };
  const routes = (over: Routes = {}): Routes => ({ 'GET /api/bank/lines/ln-1/suggestions': { line, suggestions: [suggestion] }, ...over });

  it('yonetici: oneriyle eslestirir (surum + dagilim)', async () => {
    const { calls } = await renderApp(<BankLineScreen bankAccountId="bank-1" lineId="ln-1" />, {
      email: MANAGER,
      withUnit: false,
      routes: routes({ 'POST /api/bank/lines/ln-1/match': { replayed: false, line: { ...line, status: 'matched', version: 5 } } }),
    });
    expect(await screen.findByText('Referans kodu')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Öneri 1: eşleştir' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ bankAccountId: 'bank-1', expectedVersion: 4, allocations: [{ accountId: 'rcv-7-occ', amount: 150_000 }], source: 'suggestion', confidence: 1 }),
    );
    expect(await screen.findByText('Satır eşleştirildi; tahsilat ve makbuz oluşturuldu.')).toBeTruthy();
  });

  it('yok sayma gerekce ister; surum cakismasi mesaji', async () => {
    const { calls } = await renderApp(<BankLineScreen bankAccountId="bank-1" lineId="ln-1" />, {
      email: MANAGER,
      withUnit: false,
      routes: routes({ 'POST /api/bank/lines/ln-1/ignore': { status: 409, body: { error: 'precondition', message: 'Satır bu arada değişti; ekranı yenileyin.' } } }),
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Yok say' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Yok say' }));
    expect(screen.getByText('Gerekçe en az 3 karakter olmalı.')).toBeTruthy();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await fireEvent.changeText(screen.getByLabelText('Yok sayma gerekçesi'), 'Virman');
    await fireEvent.press(screen.getByRole('button', { name: 'Yok say' }));
    expect(await screen.findByText('Satır bu arada değişti; ekranı yenileyin.')).toBeTruthy();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ bankAccountId: 'bank-1', expectedVersion: 4, reason: 'Virman' });
  });

  it('denetci: satir ve oneriler okunur, eslestirme / yok sayma yok', async () => {
    await renderApp(<BankLineScreen bankAccountId="bank-1" lineId="ln-1" />, { email: OBSERVER, withUnit: false, routes: routes() });
    expect(await screen.findByText('Referans kodu')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Öneri 1: eşleştir' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Yok say' })).toBeNull();
  });
});

describe('mahsup talebi', () => {
  const request = { requestId: 'or-1', userId: 'u', unitId: 'u-7', sourceAccountId: 's', targetAccountId: 't', amount: 75_000, note: 'Fazla ödemem', status: 'pending', createdAt: '2026-12-08T10:00:00Z' };
  const routes = (over: Routes = {}): Routes => ({ 'GET /api/finance/offset-requests': { items: [request] }, ...over });

  it('tam tutarla onay (bos govde) ve geri donus', async () => {
    const { calls } = await renderApp(<OffsetRequestScreen id="or-1" />, {
      email: MANAGER,
      withUnit: false,
      routes: routes({ 'POST /api/finance/offset-requests/or-1/approve': { status: 201, body: { request: { ...request, status: 'approved' }, offset: { offsetId: 'of-1' } } } }),
    });
    expect(await screen.findByLabelText(`Talep tutarı: ${formatTRY(75_000)}`)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: '/api/finance/offset-requests/or-1/approve', body: {} });
  });

  it('ret gerekce ister; gerekceyle gonderilir', async () => {
    const { calls } = await renderApp(<OffsetRequestScreen id="or-1" />, {
      email: MANAGER,
      withUnit: false,
      routes: routes({ 'POST /api/finance/offset-requests/or-1/reject': { request: { ...request, status: 'rejected' } } }),
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Reddet' }));
    expect(screen.getByText('Ret gerekçesi en az 5 karakter olmalı.')).toBeTruthy();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await fireEvent.changeText(screen.getByLabelText('Gerekçe (onayda isteğe bağlı, retde zorunlu)'), 'Avans bakiyesi yok');
    await fireEvent.press(screen.getByRole('button', { name: 'Reddet' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: '/api/finance/offset-requests/or-1/reject', body: { reason: 'Avans bakiyesi yok' } }));
  });

  it('sonuclandirilmis talep ve denetci', async () => {
    await renderApp(<OffsetRequestScreen id="or-9" />, { email: MANAGER, withUnit: false, routes: routes() });
    expect(await screen.findByText('Talep bulunamadı veya sonuçlandırılmış.')).toBeTruthy();
  });

  it('denetci: talep okunur, karar dugmeleri yok', async () => {
    await renderApp(<OffsetRequestScreen id="or-1" />, { email: OBSERVER, withUnit: false, routes: routes() });
    expect(await screen.findByLabelText(`Talep tutarı: ${formatTRY(75_000)}`)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Onayla' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reddet' })).toBeNull();
  });
});
