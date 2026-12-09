import { formatTRY } from '@bm/shared/money';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { openInAppBrowser } from '@/lib/openExternal';
import { type Routes, renderApp } from '@/test/renderApp';
import { AdminOverviewScreen } from './AdminOverviewScreen';

/* Yonetim Özet: kartlar, kaynak bazli hata, bekleyen isler ve denetcide salt okunur davranis. */

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@/lib/openExternal', () => ({ ...jest.requireActual('@/lib/openExternal'), openInAppBrowser: jest.fn(async () => 'opened') }));

const MANAGER = 'apartment_manager@dev.local';
const OBSERVER = 'observer@dev.local';

const DASHBOARD = {
  asOf: '2026-12-09',
  funds: { cash: 125_000, bank: 4_873_005, total: 4_998_005 },
  receivables: 612_000,
  advances: 0,
  overdue: 427_500,
  overdueUnitCount: 17,
  accruedLateFees: 12_845,
  formerReceivables: 0,
  payables: 0,
  thisMonth: { period: '2026-12', charged: 4_500_000, collected: 3_667_500, collectionRatePct: 81.5 },
  series: [],
  collectionSeries: [],
  budget: null,
  lockedThrough: null,
  pending: [
    { code: 'bank_unmatched', count: 6, message: 'Eşleşmemiş banka satırı' },
    { code: 'periods_unclosed', count: 1, message: 'Kapatılmamış geçmiş ay' },
  ],
};

const BOARD = {
  columns: [
    { status: 'open', count: 4, items: [] },
    { status: 'assigned', count: 3, items: [] },
    { status: 'in_progress', count: 2, items: [] },
    { status: 'on_hold', count: 1, items: [] },
    { status: 'resolved', count: 5, items: [] },
  ],
  overdueCount: 1,
  urgentOpenCount: 0,
  closedLast30Days: 23,
};

const routes = (over: Routes = {}): Routes => ({
  'GET /api/finance/dashboard': DASHBOARD,
  'GET /api/tickets/board': BOARD,
  'GET /api/finance/plan-requests': { items: [{ requestId: 'pr-1', status: 'pending' }], pendingCount: 2 },
  ...over,
});

const SERVER_ERROR = { status: 500, body: { error: 'internal', message: 'Sunucu hatası' } };

beforeEach(() => {
  mockPush.mockClear();
  (openInAppBrowser as jest.Mock).mockClear();
});

