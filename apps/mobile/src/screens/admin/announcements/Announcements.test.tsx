import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { type Routes, renderApp } from '@/test/renderApp';
import { AdminOperationsScreen } from '../AdminOperationsScreen';
import { AnnouncementDetailScreen } from './AnnouncementDetailScreen';
import { AnnouncementFormScreen } from './AnnouncementFormScreen';

/* Yonetim duyurulari: liste, yeni duyuru (taslak / yayinla), duzenleme, yayinlama, arsivleme, WhatsApp ozeti, denetci. */

const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, replace: mockReplace }) }));

const MANAGER = 'apartment_manager@dev.local';
const OBSERVER = 'observer@dev.local';
const BLOCKS = { items: [{ blockId: 'blk-a', name: 'A Blok', status: 'active' }, { blockId: 'blk-b', name: 'B Blok', status: 'active' }] };

const ann = (id: string, over: Record<string, unknown> = {}) => ({
  announcementId: id,
  title: `Duyuru ${id}`,
  body: 'Yarın 10.00-12.00 arası su kesintisi.',
  status: 'published',
  publishAt: '2026-12-01T08:00:00.000Z',
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-01T08:00:00.000Z',
  version: 2,
  ...over,
});

const base = (over: Routes = {}): Routes => ({ 'GET /api/sites/apt-dev-1/blocks': BLOCKS, ...over });

beforeEach(() => {
  mockPush.mockClear();
  mockReplace.mockClear();
});

