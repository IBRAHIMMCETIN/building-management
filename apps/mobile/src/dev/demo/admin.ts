import { OFFICE_ROLES, type Role } from '@bm/shared/roles';
import type { DemoHandler } from '../demoApi';
import { bodyOf, fail, ok } from './types';

/*
 * DEMO: mobil yonetim paneli (apartman yoneticisi, yonetim firmasi, denetci). F1-2 Özet kaynaklari
 * (finans genel bakis, talep panosu, bekleyen yapilandirma talepleri); F1-3 talepler (ayrinti, gorevli
 * atama, durum gecisi, yorum) ve duyurular (liste, olustur, duzenle, yayinla, arsivle, WhatsApp
 * ozeti). Yazma uclari denetciye 403 doner (API ile ayni). Gercek veri DEGILDIR. Yonetim rolu
 * disindaki istekler sonraki isleyicilere birakilir (gorevlinin /api/tickets uclari: demo/work.ts).
 */

type Json = Record<string, unknown>;
const isOffice = (role: string | undefined) => !!role && (OFFICE_ROLES as readonly Role[]).includes(role as Role);
const WRITE = new Set(['apartment_manager', 'management_company']);
const STAFF = [
  { userId: 'mock-building_staff', name: 'Demo Görevli' },
  { userId: 'mock-staff-2', name: 'Hasan Usta' },
];

/** Yonetici gecisleri (web TRANSITIONS ozeti): hedef durum ve sonraki eylemler. */
const FLOW: Record<string, { to: string; next: string[] }> = {
  start: { to: 'in_progress', next: ['hold', 'resolve', 'cancel'] },
  hold: { to: 'on_hold', next: ['resume', 'cancel'] },
  resume: { to: 'in_progress', next: ['hold', 'resolve', 'cancel'] },
  resolve: { to: 'resolved', next: ['close', 'reopen'] },
  close: { to: 'closed', next: [] },
  reopen: { to: 'open', next: ['start', 'cancel'] },
  cancel: { to: 'cancelled', next: [] },
};

function dashboard(now: Date) {
  const period = now.toISOString().slice(0, 7);
  return {
    asOf: now.toISOString().slice(0, 10),
    funds: { cash: 1_250_000, bank: 48_730_050, total: 49_980_050 },
    receivables: 6_120_000,
    advances: 310_000,
    overdue: 4_275_000,
    overdueUnitCount: 17,
    accruedLateFees: 128_450,
    formerReceivables: 0,
    payables: 920_000,
    thisMonth: { period, charged: 45_000_000, collected: 36_675_000, collectionRatePct: 81.5 },
    series: [],
    collectionSeries: [],
    budget: null,
    lockedThrough: null,
    pending: [
      { code: 'bank_unmatched', count: 6, message: 'Eşleşmemiş banka satırı' },
      { code: 'offset_requests_pending', count: 2, message: 'Bekleyen mahsup talebi' },
      { code: 'periods_unclosed', count: 1, message: 'Kapatılmamış geçmiş ay' },
    ],
  };
}

function seedTickets(now: Date, write: boolean): Json[] {
  const at = (h: number) => new Date(now.getTime() + h * 3600_000).toISOString();
  const base = { source: 'portal', reopenCount: 0, photoCount: 0, canEdit: write, canEstimate: write, overdue: false, version: 1, mine: false };
  return [
    { ...base, ticketId: 'tk-41', number: 'T-0041', title: 'B Blok asansörü katlar arasında duruyor', description: 'Asansör 3. katta 10 sn bekleyip devam ediyor.', category: 'elevator', priority: 'urgent', location: { kind: 'common', area: 'B Blok asansörü', blockId: 'blk-b' }, status: 'assigned', createdAt: at(-5), dueAt: at(-1), overdue: true, assigneeId: STAFF[0]?.userId, canAssign: write, actions: write ? ['start', 'cancel'] : [] },
    { ...base, ticketId: 'tk-47', number: 'T-0047', title: 'Otopark lambası yanmıyor', description: '-2 kat C bölümündeki iki armatür yanmıyor.', category: 'electrical', priority: 'low', location: { kind: 'common', area: 'Otopark -2' }, status: 'open', createdAt: at(-3), dueAt: at(45), canAssign: write, actions: write ? ['start', 'cancel'] : [] },
    { ...base, ticketId: 'tk-45', number: 'T-0045', title: 'Kombi basıncı düşüyor', description: 'Daire 7 kombisinin basıncı her sabah düşüyor.', category: 'heating', priority: 'normal', location: { kind: 'unit', unitId: 'u-demo-7', blockId: 'blk-a' }, status: 'in_progress', createdAt: at(-26), dueAt: at(20), assigneeId: STAFF[1]?.userId, canAssign: write, actions: write ? ['hold', 'resolve', 'cancel'] : [] },
  ];
}