describe('AdminOverviewScreen', () => {
  it('yonetici: tahsilat orani, gecikmis alacak, kasa / banka, acik talep ve bekleyen isler', async () => {
    await renderApp(<AdminOverviewScreen />, { email: MANAGER, withUnit: false, routes: routes() });

    expect(await screen.findByText('%81,5')).toBeTruthy();
    expect(screen.getByText('Aralık 2026 tahsilatı')).toBeTruthy();
    expect(screen.getByLabelText('Bu ay tahsilat oranı').props.accessibilityValue).toMatchObject({ now: 82, text: '%81,5' });
    expect(screen.getByText(`Aidat ${formatTRY(4_500_000)} · tahsil ${formatTRY(3_667_500)}`)).toBeTruthy();
    expect(screen.getByLabelText(`Gecikmiş alacak: ${formatTRY(427_500)}`)).toBeTruthy();
    expect(screen.getByText('17 dairede vadesi geçmiş borç')).toBeTruthy();
    expect(screen.getByLabelText(`Kasa: ${formatTRY(125_000)}`)).toBeTruthy();
    expect(screen.getByLabelText(`Banka: ${formatTRY(4_873_005)}`)).toBeTruthy();
    expect(screen.getByLabelText(`Toplam: ${formatTRY(4_998_005)}`)).toBeTruthy();

    // Açık talep: cozuldu sutunu sayilmaz (4 + 3 + 2 + 1).
    expect(await screen.findByLabelText('Açık talep: 10')).toBeTruthy();
    expect(screen.getByText('1 süresi geçen')).toBeTruthy();

    expect(await screen.findByText('Bekleyen yapılandırma talebi')).toBeTruthy();
    expect(screen.getByText('Süresi geçen talep')).toBeTruthy();
    expect(screen.getByText('Eşleşmemiş banka satırı')).toBeTruthy();
    expect(screen.getByText('Kapatılmamış geçmiş ay')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Gider ekle' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Duyuru yayınla' })).toBeTruthy();
  });

  it('bekleyen is: mobil sekmeye gider veya web panelini acar', async () => {
    await renderApp(<AdminOverviewScreen />, { email: MANAGER, withUnit: false, routes: routes() });
    await fireEvent.press(await screen.findByRole('button', { name: 'Eşleşmemiş banka satırı' }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/admin/finance', params: { tab: 'approvals' } });
    await fireEvent.press(screen.getByRole('link', { name: 'Kapatılmamış geçmiş ay' }));
    expect(openInAppBrowser).toHaveBeenCalledWith('https://web.test/admin/finance');
    await fireEvent.press(screen.getByRole('button', { name: 'Süresi geçen talep' }));
    expect(mockPush).toHaveBeenLastCalledWith('/admin/operations');
  });

  it('talep panosu okunamazsa yalnizca talep karti hata gosterir; finans kartlari yerinde', async () => {
    await renderApp(<AdminOverviewScreen />, { email: MANAGER, withUnit: false, routes: routes({ 'GET /api/tickets/board': SERVER_ERROR }) });
    expect(await screen.findByText('Talepler okunamadı: Sunucu hatası')).toBeTruthy();
    expect(screen.getByText('%81,5')).toBeTruthy();
    expect(screen.queryByText(/Finans göstergeleri okunamadı/)).toBeNull();
    expect(screen.getByText('Eşleşmemiş banka satırı')).toBeTruthy();
    expect(screen.getByText(/Bazı bekleyen işler okunamadı \(talepler\)/)).toBeTruthy();
  });

  it('finans ozeti okunamazsa finans hata karti ve tekrar dene; talep karti calisir', async () => {
    let fail = true;
    const { calls } = await renderApp(<AdminOverviewScreen />, {
      email: MANAGER,
      withUnit: false,
      routes: routes({ 'GET /api/finance/dashboard': () => (fail ? SERVER_ERROR : DASHBOARD) }),
    });
    expect(await screen.findByText('Finans göstergeleri okunamadı: Sunucu hatası')).toBeTruthy();
    expect(await screen.findByLabelText('Açık talep: 10')).toBeTruthy();
    expect(screen.queryByText('%81,5')).toBeNull();

    fail = false;
    await fireEvent.press(screen.getByRole('button', { name: 'Tekrar dene' }));
    expect(await screen.findByText('%81,5')).toBeTruthy();
    expect(calls.filter((c) => c.path === '/api/finance/dashboard')).toHaveLength(2);
  });

  it('denetci: hizli islem yok, yapilandirma talepleri hic sorgulanmaz; gostergeler okunur', async () => {
    const { calls } = await renderApp(<AdminOverviewScreen />, { email: OBSERVER, withUnit: false, routes: routes() });
    expect(await screen.findByText('%81,5')).toBeTruthy();
    expect(await screen.findByLabelText('Açık talep: 10')).toBeTruthy();
    expect(screen.getByText('Eşleşmemiş banka satırı')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Gider ekle' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Duyuru yayınla' })).toBeNull();
    expect(screen.queryByText('Bekleyen yapılandırma talebi')).toBeNull();
    expect(calls.some((c) => c.path === '/api/finance/plan-requests')).toBe(false);
  });

  it('aidat yoksa ve bekleyen is yoksa sade metinler', async () => {
    await renderApp(<AdminOverviewScreen />, {
      email: MANAGER,
      withUnit: false,
      routes: routes({
        'GET /api/finance/dashboard': { ...DASHBOARD, overdue: 0, overdueUnitCount: 0, accruedLateFees: 0, thisMonth: { period: '2026-12', charged: 0, collected: 0 }, pending: [] },
        'GET /api/tickets/board': { ...BOARD, overdueCount: 0 },
        'GET /api/finance/plan-requests': { items: [], pendingCount: 0 },
      }),
    });
    expect(await screen.findByText('Bu ay henüz aidat oluşturulmadı')).toBeTruthy();
    expect(screen.getByText('Vadesi geçmiş borç yok')).toBeTruthy();
    expect(screen.queryByLabelText('Bu ay tahsilat oranı')).toBeNull();
    await waitFor(() => expect(screen.getByText('Bekleyen iş yok.')).toBeTruthy());
  });
});
