import { FEATURE_KEYS, type FeatureKey } from '@bm/shared/features/catalog';
import { recentMonths } from '@bm/shared/api/portal';
import { lastCompletedIstanbulMonth, monthLabel } from '@bm/shared/portal/expenseChart';
import { onlineManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import { AccessibilityInfo, AppState } from 'react-native';
import { COPY_FAILED_MESSAGE } from '@/components/portal/CopyButton';
import { PortalForegroundRefresh } from '@/hooks/useAppForeground';
import { announcements, expenseBreakdown, paymentReference, quote, receipts, summary, ticket } from '@/test/fixtures';
import { renderApp } from '@/test/renderApp';
import { HomeScreen } from './HomeScreen';

const mockRouter = { push: jest.fn(), navigate: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter }));
jest.mock('expo-web-browser', () => ({
  openBrowserAsync: jest.fn(async () => ({ type: 'opened' })),
  WebBrowserPresentationStyle: { PAGE_SHEET: 'pageSheet' },
  WebBrowserResultType: { DISMISS: 'dismiss', OPENED: 'opened' },
}));

const routes = (over: Record<string, unknown> = {}) => ({
  'GET /api/portal/my-summary': summary(),
  'GET /api/portal/tickets': { items: [ticket('1', 'resolved', ['confirm']), ticket('2', 'assigned')], total: 2 },
  'GET /api/portal/announcements': announcements(4),
  'GET /api/portal/payments/quote': quote(true),
  'GET /api/portal/my-payment-reference': paymentReference(),
  'GET /api/portal/my-receipts': receipts(),
  'GET /api/portal/expense-breakdown': ({ query }: { query: Record<string, string> }) => expenseBreakdown(query.month ?? ''),
  ...over,
});

/** `GET /api/site-features`: verilen anahtarlar kapali, digerleri acik. */
const siteFeatures = (off: FeatureKey[] = []) => ({
  apartmentId: 'apt-dev-1',
  version: 1,
  profile: 'simple',
  inherited: false,
  overrides: {},
  features: Object.fromEntries(FEATURE_KEYS.map((k) => [k, !off.includes(k)])),
});

// Gider grafigi son tamamlanan ayi acar (acik ay gosterilmez).
const thisMonth = lastCompletedIstanbulMonth();

beforeEach(() => jest.clearAllMocks());

