// @vitest-environment happy-dom
import { ANONYMIZE_CONFIRM_TEXT } from '@bm/shared/api/privacy';
import { KVKK_IN_APP_SUMMARY, LEGAL_DOCUMENTS } from '@bm/shared/legal/documents';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Adim 8-2 / 8-4 / 8-5: ilk oturum kapisi, ayrilan kisiyi iki adimli anonimlestirme ve yonetici
 * KVKK basvuru yaniti. Kancalar test icinde verilir (API / QueryClient yok).
 */
const h = vi.hoisted(() => {
  const query = (data?: unknown, extra: Record<string, unknown> = {}) => ({ data, isPending: data === undefined, isError: false, error: null, fetchStatus: 'idle', ...extra });
  const mutation = () => ({ mutate: vi.fn(), isPending: false, isError: false, isSuccess: false, error: null, data: undefined as unknown });
  return {
    query,
    mutation,
    legal: query() as ReturnType<typeof query>,
    ack: mutation(),
    departed: query() as ReturnType<typeof query>,
    preview: query() as ReturnType<typeof query>,
    anonymize: mutation(),
    requests: query() as ReturnType<typeof query>,
    respond: mutation(),
    signOut: vi.fn(),
  };
});

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { role: 'resident' }, signOut: h.signOut }) }));
vi.mock('@/hooks/usePrivacy', () => ({
  useLegalStatus: () => h.legal,
  useAcknowledgeLegal: () => h.ack,
  useDepartedPeople: () => h.departed,
  useAnonymizePreview: (userId?: string) => (userId ? h.preview : h.query(undefined, { fetchStatus: 'idle' })),
  useAnonymize: () => h.anonymize,
  useSitePrivacyRequests: () => h.requests,
  useRespondPrivacyRequest: () => h.respond,
}));
vi.mock('@/components/ui', async (orig) => {
  const ui = await orig<typeof import('@/components/ui')>();
  return { ...ui, Dialog: ({ open, title, children }: { open: boolean; title: string; children: React.ReactNode }) => (open ? <section aria-label={title}>{children}</section> : null) };
});

const { LegalGate } = await import('./LegalGate');
const { DepartedPeopleCard } = await import('@/pages/admin/settings/DepartedPeopleCard');
const { PrivacyRequestsCard } = await import('@/pages/admin/settings/PrivacyRequestsCard');

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  h.ack = h.mutation();
  h.anonymize = h.mutation();
  h.respond = h.mutation();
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
const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const version = (key: keyof typeof LEGAL_DOCUMENTS) => LEGAL_DOCUMENTS[key].version;

describe('Adim 8-2: ilk oturum aydinlatma kapisi', () => {
  it('bekleyen metin yoksa uygulama acilir; durum okunamazsa da (fail-open)', () => {
    h.legal = h.query({ audience: 'resident', pending: [], acknowledgements: [] });
    render(<LegalGate>uygulama</LegalGate>);
    expect(container.textContent).toBe('uygulama');
    act(() => root.unmount());
    container.remove();
    h.legal = h.query(undefined, { isPending: false, isError: true, error: new Error('ag') });
    render(<LegalGate>uygulama</LegalGate>);
    expect(container.textContent).toBe('uygulama');
  });

  it('sakin: site adiyla kisa ozet ve "Okudum, devam et"; onay guncel surumle gonderilir', () => {
    h.legal = h.query({ audience: 'resident', siteName: 'Lale Sitesi', pending: [{ key: 'kvkk', version: version('kvkk'), acknowledgement: 'read' }], acknowledgements: [] });
    render(<LegalGate>uygulama</LegalGate>);
    expect(container.textContent).not.toContain('uygulama');
    expect(container.querySelectorAll('li')).toHaveLength(KVKK_IN_APP_SUMMARY.length);
    expect(container.textContent).toContain('Lale Sitesi');
    expect(container.textContent).not.toContain('{site}');
    expect(container.querySelector('input[type="checkbox"]')).toBeNull();
    act(() => button('Okudum, devam et')!.click());
    expect(h.ack.mutate).toHaveBeenCalledWith([{ key: 'kvkk', version: version('kvkk') }]);
  });

  it('yonetici: kosullar ve sozlesme isaretlenmeden devam edilemez', () => {
    h.legal = h.query({
      audience: 'manager',
      siteName: 'Lale Sitesi',
      pending: [
        { key: 'kvkk', version: version('kvkk'), acknowledgement: 'read' },
        { key: 'terms', version: version('terms'), acknowledgement: 'accept' },
        { key: 'dpa', version: version('dpa'), acknowledgement: 'accept' },
      ],
      acknowledgements: [],
    });
    render(<LegalGate>uygulama</LegalGate>);
    const go = button('Okudum, kabul ediyorum, devam et')!;
    expect(go.disabled).toBe(true);
    const boxes = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes).toHaveLength(2);
    act(() => boxes[0]!.click());
    expect(go.disabled).toBe(true);
    act(() => boxes[1]!.click());
    expect(button('Okudum, kabul ediyorum, devam et')!.disabled).toBe(false);
    act(() => button('Okudum, kabul ediyorum, devam et')!.click());
    expect(h.ack.mutate).toHaveBeenCalledWith(['kvkk', 'terms', 'dpa'].map((key) => ({ key, version: version(key as 'kvkk') })));
    act(() => button('Çıkış yap')!.click());
    expect(h.signOut).toHaveBeenCalled();
  });
});

