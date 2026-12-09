import { formatDate } from '@bm/shared/dates';
import { formatTRY } from '@bm/shared/money';
import * as Clipboard from 'expo-clipboard';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { type Routes, renderApp } from '@/test/renderApp';
import { AdminResidentsScreen } from './AdminResidentsScreen';
import { UnitResidentsScreen } from './UnitResidentsScreen';

/* Yonetim Sakinler: daire borc listesi, blok / borc filtresi, arama, daire ayrintisi ve iletisim (salt okunur). */

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn() }) }));
jest.mock('@/lib/openExternal', () => ({ ...jest.requireActual('@/lib/openExternal'), openInAppBrowser: jest.fn(async () => 'opened') }));

const MANAGER = 'apartment_manager@dev.local';
const OBSERVER = 'observer@dev.local';
const COMPANY = 'management_company@dev.local';

const party = (balance: number, overdue: number) => ({ charged: balance, paid: 0, balance, overdue });
const DUES = {
  asOf: '2026-12-09',
  items: [
    { unitId: 'u7', unitNumber: '7', blockId: 'blk-a', owner: party(0, 0), occupant: party(300_000, 150_000), balance: 300_000, overdue: 150_000, lateFee: 4_500, daysOverdue: 38, status: 'overdue', lastPaymentDate: '2026-10-05' },
    { unitId: 'u1', unitNumber: '1', blockId: 'blk-a', owner: party(0, 0), occupant: party(0, 0), balance: 0, overdue: 0, daysOverdue: 0, status: 'paid' },
    { unitId: 'u2', unitNumber: '2', blockId: 'blk-b', owner: party(50_000, 0), occupant: party(0, 0), balance: 50_000, overdue: 0, daysOverdue: 0, status: 'pending' },
  ],
};
const BLOCKS = { items: [{ blockId: 'blk-a', name: 'A Blok', status: 'active' }, { blockId: 'blk-b', name: 'B Blok', status: 'active' }] };
const PEOPLE = { items: [{ userId: 'ayse', fullName: 'Ayşe Yılmaz', phone: '+905551112233', email: 'ayse@example.com' }, { userId: 'mehmet', fullName: 'Mehmet Kaya' }, { userId: 'sule', fullName: 'Şule Demir' }] };
const m = (userId: string, unitId: string, relation: 'owner' | 'tenant', residesInUnit = true) => ({ userId, unitId, relation, residesInUnit, status: 'active', isCurrent: true });
const MEMBERSHIPS = { items: [m('mehmet', 'u7', 'owner', false), m('ayse', 'u7', 'tenant'), m('sule', 'u2', 'owner')] };

const routes = (over: Routes = {}): Routes => ({
  'GET /api/finance/dues-status': DUES,
  'GET /api/sites/apt-dev-1/blocks': BLOCKS,
  'GET /api/residents': PEOPLE,
  'GET /api/memberships': MEMBERSHIPS,
  ...over,
});

const visibleUnits = () => screen.queryAllByRole('button', { name: /^[AB] Blok · Daire \d+,/ }).map((b) => (b.props.accessibilityLabel as string).split(',')[0]);

beforeEach(() => mockPush.mockClear());