function seedAnnouncements(now: Date): Json[] {
  const at = (d: number) => new Date(now.getTime() + d * 86_400_000).toISOString();
  return [
    { announcementId: 'an-adm-1', title: 'Su kesintisi', body: 'Yarın 10.00-12.00 arası bakım nedeniyle su kesilecektir.', status: 'published', publishAt: at(-1), whatsapp: true, createdAt: at(-1), updatedAt: at(-1), version: 2 },
    { announcementId: 'an-adm-2', title: 'Bahçe düzenlemesi', body: 'Hafta sonu bahçe peyzaj çalışması yapılacaktır.', status: 'draft', blockIds: ['blk-a'], publishAt: at(0), createdAt: at(0), updatedAt: at(0), version: 1 },
    { announcementId: 'an-adm-3', title: 'Genel kurul hatırlatma', body: 'Olağan genel kurul toplantısı tamamlandı.', status: 'archived', publishAt: at(-30), archivedAt: at(-5), createdAt: at(-30), updatedAt: at(-5), version: 3 },
  ];
}

export function createAdminDemo(): DemoHandler {
  let tickets: Json[] | null = null;
  let announcements: Json[] | null = null;
  const timeline: Record<string, Json[]> = {};
  let seq = 0;

  return ({ method, path, query: _query, body: raw, claims, now }) => {
    if (!isOffice(claims.role)) return undefined;
    const write = WRITE.has(claims.role ?? '');
    const body = bodyOf(raw);
    const denied = () => fail(403, 'forbidden', 'Bu işlem için yetkiniz yok.');
    tickets ??= seedTickets(now, write);
    announcements ??= seedAnnouncements(now);
    const ts = tickets;
    const as = announcements;
    const push = (id: string, e: Json) =>
      (timeline[id] ??= [{ eventId: `${id}-e0`, kind: 'created', visibility: 'public', at: ts.find((t) => t.ticketId === id)?.createdAt, byRole: 'resident' }]).push({
        eventId: `adm-ev-${++seq}`,
        visibility: 'public',
        at: now.toISOString(),
        by: claims.sub,
        byRole: claims.role,
        mine: true,
        ...e,
      });

    // --- Özet
    if (method === 'GET' && path === '/api/finance/dashboard') return ok(dashboard(now));
    if (method === 'GET' && path === '/api/finance/plan-requests') {
      if (!write) return denied();
      return ok({ items: [{ requestId: 'pr-1', status: 'pending' }], pendingCount: 1 });
    }

    // --- Site / bloklar / daireler
    if (/^\/api\/sites\/[^/]+\/blocks$/.test(path)) return ok({ items: [{ blockId: 'blk-a', name: 'A Blok', status: 'active' }, { blockId: 'blk-b', name: 'B Blok', status: 'active' }] });
    if (/^\/api\/sites\/[^/]+\/units$/.test(path)) return ok({ items: [{ unitId: 'u-demo-7', blockId: 'blk-a', number: '7', status: 'active' }] });

    // --- Talepler
    if (method === 'GET' && path === '/api/tickets/board') {
      const statuses = ['open', 'assigned', 'in_progress', 'on_hold', 'resolved', 'closed', 'cancelled'];
      const columns = statuses.map((status) => {
        const items = ts.filter((t) => t.status === status);
        return { status, count: items.length, items };
      });
      const active = ts.filter((t) => ['open', 'assigned', 'in_progress', 'on_hold'].includes(String(t.status)));
      return ok({ columns, overdueCount: active.filter((t) => t.overdue).length, urgentOpenCount: active.filter((t) => t.priority === 'urgent').length, closedLast30Days: 23 });
    }
    if (path === '/api/tickets/assignees') return ok({ items: STAFF });
    if (/^\/api\/tickets\/[^/]+\/photos\/[^/]+$/.test(path)) return fail(404, 'not_found', 'Demo modunda fotoğraf görüntülenmez.');
    const tk = /^\/api\/tickets\/([^/]+)(?:\/(status|assign|comments))?$/.exec(path);
    if (tk && tk[1] !== 'board') {
      const t = ts.find((x) => x.ticketId === tk[1]);
      if (!t) return fail(404, 'not_found', 'Talep bulunamadı.');
      const id = String(t.ticketId);
      const sub = tk[2];
      if (!sub) return ok({ ticket: t, events: timeline[id] ?? [{ eventId: `${id}-e0`, kind: 'created', visibility: 'public', at: t.createdAt, byRole: 'resident' }] });
      if (!write) return denied();
      if (sub === 'comments') {
        push(id, { kind: 'comment', visibility: body.visibility === 'public' ? 'public' : 'internal', body: body.body });
        return { status: 201, body: { event: timeline[id]?.at(-1) } };
      }
      if (Number(body.version) !== t.version) return fail(409, 'conflict', 'Talep bu arada değişti; ekranı yenileyin.');
      if (sub === 'assign') {
        const assigneeId = typeof body.assigneeId === 'string' ? body.assigneeId : null;
        Object.assign(t, assigneeId ? { assigneeId, status: t.status === 'open' ? 'assigned' : t.status } : { assigneeId: undefined, status: t.status === 'assigned' ? 'open' : t.status });
        push(id, { kind: assigneeId ? 'assigned' : 'unassigned', ...(assigneeId ? { assigneeId } : {}) });
      } else {
        const rule = FLOW[String(body.action)];
        if (!rule || !(t.actions as string[]).includes(String(body.action))) return fail(409, 'invalid_state', 'Bu işlem şu an yapılamaz.');
        push(id, { kind: 'status_changed', from: t.status, to: rule.to, ...(body.note ? { body: body.note } : {}) });
        Object.assign(t, { status: rule.to, actions: rule.next, overdue: rule.to === 'in_progress' ? t.overdue : false });
      }
      t.version = Number(t.version) + 1;
      return ok({ ticket: t });
    }

    // --- Duyurular
    if (path === '/api/announcements' && method === 'GET') return ok({ items: as });
    if (path === '/api/announcements' && method === 'POST') {
      if (!write) return denied();
      const a = { announcementId: `an-new-${++seq}`, title: body.title, body: body.body, status: 'draft', ...(Array.isArray(body.blockIds) ? { blockIds: body.blockIds } : {}), publishAt: now.toISOString(), whatsapp: !!body.whatsapp, urgent: !!body.urgent, createdAt: now.toISOString(), updatedAt: now.toISOString(), version: 1 };
      as.unshift(a);
      return { status: 201, body: a };
    }
    const an = /^\/api\/announcements\/([^/]+)(?:\/(approve|archive|whatsapp))?$/.exec(path);
    if (an) {
      const a = as.find((x) => x.announcementId === an[1]);
      if (!a) return fail(404, 'not_found', 'Duyuru bulunamadı.');
      const sub = an[2];
      if (method === 'GET' && !sub) return ok(a);
      if (sub === 'whatsapp') return ok({ announcementId: a.announcementId, requested: !!a.whatsapp, summary: { total: 120, sent: 4, delivered: 80, read: 31, failed: 2, skipped: 3, skippedReasons: { no_consent: 3 } } });
      if (!write) return denied();
      if (Number(body.version) !== a.version) return fail(409, 'conflict', 'Duyuru bu arada değişti; ekranı yenileyin.');
      if (method === 'PATCH') {
        if (a.status !== 'draft') return fail(409, 'invalid_state', 'Yalnızca taslak düzenlenebilir.');
        Object.assign(a, { title: body.title, body: body.body, blockIds: body.blockIds ?? undefined, ...(body.whatsapp !== undefined ? { whatsapp: body.whatsapp } : {}), ...(body.urgent !== undefined ? { urgent: body.urgent } : {}) });
      } else if (sub === 'approve') {
        if (a.status !== 'draft') return fail(409, 'invalid_state', 'Duyuru zaten yayında.');
        Object.assign(a, { status: 'published', publishAt: now.toISOString(), approvedAt: now.toISOString() });
      } else if (sub === 'archive') {
        Object.assign(a, { status: 'archived', archivedAt: now.toISOString() });
      }
      Object.assign(a, { version: Number(a.version) + 1, updatedAt: now.toISOString() });
      return ok(a);
    }
    return undefined;
  };
}
