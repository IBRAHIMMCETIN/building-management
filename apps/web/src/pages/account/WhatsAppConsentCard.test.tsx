// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WHATSAPP_CONSENT_VERSION } from '@/lib/api/whatsapp';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let features: Record<string, boolean> = {};
let consent: unknown;
const mutate = vi.fn();

vi.mock('@/context/SiteFeaturesContext', () => ({ useFeature: (k: string) => features[k] ?? false }));
vi.mock('@/hooks/useWhatsApp', () => ({
  useWhatsAppConsent: () => consent,
  useSaveWhatsAppConsent: () => ({ mutate, isPending: false, isError: false, isSuccess: false, error: null }),
}));

const { WhatsAppConsentCard } = await import('./WhatsAppConsentCard');

const ok = (data: unknown) => ({ isPending: false, isError: false, data });
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  features = { 'channels.whatsapp': true };
  consent = ok({ enabled: false, currentConsentVersion: WHATSAPP_CONSENT_VERSION, consentCurrent: false });
  mutate.mockReset();
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

function render() {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<WhatsAppConsentCard />));
}
const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement;
function type(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('WhatsApp izin karti', () => {
  it('channels.whatsapp kapaliyken hic gorunmez', () => {
    features = {};
    render();
    expect(container.textContent).toBe('');
  });

  it('izin yokken riza metni gosterilir; onay kutusu isaretlenmeden acma dugmesi pasif', () => {
    render();
    expect(container.textContent).toContain('Kapalı');
    expect(container.textContent).toContain('reklam veya kampanya gönderilmez');
    expect(button('WhatsApp bildirimlerini aç').disabled).toBe(true);
  });

  it('gecersiz numara erken reddedilir; gecerli numarada guncel riza surumuyle acilir', () => {
    render();
    const phone = container.querySelector<HTMLInputElement>('input[type="tel"]') as HTMLInputElement;
    const agree = container.querySelector<HTMLInputElement>('input[type="checkbox"]') as HTMLInputElement;
    act(() => agree.click());
    act(() => type(phone, '0212 123 45 67'));
    act(() => button('WhatsApp bildirimlerini aç').click());
    expect(mutate).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Geçerli bir cep telefonu');
    act(() => type(phone, '0532 123 45 67'));
    act(() => button('WhatsApp bildirimlerini aç').click());
    expect(mutate).toHaveBeenCalledWith({ enabled: true, phone: '0532 123 45 67', consentVersion: WHATSAPP_CONSENT_VERSION }, expect.anything());
  });

  it('acikken maskeli numara ve kapatma dugmesi', () => {
    consent = ok({ enabled: true, phone: '+90 5** *** 45 67', consentVersion: WHATSAPP_CONSENT_VERSION, consentAt: '2026-11-28T08:00:00.000Z', currentConsentVersion: WHATSAPP_CONSENT_VERSION, consentCurrent: true });
    render();
    expect(container.textContent).toContain('Açık');
    expect(container.textContent).toContain('+90 5** *** 45 67');
    act(() => button('WhatsApp bildirimlerini kapat').click());
    expect(mutate).toHaveBeenCalledWith({ enabled: false });
  });

  it('eski metne verilmis izin yeniden onay ister', () => {
    consent = ok({ enabled: true, phone: '+90 5** *** 45 67', consentVersion: 'eski', currentConsentVersion: WHATSAPP_CONSENT_VERSION, consentCurrent: false });
    render();
    expect(container.textContent).toContain('yeniden onaylamanız');
    expect(button('WhatsApp bildirimlerini aç')).toBeDefined();
  });
});
