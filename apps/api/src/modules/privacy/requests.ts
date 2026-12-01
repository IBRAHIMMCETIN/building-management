import { randomBytes } from 'node:crypto';
import { DataAccessError, queryTenantAll, skKey, tenantPk } from '../../config/dynamodb.js';
import { type AuditDraft, auditedPutNew, auditedPutVersioned } from '../audit/log.js';
import { ValidationError, asObject, optString, reqEnum, reqString } from '../core/validation.js';
import { PRIVACY_REQUEST_DUE_DAYS, PRIVACY_REQUEST_LIMITS, PRIVACY_REQUEST_STATUSES, PRIVACY_REQUEST_TYPES, PRIVACY_REQUEST_WARN_DAYS } from './catalog.js';
import { PrivacyError } from './errors.js';

/**
 * Adim 8-5 - veri sahibi basvurusu (KVKK m.11; m.13: en gec 30 gun).
 *
 *   PK = APT#<site>   SK = PRIVREQ#<requestId>   (requestId zaman sirali: `<yyyymmddhhmmss>-<rastgele>`)
 * Yanitlayan veri sorumlusu (sitenin yoneticisi / yonetim firmasi). Platform tum basvurulari ve sureyi
 * izler (20. gun uyari, 30. gun gecikme; zamanlanmis `privacy_retention` metrik + alarm uretir) ve
 * uygulama disindan (e-posta / KEP) gelen basvuruyu elle kaydeder. Denetime basvuru METNI yazilmaz
 * (kisisel veri icerebilir); yalnizca tur, kanal ve durum.
 */

export type PrivacyRequestType = (typeof PRIVACY_REQUEST_TYPES)[number];
export type PrivacyRequestStatus = (typeof PRIVACY_REQUEST_STATUSES)[number];

export type PrivacyRequestRecord = {
  PK: string;
  SK: string;
  entityType: 'PRIVACY_REQUEST';
  requestId: string;
  apartmentId: string;
  type: PrivacyRequestType;
  description: string;
  status: PrivacyRequestStatus;
  channel: 'app' | 'manual';
  userId?: string;
  requesterName?: string;
  requesterContact?: string;
  createdAt: string;
  createdBy: string;
  dueAt: string;
  response?: string;
  respondedAt?: string;
  respondedBy?: string;
  updatedAt: string;
  updatedBy: string;
  version: number;
};

export const privacyRequestKeys = {
  request: (apartmentId: string, requestId: string) => ({ PK: tenantPk(apartmentId), SK: skKey('PRIVREQ', requestId) }),
  prefix: 'PRIVREQ#',
};

export type PrivacyRequestStore = {
  list(apartmentId: string): Promise<PrivacyRequestRecord[]>;
  create(record: PrivacyRequestRecord, audit: AuditDraft): Promise<void>;
  update(record: PrivacyRequestRecord, expectedVersion: number, audit: AuditDraft): Promise<void>;
};

export function createDynamoPrivacyRequestStore(): PrivacyRequestStore {
  return {
    list: (apartmentId) => queryTenantAll<PrivacyRequestRecord>(apartmentId, privacyRequestKeys.prefix, { ConsistentRead: true }),
    create: (record, audit) => auditedPutNew(record, audit),
    update: (record, expected, audit) => auditedPutVersioned(record, expected, audit),
  };
}

export function createMemoryPrivacyRequestStore() {
  const items = new Map<string, PrivacyRequestRecord>();
  const audits: AuditDraft[] = [];
  const store: PrivacyRequestStore = {
    list: async (apartmentId) => [...items.values()].filter((r) => r.apartmentId === apartmentId).sort((a, b) => a.SK.localeCompare(b.SK)),
    async create(record, audit) {
      items.set(`${record.PK}|${record.SK}`, record);
      audits.push(audit);
    },
    async update(record, expected, audit) {
      const prev = items.get(`${record.PK}|${record.SK}`);
      if (!prev || prev.version !== expected) throw new DataAccessError('conflict', 'Surum catismasi');
      items.set(`${record.PK}|${record.SK}`, record);
      audits.push(audit);
    },
  };
  return { store, items, audits };
}

export const isOpen = (s: PrivacyRequestStatus) => s === 'received' || s === 'in_review';
/** Kisi basina acik basvuru siniri (kotuye kullanim; yasal hak sinirlanmaz: eskisi yanitlaninca yenisi acilir). */
export const MAX_OPEN_REQUESTS_PER_USER = 3;

export function deadlineLevel(createdAt: string, now: Date): { daysElapsed: number; daysLeft: number; level: 'ok' | 'warning' | 'overdue' } {
  const daysElapsed = Math.max(0, Math.floor((now.getTime() - Date.parse(createdAt)) / 86_400_000));
  return {
    daysElapsed,
    daysLeft: PRIVACY_REQUEST_DUE_DAYS - daysElapsed,
    level: daysElapsed >= PRIVACY_REQUEST_DUE_DAYS ? 'overdue' : daysElapsed >= PRIVACY_REQUEST_WARN_DAYS ? 'warning' : 'ok',
  };
}

