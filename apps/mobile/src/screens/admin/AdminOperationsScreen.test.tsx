import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { type Routes, renderApp } from '@/test/renderApp';
import { StaffTicketScreen } from '@/screens/staff/StaffTicketScreen';
import { AdminOperationsScreen } from './AdminOperationsScreen';

/* Yonetim İşlemler: talep panosu ve ayrinti (gorevli atama, durum gecisi, yorum), denetcide salt okunur. */

const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, replace: mockReplace }) }));

const MANAGER = 'apartment_manager@dev.local';
const OBSERVER = 'observer@dev.local';

const ticket = (id: string, over: Record<string, unknown> = {}) => ({
  ticketId: id,
  number: `T-${id}`,
  title: `Talep ${id}`,
  description: 'Asansör katlar arasında duruyor.',
  category: 'elevator',
  priority: 'normal',
  location: { kind: 'common', area: 'B Blok asansörü' },
  status: 'open',
  source: 'portal',
  createdAt: '2026-12-08T06:00:00.000Z',
  dueAt: '2099-12-10T06:00:00.000Z',
  actions: ['start', 'cancel'],
  canAssign: true,
  canEstimate: true,
  version: 1,
  ...over,
});

const board = (over: Record<string, unknown> = {}) => ({
  columns: [
    { status: 'open', count: 2, items: [ticket('1', { title: 'Otopark lambası yanmıyor', priority: 'low' }), ticket('2', { title: 'Asansör arızası', priority: 'urgent', overdue: true })] },
    { status: 'assigned', count: 1, items: [ticket('3', { title: 'Kombi basıncı', status: 'assigned', assigneeId: 'st-1' })] },
    { status: 'in_progress', count: 0, items: [] },
    { status: 'on_hold', count: 0, items: [] },
    { status: 'resolved', count: 0, items: [] },
  ],
  overdueCount: 1,
  urgentOpenCount: 1,
  closedLast30Days: 7,
  ...over,
});

const EVENTS = [{ eventId: 'e0', kind: 'created', visibility: 'public', at: '2026-12-08T06:00:00.000Z', byRole: 'resident' }];
const ASSIGNEES = { items: [{ userId: 'st-1', name: 'Demo Görevli' }, { userId: 'st-2', name: 'Hasan Usta' }] };

beforeEach(() => {
  mockPush.mockClear();
  mockReplace.mockClear();
});

