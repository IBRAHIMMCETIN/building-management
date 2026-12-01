// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SiteSetupInput } from '@/lib/api/platform';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state: { data?: unknown; isError: boolean; error?: unknown; isPending: boolean } = { isPending: false, isError: false };
const mutate = vi.fn<(input: SiteSetupInput) => void>();
const switchMutate = vi.fn();
vi.mock('@/hooks/usePlatform', () => ({
  useCreateSiteSetup: () => ({ ...state, mutate, reset: vi.fn() }),
}));
vi.mock('@/hooks/useContexts', () => ({
  useSwitchContext: () => ({ isPending: false, isError: false, mutate: switchMutate, reset: vi.fn() }),
}));
// Dialog: happy-dom'da <dialog>.showModal yok; icerigi dogrudan cizer.
vi.mock('@/components/ui', async (orig) => {
  const ui = await orig<typeof import('@/components/ui')>();
  return { ...ui, Dialog: ({ open, title, children }: { open: boolean; title: string; children: React.ReactNode }) => (open ? <section aria-label={title}>{children}</section> : null) };
});

const { SiteSetupWizard } = await import('./SiteSetupWizard');

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const onClose = vi.fn();
const onOpenFeatures = vi.fn();

beforeEach(() => {
  state.data = undefined;
  state.isError = false;
  mutate.mockReset();
  switchMutate.mockReset();
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

function render() {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<SiteSetupWizard open onClose={onClose} onOpenFeatures={onOpenFeatures} />));
}
const rerender = () => act(() => root.render(<SiteSetupWizard open onClose={onClose} onOpenFeatures={onOpenFeatures} />));
const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement;
const inputs = () => [...container.querySelectorAll<HTMLInputElement>('input')];
function type(el: HTMLInputElement | HTMLTextAreaElement, v: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

const select = (label: string) => container.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
function choose(el: HTMLSelectElement, v: string) {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(el, v);
  el.dispatchEvent(new Event('change', { bubbles: true }));
}
const optionTexts = (el: HTMLSelectElement) => [...el.options].map((o) => o.textContent);

function fillAndReview() {
  const [name, line1] = inputs();
  act(() => type(name as HTMLInputElement, 'Lale Sitesi'));
  act(() => choose(select('İlçe'), 'Kayapınar'));
  act(() => type(line1 as HTMLInputElement, 'Kayapınar Cd. 12'));
  act(() => button('İleri').click()); // bloklar
  act(() => button('İleri').click()); // yonetici
  const [, managerName, managerEmail] = inputs();
  act(() => type(managerName as HTMLInputElement, 'Ahmet Yılmaz'));
  act(() => type(managerEmail as HTMLInputElement, 'ahmet@ornek.com'));
  act(() => button('İleri').click()); // ozet
}

describe('Adim 6-1: "Yeni site kur" sihirbazi', () => {
  it('eksik site bilgisinde ilerlemez', () => {
    render();
    act(() => button('İleri').click());
    expect(container.textContent).toContain('Site adı zorunlu.');
    expect(container.textContent).toContain('1. Site bilgileri');
  });

  it('il / ilce secici: 81 il alfabetik; ilce yalnizca secilen ilin; il degisince ilce sifirlanir', () => {
    render();
    const il = select('İl');
    expect(il.options).toHaveLength(82);
    expect(optionTexts(il).slice(1, 4)).toEqual(['Adana', 'Adıyaman', 'Afyonkarahisar']);
    expect(il.value).toBe('Diyarbakır');
    act(() => choose(select('İlçe'), 'Kayapınar'));
    expect(select('İlçe').value).toBe('Kayapınar');
    act(() => choose(il, 'İzmir'));
    expect(select('İlçe').value).toBe('');
    expect(optionTexts(select('İlçe'))).toContain('Karşıyaka');
    expect(optionTexts(select('İlçe'))).not.toContain('Kayapınar');
    act(() => choose(il, ''));
    expect(select('İlçe').disabled).toBe(true);
    act(() => button('İleri').click());
    expect(container.textContent).toContain('İl seçin.');
  });

  it('adimlari gecip ozetten siteyi olusturur; tekrar denemede ayni requestId gider', () => {
    render();
    fillAndReview();
    expect(container.textContent).toContain('A Blok, B Blok, C Blok, D Blok');
    act(() => button('Siteyi oluştur').click());
    expect(mutate).toHaveBeenCalledTimes(1);
    const first = mutate.mock.calls[0]![0];
    expect(first).toMatchObject({ name: 'Lale Sitesi', type: 'site', address: { city: 'Diyarbakır', district: 'Kayapınar' }, blocks: ['A Blok', 'B Blok', 'C Blok', 'D Blok'], manager: { email: 'ahmet@ornek.com' } });
    act(() => button('Siteyi oluştur').click());
    expect(mutate.mock.calls[1]![0].requestId).toBe(first.requestId);
  });

  it('sonuc: davet durumu, "Özellikleri ayarla" ve "Kuruluma geç" (kurulum baglami)', () => {
    state.data = {
      site: { siteId: 'site-1', name: 'Lale Sitesi' },
      blocks: [{ blockId: 'b1', name: 'A Blok' }],
      setupGrant: { userId: 'admin-1', role: 'apartment_manager' },
      manager: { status: 'failed', error: 'conflict', message: 'Bu kişi bu rolle zaten ekipte.' },
      replayed: false,
    };
    render();
    expect(container.textContent).toContain('kurulum aşamasında açıldı');
    expect(container.textContent).toContain('Yönetici daveti gönderilemedi');
    act(() => button('Kuruluma geç').click());
    expect(switchMutate).toHaveBeenCalledWith({ apartmentId: 'site-1', role: 'apartment_manager' });
    rerender();
    act(() => button('Özellikleri ayarla').click());
    expect(onOpenFeatures).toHaveBeenCalledWith({ siteId: 'site-1', name: 'Lale Sitesi' });
  });
});