describe('duyuru listesi', () => {
  const list = { items: [ann('pub', { title: 'Su kesintisi', whatsapp: true }), ann('drf', { title: 'Bahçe düzenlemesi', status: 'draft', blockIds: ['blk-a'] }), ann('old', { title: 'Eski duyuru', status: 'archived' })] };

  it('yonetici: yayinda / taslak / gecmis sayilari, yeni duyuru ve ayrintiya gecis', async () => {
    await renderApp(<AdminOperationsScreen initialTab="announcements" />, { email: MANAGER, withUnit: false, routes: base({ 'GET /api/announcements': list }) });
    expect(await screen.findByText('Su kesintisi')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Yayında, 1' })).toBeTruthy();
    expect(screen.queryByText('Bahçe düzenlemesi')).toBeNull();

    await fireEvent.press(screen.getByRole('radio', { name: 'Taslak, 1' }));
    expect(await screen.findByLabelText(/^Bahçe düzenlemesi, Taslak · A Blok/)).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Yeni duyuru' }));
    expect(mockPush).toHaveBeenCalledWith('/admin/announcement/new');
    await fireEvent.press(screen.getByRole('button', { name: /^Bahçe düzenlemesi/ }));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/admin/announcement/[id]', params: { id: 'drf' } });
  });

  it('denetci: liste okunur, "Yeni duyuru" yok', async () => {
    await renderApp(<AdminOperationsScreen initialTab="announcements" />, { email: OBSERVER, withUnit: false, routes: base({ 'GET /api/announcements': list }) });
    expect(await screen.findByText('Su kesintisi')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Yeni duyuru' })).toBeNull();
  });
});

describe('yeni duyuru formu', () => {
  it('zorunlu alanlar: istek gonderilmez', async () => {
    const { calls } = await renderApp(<AnnouncementFormScreen />, { email: MANAGER, withUnit: false, routes: base() });
    await fireEvent.press(await screen.findByRole('button', { name: 'Yayınla' }));
    expect(await screen.findByText('Başlık gerekli.')).toBeTruthy();
    expect(screen.getByText('Duyuru metni gerekli.')).toBeTruthy();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('secili bloklara WhatsApp ile yayinlar: taslak + onay, sonra ayrintiya', async () => {
    const created = ann('n1', { status: 'draft', version: 1 });
    const { calls } = await renderApp(<AnnouncementFormScreen />, {
      email: MANAGER,
      withUnit: false,
      routes: base({ 'POST /api/announcements': { status: 201, body: created }, 'POST /api/announcements/n1/approve': { ...created, status: 'published', version: 2 } }),
    });
    await fireEvent.changeText(await screen.findByLabelText('Başlık'), 'Su kesintisi');
    await fireEvent.changeText(screen.getByLabelText('Duyuru metni'), 'Yarın su kesilecek.');
    await fireEvent.press(screen.getByRole('radio', { name: 'Seçili bloklar' }));
    await fireEvent(await screen.findByLabelText('B Blok'), 'valueChange', true);
    await fireEvent(screen.getByLabelText('WhatsApp ile de gönder'), 'valueChange', true);
    await fireEvent.press(screen.getByRole('button', { name: 'Yayınla' }));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/admin/announcement/[id]', params: { id: 'n1' } }));
    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts.map((c) => c.path)).toEqual(['/api/announcements', '/api/announcements/n1/approve']);
    expect(posts[0]?.body).toEqual({ title: 'Su kesintisi', body: 'Yarın su kesilecek.', blockIds: ['blk-b'], whatsapp: true });
    expect(posts[1]?.body).toEqual({ version: 1 });
  });

  it('onay basarisizsa taslak korunur; tekrar "Yayınla" yalnizca onayi tekrarlar (cift duyuru yok)', async () => {
    const created = ann('n2', { status: 'draft', version: 1 });
    let approveFails = true;
    const { calls } = await renderApp(<AnnouncementFormScreen />, {
      email: MANAGER,
      withUnit: false,
      routes: base({
        'POST /api/announcements': { status: 201, body: created },
        'POST /api/announcements/n2/approve': () => (approveFails ? { status: 500, body: { error: 'internal', message: 'Sunucu hatası' } } : { ...created, status: 'published', version: 2 }),
      }),
    });
    await fireEvent.changeText(await screen.findByLabelText('Başlık'), 'Asansör bakımı');
    await fireEvent.changeText(screen.getByLabelText('Duyuru metni'), 'Cuma günü bakım yapılacak.');
    await fireEvent.press(screen.getByRole('button', { name: 'Yayınla' }));
    expect(await screen.findByText('Duyuru taslak olarak kaydedildi ancak yayınlanamadı: Sunucu hatası')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Taslak kaydet' })).toBeNull();

    approveFails = false;
    await fireEvent.press(screen.getByRole('button', { name: 'Yayınla' }));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/admin/announcement/[id]', params: { id: 'n2' } }));
    expect(calls.filter((c) => c.method === 'POST' && c.path === '/api/announcements')).toHaveLength(1);
    expect(calls.filter((c) => c.path === '/api/announcements/n2/approve')).toHaveLength(2);
  });

  it('taslak duzenleme: surum ve yayin zamani korunarak PATCH; tum siteye donus null', async () => {
    const draft = ann('d1', { status: 'draft', version: 3, blockIds: ['blk-a'], publishAt: '2026-12-09T08:00:00.000Z' });
    const { calls } = await renderApp(<AnnouncementFormScreen id="d1" />, {
      email: MANAGER,
      withUnit: false,
      routes: base({ 'GET /api/announcements/d1': draft, 'PATCH /api/announcements/d1': { ...draft, version: 4, blockIds: undefined } }),
    });
    await fireEvent.press(await screen.findByRole('radio', { name: 'Tüm site' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
        version: 3,
        title: 'Duyuru d1',
        body: 'Yarın 10.00-12.00 arası su kesintisi.',
        blockIds: null,
        publishAt: '2026-12-09T08:00:00.000Z',
        expiresAt: null,
        whatsapp: false,
        urgent: false,
      }),
    );
    expect(calls.some((c) => c.path.endsWith('/approve'))).toBe(false);
  });

  it('denetci formu acamaz', async () => {
    await renderApp(<AnnouncementFormScreen />, { email: OBSERVER, withUnit: false, routes: base() });
    expect(await screen.findByText('Duyuru oluşturma ve düzenleme yalnızca yönetim yetkisiyle yapılabilir.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Yayınla' })).toBeNull();
  });
});

describe('duyuru ayrintisi', () => {
  it('taslak: yayinla (surumle) ve duzenle', async () => {
    const draft = ann('d1', { status: 'draft', version: 3 });
    const { calls } = await renderApp(<AnnouncementDetailScreen id="d1" />, {
      email: MANAGER,
      withUnit: false,
      routes: base({ 'GET /api/announcements/d1': draft, 'POST /api/announcements/d1/approve': { ...draft, status: 'published', version: 4 } }),
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Düzenle' }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/admin/announcement/[id]/edit', params: { id: 'd1' } });
    await fireEvent.press(screen.getByRole('button', { name: 'Yayınla' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: '/api/announcements/d1/approve', body: { version: 3 } }));
    expect(await screen.findByText('Duyuru yayınlandı.')).toBeTruthy();
  });

  it('yayinda: arsivleme onay ister; WhatsApp teslim ozeti rozetleri', async () => {
    const pub = ann('p1', { whatsapp: true, blockIds: ['blk-a', 'blk-b'] });
    const { calls } = await renderApp(<AnnouncementDetailScreen id="p1" />, {
      email: MANAGER,
      withUnit: false,
      routes: base({
        'GET /api/announcements/p1': pub,
        'GET /api/announcements/p1/whatsapp': { announcementId: 'p1', requested: true, summary: { total: 10, sent: 1, delivered: 5, read: 2, failed: 1, skipped: 1, skippedReasons: {} } },
        'POST /api/announcements/p1/archive': { ...pub, status: 'archived', version: 3 },
      }),
    });
    expect(await screen.findByText('İletildi: 7')).toBeTruthy();
    expect(screen.getByText('Gönderilemedi: 1')).toBeTruthy();
    expect(await screen.findByLabelText('Hedef: A Blok, B Blok')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Arşivle' }));
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await fireEvent.press(screen.getByRole('button', { name: 'Evet, arşivle' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: '/api/announcements/p1/archive', body: { version: 2 } }));
  });

  it('denetci: icerik ve WhatsApp ozeti okunur, islem dugmesi yok', async () => {
    const draft = ann('d1', { status: 'draft' });
    await renderApp(<AnnouncementDetailScreen id="d1" />, { email: OBSERVER, withUnit: false, routes: base({ 'GET /api/announcements/d1': draft }) });
    expect(await screen.findByText('Duyuru d1')).toBeTruthy();
    for (const name of ['Yayınla', 'Düzenle', 'Arşivle']) expect(screen.queryByRole('button', { name })).toBeNull();
  });
});
