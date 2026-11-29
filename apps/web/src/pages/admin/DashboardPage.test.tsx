// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatTRY } from '@/lib/money';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** React Query sonuc taklitleri: basarili, yukleniyor, hata ve kapali (etkin olmayan) sorgu. */
const ok = <T,>(data: T) => ({ isPending: false, isLoading: false, isSuccess: true, isError: false, isPlaceholderData: false, data, error: null, refetch: vi.fn() });
const loading = () => ({ isPending: true, isLoading: true, isSuccess: false, isError: false, isPlaceholderData: false, data: undefined, error: null, refetch: vi.fn() });
const failed = (message: string) => ({ isPending: false, isLoading: false, isSuccess: false, isError: true, isPlaceholderData: false, data: undefined, error: new Error(message), refetch: vi.fn() });
const idle = () => ({ isPending: true, isLoading: false, isSuccess: false, isError: false, isPlaceholderData: false, data: undefined, error: null, refetch: vi.fn() });

type Q = ReturnType<typeof ok> | ReturnType<typeof loading> | ReturnType<typeof failed> | ReturnType<typeof idle>;

let role = 'apartment_manager';
let features: Record<string, boolean> = {};
let finance: Q;
let board: Q;
let breakdown: Q;
let recent: Q;
let maintenance: Q;
let plans: Q;
const moduleCalls: Record<string, boolean[]> = {};
const sources: Record<string, unknown> = {};

const has = (list: string[]) => list.includes(role);
const track = (name: string, active: boolean, data: unknown) => {
  (moduleCalls[name] ??= []).push(active);
  return active ? ok(data) : idle();
};

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { role, apartmentId: 'apt-1', sub: 'u-1' } }) }));
vi.mock('@/context/SiteFeaturesContext', () => ({
  useFeature: (k: string) => features[k] ?? false,
  useSiteFeatures: () => ({ status: 'ready', isEnabled: (k: string) => features[k] ?? false }),
}));
vi.mock('@/hooks/useFinance', () => ({
  useFinancePermissions: () => ({ canRead: has(['apartment_manager', 'management_company', 'observer']), canWrite: has(['apartment_manager', 'management_company']) }),
}));
const financeRole = () => has(['apartment_manager', 'management_company', 'observer']);
vi.mock('@/hooks/useFinancePeriods', () => ({ useFinanceDashboard: () => (financeRole() ? finance : idle()), useDashboardBreakdown: () => (financeRole() ? breakdown : idle()) }));
vi.mock('@/hooks/useTickets', () => ({
  useTicketPermissions: () => ({ canSeeBoard: has(['apartment_manager', 'management_company', 'observer', 'building_staff']), canCreate: has(['apartment_manager', 'management_company', 'building_staff', 'security_guard']) }),
  useTicketBoard: (enabled: boolean) => (enabled ? board : idle()),
}));
vi.mock('@/hooks/useMaintenance', () => ({ useMaintenanceTasks: (_q: unknown, enabled: boolean) => (enabled ? maintenance : idle()) }));
vi.mock('@/hooks/useRestructure', () => ({ usePlanRequests: () => (has(['apartment_manager', 'management_company']) ? plans : idle()) }));
vi.mock('@/hooks/useReservations', () => ({ usePendingBookings: (active: boolean) => track('reservations', active, sources.reservations) }));
vi.mock('@/hooks/useTenders', () => ({ useTenders: (active: boolean) => track('tenders', active, sources.tenders) }));
vi.mock('@/hooks/useEquipment', () => ({ useEquipmentExpiring: (active: boolean) => track('equipment', active, sources.equipment) }));
vi.mock('@/hooks/useAssemblies', () => ({
  useAssemblies: (active: boolean) => track('assemblies', active, sources.assemblies),
  useConsents: (active: boolean) => track('consents', active, sources.consents),
}));
vi.mock('@/hooks/useSecurity', () => ({ useRecentActivity: () => ({ enabled: has(['apartment_manager', 'management_company', 'observer']), query: recent }) }));
vi.mock('@/hooks/useAnnouncements', () => ({ useAnnouncementPermissions: () => ({ canWrite: has(['apartment_manager', 'management_company']) }) }));
vi.mock('@/hooks/useUnits', () => ({ useBlocks: () => ok([]) }));
vi.mock('./finance/PaymentDialog', () => ({ PaymentDialog: () => <div role="dialog">Tahsilat penceresi</div> }));
vi.mock('./finance/ChargeDuesDialog', () => ({ ChargeDuesDialog: () => <div role="dialog">Tahakkuk penceresi</div> }));
vi.mock('./announcements/AnnouncementDialog', () => ({ AnnouncementDialog: () => <div role="dialog">Duyuru penceresi</div> }));
vi.mock('./tickets/NewTicketDialog', () => ({ NewTicketDialog: () => <div role="dialog">Talep penceresi</div> }));