describe('AdminOperationsScreen - talepler', () => {
  it('acik sutun varsayilan; suresi gecen once; durum filtresi ve ayrintiya gecis', async () => {
    await renderApp(<AdminOperationsScreen />, { email: MANAGER, withUnit: false, routes: { 'GET /api/tickets/board': board() } });
    const rows = await screen.findAllByRole('button', { name: /^(Otopark lambası yanmıyor|Asansör arızası)/ });
    expect(rows.map((r) => r.props.accessibilityLabel.split(',')[0])).toEqual(['Asansör arızası', 'Otopark lambası yanmıyor']);
    expect(screen.getByText('Süresi geçen: 1 · Açık acil: 1')).toBeTruthy();

    await fireEvent.press(screen.getByRole('radio', { name: 'Atandı, 1' }));
    expect(await screen.findByText('Kombi basıncı')).toBeTruthy();
    expect(screen.queryByText('Asansör arızası')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: /^Kombi basıncı/ }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/admin/ticket/[id]', params: { id: '3' } });
  });

  it('pano okunamazsa hata ve tekrar dene', async () => {
    await renderApp(<AdminOperationsScreen />, { email: MANAGER, withUnit: false, routes: { 'GET /api/tickets/board': { status: 500, body: { error: 'internal', message: 'Sunucu hatası' } } } });
    expect(await screen.findByText('Talepler okunamadı: Sunucu hatası')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tekrar dene' })).toBeTruthy();
  });
});

describe('talep ayrintisi (yonetim)', () => {
  const detailRoutes = (t: ReturnType<typeof ticket>, over: Routes = {}): Routes => ({
    [`GET /api/tickets/${t.ticketId}`]: { ticket: t, events: EVENTS },
    'GET /api/tickets/assignees': ASSIGNEES,
    ...over,
  });

  it('yonetici: gorevli atar (surumle); gorevlinin "Üstlen" dugmesi yok', async () => {
    const t = ticket('9');
    const { calls } = await renderApp(<StaffTicketScreen id="9" viewer="manager" />, {
      email: MANAGER,
      withUnit: false,
      routes: detailRoutes(t, { 'POST /api/tickets/9/assign': { ticket: { ...t, assigneeId: 'st-2', status: 'assigned', version: 2 } } }),
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Görevli ata' }));
    expect(screen.queryByRole('button', { name: 'Üstlen' })).toBeNull();
    await fireEvent.press(await screen.findByRole('button', { name: 'Hasan Usta' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: '/api/tickets/9/assign', body: { version: 1, assigneeId: 'st-2' } }));
  });

  it('yonetici: atamayi kaldirir; surum cakismasinda mesaj', async () => {
    const t = ticket('9', { status: 'assigned', assigneeId: 'st-1' });
    await renderApp(<StaffTicketScreen id="9" viewer="manager" />, {
      email: MANAGER,
      withUnit: false,
      routes: detailRoutes(t, { 'POST /api/tickets/9/assign': { status: 409, body: { error: 'conflict', message: 'Talep bu arada değişti; ekranı yenileyin.' } } }),
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Görevliyi değiştir' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Atamayı kaldır' }));
    expect(await screen.findByText('Talep bu arada değişti; ekranı yenileyin.')).toBeTruthy();
  });

  it('yonetici: iptal gerekce ister (yonetici kurali), sonra durum gecisi gonderilir', async () => {
    const t = ticket('9');
    const { calls } = await renderApp(<StaffTicketScreen id="9" viewer="manager" />, {
      email: MANAGER,
      withUnit: false,
      routes: detailRoutes(t, { 'POST /api/tickets/9/status': { ticket: { ...t, status: 'cancelled', actions: [], version: 2 } } }),
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'İptal et' }));
    await fireEvent.press(screen.getAllByRole('button', { name: 'İptal et' }).at(-1)!);
    expect(await screen.findByText('Bu işlem için açıklama gerekli (en az 3 karakter).')).toBeTruthy();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await fireEvent.changeText(screen.getByLabelText('Açıklama'), 'Mükerrer talep');
    await fireEvent.press(screen.getAllByRole('button', { name: 'İptal et' }).at(-1)!);
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: '/api/tickets/9/status', body: { version: 1, action: 'cancel', note: 'Mükerrer talep' } }));
  });

  it('yonetici: ic not / sakine yorum gonderir', async () => {
    const t = ticket('9');
    const { calls } = await renderApp(<StaffTicketScreen id="9" viewer="manager" />, {
      email: MANAGER,
      withUnit: false,
      routes: detailRoutes(t, { 'POST /api/tickets/9/comments': { status: 201, body: { event: { eventId: 'e1', kind: 'comment', visibility: 'public', at: '2026-12-09T08:00:00Z', body: 'Yarın bakılacak' } } } }),
    });
    await fireEvent.press(await screen.findByRole('radio', { name: 'Sakine yorum' }));
    await fireEvent.changeText(screen.getByLabelText('Yorum metni'), 'Yarın bakılacak');
    await fireEvent.press(screen.getByRole('button', { name: 'Gönder' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: '/api/tickets/9/comments', body: { body: 'Yarın bakılacak', visibility: 'public' } }));
  });

  it('denetci: atama, durum islemi, tahmin ve yorum yok; bilgiler ve zaman cizelgesi okunur', async () => {
    // API denetciye eylem dondurmese de (actions: []) istemci yazma bilesenlerini hic cizmez.
    const t = ticket('9', { status: 'assigned', assigneeId: 'st-1', actions: ['start'], canAssign: true, canEstimate: true });
    const { calls } = await renderApp(<StaffTicketScreen id="9" viewer="observer" />, { email: OBSERVER, withUnit: false, routes: detailRoutes(t) });
    expect(await screen.findByText('Talep 9')).toBeTruthy();
    expect(screen.getByText('Zaman çizelgesi')).toBeTruthy();
    expect(await screen.findByLabelText('Görevli: Demo Görevli')).toBeTruthy();
    for (const name of ['Görevliyi değiştir', 'Görevli ata', 'Üstlen', 'İşe başla', 'Gönder']) expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.queryByText('Durum işlemleri')).toBeNull();
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });
});