describe('Ana Sayfa', () => {
  it('Borcunuz karti: buyuk tutar, durum, gecikme uyarisi (sade dil)', async () => {
    await renderApp(<HomeScreen />, { routes: routes() });
    expect(await screen.findByText('Borcunuz')).toBeTruthy();
    expect(screen.getByTestId('debt-amount')).toHaveTextContent('₺3.000,00');
    expect(screen.getByLabelText('Borcunuz ₺3.000,00')).toBeTruthy();
    expect(screen.getByText('Gecikmede')).toBeTruthy();
    expect(screen.getByText('A Blok · Daire 3 · Malik')).toBeTruthy();
    expect(screen.getByText("₺1.500,00 tutarın son ödeme günü 49 gün önce geçti. Gecikme bedeli bugüne kadar ₺73,50; ayın 1'inde borcunuza eklenir.")).toBeTruthy();
    // Muhasebe terimi yok; son odeme "Son ödemeleriniz" kartinda.
    expect(screen.queryByText(/tazminat|avans|tahakkuk|cari/i)).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Borç ayrıntısı' }));
    expect(mockRouter.navigate).toHaveBeenCalledWith('/resident/dues');
  });

  it('gecikme yoksa son odeme gunu', async () => {
    await renderApp(<HomeScreen />, {
      routes: routes({ 'GET /api/portal/my-summary': summary({ status: 'pending', overdueAmount: 0, accruedLateFee: 0, daysOverdue: 0, oldestOverdueDueDate: undefined }) }),
    });
    expect(await screen.findByText('10 Ara 2026')).toBeTruthy();
    expect(screen.getByText(/Son ödeme günü:/)).toBeTruthy();
  });

  it('"Arıza bildir" buyuk birincil dugme yeni talep ekranini acar', async () => {
    await renderApp(<HomeScreen />, { routes: routes() });
    const [primary] = await screen.findAllByRole('button', { name: 'Arıza bildir' });
    await fireEvent.press(primary!);
    expect(mockRouter.push).toHaveBeenCalledWith('/resident/tickets/new');
  });

  it('Adim 4b: "Arıza bildir" tek kez (talep kartinda yinelenmez); son odemelerde makbuz erisimi', async () => {
    const { calls } = await renderApp(<HomeScreen />, {
      routes: routes({
        'GET /api/documents/my-receipts/p3': { url: 'https://s3.test/m.pdf?sig=1', fileName: 'm.pdf', contentType: 'application/pdf', expiresAt: '2026-11-28T09:05:00.000Z' },
      }),
    });
    await screen.findByText(/2 açık talep/);
    expect(screen.getAllByRole('button', { name: 'Arıza bildir' })).toHaveLength(1);
    await fireEvent.press(await screen.findByRole('button', { name: 'MKB-2026-0138 numaralı makbuzu aç' }));
    await waitFor(() => expect(calls.some((c) => c.path === '/api/documents/my-receipts/p3')).toBe(true));
  });

  it('Adim 4b: gider listesinin yuzde toplami tam %100,0', async () => {
    await renderApp(<HomeScreen />, { routes: routes() });
    expect(await screen.findByText('%100,0', {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByTestId('expense-total-share')).toBeTruthy();
  });

  it('talep ozeti ve son 3 duyuru', async () => {
    await renderApp(<HomeScreen />, { routes: routes() });
    expect(await screen.findByText(/2 açık talep/)).toBeTruthy();
    expect(screen.getByText(/1 talep onayınızı bekliyor/)).toBeTruthy();
    expect(await screen.findByText('Duyuru 1')).toBeTruthy();
    expect(screen.getByText('Duyuru 3')).toBeTruthy();
    expect(screen.queryByText('Duyuru 4')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: /^Duyuru 2,/ }));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/resident/announcements/[id]', params: { id: 'an-2' } });
  });

  it('"Online öde" gosterilen dairenin web odeme sayfasini acar; iOS: tarayici kapaninca borc yenilenir', async () => {
    jest.mocked(WebBrowser.openBrowserAsync).mockResolvedValueOnce({ type: WebBrowser.WebBrowserResultType.DISMISS });
    const { calls } = await renderApp(<HomeScreen />, { routes: routes() });
    await fireEvent.press(await screen.findByRole('link', { name: 'Online öde' }));
    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://web.test/app/odeme?unitId=u-3', expect.anything());
    await waitFor(() => expect(calls.filter((c) => c.path === '/api/portal/my-summary').length).toBe(2));
  });

  it('Android: tarayici hemen doner (yenileme yok); uygulama one gelince borc yenilenir', async () => {
    const listeners: Array<(s: string) => void> = [];
    const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      listeners.push(listener as (s: string) => void);
      return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
    });
    const { calls } = await renderApp(
      <>
        <PortalForegroundRefresh />
        <HomeScreen />
      </>,
      { routes: routes() },
    );
    await fireEvent.press(await screen.findByRole('link', { name: 'Online öde' }));
    await new Promise((r) => setTimeout(r, 20));
    const summaries = () => calls.filter((c) => c.path === '/api/portal/my-summary').length;
    expect(summaries()).toBe(1);
    await act(async () => {
      for (const l of listeners) l('background');
      for (const l of listeners) l('active');
    });
    await waitFor(() => expect(summaries()).toBe(2));
    spy.mockRestore();
  });

  it('online odeme kapaliysa IBAN / elden notu; yonetim IBAN girmemisse yalnizca elden ve havale karti yok', async () => {
    await renderApp(<HomeScreen />, { routes: routes({ 'GET /api/portal/payments/quote': quote(false) }) });
    expect(await screen.findByText("Ödemenizi IBAN'a havale / EFT ile veya yöneticinize elden yapabilirsiniz.")).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Online öde' })).toBeNull();
    screen.unmount();

    await renderApp(<HomeScreen />, {
      routes: routes({ 'GET /api/portal/payments/quote': quote(false), 'GET /api/portal/my-payment-reference': paymentReference({ bank: null, references: [] }) }),
    });
    expect(await screen.findByText('Ödemenizi yöneticinize elden yapabilirsiniz.')).toBeTruthy();
    expect(screen.queryByText('Havale / EFT ile Öde')).toBeNull();
  });

  it('havale bilgisi okunamazsa IBAN anilmaz (yalnizca elden); yuklenirken not beklenir', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    await renderApp(<HomeScreen />, {
      routes: routes({
        'GET /api/portal/payments/quote': quote(false),
        'GET /api/portal/my-payment-reference': async () => {
          await gate;
          return { status: 500, body: { error: 'internal' } };
        },
      }),
    });
    await screen.findByTestId('debt-amount');
    expect(screen.queryByText(/yöneticinize elden/)).toBeNull();
    await act(async () => release());
    expect(await screen.findByText('Ödemenizi yöneticinize elden yapabilirsiniz.', {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.queryByText(/IBAN'a havale/)).toBeNull();
  });

  it('borcu olmayan sakin: sade "Borcunuz yok"', async () => {
    await renderApp(<HomeScreen />, {
      routes: routes({ 'GET /api/portal/my-summary': summary({ status: 'no_debt', debt: 0, balance: -50000, advance: 50000, overdueAmount: 0, accruedLateFee: 0, daysOverdue: 0, oldestOverdueDueDate: undefined }) }),
    });
    expect(await screen.findByText('Borcunuz yok')).toBeTruthy();
    expect(screen.getByText('₺500,00 fazla ödemeniz var; sonraki aidatlarınızdan düşülecek.')).toBeTruthy();
  });

  it('birden fazla daire: secici gosterilir; borc, havale kodu ve odemeler secilen daire icin istenir', async () => {
    const choose = {
      status: 400,
      body: { error: 'unit_selection_required', message: 'Daire seçin', units: [{ unitId: 'u-3', label: 'A Blok · Daire 3', relationLabel: 'Malik' }, { unitId: 'u-9', label: 'B Blok · Daire 9', relationLabel: 'Kiracı' }] },
    };
    const perUnit = (make: (unitId: string) => unknown) => ({ query }: { query: Record<string, string> }) => (query.unitId ? make(query.unitId) : choose);
    const { calls } = await renderApp(<HomeScreen />, {
      routes: routes({
        'GET /api/portal/my-summary': perUnit((unitId) => summary({ unitId, unitLabel: 'B Blok · Daire 9' })),
        'GET /api/portal/my-payment-reference': perUnit((unitId) =>
          paymentReference({ unitId, unitLabel: 'B Blok · Daire 9', references: [{ liableParty: 'occupant', label: 'Sakin', code: 'B9KODU' }] }),
        ),
        'GET /api/portal/my-receipts': perUnit((unitId) => ({ ...receipts(), unitId })),
      }),
    });
    expect(await screen.findByText('Daire seçin')).toBeTruthy();
    // Daire secilmeden hicbir daireye ait odeme kodu / makbuz gosterilmez.
    expect(screen.queryByText('Havale / EFT ile Öde')).toBeNull();
    expect(screen.queryByText(/B9KODU|K7M2QA/)).toBeNull();
    expect(screen.queryByText('Son ödemeleriniz')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'B Blok · Daire 9, Kiracı' }));
    expect(await screen.findByText('B Blok · Daire 9 · Malik')).toBeTruthy();
    expect(await screen.findByText('B9KODU')).toBeTruthy();
    // Kodun hangi daireye ait oldugu havale kartinda yazar.
    expect(screen.getByTestId('bank-transfer-unit')).toHaveTextContent('B Blok · Daire 9');
    for (const path of ['/api/portal/my-summary', '/api/portal/my-payment-reference', '/api/portal/my-receipts']) {
      expect(calls.some((c) => c.path === path && c.query.unitId === 'u-9')).toBe(true);
    }
  });

  it('daireye atanmamis sakin: bilgilendirici bos durum', async () => {
    await renderApp(<HomeScreen />, { routes: routes({ 'GET /api/portal/my-summary': { status: 403, body: { error: 'forbidden', message: 'Aktif üyelik yok' } } }) });
    expect(await screen.findByText('Henüz bir daireye atanmadınız')).toBeTruthy();
  });

  it('sunucu hatasi: Turkce mesaj ve tekrar dene', async () => {
    let fail = true;
    await renderApp(<HomeScreen />, {
      routes: routes({ 'GET /api/portal/my-summary': () => (fail ? { status: 500, body: { error: 'internal' } } : summary()) }),
    });
    expect(await screen.findByText('Sunucuda beklenmeyen bir hata oluştu.')).toBeTruthy();
    fail = false;
    await fireEvent.press(screen.getAllByRole('button', { name: 'Tekrar dene' })[0]!);
    await waitFor(() => expect(screen.getByTestId('debt-amount')).toHaveTextContent('₺3.000,00'));
  });
});

