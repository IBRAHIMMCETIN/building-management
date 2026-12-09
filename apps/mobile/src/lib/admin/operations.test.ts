import type { Announcement } from '@bm/shared/api/announcements';
import type { Ticket } from '@bm/shared/api/tickets';
import { announcementFormErrors, initialAnnouncementForm, toCreateInput, toUpdateInput } from './announcementForm';
import { announcementCounts, audienceText, filterAnnouncements, parseOperationsTab, ticketFilterOptions, ticketsFor } from './operations';

const NOW = new Date('2026-12-09T10:00:00Z');

const ticket = (id: string, over: Partial<Ticket> = {}) => ({ ticketId: id, priority: 'normal', overdue: false, dueAt: '2026-12-10T00:00:00Z', ...over }) as Ticket;
const ann = (id: string, over: Partial<Announcement> = {}): Announcement => ({
  announcementId: id,
  title: id,
  body: 'x',
  status: 'published',
  publishAt: '2026-12-01T00:00:00Z',
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  version: 1,
  ...over,
});

describe('İşlemler yardimcilari', () => {
  it('sekme parametresi: yalnizca "announcements" duyurulari acar', () => {
    expect(parseOperationsTab('announcements')).toBe('announcements');
    expect(parseOperationsTab(undefined)).toBe('tickets');
    expect(parseOperationsTab('x')).toBe('tickets');
  });

  it('pano filtreleri sayilariyla; sutun talepleri suresi gecen ve oncelik sirasiyla', () => {
    const board = {
      columns: [
        { status: 'open' as const, count: 3, items: [ticket('low', { priority: 'low' }), ticket('late', { overdue: true }), ticket('urgent', { priority: 'urgent' })] },
        { status: 'resolved' as const, count: 1, items: [] },
      ],
    };
    expect(ticketFilterOptions(board).map((o) => [o.value, o.count])).toEqual([
      ['open', 3],
      ['assigned', undefined],
      ['in_progress', undefined],
      ['on_hold', undefined],
      ['resolved', 1],
    ]);
    expect(ticketsFor(board, 'open').map((t) => t.ticketId)).toEqual(['late', 'urgent', 'low']);
    expect(ticketsFor(undefined, 'open')).toEqual([]);
  });

  it('duyuru filtreleri: planli yayinda sayilir, suresi dolan / arsiv gecmiste', () => {
    const items = [
      ann('pub'),
      ann('plan', { publishAt: '2026-12-20T00:00:00Z' }),
      ann('exp', { expiresAt: '2026-12-05T00:00:00Z' }),
      ann('arch', { status: 'archived' }),
      ann('d1', { status: 'draft', updatedAt: '2026-12-02T00:00:00Z' }),
      ann('d2', { status: 'draft', updatedAt: '2026-12-08T00:00:00Z' }),
    ];
    expect(announcementCounts(items, NOW)).toEqual({ active: 2, draft: 2, past: 2 });
    expect(filterAnnouncements(items, 'active', NOW).map((a) => a.announcementId)).toEqual(['plan', 'pub']);
    expect(filterAnnouncements(items, 'draft', NOW).map((a) => a.announcementId)).toEqual(['d2', 'd1']);
  });

  it('hedef kitle metni', () => {
    const name = (id: string) => ({ a: 'A Blok', b: 'B Blok' })[id];
    expect(audienceText(undefined, name)).toBe('Tüm site');
    expect(audienceText([], name)).toBe('Tüm site');
    expect(audienceText(['a', 'b'], name)).toBe('A Blok, B Blok');
    expect(audienceText(['a', 'z'], name)).toBe('2 blok');
  });
});

describe('duyuru formu', () => {
  it('zorunlu alanlar ve blok secimi', () => {
    const empty = initialAnnouncementForm();
    expect(Object.keys(announcementFormErrors(empty))).toEqual(['title', 'body']);
    expect(announcementFormErrors({ ...empty, title: 'a', body: 'b', target: 'blocks' })).toEqual({ blockIds: 'En az bir blok seçin veya hedefi "Tüm site" yapın.' });
    expect(announcementFormErrors({ ...empty, title: 'x'.repeat(151), body: 'b' }).title).toMatch('150');
  });

  it('olusturma girdisi: bos alan gonderilmez, acil yalnizca WhatsApp ile', () => {
    const v = { ...initialAnnouncementForm(), title: '  Su kesintisi ', body: ' Yarın ', urgent: true };
    expect(toCreateInput(v)).toEqual({ title: 'Su kesintisi', body: 'Yarın' });
    expect(toCreateInput({ ...v, target: 'blocks', blockIds: ['a'], whatsapp: true })).toEqual({ title: 'Su kesintisi', body: 'Yarın', blockIds: ['a'], whatsapp: true, urgent: true });
  });

  it('guncelleme girdisi: surum ve yayin zamani korunur, tum site null', () => {
    const existing = ann('d', { status: 'draft', version: 4, blockIds: ['a'], publishAt: '2026-12-09T00:00:00Z' });
    const form = initialAnnouncementForm(existing);
    expect(form.target).toBe('blocks');
    expect(toUpdateInput({ ...form, target: 'all' }, existing)).toEqual({
      version: 4,
      title: 'd',
      body: 'x',
      blockIds: null,
      publishAt: '2026-12-09T00:00:00Z',
      expiresAt: null,
      whatsapp: false,
      urgent: false,
    });
  });
});