const { DashboardPage } = await import('./DashboardPage');

const NOW = new Date('2026-11-28T09:00:00.000Z');
const months = Array.from({ length: 12 }, (_, i) => `${i < 1 ? 2025 : 2026}-${String(((i + 11) % 12) + 1).padStart(2, '0')}`);

const DASHBOARD = {
  asOf: '2026-11-28',
  funds: { cash: 120000, bank: 880000, total: 1000000 },
  receivables: 450000,
  advances: 0,
  overdue: 300000,
  overdueUnitCount: 7,
  accruedLateFees: 0,
  formerReceivables: 0,
  payables: 0,
  thisMonth: { period: '2026-11', charged: 230000, collected: 50000, collectionRatePct: 21.74 },
  series: months.map((m, i) => ({ period: m, income: i === 11 ? 230000 : 200000, expense: 20000, result: (i === 11 ? 230000 : 200000) - 20000 })),
  collectionSeries: months.map((m, i) => (i === 11 ? { period: m, charged: 230000, collected: 50000, collectionRatePct: 21.74 } : { period: m, charged: 200000, collected: 150000, collectionRatePct: 75 })),
  budget: { year: 2026, expenseBudgetYtd: 110000, expenseActualYtd: 42000, utilizationPct: 38.18 },
  lockedThrough: '2026-10-31',
  pending: [{ code: 'bank_unmatched', count: 4, message: 'Eşleşmemiş banka satırı' }],
};

const BOARD = {
  columns: [
    { status: 'open', count: 3, items: [] },
    { status: 'assigned', count: 2, items: [] },
    { status: 'in_progress', count: 1, items: [] },
    { status: 'on_hold', count: 0, items: [] },
    { status: 'resolved', count: 5, items: [] },
  ],
  overdueCount: 2,
  urgentOpenCount: 1,
  closedLast30Days: 9,
};

const BREAKDOWN = {
  month: '2026-11',
  closed: false,
  income: { total: 230000, items: [{ group: 'dues', label: 'Aidat', amount: 200000, shareBp: 8696, percent: 86.96 }, { group: 'heating', label: 'Isınma / yakıt', amount: 30000, shareBp: 1304, percent: 13.04 }] },
  expense: { total: 20000, items: [{ category: 'maintenance', label: 'Asansör ve Bakım', icon: 'wrench', amount: 12000, shareBp: 6000, percent: 60 }, { category: 'other', label: 'Diğer', icon: 'ellipsis', amount: 8000, shareBp: 4000, percent: 40 }] },
  result: 210000,
};

