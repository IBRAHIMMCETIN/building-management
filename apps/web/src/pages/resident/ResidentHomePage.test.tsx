// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatTRY } from '@/lib/money';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ok = <T,>(data: T) => ({ isPending: false, isError: false, data, refetch: vi.fn() });

let features: Record<string, boolean> = {};
let summary: unknown;
let receipts: unknown;
let breakdown: unknown;
let reference: unknown;
let announcementsState: unknown;
const breakdownMonths: string[] = [];

vi.mock('@/context/SiteFeaturesContext', () => ({ useFeature: (k: string) => features[k] ?? false }));
vi.mock('@/hooks/usePortal', () => ({
  useMySummary: () => summary,
  useMyAnnouncements: () => announcementsState,
  useMyReceipts: () => receipts,
  useExpenseBreakdown: (month: string) => {
    breakdownMonths.push(month);
    return breakdown;
  },
}));
let quote: unknown;
vi.mock('@/hooks/usePayments', () => ({ usePaymentQuote: () => quote }));
vi.mock('@/hooks/useBank', () => ({ useMyPaymentReference: () => reference }));
vi.mock('@/components/portal/PortalQueryState', () => ({ ChangeUnitLink: () => null, PortalQueryState: () => null }));
vi.mock('@/context/PortalUnitContext', () => ({ usePortalUnit: () => ({ unitId: 'u12' }) }));
const myReceipt = vi.fn();
vi.mock('@/lib/api/documents', () => ({
  documentsApi: { myReceipt: (...args: unknown[]) => myReceipt(...args) },
  openSignedDocument: async (load: () => Promise<unknown>) => {
    await load();
  },
}));
vi.mock('./tickets/MyTicketsCard', () => ({ MyTicketsCard: ({ className }: { className?: string }) => <div className={className}>Taleplerim</div> }));

const { ResidentHomePage } = await import('./ResidentHomePage');

const SUMMARY = {
  unitId: 'u12',
  unitLabel: 'A Blok · 12',
  relationLabel: 'Kat Maliki',
  asOf: '2026-11-28',
  status: 'pending',
  balance: 150050,
  debt: 150050,
  advance: 0,
  totalCharged: 900000,
  totalPaid: 749950,
  overdueAmount: 0,
  accruedLateFee: 0,
  daysOverdue: 0,
  openCount: 1,
  nextDue: { dueDate: '2026-12-10', amount: 150050, description: 'Aralık 2026 aidatı' },
};

const BREAKDOWN = {
  month: '2026-11',
  total: 1_000_000,
  empty: false,
  items: [
    { category: 'heating', label: 'Isınma', icon: 'flame', amount: 500_000, shareBp: 5000, percent: 50 },
    { category: 'electricity', label: 'Elektrik', icon: 'zap', amount: 333_333, shareBp: 3333, percent: 33.33 },
    { category: 'other', label: 'Diğer', icon: 'ellipsis', amount: 166_667, shareBp: 1667, percent: 16.67 },
  ],
};

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  // Fikstur 28.11.2026 itibariyla; secili ay "bugun"den gelir. Yalnizca Date sahte (zamanlayicilar gercek),
  // boylece takvim ay donunce testler kirilmaz.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-28T09:00:00.000Z'));
  features = { 'resident.expenseChart': true };
  summary = ok(SUMMARY);
  receipts = ok({ unitId: 'u12', items: [{ paymentId: 'p1', receiptNumber: 'MKB-000012', paidAt: '2026-11-05', amount: 75000, method: 'bank_transfer', liableParty: 'owner', status: 'valid' }] });
  breakdown = ok(BREAKDOWN);
  reference = ok({
    unitId: 'u12',
    unitLabel: 'A Blok · 12',
    bank: { iban: 'TR330006100519786457841326', accountHolderName: 'Gül Sitesi Yönetimi' },
    references: [{ liableParty: 'owner', label: 'Kat maliki', code: 'K7M2QA' }],
  });
  quote = ok({ onlinePaymentEnabled: false, totalDue: 0 });
  announcementsState = ok([{ announcementId: 'a1', title: 'Su kesintisi', publishAt: '2026-11-20T08:00:00.000Z' }]);
  breakdownMonths.length = 0;
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function render() {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root.render(
      <MemoryRouter>
        <ResidentHomePage />
      </MemoryRouter>,
    ),
  );
}