describe('Adim 8-4: ayrilan kisiler ve elle anonimlestirme', () => {
  it('takvim ve borclu kisi; onizleme -> gerekce + onay ifadesi ile anonimlestir', () => {
    h.departed = h.query({
      dueIn30Days: 1,
      items: [
        { userId: 'u1', fullName: 'Ali Veli', departedOn: '2026-09-15', balance: 0, contactErased: false, anonymized: false, contactEraseOn: '2026-12-14' },
        { userId: 'u2', fullName: 'Borçlu Kişi', departedOn: '2026-08-01', balance: 125000, contactErased: false, anonymized: false },
      ],
    });
    h.preview = h.query({ userId: 'u1', fullName: 'Ali Veli', eligible: true, blockers: [], effects: ['Ad soyad “Anonim kişi” olarak değişir.'], confirmToken: 'tok' });
    render(<DepartedPeopleCard />);
    expect(container.textContent).toContain('Önümüzdeki 30 günde 1 kişinin');
    expect(container.textContent).toContain('(silme bekler)');
    act(() => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Anonimleştir')!.click());
    const dialog = container.querySelector('section[aria-label="Kişiyi anonimleştir"]')!;
    expect(dialog.textContent).toContain('Anonim kişi');
    const go = () => button('Anonimleştir (geri alınamaz)')!;
    expect(go().disabled).toBe(true);
    type(dialog.querySelector('textarea')!, 'KVKK silme başvurusu 2026/12');
    expect(go().disabled).toBe(true);
    type(dialog.querySelector('input')!, 'anonimleştir');
    expect(go().disabled).toBe(true);
    type(dialog.querySelector('input')!, ANONYMIZE_CONFIRM_TEXT);
    expect(go().disabled).toBe(false);
    act(() => go().click());
    expect(h.anonymize.mutate).toHaveBeenCalledWith({ userId: 'u1', confirmToken: 'tok', confirmText: ANONYMIZE_CONFIRM_TEXT, reason: 'KVKK silme başvurusu 2026/12' });
  });

  it('engel varsa gerekce alani yok, buton kapali', () => {
    h.departed = h.query({ dueIn30Days: 0, items: [{ userId: 'u2', fullName: 'Borçlu Kişi', departedOn: '2026-08-01', balance: 125000, contactErased: false, anonymized: false }] });
    h.preview = h.query({ userId: 'u2', fullName: 'Borçlu Kişi', eligible: false, blockers: ['Kişinin ayrılan sakin carisinde sıfır olmayan bakiye var.'], effects: [], confirmToken: 'x' });
    render(<DepartedPeopleCard />);
    act(() => button('Anonimleştir')!.click());
    expect(container.textContent).toContain('sıfır olmayan bakiye');
    expect(container.querySelector('section textarea')).toBeNull();
    expect(button('Anonimleştir (geri alınamaz)')!.disabled).toBe(true);
  });
});

describe('Adim 8-5: yonetici KVKK basvurulari', () => {
  it('acik basvuru sayisi; yanit 10 karakterden kisaysa kaydedilemez; surumle gonderilir', () => {
    const createdAt = new Date(Date.now() - 22 * 86_400_000).toISOString();
    h.requests = h.query({
      items: [
        { requestId: 'q1', apartmentId: 'apt-1', type: 'correction', status: 'received', channel: 'app', requesterName: 'Ayşe Yılmaz', description: 'Telefonum yanlış.', createdAt, dueAt: createdAt, version: 3 },
        { requestId: 'q2', apartmentId: 'apt-1', type: 'info', status: 'answered', channel: 'app', description: 'Bilgi', response: 'Gönderildi.', createdAt, dueAt: createdAt, version: 2 },
      ],
    });
    render(<PrivacyRequestsCard />);
    expect(container.textContent).toContain('1 açık');
    expect(container.textContent).toContain('Yanıt: Gönderildi.');
    act(() => button('Yanıtla')!.click());
    const save = () => button('Kaydet')!;
    type(container.querySelector('textarea')!, 'Kısa');
    expect(save().disabled).toBe(true);
    type(container.querySelector('textarea')!, 'Numaranız düzeltildi.');
    expect(save().disabled).toBe(false);
    act(() => save().click());
    expect(h.respond.mutate).toHaveBeenCalledWith({ requestId: 'q1', status: 'answered', response: 'Numaranız düzeltildi.', expectedVersion: 3 }, expect.anything());
  });
});