const AUDIT = [
  { seq: 12, auditId: 'a12', at: '2026-11-28T07:30:00.000Z', action: 'ledger.payment', actor: { userId: 'mgr-1', role: 'apartment_manager' }, target: { type: 'transaction', id: 't1' }, reason: 'Ahmet Yılmaz elden ödedi', details: { payer: 'Ahmet Yılmaz' }, prevHash: 'x', hash: 'y' },
  { seq: 11, auditId: 'a11', at: '2026-11-27T12:00:00.000Z', action: 'mfa.reset', actor: { userId: 'co-1', role: 'management_company' }, target: { type: 'user', id: 'u2' }, prevHash: 'w', hash: 'x' },
  // Sozlukte olmayan anahtarlar: ham metin degil, Turkce genel etiket.
  { seq: 10, auditId: 'a10', at: '2026-11-27T10:00:00.000Z', action: 'bank.statement_commit', actor: { userId: 'mgr-1', role: 'apartment_manager' }, target: { type: 'x', id: 'y' }, prevHash: 'v', hash: 'w' },
  { seq: 9, auditId: 'a9', at: '2026-11-27T09:00:00.000Z', action: 'ticket.transition', actor: { userId: 'st-1', role: 'building_staff' }, target: { type: 'x', id: 'y' }, prevHash: 'u', hash: 'v' },
  { seq: 8, auditId: 'a8', at: '2026-11-27T08:00:00.000Z', action: 'yeni_modul.bir_islem', actor: { userId: 'sys', role: 'system' }, target: { type: 'x', id: 'y' }, prevHash: 't', hash: 'u' },
  { seq: 7, auditId: 'a7', at: '2026-11-27T07:00:00.000Z', action: 'ledger.payment+mystery_kind', actor: { userId: 'sys', role: 'system' }, target: { type: 'x', id: 'y' }, prevHash: 's', hash: 't' },
];

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  role = 'apartment_manager';
  features = {
    'modules.reservations': true,
    'modules.tenders': true,
    'modules.equipment': true,
    'modules.pollsAssemblies': true,
    // Adim 4b: Tam mod gorunumu (butce karti, son hareketler, banka kalemleri).
    'modules.auditLog': true,
    'finance.budget': true,
    'finance.bankReconciliation': true,
    'finance.periodClosing': true,
  };
  finance = ok(DASHBOARD);
  board = ok(BOARD);
  breakdown = ok(BREAKDOWN);
  recent = ok(AUDIT);
  maintenance = ok([{ taskId: 'm1' }]);
  plans = ok({ items: [], pendingCount: 2 });
  for (const k of Object.keys(moduleCalls)) delete moduleCalls[k];
  sources.reservations = { items: [], total: 3, reversals: [{ bookingId: 'b1', residentName: 'Ahmet Yılmaz' }] };
  sources.tenders = [{ status: 'collecting', deadlinePassed: true, title: 'Asansör bakım ihalesi' }];
  sources.equipment = [{ equipmentId: 'e1', name: 'Asansör A', kind: 'inspection', date: '2026-11-20', expired: true, daysLeft: -8 }];
  sources.assemblies = [{ assemblyId: 'g1', status: 'planned', scheduledAt: '2026-12-15T16:00:00.000Z' }];
  sources.consents = [];
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  vi.clearAllMocks();
});

function render() {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root.render(
      <MemoryRouter>
        <DashboardPage now={NOW} />
      </MemoryRouter>,
    ),
  );
}

const text = () => container.textContent ?? '';
const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
const pendingRows = () => [...container.querySelectorAll('ul[aria-label="Bekleyen işler"] li')].map((li) => li.textContent ?? '');

