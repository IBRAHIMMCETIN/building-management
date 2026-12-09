import { type Announcement, type AnnouncementDisplayStatus, displayStatus } from '@bm/shared/api/announcements';
import type { Ticket } from '@bm/shared/api/tickets';
import { STATUS_LABELS, type TicketStatus } from '@bm/shared/tickets/model';
import type { TicketBoard } from '@/lib/api/adminEndpoints';

/*
 * İşlemler sekmesinin saf yardimcilari (web: pages/admin/tickets/TicketBoard.tsx sutunlari,
 * announcements/AnnouncementsPage.tsx sekmeleri). Ekran testinden bagimsiz dogrulanir.
 */

export type OperationsTab = 'tickets' | 'announcements';
export const parseOperationsTab = (value: unknown): OperationsTab => (value === 'announcements' ? 'announcements' : 'tickets');

/** Pano sutunlari: cozum bekleyenler + cozuldu (kapanan / iptal web panelinde). */
export const TICKET_FILTERS = ['open', 'assigned', 'in_progress', 'on_hold', 'resolved'] as const satisfies readonly TicketStatus[];
export type TicketFilter = (typeof TICKET_FILTERS)[number];

export function ticketFilterOptions(board: Pick<TicketBoard, 'columns'> | undefined) {
  return TICKET_FILTERS.map((status) => ({ value: status, label: STATUS_LABELS[status], count: board?.columns.find((c) => c.status === status)?.count }));
}

/** Secili sutunun talepleri: once suresi gecen, sonra oncelik, sonra SLA hedefi yakin olan. */
const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
export function ticketsFor(board: Pick<TicketBoard, 'columns'> | undefined, status: TicketFilter): Ticket[] {
  const items = board?.columns.find((c) => c.status === status)?.items ?? [];
  return [...items].sort(
    (a, b) => Number(!!b.overdue) - Number(!!a.overdue) || (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9) || a.dueAt.localeCompare(b.dueAt),
  );
}

export type AnnouncementFilter = 'active' | 'draft' | 'past';
export const ANNOUNCEMENT_FILTER_LABELS: Record<AnnouncementFilter, string> = { active: 'Yayında', draft: 'Taslak', past: 'Geçmiş' };
const FILTER_OF: Record<AnnouncementDisplayStatus, AnnouncementFilter> = { published: 'active', scheduled: 'active', draft: 'draft', expired: 'past', archived: 'past' };

export function announcementFilterOf(a: Pick<Announcement, 'status' | 'publishAt' | 'expiresAt'>, now: Date = new Date()): AnnouncementFilter {
  return FILTER_OF[displayStatus(a, now)];
}

/** Filtredeki duyurular: taslaklar son duzenlenen, digerleri yayin tarihi yeniden eskiye. */
export function filterAnnouncements(items: readonly Announcement[], filter: AnnouncementFilter, now: Date = new Date()): Announcement[] {
  const key = (a: Announcement) => (filter === 'draft' ? a.updatedAt : a.publishAt);
  return items.filter((a) => announcementFilterOf(a, now) === filter).sort((a, b) => key(b).localeCompare(key(a)));
}

export function announcementCounts(items: readonly Announcement[], now: Date = new Date()): Record<AnnouncementFilter, number> {
  const out: Record<AnnouncementFilter, number> = { active: 0, draft: 0, past: 0 };
  for (const a of items) out[announcementFilterOf(a, now)] += 1;
  return out;
}

/** Hedef kitle metni: blok yoksa tum site; ad bilinmiyorsa blok sayisi. */
export function audienceText(blockIds: readonly string[] | undefined, blockName: (id: string) => string | undefined): string {
  if (!blockIds?.length) return 'Tüm site';
  const names = blockIds.map(blockName);
  return names.every(Boolean) ? names.join(', ') : `${blockIds.length} blok`;
}