describe('AdminResidentsScreen', () => {
  it('daireler kisi adlari ve borc ozetiyle; ozet satiri ve ayrintiya gecis', async () => {
    const { calls } = await renderApp(<AdminResidentsScreen />, { email: MANAGER, withUnit: false, routes: routes() });
    expect(await screen.findByLabelText(new RegExp(`^A Blok · Daire 7, Mehmet Kaya, Ayşe Yılmaz · Gecikmiş ${formatTRY(150_000)} · 38 gün`))).toBeTruthy();
    expect(visibleUnits()).toEqual(['A Blok · Daire 1', 'A Blok · Daire 7', 'B Blok · Daire 2']);
    expect(screen.getByText(new RegExp(`^3 daire · 1 dairede gecikme · toplam gecikmiş ${formatTRY(150_000)}`))).toBeTruthy();
    expect(screen.getByLabelText(/^A Blok · Daire 1, Kayıtlı kişi yok · Borcu yok/)).toBeTruthy();
    expect(calls.find((c) => c.path === '/api/memberships')?.query).toEqual({ current: 'true' });

    await fireEvent.press(screen.getByRole('button', { name: /^A Blok · Daire 7,/ }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/admin/unit/[id]', params: { id: 'u7' } });
  });

  it('blok ve borc filtresi (sayilarla), arama: daire no tam, kisi adi Turkce harf duyarsiz', async () => {
    await renderApp(<AdminResidentsScreen />, { email: MANAGER, withUnit: false, routes: routes() });
    await screen.findByLabelText(/^A Blok · Daire 7,/);

    await fireEvent.press(screen.getByRole('radio', { name: 'Gecikmede, 1' }));
    expect(visibleUnits()).toEqual(['A Blok · Daire 7']);
    await fireEvent.press(screen.getByRole('radio', { name: 'Borcu yok, 1' }));
    expect(visibleUnits()).toEqual(['A Blok · Daire 1']);
    await fireEvent.press(screen.getByRole('radio', { name: 'Tümü, 3' }));

    await fireEvent.press(screen.getByRole('radio', { name: 'B Blok' }));
    expect(visibleUnits()).toEqual(['B Blok · Daire 2']);
    expect(screen.getByRole('radio', { name: 'Tümü, 1' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', { name: 'Tüm bloklar' }));

    await fireEvent.changeText(screen.getByLabelText('Ara'), '7');
    expect(visibleUnits()).toEqual(['A Blok · Daire 7']);
    await fireEvent.changeText(screen.getByLabelText('Ara'), 'SULE');
    expect(visibleUnits()).toEqual(['B Blok · Daire 2']);
    await fireEvent.changeText(screen.getByLabelText('Ara'), 'yok böyle biri');
    expect(screen.getByText('Eşleşen daire yok')).toBeTruthy();
  });

  it('kisi rehberi okunamazsa borclar yine listelenir, uyari gosterilir', async () => {
    await renderApp(<AdminResidentsScreen />, { email: MANAGER, withUnit: false, routes: routes({ 'GET /api/residents': { status: 500, body: { error: 'internal', message: 'Sunucu hatası' } } }) });
    expect(await screen.findByText('Kişi bilgileri okunamadı; yalnızca borçlar gösteriliyor (Sunucu hatası).')).toBeTruthy();
    expect(screen.getByLabelText(/^A Blok · Daire 7, İsimsiz kişi, İsimsiz kişi · Gecikmiş/)).toBeTruthy();
  });

  it('borc listesi okunamazsa hata ve tekrar dene', async () => {
    await renderApp(<AdminResidentsScreen />, { email: MANAGER, withUnit: false, routes: routes({ 'GET /api/finance/dues-status': { status: 500, body: { error: 'internal', message: 'Sunucu hatası' } } }) });
    expect(await screen.findByText('Daire borçları okunamadı: Sunucu hatası')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tekrar dene' })).toBeTruthy();
  });

  it.each([
    ['denetci', OBSERVER],
    ['yonetim firmasi', COMPANY],
  ])('%s: ayni liste (salt okunur, yazma istegi yok)', async (_name, email) => {
    const { calls } = await renderApp(<AdminResidentsScreen />, { email, withUnit: false, routes: routes() });
    expect(await screen.findByLabelText(/^A Blok · Daire 7,/)).toBeTruthy();
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });
});

describe('UnitResidentsScreen', () => {
  it('borc ozeti ve kisiler; telefonla ara, kopyala, e-posta yaz', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await renderApp(<UnitResidentsScreen unitId="u7" />, { email: MANAGER, withUnit: false, routes: routes() });
    expect(await screen.findByText('A Blok · Daire 7')).toBeTruthy();
    expect(screen.getByLabelText(`Gecikmiş: ${formatTRY(150_000)}`)).toBeTruthy();
    expect(screen.getByLabelText('Gecikme: 38 gün')).toBeTruthy();
    expect(screen.getByLabelText(`Gecikme tazminatı: ${formatTRY(4_500)}`)).toBeTruthy();
    expect(screen.getByLabelText(`Oturan carisi: ${formatTRY(300_000)}`)).toBeTruthy();
    expect(screen.getByText(`Son ödeme: ${formatDate('2026-10-05')}`)).toBeTruthy();
    expect(await screen.findByText('Mehmet Kaya')).toBeTruthy();
    expect(screen.getByText('Dairede oturmuyor')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Ayşe Yılmaz ara' }));
    expect(openURL).toHaveBeenCalledWith('tel:+905551112233');
    await fireEvent.press(screen.getByRole('button', { name: 'Ayşe Yılmaz e-posta yaz' }));
    expect(openURL).toHaveBeenLastCalledWith('mailto:ayse@example.com');
    await fireEvent.press(screen.getByRole('button', { name: 'Ayşe Yılmaz telefonu kopyala' }));
    await waitFor(() => expect(Clipboard.setStringAsync).toHaveBeenCalledWith('+905551112233'));
    openURL.mockRestore();
  });

  it('denetci: maskeli telefon gosterilir, ara / kopyala sunulmaz', async () => {
    await renderApp(<UnitResidentsScreen unitId="u7" />, {
      email: OBSERVER,
      withUnit: false,
      routes: routes({ 'GET /api/residents': { items: [{ userId: 'ayse', fullName: 'Ayşe Yılmaz', phone: '+90555***2233' }, { userId: 'mehmet', fullName: 'Mehmet Kaya' }] } }),
    });
    expect(await screen.findByText('Telefon: +90555***2233')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ayşe Yılmaz ara' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ayşe Yılmaz telefonu kopyala' })).toBeNull();
  });

  it('kayitli kisi yoksa ve daire bulunamazsa bilgi', async () => {
    await renderApp(<UnitResidentsScreen unitId="u1" />, { email: MANAGER, withUnit: false, routes: routes() });
    expect(await screen.findByText('Bu daireye kayıtlı malik veya kiracı yok.')).toBeTruthy();
  });

  it('bilinmeyen daire', async () => {
    await renderApp(<UnitResidentsScreen unitId="yok" />, { email: MANAGER, withUnit: false, routes: routes() });
    expect(await screen.findByText('Daire bulunamadı.')).toBeTruthy();
  });
});