describe('Genel Bakis (yonetici)', () => {
  it('gosterge seridi: bu ay tahsilat orani ve cubugu, vadesi gecmis alacak ve bolum sayisi, kasa + banka, acik talep / SLA', () => {
    render();
    expect(container.querySelector('h1')?.textContent).toBe('Genel Bakış');
    expect(text()).toContain('Kasım 2026 tahsilatı');
    expect(text()).toContain('%21,7');
    const meter = container.querySelector('[role="meter"][aria-label="Bu ay tahsilat oranı"]');
    expect(meter?.getAttribute('aria-valuenow')).toBe('21.74');
    // Adim 4b sade dil: "Bekleyen aidatlar" (toplam), gecikme ayrintida.
    expect(text()).toContain(`Bekleyen aidatlar${formatTRY(450000)}`);
    expect(text()).toContain(`${formatTRY(300000)} vadesi geçmiş · 7 bağımsız bölüm gecikmede`);
    expect(text()).toContain(formatTRY(1000000));
    // Acik: open + assigned + in_progress + on_hold (cozuldu sayilmaz).
    expect(text()).toContain('Açık arıza talebi6');
    expect(text()).toContain('2 SLA aşımı · 1 acil');
  });

  it('12 aylik grafik: tahakkuk / tahsilat varsayilan; tablo gorunumu API rakamlarini verir; gelir / gidere gecilir', () => {
    render();
    const chart = container.querySelector('svg[aria-label^="Son 12 ay aylık tahakkuk ve tahsilat"]');
    expect(chart).not.toBeNull();
    expect(chart?.querySelectorAll('g[role="img"]')).toHaveLength(12);
    expect(chart?.querySelector('g[role="img"]:last-of-type')?.getAttribute('aria-label')).toBe(`Kasım 2026: tahakkuk ${formatTRY(230000)}, tahsilat ${formatTRY(50000)}`);
    const rows = [...container.querySelectorAll('table tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));
    expect(rows).toHaveLength(12);
    expect(rows.at(-1)).toEqual(['Kasım 2026', formatTRY(230000), formatTRY(50000), '%21,7']);
    expect(rows[0]).toEqual(['Aralık 2025', formatTRY(200000), formatTRY(150000), '%75']);

    // Klavye: grafik tek sekme duragi (son ay), ok tuslariyla aylar arasinda gezinilir.
    const bands = () => [...(chart?.querySelectorAll('g[role="img"]') ?? [])] as SVGGElement[];
    expect(bands().filter((b) => b.getAttribute('tabindex') === '0')).toHaveLength(1);
    expect(bands().at(-1)?.getAttribute('tabindex')).toBe('0');
    act(() => bands().at(-1)?.focus());
    act(() => bands().at(-1)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(document.activeElement?.getAttribute('aria-label')).toBe(`Ekim 2026: tahakkuk ${formatTRY(200000)}, tahsilat ${formatTRY(150000)}`);
    expect(bands().filter((b) => b.getAttribute('tabindex') === '0').map((b) => b.getAttribute('aria-label'))).toEqual([document.activeElement?.getAttribute('aria-label')]);
    act(() => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })));
    expect(document.activeElement).toBe(bands()[0]);

    act(() => button('Gelir ve gider')?.click());
    expect(button('Gelir ve gider')?.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('svg[aria-label^="Son 12 ay aylık gelir ve gider"]')).not.toBeNull();
    const incomeRows = [...container.querySelectorAll('table tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));
    expect(incomeRows.at(-1)).toEqual(['Kasım 2026', formatTRY(230000), formatTRY(20000), formatTRY(210000)]);
  });

  it('bekleyen isler: tum kaynaklardan, acil once; ilk 7 satir, fazlasi acilir; her satir isin ekranina gider', () => {
    render();
    expect(pendingRows()).toHaveLength(7);
    const more = button('3 iş daha göster');
    expect(more?.getAttribute('aria-expanded')).toBe('false');
    act(() => more?.click());
    expect(button('Daha az göster')?.getAttribute('aria-expanded')).toBe('true');
    const rows = pendingRows();
    expect(rows).toHaveLength(10);
    expect(rows[0]).toContain('Açık acil arıza talebi');
    expect(rows.slice(0, 4).every((r) => r.includes('Acil'))).toBe(true);
    expect(rows.slice(4).some((r) => r.includes('Acil'))).toBe(false);
    const all = rows.join('|');
    for (const m of ['SLA süresini aşan talep', 'Süresi dolmuş garanti, sözleşme veya kontrol', 'Çağrısı gönderilmemiş genel kurul', 'Geciken periyodik bakım', 'Eşleşmemiş banka satırı', 'Onay bekleyen taksit talebi', 'Onay bekleyen rezervasyon', 'Teklif süresi dolan, karar bekleyen ihale']) {
      expect(all).toContain(m);
    }
    const links = [...container.querySelectorAll('ul[aria-label="Bekleyen işler"] a')].map((a) => a.getAttribute('href'));
    expect(links).toContain('/admin/finance?tab=bank');
    expect(links).toContain('/admin/tenders');
    expect(text()).toContain('Defter 31 Eki 2026 dahil öncesine kilitli');
  });

  it('kapali modullerin sorgusu calismaz ve kalemi yok', () => {
    features = {};
    render();
    expect(button('Daha az göster') ?? button('1 iş daha göster')).toBeUndefined();
    for (const k of ['reservations', 'tenders', 'equipment', 'assemblies', 'consents']) expect(moduleCalls[k]?.every((a) => a === false)).toBe(true);
    const all = pendingRows().join('|');
    // Adim 4b: Banka sekmesi kapali sitede eslesmemis banka satiri kalemi de yok.
    for (const m of ['rezervasyon', 'ihale', 'Süresi dolmuş garanti', 'genel kurul', 'Eşleşmemiş banka satırı']) expect(all).not.toContain(m);
    // Cekirdek kaynaklar yine gelir.
    expect(all).toContain('Açık acil arıza talebi');
  });

  it('ayin dagilimi: gelir / gider / sonuc ve ayni olcekte kalem cubuklari; yillik butce kullanimi', () => {
    render();
    expect(text()).toContain('Gelir ve gider dağılımı');
    expect(text()).toContain(`Sonuç${formatTRY(210000)}`);
    const income = container.querySelector('section[aria-label="Gelirler"]');
    const expense = container.querySelector('section[aria-label="Giderler"]');
    expect(income?.textContent).toContain('Aidat');
    expect(income?.textContent).toContain('%87');
    expect(expense?.textContent).toContain('Asansör ve Bakım');
    expect(expense?.textContent).toContain('%60');
    expect(text()).toContain('2026 gider bütçesi kullanımı');
    expect(container.querySelector('a[href="/admin/finance?tab=reports"]')).not.toBeNull();
  });

  it('son hareketler: islem adi, rol ve zaman; kisi adi, gerekce ve ayrinti yok', () => {
    render();
    const list = container.querySelector('ul[aria-label="Son hareketler"]');
    expect(list?.textContent).toContain('Defter: tahsilat');
    expect(list?.textContent).toContain('Apartman Yöneticisi');
    expect(list?.textContent).toContain('İki adımlı doğrulama sıfırlandı');
    const labels = [...(list?.querySelectorAll('li') ?? [])].map((li) => li.querySelector('span span')?.textContent);
    expect(labels).toEqual(['Defter: tahsilat', 'İki adımlı doğrulama sıfırlandı', 'Banka işlemi', 'Arıza talebi işlemi', 'Sistem işlemi', 'Defter kaydı']);
    for (const raw of ['statement', 'transition', 'yeni_modul', 'mystery', '.']) expect(labels.join('|')).not.toContain(raw);
    expect(text()).not.toContain('Ahmet');
    expect(container.querySelector('a[href="/admin/audit"]')).not.toBeNull();
  });

  it('hizli islemler pencereyi Genel Bakis uzerinde acar; banka ekstresi Finans > Banka sekmesine gider', () => {
    render();
    const group = container.querySelector('[role="group"][aria-label="Hızlı işlemler"]');
    expect(group?.textContent).toContain('Aidat oluştur');
    expect(group?.textContent).toContain('Duyuru yayınla');
    expect(group?.textContent).toContain('Arıza talebi aç');
    expect(group?.querySelector('a')?.getAttribute('href')).toBe('/admin/finance?tab=bank');
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    act(() => button('Tahsilat ekle')?.click());
    expect(container.querySelector('[role="dialog"]')?.textContent).toBe('Tahsilat penceresi');
  });
});

describe('Adim 4b: Sade mod Genel Bakis', () => {
  it('butce, denetim ve banka kapaliyken butce karti, son hareketler ve banka kisayolu yok', () => {
    features = {};
    render();
    expect(text()).not.toContain('gider bütçesi kullanımı');
    expect(container.querySelector('ul[aria-label="Son hareketler"]')).toBeNull();
    expect(container.querySelector('a[href="/admin/audit"]')).toBeNull();
    const group = container.querySelector('[role="group"][aria-label="Hızlı işlemler"]');
    expect(group?.textContent).toContain('Aidat oluştur');
    expect(group?.textContent).not.toContain('Banka ekstresi yükle');
    expect(group?.querySelector('a[href="/admin/finance?tab=bank"]')).toBeNull();
  });

  it('kapali modul kalemleri listelenmez (donem kapanisi, sayac, mahsup)', () => {
    features = {};
    finance = ok({
      ...DASHBOARD,
      pending: [
        { code: 'periods_unclosed', count: 2, message: 'Kapatılmamış dönem' },
        { code: 'meter_pending', count: 1, message: 'Onay bekleyen sayaç dönemi' },
        { code: 'offset_requests_pending', count: 1, message: 'Bekleyen mahsup talebi' },
      ],
    });
    render();
    const all = pendingRows().join('|');
    for (const m of ['Kapatılmamış dönem', 'sayaç dönemi', 'mahsup talebi']) expect(all).not.toContain(m);
  });
});

describe('Genel Bakis durumlari', () => {
  it('yukleniyor: her kart kendi yer tutucusunu gosterir', () => {
    finance = loading();
    board = loading();
    breakdown = loading();
    recent = loading();
    render();
    for (const label of ['Finans göstergeleri yükleniyor', 'Talep göstergesi yükleniyor', 'Grafik yükleniyor', 'Dağılım yükleniyor', 'Son hareketler yükleniyor']) {
      expect(container.querySelector(`[role="status"][aria-label="${label}"]`)).not.toBeNull();
    }
  });

  it('kismi hata: finans okunamazsa yalnizca finans kartlari hata verir; talepler, dagilim ve hareketler calisir', () => {
    finance = failed('Sunucuya ulaşılamadı');
    render();
    expect(text()).toContain('Finans göstergeleri okunamadı:');
    expect(text()).toContain('Açık arıza talebi6');
    expect(text()).toContain('Gelir ve gider dağılımı');
    expect(text()).toContain('Defter: tahsilat');
    expect(pendingRows().join('|')).toContain('Açık acil arıza talebi');
    // Finans hatasi gosterge / grafik kartlarinda; bekleyen isler kartinda tekrarlanmaz.
    expect(text()).not.toContain('Okunamadı: Finans');
    // Tekrar dene yalnizca o sorguyu yeniler.
    act(() => [...container.querySelectorAll('button')].find((b) => b.textContent === 'Tekrar dene')?.click());
    expect(finance.refetch).toHaveBeenCalled();
    expect(board.refetch).not.toHaveBeenCalled();
  });

  it('kismi hata: talep panosu okunamazsa finans kutulari ve diger kalemler durur', () => {
    board = failed('Pano okunamadı');
    render();
    expect(text()).toContain('Arıza talepleri okunamadı');
    expect(text()).toContain('%21,7');
    expect(pendingRows().join('|')).toContain('Eşleşmemiş banka satırı');
    expect(text()).toContain('Okunamadı: Arıza talepleri.');
  });

  it('ay ozeti hazir olmayan site: kapali ayin tahsilati bilinmiyor (cubuk yok, "—", aciklama)', () => {
    finance = ok({ ...DASHBOARD, collectionSeries: DASHBOARD.collectionSeries.map((c, i) => (i < 10 ? { period: c.period, charged: c.charged } : c)) });
    render();
    const rows = [...container.querySelectorAll('table tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));
    expect(rows[0]).toEqual(['Aralık 2025', formatTRY(200000), '—', '—']);
    expect(rows.at(-1)).toEqual(['Kasım 2026', formatTRY(230000), formatTRY(50000), '%21,7']);
    const first = container.querySelector('svg g[role="img"]');
    expect(first?.getAttribute('aria-label')).toBe(`Aralık 2025: tahakkuk ${formatTRY(200000)}, tahsilat bilinmiyor`);
    expect(first?.querySelectorAll('path')).toHaveLength(1);
    expect(text()).toContain('Kapatılmış ayların tahsilatı bu sitede henüz hesaplanmıyor');
  });

  it('bos site: bekleyen is yok, grafik ve dagilim bos durum metni', () => {
    finance = ok({ ...DASHBOARD, pending: [], lockedThrough: null, budget: null, series: DASHBOARD.series.map((s) => ({ ...s, income: 0, expense: 0, result: 0 })), collectionSeries: months.map((m) => ({ period: m, charged: 0, collected: 0 })), thisMonth: { period: '2026-11', charged: 0, collected: 0 } });
    board = ok({ ...BOARD, columns: BOARD.columns.map((c) => ({ ...c, count: 0 })), overdueCount: 0, urgentOpenCount: 0 });
    maintenance = ok([]);
    plans = ok({ items: [], pendingCount: 0 });
    breakdown = ok({ month: '2026-11', closed: false, income: { total: 0, items: [] }, expense: { total: 0, items: [] }, result: 0 });
    recent = ok([]);
    features = { 'modules.auditLog': true };
    render();
    expect(text()).toContain('Bekleyen iş yok.');
    expect(text()).toContain('Son 12 ayda tahakkuk veya tahsilat kaydı yok');
    expect(text()).toContain('Kasım 2026 için gelir veya gider kaydı yok.');
    expect(text()).toContain('Bu ay henüz aidat oluşturulmadı');
    expect(text()).toContain('Henüz kayıtlı işlem yok.');
    expect(text()).toContain('Henüz dönem kapanışı yapılmadı');
  });
});

describe('Genel Bakis rolleri', () => {
  it('denetci: ayni gostergeler, hizli islem yok, taksit talepleri yok', () => {
    role = 'observer';
    render();
    expect(text()).toContain('%21,7');
    expect(container.querySelector('[aria-label="Hızlı işlemler"]')).toBeNull();
    expect(pendingRows().join('|')).not.toContain('taksit talebi');
  });

  it('bina gorevlisi: finans yok; aktif baglam ve kendi ariza / bakim / ekipman isleri; yalnizca ariza acma', () => {
    role = 'building_staff';
    features = { 'modules.equipment': true };
    render();
    expect(text()).toContain('Aktif bağlam');
    expect(text()).not.toContain('tahsilatı');
    expect(text()).not.toContain('Son hareketler');
    const all = pendingRows().join('|');
    expect(all).toContain('Açık acil arıza talebi');
    expect(all).not.toContain('banka');
    const group = container.querySelector('[aria-label="Hızlı işlemler"]');
    expect(group?.textContent).toBe('Arıza talebi aç');
  });

  it('guvenlik: bekleyen is karti yok (gorebildigi kaynak yok)', () => {
    role = 'security_guard';
    features = {};
    render();
    expect(text()).toContain('Aktif bağlam');
    expect(text()).not.toContain('Bekleyen işler');
  });
});