describe('Ana Sayfa: havale bilgileri (IBAN ve referans kodu)', () => {
  it('IBAN gruplu gosterilir; tek dokunusla bosluksuz kopyalanir, "Kopyalandı" ve ekran okuyucu duyurusu', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    await renderApp(<HomeScreen />, { routes: routes() });
    expect(await screen.findByText('Havale / EFT ile Öde')).toBeTruthy();
    expect(screen.getByLabelText('IBAN: TR33 0006 1005 1978 6457 8413 26')).toBeTruthy();
    expect(screen.getByLabelText('Hesap sahibi: Gül Sitesi Yönetimi')).toBeTruthy();

    // Kodun hangi daireye ait oldugu yazar; gruplu IBAN secilemez (bosluklu kopyalanirdi).
    expect(screen.getByTestId('bank-transfer-unit')).toHaveTextContent('A Blok · Daire 3');
    expect(screen.getByText('TR33 0006 1005 1978 6457 8413 26').props.selectable).toBe(false);

    await fireEvent.press(screen.getByRole('button', { name: 'IBAN kopyala' }));
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith('TR330006100519786457841326');
    expect(await screen.findByText('Kopyalandı')).toBeTruthy();
    // Gorunur durum metni canli bolgede (Android TalkBack okur); iOS'ta VoiceOver'a ayrica duyurulur.
    type Node = { props: Record<string, unknown>; parent: Node | null };
    let node = screen.getByText('IBAN kopyalandı') as unknown as Node | null;
    while (node && node.props.accessibilityLiveRegion === undefined) node = node.parent;
    expect(node?.props.accessibilityLiveRegion).toBe('polite');
    expect(announce).toHaveBeenCalledWith('IBAN kopyalandı');

    await fireEvent.press(screen.getByRole('button', { name: 'Ödeme referans kodu kopyala' }));
    expect(Clipboard.setStringAsync).toHaveBeenLastCalledWith('K7M2QA');
    expect(announce).toHaveBeenLastCalledWith('Ödeme referans kodu kopyalandı');
    announce.mockRestore();
  });

  it('pano kullanilamazsa elle kopyalama yolu yazilir ve okunur', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    jest.mocked(Clipboard.setStringAsync).mockRejectedValueOnce(new Error('denied'));
    await renderApp(<HomeScreen />, { routes: routes() });
    await fireEvent.press(await screen.findByRole('button', { name: 'IBAN kopyala' }));
    expect(await screen.findByText(COPY_FAILED_MESSAGE)).toBeTruthy();
    expect(announce).toHaveBeenCalledWith(COPY_FAILED_MESSAGE);
    expect(screen.queryByText('Kopyalandı')).toBeNull();
    // Elle kopyalama icin bosluksuz deger secilebilir yazilir.
    const raw = screen.getByTestId('copy-raw-value');
    expect(raw).toHaveTextContent('TR330006100519786457841326');
    expect(raw.props.selectable).toBe(true);
    announce.mockRestore();
  });

  it('iki odeme kodu: her biri etiketli', async () => {
    await renderApp(<HomeScreen />, {
      routes: routes({
        'GET /api/portal/my-payment-reference': paymentReference({
          references: [
            { liableParty: 'owner', label: 'Kat maliki', code: 'K7M2QA' },
            { liableParty: 'occupant', label: 'Sakin', code: 'B3C4DE' },
          ],
        }),
      }),
    });
    expect(await screen.findByRole('button', { name: 'Ödeme referans kodu (Kat maliki) kopyala' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ödeme referans kodu (Sakin) kopyala' })).toBeTruthy();
    expect(screen.getByText('Kat maliki ve sakin borçları ayrı izlenir: hangi borcu ödüyorsanız o kodu yazın.')).toBeTruthy();
  });
});

describe('Ana Sayfa: gider halka grafigi', () => {
  it('halka ve liste: ekran okuyucu ozeti, kalem adi + tutar + yuzde, renk kategoriye bagli dilimler', async () => {
    await renderApp(<HomeScreen />, { routes: routes() });
    expect(await screen.findByText('Aidatınız nereye gidiyor?')).toBeTruthy();
    const donut = await screen.findByTestId('expense-donut');
    expect(donut.props.accessibilityLabel).toBe(`${monthLabel(thisMonth)} giderleri toplam ₺10.000,00. En büyük kalem Isınma, %50. Her kalem aşağıdaki listede yazılı.`);
    expect(screen.getByLabelText('Isınma: ₺5.000,00, %50')).toBeTruthy();
    expect(screen.getByLabelText('Elektrik: ₺3.333,33, %33,3')).toBeTruthy();
    expect(screen.getByLabelText('Diğer: ₺1.666,67, %16,7')).toBeTruthy();
    // Adim 4b: toplam satiri yuzde toplamini da okur (en buyuk kalan yontemiyle tam %100,0).
    expect(screen.getByLabelText('Toplam: ₺10.000,00, %100,0')).toBeTruthy();
    expect(screen.getAllByTestId(/^donut-segment-/).map((s) => s.props.testID)).toEqual(['donut-segment-heating', 'donut-segment-electricity', 'donut-segment-other']);
    // Personel / kisi / firma adi yok.
    expect(screen.queryByText(/Personel|personel/)).toBeNull();
  });

  it('onceki / sonraki ay: secilen ay istenir; bu aydan ileri ve 12 aydan geri gidilmez', async () => {
    const { calls } = await renderApp(<HomeScreen />, { routes: routes() });
    await screen.findByTestId('expense-donut');
    const next = screen.getByRole('button', { name: 'Sonraki ay' });
    expect(next).toBeDisabled();
    const months = recentMonths(thisMonth, 12);
    await fireEvent.press(screen.getByRole('button', { name: 'Önceki ay' }));
    expect(await screen.findByText(monthLabel(months[1]!))).toBeTruthy();
    await waitFor(() => expect(calls.some((c) => c.path === '/api/portal/expense-breakdown' && c.query.month === months[1])).toBe(true));
    for (let i = 2; i < 12; i++) await fireEvent.press(screen.getByRole('button', { name: 'Önceki ay' }));
    expect(await screen.findByText(monthLabel(months[11]!))).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Önceki ay' })).toBeDisabled();
  });

  it('tutari olan ama payi %0,1 altinda kalem: "<%0,1" yazar ve dilimi cizilir', async () => {
    await renderApp(<HomeScreen />, {
      routes: routes({
        'GET /api/portal/expense-breakdown': ({ query }: { query: Record<string, string> }) => ({
          ...expenseBreakdown(query.month ?? ''),
          total: 1_000_050,
          items: [...expenseBreakdown(query.month ?? '').items, { category: 'water', label: 'Su', icon: 'droplets', amount: 50, shareBp: 0, percent: 0 }],
        }),
      }),
    });
    expect(await screen.findByLabelText('Su: ₺0,50, <%0,1')).toBeTruthy();
    expect(screen.getByTestId('donut-segment-water')).toBeTruthy();
  });

  it('cevrimdisi ay degisimi: eski grafik yeni ayin adiyla kalmaz, not yazar; baglanti gelince gelir', async () => {
    await renderApp(<HomeScreen />, { routes: routes() });
    await screen.findByTestId('expense-donut');
    const previous = recentMonths(thisMonth, 2)[1]!;
    try {
      await act(async () => onlineManager.setOnline(false));
      await fireEvent.press(screen.getByRole('button', { name: 'Önceki ay' }));
      expect(await screen.findByText(`İnternet bağlantısı yok. ${monthLabel(previous)} giderleri bağlantı gelince gösterilir.`)).toBeTruthy();
      expect(screen.queryByTestId('expense-donut')).toBeNull();
    } finally {
      await act(async () => onlineManager.setOnline(true));
    }
    expect(await screen.findByTestId('expense-donut')).toBeTruthy();
    expect(screen.getByTestId('expense-donut').props.accessibilityLabel).toContain(monthLabel(previous));
  });

  it('dairenin payi: ortada "Payınız", kalemler daire payi, ustte aidat, altta site toplami', async () => {
    await renderApp(<HomeScreen />, {
      routes: routes({
        'GET /api/portal/expense-breakdown': ({ query }: { query: Record<string, string> }) => ({
          month: query.month ?? '',
          currency: 'TRY',
          total: 2_400_000,
          empty: false,
          source: 'summary',
          items: [
            { category: 'electricity', label: 'Elektrik', icon: 'zap', amount: 1_500_000, unitAmount: 5_000, shareBp: 6250, percent: 62.5 },
            { category: 'heating', label: 'Isınma', icon: 'flame', amount: 600_000, unitAmount: 2_000, shareBp: 2500, percent: 25 },
            { category: 'other', label: 'Diğer', icon: 'ellipsis', amount: 300_000, unitAmount: 1_000, shareBp: 1250, percent: 12.5 },
          ],
          unit: { unitId: 'u1', unitCount: 300, total: 8_000, dues: 100_000 },
        }),
      }),
    });
    const donut = await screen.findByTestId('expense-donut');
    expect(donut.props.accessibilityLabel).toBe(`${monthLabel(thisMonth)} giderlerinden dairenize düşen pay ₺80,00. En büyük kalem Elektrik, %62,5. Her kalem aşağıdaki listede yazılı.`);
    expect(screen.getByText('Payınız')).toBeTruthy();
    expect(screen.getByLabelText('Elektrik: ₺50,00, %62,5')).toBeTruthy();
    expect(screen.getByLabelText('Payınıza düşen: ₺80,00, %100,0')).toBeTruthy();
    expect(screen.getByText(`${monthLabel(thisMonth)} aidatınız`)).toBeTruthy();
    expect(screen.getByTestId('expense-unit-dues')).toHaveTextContent(/₺1\.000,00/);
    expect(screen.getByTestId('expense-site-total')).toHaveTextContent(`Sitenin ${monthLabel(thisMonth)} toplam gideri ₺24.000,00; 300 daireye bölündü.`);
  });

  it('gider girilmemis ay: sade bos durum', async () => {
    await renderApp(<HomeScreen />, { routes: routes({ 'GET /api/portal/expense-breakdown': ({ query }: { query: Record<string, string> }) => expenseBreakdown(query.month ?? '', true) }) });
    expect(await screen.findByText(`${monthLabel(thisMonth)} için henüz gider girilmedi.`)).toBeTruthy();
    expect(screen.queryByTestId('expense-donut')).toBeNull();
  });

  it('yuklenemezse sade mesaj; "Tekrar dene" ile gelir', async () => {
    let fail = true;
    await renderApp(<HomeScreen />, {
      routes: routes({ 'GET /api/portal/expense-breakdown': ({ query }: { query: Record<string, string> }) => (fail ? { status: 500, body: { error: 'internal' } } : expenseBreakdown(query.month ?? '')) }),
    });
    expect(await screen.findByText('Gider bilgisi şu an gösterilemiyor.')).toBeTruthy();
    fail = false;
    const retry = screen.getAllByRole('button', { name: 'Tekrar dene' });
    await fireEvent.press(retry[retry.length - 1]!);
    expect(await screen.findByTestId('expense-donut')).toBeTruthy();
  });
});

describe('Ana Sayfa: son odemeler', () => {
  it('iptal edilmemis son 3 odeme: tarih, odeme yolu, tutar', async () => {
    await renderApp(<HomeScreen />, { routes: routes() });
    expect(await screen.findByLabelText('6 Eki 2026, Havale / EFT, ₺1.500,00')).toBeTruthy();
    expect(screen.getByLabelText('4 Eyl 2026, Elden, ₺1.500,00')).toBeTruthy();
    expect(screen.getByLabelText('7 Ağu 2026, Havale / EFT, ₺1.200,00')).toBeTruthy();
    expect(screen.queryByText('₺990,00')).toBeNull();
    expect(screen.queryByLabelText(/7 Tem 2026/)).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Tüm ödemeler ve borç ayrıntısı' }));
    expect(mockRouter.navigate).toHaveBeenCalledWith('/resident/dues');
  });

  it('henuz odeme yoksa sade bos durum', async () => {
    await renderApp(<HomeScreen />, { routes: routes({ 'GET /api/portal/my-receipts': { unitId: 'u-3', items: [] } }) });
    expect(await screen.findByText('Henüz kayıtlı ödemeniz yok.')).toBeTruthy();
  });
});

describe('Ana Sayfa: site ozellikleri', () => {
  it('resident.expenseChart kapali: grafik yok ve istek atilmaz; payments.online kapali: tutar istenmez, havale notu', async () => {
    const { calls } = await renderApp(<HomeScreen />, {
      siteFeatures: true,
      routes: routes({ 'GET /api/site-features': siteFeatures(['resident.expenseChart', 'payments.online']) }),
    });
    expect(await screen.findByText("Ödemenizi IBAN'a havale / EFT ile veya yöneticinize elden yapabilirsiniz.")).toBeTruthy();
    expect(await screen.findByText('Havale / EFT ile Öde')).toBeTruthy();
    expect(screen.queryByText('Aidatınız nereye gidiyor?')).toBeNull();
    expect(calls.some((c) => c.path === '/api/portal/expense-breakdown')).toBe(false);
    expect(calls.some((c) => c.path === '/api/portal/payments/quote')).toBe(false);
  });

  it('ozellikler acik: grafik ve "Online öde"', async () => {
    await renderApp(<HomeScreen />, { siteFeatures: true, routes: routes({ 'GET /api/site-features': siteFeatures() }) });
    expect(await screen.findByTestId('expense-donut')).toBeTruthy();
    expect(await screen.findByRole('link', { name: 'Online öde' })).toBeTruthy();
  });
});
