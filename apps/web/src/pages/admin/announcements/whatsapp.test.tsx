// @vitest-environment happy-dom
import { type ReactNode, act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Announcement } from '@/lib/api/announcements';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let features: Record<string, boolean> = {};
let summary: unknown;
const summaryCalls: { id: string; requested: boolean }[] = [];
const createAsync = vi.fn();
const mutation = (mutateAsync = vi.fn()) => ({ isPending: false, isError: false, error: null, mutateAsync, reset: () => {} });

vi.mock('@/context/SiteFeaturesContext', () => ({ useFeature: (k: string) => features[k] ?? false }));
vi.mock('@/hooks/useAnnouncements', () => ({
  useCreateAnnouncement: () => mutation(createAsync),
  useUpdateAnnouncement: () => mutation(),
  useApproveAnnouncement: () => mutation(),
  useAnnouncementWhatsApp: (id: string, requested: boolean) => {
    summaryCalls.push({ id, requested });
    return summary;
  },
}));

const { AnnouncementDialog } = await import('./AnnouncementDialog');
const { WhatsAppStatus } = await import('./AnnouncementsPage');

const ANN: Announcement = {
  announcementId: 'a1',
  title: 'Su kesintisi',
  body: 'Yarın 10:00-14:00 arası su kesilecek.',
  status: 'published',
  publishAt: '2026-11-20T08:00:00.000Z',
  createdAt: '2026-11-20T07:00:00.000Z',
  updatedAt: '2026-11-20T07:00:00.000Z',
  version: 2,
  whatsapp: true,
};

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  features = { 'channels.whatsapp': true };
  summary = { isPending: false, data: { announcementId: 'a1', requested: true, summary: { total: 10, sent: 1, delivered: 4, read: 2, failed: 1, skipped: 2, skippedReasons: { no_consent: 2 } } } };
  summaryCalls.length = 0;
  createAsync.mockReset();
  createAsync.mockResolvedValue({ ...ANN, status: 'draft', version: 1 });
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

function render(node: ReactNode) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(node));
}

describe('duyuru penceresinde WhatsApp secenegi', () => {
  it('channels.whatsapp acikken "WhatsApp ile de gönder" ve "Acil duyuru" gorunur; acil, WhatsApp secilmeden pasif', () => {
    render(<AnnouncementDialog open onClose={() => {}} blocks={[]} />);
    const wa = container.querySelector<HTMLInputElement>('input[name="whatsapp"]');
    const urgent = container.querySelector<HTMLInputElement>('input[name="urgent"]');
    expect(container.textContent).toContain('WhatsApp ile de gönder');
    expect(wa).not.toBeNull();
    expect(urgent?.disabled).toBe(true);
    act(() => wa?.click());
    expect(urgent?.disabled).toBe(false);
  });

  it('kapaliyken WhatsApp secenegi hic gosterilmez', () => {
    features = {};
    render(<AnnouncementDialog open onClose={() => {}} blocks={[]} />);
    expect(container.textContent).not.toContain('WhatsApp');
    expect(container.querySelector('input[name="whatsapp"]')).toBeNull();
  });

  it('secilirse taslak istegine whatsapp + urgent eklenir', async () => {
    render(<AnnouncementDialog open onClose={() => {}} blocks={[]} />);
    const set = (sel: string, value: string) => {
      const el = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(sel) as HTMLInputElement;
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    act(() => {
      set('input[name="title"]', 'Asansör bakımı');
      set('textarea[name="body"]', 'Yarın 09:00-12:00 arası asansör çalışmayacak.');
    });
    act(() => container.querySelector<HTMLInputElement>('input[name="whatsapp"]')?.click());
    act(() => container.querySelector<HTMLInputElement>('input[name="urgent"]')?.click());
    const draft = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Taslak olarak kaydet')) as HTMLButtonElement;
    await act(async () => draft.click());
    expect(createAsync).toHaveBeenCalledTimes(1);
    expect(createAsync.mock.calls[0]?.[0]).toMatchObject({ title: 'Asansör bakımı', whatsapp: true, urgent: true });
  });

  it('ozellik kapaliysa (eski taslakta secili olsa bile) whatsapp gonderilmez', async () => {
    features = {};
    render(<AnnouncementDialog open onClose={() => {}} blocks={[]} />);
    const title = container.querySelector<HTMLInputElement>('input[name="title"]') as HTMLInputElement;
    const body = container.querySelector<HTMLTextAreaElement>('textarea[name="body"]') as HTMLTextAreaElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(title, 'Toplantı');
      title.dispatchEvent(new Event('input', { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(body, 'Cuma 19:00 toplantı var.');
      body.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const draft = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Taslak olarak kaydet')) as HTMLButtonElement;
    await act(async () => draft.click());
    expect(createAsync.mock.calls[0]?.[0]).not.toHaveProperty('whatsapp');
  });
});

describe('duyuru kartinda WhatsApp teslim rozetleri', () => {
  it('acikken iletildi / okundu / gonderildi / gonderilemedi / ulasilamadi sayilari', () => {
    render(<WhatsAppStatus item={ANN} />);
    const text = (id: string) => container.querySelector(`[data-testid="wa-${id}"]`)?.textContent;
    expect(text('delivered')).toBe('İletildi: 6');
    expect(text('read')).toBe('Okundu: 2');
    expect(text('pending')).toBe('Gönderildi: 1');
    expect(text('failed')).toBe('Gönderilemedi: 1');
    expect(text('unreachable')).toBe("WhatsApp'a ulaşılamadı: 2");
    expect(summaryCalls.at(-1)).toEqual({ id: 'a1', requested: true });
  });

  it('kapaliyken rozet yok (ozet de istenmez)', () => {
    features = {};
    render(<WhatsAppStatus item={ANN} />);
    expect(container.textContent).toBe('');
  });

  it('WhatsApp istenmeyen duyuruda rozet yok; taslakta ozet istenmez', () => {
    render(<WhatsAppStatus item={{ ...ANN, whatsapp: undefined }} />);
    expect(container.textContent).toBe('');
    act(() => root.unmount());
    container.remove();
    render(<WhatsAppStatus item={{ ...ANN, status: 'draft' }} />);
    expect(container.textContent).toContain('Yayınlanınca izin veren sakinlere WhatsApp ile de gidecek');
    expect(summaryCalls.at(-1)).toEqual({ id: 'a1', requested: false });
  });
});