describe('sade sakin ana sayfasi', () => {
  it('Borcunuz karti buyuk tutar ve son odeme gunu; muhasebe terimi yok', () => {
    render();
    expect(container.textContent).toContain('Borcunuz');
    expect(container.querySelector('[data-testid="debt-amount"]')?.textContent).toBe(formatTRY(150050));
    expect(container.textContent).toContain('Son ödeme günü');
    const text = container.textContent?.toLocaleLowerCase('tr') ?? '';
    for (const term of ['tahakkuk', 'mahsup', 'mizan', 'alacak', 'cari', 'avans']) expect(text).not.toContain(term);
  });

  it('borc yoksa sade "Borcunuz yok"', () => {
    summary = ok({ ...SUMMARY, debt: 0, balance: 0, nextDue: undefined, status: 'no_debt' });
    render();
    expect(container.textContent).toContain('Borcunuz yok');
  });

  it('Ariza bildir tek dokunusla yeni talep ekranina gider', () => {
    render();
    const link = [...container.querySelectorAll('a')].find((a) => a.textContent?.includes('Arıza bildir'));
    expect(link?.getAttribute('href')).toBe('/app/talepler/yeni');
  });

  it('IBAN ve referans kodu tek tikla kopyalanir; "Kopyalandı" geri bildirimi', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render();
    const iban = container.querySelector('button[aria-label="IBAN kopyala"]') as HTMLButtonElement;
    await act(async () => iban.click());
    expect(writeText).toHaveBeenCalledWith('TR330006100519786457841326');
    expect(iban.textContent).toContain('Kopyalandı');
    const code = container.querySelector('button[aria-label="Ödeme referans kodu kopyala"]') as HTMLButtonElement;
    await act(async () => code.click());
    expect(writeText).toHaveBeenLastCalledWith('K7M2QA');
  });

  it('ozellik acikken halka grafik: dilimler, sade kategoriler, yuzde ve tutar', () => {
    render();
    expect(container.textContent).toContain('Aidatınız nereye gidiyor?');
    const circles = container.querySelectorAll('svg circle[data-category]');
    expect([...circles].map((c) => c.getAttribute('data-category'))).toEqual(['heating', 'electricity', 'other']);
    const rows = [...container.querySelectorAll('li[data-category]')].map((li) => li.textContent);
    expect(rows[0]).toContain('Isınma');
    expect(rows[0]).toContain('%50');
    expect(rows[0]).toContain(formatTRY(500_000));
    expect(rows[1]).toContain('%33,3');
    expect(container.textContent).toContain(formatTRY(1_000_000));
    expect(container.textContent).not.toMatch(/Personel|personel/);
  });

  it('ay secici yeni ayi ister', () => {
    render();
    const select = container.querySelector('select[aria-label="Ay seçin"]') as HTMLSelectElement;
    expect(select.options.length).toBe(12);
    const target = select.options[2]?.value as string;
    act(() => {
      select.value = target;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(breakdownMonths.at(-1)).toBe(target);
  });

  it('varsayilan son tamamlanan ay; acik ay secicide yok', () => {
    render();
    expect(breakdownMonths[0]).toBe('2026-10');
    const select = container.querySelector('select[aria-label="Ay seçin"]') as HTMLSelectElement;
    const values = [...select.options].map((o) => o.value);
    expect(values[0]).toBe('2026-10');
    expect(values).not.toContain('2026-11');
    expect(values.at(-1)).toBe('2025-11');
  });

  it('dairenin payi: halka ve liste daire payi, ortada "Payınız", ustte aidat, altta site toplami', () => {
    breakdown = ok({
      ...BREAKDOWN,
      total: 2_400_000,
      items: [
        { category: 'electricity', label: 'Elektrik', icon: 'zap', amount: 1_500_000, unitAmount: 5_000, shareBp: 6250, percent: 62.5 },
        { category: 'heating', label: 'Isınma', icon: 'flame', amount: 600_000, unitAmount: 2_000, shareBp: 2500, percent: 25 },
        { category: 'other', label: 'Diğer', icon: 'ellipsis', amount: 300_000, unitAmount: 1_000, shareBp: 1250, percent: 12.5 },
      ],
      unit: { unitId: 'u12', unitCount: 300, total: 8_000, dues: 100_000 },
    });
    render();
    expect(container.textContent).toContain('Ekim 2026 giderlerinden dairenize düşen pay.');
    expect(container.querySelector('[data-testid="expense-unit-dues"]')?.textContent).toContain(formatTRY(100_000));
    const svgText = [...container.querySelectorAll('svg text')].map((t) => t.textContent);
    expect(svgText).toEqual(['Payınız', formatTRY(8_000)]);
    const rows = [...container.querySelectorAll('li[data-category]')].map((li) => li.textContent ?? '');
    expect(rows[0]).toContain(formatTRY(5_000));
    expect(rows[0]).toContain('%62,5');
    expect(rows[0]).not.toContain(formatTRY(1_500_000));
    expect(container.textContent).toContain('Payınıza düşen');
    expect(container.querySelector('[data-testid="expense-site-total"]')?.textContent).toBe(
      `Sitenin Kasım 2026 toplam gideri ${formatTRY(2_400_000)}; 300 daireye bölündü.`,
    );
    expect(container.querySelector('svg[role="img"]')?.getAttribute('aria-label')).toBe(
      `Kasım 2026 giderlerinden dairenize düşen pay ${formatTRY(8_000)}. En büyük kalem Elektrik, %62,5. Her kalem listede yazılı.`,
    );
  });

  it('daire payi modunda gider yoksa bos durum ve aidat satiri', () => {
    breakdown = ok({ month: '2026-10', total: 0, empty: true, items: [], unit: { unitId: 'u12', unitCount: 300, total: 0, dues: 100_000 } });
    render();
    expect(container.textContent).toContain('Ekim 2026 için henüz gider girilmedi.');
    expect(container.querySelector('[data-testid="expense-unit-dues"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="expense-site-total"]')).toBeNull();
  });

  it('ozellik kapaliyken grafik hic gorunmez', () => {
    features = {};
    render();
    expect(container.textContent).not.toContain('Aidatınız nereye gidiyor?');
    expect(container.querySelector('svg circle[data-category]')).toBeNull();
  });

  it('gider olmayan ayda sade bos durum', () => {
    breakdown = ok({ month: '2026-11', total: 0, empty: true, items: [] });
    render();
    expect(container.textContent).toContain('henüz gider girilmedi');
    expect(container.querySelector('svg circle[data-category]')).toBeNull();
  });

  it('son odemeler ve son duyurular', () => {
    render();
    expect(container.textContent).toContain('Son ödemeleriniz');
    expect(container.textContent).toContain(formatTRY(75000));
    expect(container.textContent).toContain('Havale / EFT');
    expect(container.textContent).toContain('Su kesintisi');
  });
});

describe('Adim 4b: sakin ana sayfasi sadelestirme', () => {
  it('Son ödemeleriniz satirinda hizli makbuz erisimi', async () => {
    myReceipt.mockResolvedValue({ url: 'https://example.test/makbuz.pdf', expiresAt: '2026-11-28T10:00:00Z' });
    render();
    const btn = container.querySelector('button[aria-label="MKB-000012 numaralı makbuzu aç"]') as HTMLButtonElement;
    expect(btn?.textContent).toContain('Makbuz');
    await act(async () => btn.click());
    expect(myReceipt).toHaveBeenCalledWith('p1', 'u12');
  });

  it('halka grafik listesinin yuzde toplami tam %100,0', () => {
    render();
    expect(container.querySelector('[data-testid="expense-total-share"]')?.textContent).toBe('%100,0');
  });

  it('havale kartinda kopyalanabilir satirlar iki sutunlu izgara (dar ekranda dugme alt satira inmez)', () => {
    render();
    const rows = [...container.querySelectorAll('[data-testid="bank-transfer-row"]')];
    const copyRows = rows.filter((r) => r.querySelector('button'));
    expect(copyRows.length).toBeGreaterThan(0);
    for (const r of copyRows) expect(r.className).toContain('grid-cols-[minmax(0,1fr)_auto]');
  });
});

describe('sakin ana sayfasi: duzen ve iyilestirmeler', () => {
  it('telefon sirasi korunur: borc, ariza bildir, havale, grafik, odemeler, duyurular, talepler', () => {
    render();
    const text = container.textContent ?? '';
    const order = ['Borcunuz', 'Arıza bildir', 'Havale / EFT ile Öde', 'Aidatınız nereye gidiyor?', 'Son ödemeleriniz', 'Son duyurular', 'Taleplerim'];
    const at = order.map((t) => text.indexOf(t));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('masaustu: borc ve havale bilgileri ayni bantta; grafik tam genislikte kendi bandinda', () => {
    render();
    const debt = container.querySelector('#debt-title')?.closest('section') as HTMLElement;
    const bank = container.querySelector('#bank-transfer-title')?.closest('section') as HTMLElement;
    const chart = container.querySelector('#expense-chart-title')?.closest('section') as HTMLElement;
    const band = debt.parentElement?.parentElement as HTMLElement;
    expect(band.className).toContain('lg:grid-cols-2');
    expect(band.contains(bank)).toBe(true);
    expect(band.contains(chart)).toBe(false);
    // Kartin kendi genisligine gore (container query) halka + liste yan yana.
    expect(chart.className).toContain('@container');
    // Alt bant: lg'de odemeler + talep ozeti | duyurular (iki satir boyu; 1024 px'te yari bos tam
    // genislik satir yok), xl'de uc sutun; yogun yerlesim eksik kartta bosluk birakmaz.
    const bottom = container.querySelector('[data-testid="home-activity"]') as HTMLElement;
    expect(bottom.className).toContain('lg:grid-flow-row-dense');
    expect(bottom.className).toContain('xl:grid-cols-3');
    const announcements = [...bottom.querySelectorAll('section')].find((s) => s.textContent?.includes('Son duyurular')) as HTMLElement;
    expect(announcements.className).toContain('lg:row-span-2');
    const tickets = [...bottom.children].find((c) => c.textContent === 'Taleplerim') as HTMLElement;
    expect(tickets.className).toContain('lg:only:col-span-2');
  });

  it('daire secilmeden (odemeler / duyurular yok) talep ozeti bandin tamamini kaplar', () => {
    receipts = { isPending: false, isError: true, data: undefined, refetch: vi.fn() };
    announcementsState = { isPending: false, isError: true, data: undefined, refetch: vi.fn() };
    render();
    const bottom = container.querySelector('[data-testid="home-activity"]') as HTMLElement;
    expect(bottom.children).toHaveLength(1);
    expect(bottom.firstElementChild?.className).toContain('lg:only:col-span-2');
  });

  it('halka grafik ekran okuyucuya ozetlenir; liste satirlari gereksiz sekme duragi olmaz', () => {
    render();
    const svg = container.querySelector('svg[role="img"]') as SVGElement;
    expect(svg.getAttribute('aria-label')).toBe(`Kasım 2026 giderleri toplam ${formatTRY(1_000_000)}. En büyük kalem Isınma, %50. Her kalem listede yazılı.`);
    expect(container.querySelectorAll('li[data-category][tabindex]').length).toBe(0);
  });

  it('alt baslik secilen ayi soyler', () => {
    render();
    // Varsayilan son tamamlanan ay (28 Kasim -> Ekim); acik ay gosterilmez.
    expect(container.textContent).toContain('Sitenin Ekim 2026 giderleri.');
    const select = container.querySelector('select[aria-label="Ay seçin"]') as HTMLSelectElement;
    act(() => {
      select.value = '2026-09';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container.textContent).toContain('Sitenin Eylül 2026 giderleri.');
  });

  it('gider yuklenemezse sade mesaj ve "Tekrar dene"', () => {
    const refetch = vi.fn();
    breakdown = { isPending: false, isError: true, data: undefined, refetch };
    render();
    expect(container.textContent).toContain('Gider bilgisi şu an gösterilemiyor.');
    const retry = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Tekrar dene') as HTMLButtonElement;
    act(() => retry.click());
    expect(refetch).toHaveBeenCalled();
  });

  it('ay degisirken onceki ayin grafigi soluk ve mesgul isaretli', () => {
    breakdown = { ...ok(BREAKDOWN), isPlaceholderData: true };
    render();
    const busy = container.querySelector('[aria-busy="true"]') as HTMLElement;
    expect(busy).not.toBeNull();
    expect(busy.className).toContain('opacity-60');
  });

  it('online odeme kapali: IBAN / elden notu; yonetim IBAN girmemisse yalnizca elden', () => {
    render();
    expect(container.textContent).toContain("Ödemenizi IBAN'a havale / EFT ile veya yöneticinize elden yapabilirsiniz.");
    act(() => root.unmount());
    container.remove();
    reference = ok({ unitId: 'u12', unitLabel: 'A Blok · 12', bank: null, references: [] });
    render();
    expect(container.textContent).toContain('Ödemenizi yöneticinize elden yapabilirsiniz.');
    expect(container.textContent).not.toContain('Havale / EFT ile Öde');
    // IBAN karti yoksa borc + ariza bildir bandin tamamini kaplar (bos sutun kalmaz).
    const stack = container.querySelector('#debt-title')?.closest('section')?.parentElement as HTMLElement;
    expect(stack.className).toContain('lg:only:col-span-2');
  });

  it('IBAN / havale yalnizca IBAN gercekten varsa anilir: yuklenirken not yok, okunamazsa yalnizca elden', () => {
    reference = { isPending: true, isError: false, data: undefined, refetch: vi.fn() };
    render();
    expect(container.textContent).not.toContain('yöneticinize elden');
    act(() => root.unmount());
    container.remove();
    reference = { isPending: false, isError: true, data: undefined, refetch: vi.fn() };
    render();
    expect(container.textContent).toContain('Ödemenizi yöneticinize elden yapabilirsiniz.');
    expect(container.textContent).not.toContain("IBAN'a");
  });

  it('payments.online acik: tutar gelene kadar not gosterilmez, sonra "Online öde"', () => {
    features = { 'resident.expenseChart': true, 'payments.online': true };
    quote = { isPending: true, isError: false, data: undefined, refetch: vi.fn() };
    render();
    expect(container.textContent).not.toContain('yöneticinize elden');
    act(() => root.unmount());
    container.remove();
    quote = ok({ onlinePaymentEnabled: true, totalDue: 150050 });
    render();
    expect(container.querySelector('a[href="/app/odeme"]')?.textContent).toContain('Online öde');
  });
});
