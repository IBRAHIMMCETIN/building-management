// @vitest-environment happy-dom
import { LEGAL_ALL_KEYS, LEGAL_DOCUMENTS } from '@bm/shared/legal/documents';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Sorgu kancalari test icinde verilir (QueryClient / API yok). */
const h = vi.hoisted(() => {
  const query = (data?: unknown) => ({ data, isPending: data === undefined, isError: false, error: null });
  return {
    query,
    role: 'apartment_manager' as string,
    siteStats: query({ siteId: 'apt-1', residents: { total: 4, done: 3 }, staff: { total: 0, done: 0 }, managers: { total: 1, done: 1 }, managerAcceptances: { total: 1, done: 0 } }) as ReturnType<
      typeof query
    >,
    platformStats: query({ items: [{ siteId: 'apt-1', siteName: 'Lale Sitesi', residents: { total: 10, done: 5 }, staff: { total: 2, done: 2 }, managers: { total: 1, done: 1 }, managerAcceptances: { total: 1, done: 1 } }] }) as ReturnType<typeof query>,
    requests: query({ items: [] }) as ReturnType<typeof query>,
    noticeMutate: vi.fn(),
    createMutate: vi.fn(),
  };
});

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { role: h.role } }) }));
vi.mock('@/hooks/usePlatform', () => ({ usePlatformApartments: () => h.query({ items: [{ siteId: 'apt-1', name: 'Lale Sitesi' }] }) }));
vi.mock('@/hooks/usePrivacy', () => ({
  useSiteLegalStats: () => h.siteStats,
  useBoardNotice: () => ({ mutate: h.noticeMutate, isPending: false, isError: false, error: null }),
  usePlatformLegalStats: () => h.platformStats,
  usePlatformPrivacyRequests: () => h.requests,
  useCreateManualPrivacyRequest: () => ({ mutate: h.createMutate, isPending: false, isError: false, error: null }),
}));

// Dialog: happy-dom'da <dialog>.showModal yok; icerigi dogrudan cizer.
vi.mock('@/components/ui', async (orig) => {
  const ui = await orig<typeof import('@/components/ui')>();
  return { ...ui, Dialog: ({ open, title, children }: { open: boolean; title: string; children: React.ReactNode }) => (open ? <section aria-label={title}>{children}</section> : null) };
});

const { PlatformLegalPage } = await import('./PlatformLegalPage');
const { LegalSettingsCard } = await import('../../admin/settings/LegalSettingsCard');

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  h.role = 'apartment_manager';
  h.requests = h.query({ items: [] });
  h.noticeMutate.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});
function render(node: React.ReactNode) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(node));
}
const button = (label: string, index = 0) => [...container.querySelectorAll('button')].filter((b) => b.textContent?.trim() === label)[index] as HTMLButtonElement;

describe('Adim 8-1 / 8-2 / 8-5: platform "Hukuki metinler"', () => {
  it('tum metinler, taslak uyarisi, onay ozeti; metin uygulama icinde acilir', () => {
    render(<PlatformLegalPage />);
    const titles = [...container.querySelectorAll('ul[aria-label="Hukuki metinler"] h2')].map((x) => x.textContent);
    expect(titles).toEqual(LEGAL_ALL_KEYS.map((k) => LEGAL_DOCUMENTS[k].title));
    expect(container.textContent).toContain(`${LEGAL_ALL_KEYS.length} metin taslak.`);
    expect(container.textContent).toContain('Yöneticiler: ilk oturumda “Kabul ediyorum”');
    expect(container.textContent).toContain('Sürüm geçmişi (2)');
    act(() => button('Metni görüntüle', 3).click());
    const dialog = container.querySelector('section[aria-label="Veri İşleme Sözleşmesi"]')!;
    expect(dialog.textContent).toContain('Taslak.');
    expect(dialog.textContent).toContain('Veri işleyenin yükümlülükleri');
  });

  it('site bazinda okundu / kabul tablosu', () => {
    render(<PlatformLegalPage />);
    const row = container.querySelector('tbody tr')!;
    expect(row.textContent).toContain('Lale Sitesi');
    expect(row.textContent).toContain('5 / 10 (%50)');
    expect(row.textContent).toContain('2 / 2 (%100)');
  });

  it('basvurular: 30 gunu asan ve 20 gunu gecen basvuru uyarisi; uygulama disi basvuru formu', () => {
    h.requests = h.query({
      items: [
        { requestId: 'r1', apartmentId: 'apt-1', siteName: 'Lale Sitesi', type: 'erasure', status: 'received', channel: 'manual', requesterName: 'Mehmet K.', createdAt: '2026-10-01T09:00:00.000Z', daysElapsed: 31, daysLeft: -1, level: 'overdue', version: 1 },
        { requestId: 'r2', apartmentId: 'apt-1', siteName: 'Lale Sitesi', type: 'info', status: 'in_review', channel: 'app', createdAt: '2026-11-08T09:00:00.000Z', daysElapsed: 23, daysLeft: 7, level: 'warning', version: 2 },
      ],
    });
    render(<PlatformLegalPage />);
    expect(container.textContent).toContain('1 başvuru 30 günlük yasal süreyi aştı');
    expect(container.textContent).toContain('1 başvurunun süresinin dolmasına 10 günden az kaldı');
    expect(container.querySelectorAll('ul[aria-label="KVKK başvuruları listesi"] li')).toHaveLength(2);
    expect(container.textContent).toContain('Uygulama dışı');
    act(() => button('Uygulama dışı başvuru ekle').click());
    expect(container.querySelector('form')).not.toBeNull();
  });
});

describe('Adim 8-1 / 8-2: yonetici "KVKK ve metinler"', () => {
  it('veri sorumlusu site yonetimi; taslak uyarisi; yoneticiye 4 metin; okundu orani; pano PDF', () => {
    render(<LegalSettingsCard />);
    expect(container.textContent).toContain('veri sorumlusu site yönetimidir');
    expect(container.textContent).toContain('Metinler taslaktır');
    expect(container.querySelectorAll('ul[aria-label="Hukuki metinler"] li')).toHaveLength(4);
    expect(container.textContent).toContain('3 / 4 (%75)');
    act(() => button('Pano duyurusunu indir (A4 PDF)').click());
    expect(h.noticeMutate).toHaveBeenCalledTimes(1);
    act(() => button('Görüntüle', 0).click());
    expect(container.querySelector('section[aria-label="KVKK Aydınlatma Metni"]')?.textContent).toContain('Saklama süreleri');
  });

  it('denetci oran ve pano duyurusunu gormez', () => {
    h.role = 'observer';
    render(<LegalSettingsCard />);
    expect(container.textContent).not.toContain('Okundu ve kabul durumu');
    expect(button('Pano duyurusunu indir (A4 PDF)')).toBeUndefined();
  });
});