export type PrivacyRequestView = Omit<PrivacyRequestRecord, 'PK' | 'SK' | 'entityType' | 'createdBy' | 'updatedAt' | 'updatedBy'>;
export type PlatformRequestView = PrivacyRequestView & { siteName?: string; daysElapsed: number; daysLeft: number; level: 'ok' | 'warning' | 'overdue' };

export type PrivacyRequestDeps = {
  store: PrivacyRequestStore;
  getPersonName: (apartmentId: string, userId: string) => Promise<string | undefined>;
  listSites: () => Promise<{ siteId: string; name?: string }[]>;
  siteExists: (apartmentId: string) => Promise<boolean>;
  now: () => Date;
  newId?: () => string;
};

const view = (r: PrivacyRequestRecord): PrivacyRequestView => {
  const { PK: _pk, SK: _sk, entityType: _e, createdBy: _c, updatedAt: _u, updatedBy: _b, ...rest } = r;
  return rest;
};

export function createPrivacyRequestService(deps: PrivacyRequestDeps) {
  const newId =
    deps.newId ??
    (() => `${deps.now().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)}-${randomBytes(4).toString('hex')}`);
  const dueAt = (createdAt: Date) => new Date(createdAt.getTime() + PRIVACY_REQUEST_DUE_DAYS * 86_400_000).toISOString();

  function parseCommon(body: unknown) {
    const o = asObject(body);
    const type = reqEnum(o, 'type', PRIVACY_REQUEST_TYPES);
    const description = reqString(o, 'description', PRIVACY_REQUEST_LIMITS.description, 5).trim();
    return { o, type, description };
  }

  async function withNames(apartmentId: string, items: PrivacyRequestRecord[]): Promise<PrivacyRequestView[]> {
    const out: PrivacyRequestView[] = [];
    for (const r of items) {
      const name = r.requesterName ?? (r.userId ? await deps.getPersonName(apartmentId, r.userId).catch(() => undefined) : undefined);
      out.push({ ...view(r), ...(name ? { requesterName: name } : {}) });
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** Kisinin kendi basvurusu (uygulama ici; kimlik oturumdan, dogrulanmis). */
  async function create(ctx: { apartmentId: string; userId: string }, body: unknown): Promise<PrivacyRequestView> {
    const { type, description } = parseCommon(body);
    const mine = (await deps.store.list(ctx.apartmentId)).filter((r) => r.userId === ctx.userId && isOpen(r.status));
    if (mine.length >= MAX_OPEN_REQUESTS_PER_USER) {
      throw new PrivacyError('rate_limited', 'Yanıt bekleyen başvurularınız var; yeni başvuru için önce yanıt bekleyin.', 429);
    }
    const now = deps.now();
    const requestId = newId();
    const record: PrivacyRequestRecord = {
      ...privacyRequestKeys.request(ctx.apartmentId, requestId),
      entityType: 'PRIVACY_REQUEST',
      requestId,
      apartmentId: ctx.apartmentId,
      type,
      description,
      status: 'received',
      channel: 'app',
      userId: ctx.userId,
      createdAt: now.toISOString(),
      createdBy: ctx.userId,
      dueAt: dueAt(now),
      updatedAt: now.toISOString(),
      updatedBy: ctx.userId,
      version: 1,
    };
    await deps.store.create(record, {
      apartmentId: ctx.apartmentId,
      action: 'privacy.request_created',
      target: { type: 'privacy_request', id: requestId },
      actorId: ctx.userId,
      details: { type, channel: 'app' },
    });
    return view(record);
  }

  /** Platform: uygulama disindan (e-posta / KEP / dilekce) gelen basvuruyu kaydeder. */
  async function createManual(actorId: string, body: unknown): Promise<PrivacyRequestView> {
    const { o, type, description } = parseCommon(body);
    const apartmentId = reqString(o, 'apartmentId', 64);
    if (!(await deps.siteExists(apartmentId))) throw new PrivacyError('not_found', 'Site bulunamadı', 404);
    const requesterName = reqString(o, 'requesterName', PRIVACY_REQUEST_LIMITS.requesterName, 2).trim();
    const requesterContact = optString(o, 'requesterContact', PRIVACY_REQUEST_LIMITS.requesterContact)?.trim();
    const receivedRaw = optString(o, 'receivedAt', 10);
    const now = deps.now();
    let created = now;
    if (receivedRaw) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedRaw)) throw new ValidationError('receivedAt YYYY-AA-GG olmalı', 'receivedAt');
      created = new Date(`${receivedRaw}T09:00:00.000Z`);
      // Yasal sure basvurunun ulastigi gunden isler; gelecek tarih kabul edilmez.
      if (Number.isNaN(created.getTime()) || created.getTime() > now.getTime()) throw new ValidationError('Başvuru tarihi gelecekte olamaz', 'receivedAt');
    }
    const requestId = newId();
    const record: PrivacyRequestRecord = {
      ...privacyRequestKeys.request(apartmentId, requestId),
      entityType: 'PRIVACY_REQUEST',
      requestId,
      apartmentId,
      type,
      description,
      status: 'received',
      channel: 'manual',
      requesterName,
      ...(requesterContact ? { requesterContact } : {}),
      createdAt: created.toISOString(),
      createdBy: actorId,
      dueAt: dueAt(created),
      updatedAt: now.toISOString(),
      updatedBy: actorId,
      version: 1,
    };
    await deps.store.create(record, {
      apartmentId,
      action: 'privacy.request_created',
      target: { type: 'privacy_request', id: requestId },
      actorId,
      details: { type, channel: 'manual' },
    });
    return view(record);
  }

  async function listForSite(apartmentId: string): Promise<{ items: PrivacyRequestView[] }> {
    return { items: await withNames(apartmentId, await deps.store.list(apartmentId)) };
  }

  async function listMine(apartmentId: string, userId: string): Promise<PrivacyRequestView[]> {
    return (await deps.store.list(apartmentId))
      .filter((r) => r.userId === userId)
      .map(view)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async function respond(ctx: { apartmentId: string; userId: string }, requestId: string, body: unknown): Promise<PrivacyRequestView> {
    const o = asObject(body);
    const status = reqEnum(o, 'status', ['in_review', 'answered', 'rejected'] as const);
    const expectedVersion = o.expectedVersion;
    if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion)) throw new ValidationError('expectedVersion zorunlu', 'expectedVersion');
    const response = optString(o, 'response', PRIVACY_REQUEST_LIMITS.response)?.trim();
    if ((status === 'answered' || status === 'rejected') && (!response || response.length < 10)) {
      throw new ValidationError('Yanıt veya ret gerekçesi en az 10 karakter olmalı', 'response');
    }
    const current = (await deps.store.list(ctx.apartmentId)).find((r) => r.requestId === requestId);
    if (!current) throw new PrivacyError('not_found', 'Başvuru bulunamadı', 404);
    if (!isOpen(current.status)) throw new PrivacyError('conflict', 'Başvuru zaten sonuçlandırılmış', 409);
    if (current.version !== expectedVersion) throw new PrivacyError('conflict', 'Başvuru bu arada değişti; sayfayı yenileyin', 409);
    const now = deps.now().toISOString();
    const next: PrivacyRequestRecord = {
      ...current,
      status,
      ...(response ? { response } : {}),
      ...(status === 'in_review' ? {} : { respondedAt: now, respondedBy: ctx.userId }),
      updatedAt: now,
      updatedBy: ctx.userId,
      version: current.version + 1,
    };
    try {
      await deps.store.update(next, current.version, {
        apartmentId: ctx.apartmentId,
        action: 'privacy.request_responded',
        target: { type: 'privacy_request', id: requestId },
        actorId: ctx.userId,
        details: { status, type: current.type, daysElapsed: deadlineLevel(current.createdAt, deps.now()).daysElapsed },
      });
    } catch (err) {
      if (err instanceof DataAccessError && err.code === 'conflict') throw new PrivacyError('conflict', 'Başvuru bu arada değişti; sayfayı yenileyin', 409);
      throw err;
    }
    return view(next);
  }

  /** Platform: tum siteler, sure durumuyla (acik olanlar once, en gec kalan basta). */
  async function listAll(filter: 'open' | 'all' = 'open'): Promise<{ items: PlatformRequestView[] }> {
    const now = deps.now();
    const items: PlatformRequestView[] = [];
    for (const site of await deps.listSites()) {
      const list = await withNames(site.siteId, await deps.store.list(site.siteId));
      for (const r of list) {
        if (filter === 'open' && !isOpen(r.status)) continue;
        items.push({ ...r, ...(site.name ? { siteName: site.name } : {}), ...deadlineLevel(r.createdAt, now) });
      }
    }
    items.sort((a, b) => Number(isOpen(b.status)) - Number(isOpen(a.status)) || a.daysLeft - b.daysLeft);
    return { items };
  }

  /** Zamanlanmis is: acik basvurularin sure ozeti (metrik ve alarm icin; kisisel veri yok). */
  async function deadlineSummary(): Promise<{ open: number; warning: number; overdue: number; overdueIds: { apartmentId: string; requestId: string }[] }> {
    const now = deps.now();
    let open = 0;
    let warning = 0;
    const overdueIds: { apartmentId: string; requestId: string }[] = [];
    for (const site of await deps.listSites()) {
      for (const r of await deps.store.list(site.siteId)) {
        if (!isOpen(r.status)) continue;
        open++;
        const level = deadlineLevel(r.createdAt, now).level;
        if (level === 'warning') warning++;
        if (level === 'overdue') overdueIds.push({ apartmentId: site.siteId, requestId: r.requestId });
      }
    }
    return { open, warning, overdue: overdueIds.length, overdueIds };
  }

  return { create, createManual, listForSite, listMine, respond, listAll, deadlineSummary };
}

export type PrivacyRequestService = ReturnType<typeof createPrivacyRequestService>;
