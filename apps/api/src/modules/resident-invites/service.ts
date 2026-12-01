import { appendAudit, type AuditDraft } from '../audit/log.js';
import { coreRepository } from '../core/repository.js';
import type { IsoDate, Site } from '../core/types.js';
import { ValidationError, asObject } from '../core/validation.js';
import { FeatureDisabledError, type SiteFeatureReader } from '../features/guard.js';
import { membershipRepository } from '../memberships/repository.js';
import type { UnitMembership } from '../portal/types.js';
import { type Person, personRepository } from '../residents/repository.js';
import type { DirectRecipient, WhatsAppChannel, WhatsAppOutcome } from '../whatsapp/channel.js';
import { maskPhone, normalizeTrMobile } from '../whatsapp/phone.js';
import type { WhatsAppDeliveryStatus, WhatsAppStore } from '../whatsapp/store.js';
import { inviteMessage, phoneChangedMessage } from '../whatsapp/templates.js';
import { InviteError } from './errors.js';
import { INVITE_COOLDOWN_DAYS, type InviteStore, createDynamoInviteStore } from './store.js';

/**
 * Adim 6-5 - sakinlere WhatsApp daveti ve eski numaraya "numaranız değişti" bildirimi.
 *
 * Davet (yonetici / yonetim firmasi; sitede `auth.phoneOtp` acik olmali):
 *  - Aday: guncel uyeligi (malik / kiraci) ve giris telefonu (kisi kaydi) olan, henuz hic giris
 *    yapmamis sakin. Kisi basina 7 gunde en fazla bir davet (kosullu yazim, store.ts).
 *  - Dayanak: yoneticinin beyani ("sakinler bilgilendirildi, WhatsApp ile iletisime onay verdi")
 *    ZORUNLU; beyan metni surumu, yapan ve sayilar denetime yazilir (`person.whatsapp_invite`).
 *  - Istek basina en fazla 50 kisi (API Gateway 30 sn); web kalan sifirlanana kadar tekrar cagirir.
 *  - Gonderim kanalin dogrudan yolundan: gunluk kota (asan ertesi gune), deneme kilidi, teslim kaydi.
 * Durum: girdi (ilk oturum) > okundu / teslim / gonderildi / gonderilemedi (teslim kaydi + webhook)
 * > sirada (kota nedeniyle ertesi gun) > davet edilmedi.
 */

// Adim 8-2: beyana KVKK aydinlatmasi eklendi (surum yukseldi; eski beyanlar denetimde kendi surumuyle kalir).
export const INVITE_ATTESTATION_VERSION = '2026-12-01';
export const INVITE_ATTESTATION_TEXT =
  'Sakinler YÖNESİST’e geçiş, kişisel verilerinin site yönetimince işlenmesi (KVKK aydınlatma metni; panoya asılan duyuru) ve WhatsApp ile davet mesajı gönderileceği konusunda bilgilendirildi; WhatsApp ile iletişime onay verdiler.';
export const INVITE_BATCH_MAX = 50;

export type InviteStatus = 'logged_in' | 'read' | 'delivered' | 'sent' | 'failed' | 'queued' | 'not_invited' | 'no_phone';

export type InviteItem = {
  userId: string;
  fullName: string;
  phone?: string;
  relations: UnitMembership['relation'][];
  status: InviteStatus;
  lastSentAt?: string;
  sentCount: number;
  /** Bekleme suresi bitmediyse bir sonraki davetin mumkun oldugu an. */
  nextAllowedAt?: string;
  /** Simdi davet edilebilir mi (girmemis, telefonlu, bekleme dolmus). */
  eligible: boolean;
};

/** Adim 6 UX: kurulum adiminin otomatik tamamlanmasi icin sayilar. */
export type InviteStats = { invited: number; loggedIn: number; notInvited: number };

export type InviteSummary = { total: number; invited: number; loggedIn: number; eligible: number; byStatus: Partial<Record<InviteStatus, number>> };

export { InviteError };

export type InviteDeps = {
  invites: InviteStore;
  /** null: WhatsApp kapali (WHATSAPP_PROVIDER=disabled). */
  channel: () => Pick<WhatsAppChannel, 'sendDirect'> | null;
  deliveries: () => Pick<WhatsAppStore, 'getDelivery'> | null;
  features: Pick<SiteFeatureReader, 'resolve'>;
  getSite: (apartmentId: string) => Promise<Pick<Site, 'name'> | undefined>;
  listPeople: (apartmentId: string) => Promise<Pick<Person, 'userId' | 'fullName' | 'phone'>[]>;
  listMemberships: (apartmentId: string) => Promise<Pick<UnitMembership, 'userId' | 'relation' | 'status' | 'startDate' | 'endDate'>[]>;
  audit: (draft: AuditDraft) => Promise<unknown>;
  now: () => Date;
  log: Pick<Console, 'info' | 'error'>;
};

const isCurrentOn = (m: { status?: string; startDate?: string; endDate?: string }, day: IsoDate) => m.status === 'active' && (!m.startDate || m.startDate <= day) && (!m.endDate || m.endDate >= day);
const DELIVERY_STATUS: Partial<Record<WhatsAppDeliveryStatus, InviteStatus>> = { read: 'read', delivered: 'delivered', sent: 'sent', failed: 'failed', skipped: 'failed' };

export function createResidentInviteService(overrides: Partial<InviteDeps> & Pick<InviteDeps, 'channel' | 'deliveries' | 'features'>) {
  const deps: InviteDeps = {
    invites: createDynamoInviteStore(),
    getSite: (id) => coreRepository.getSite(id),
    listPeople: (id) => personRepository.list(id),
    listMemberships: (id) => membershipRepository.list(id),
    audit: appendAudit,
    now: () => new Date(),
    log: console,
    ...overrides,
  };
  const today = (): IsoDate => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(deps.now());
  const cooldownMs = INVITE_COOLDOWN_DAYS * 86_400_000;

  async function requirePhoneLogin(apartmentId: string): Promise<void> {
    if (!(await deps.features.resolve(apartmentId))['auth.phoneOtp']) throw new FeatureDisabledError('auth.phoneOtp');
  }

  async function list(apartmentId: string): Promise<{ items: InviteItem[]; summary: InviteSummary; attestation: { version: string; text: string } }> {
    const day = today();
    const now = deps.now().getTime();
    const [people, memberships, records] = await Promise.all([deps.listPeople(apartmentId), deps.listMemberships(apartmentId), deps.invites.list(apartmentId)]);
    const relations = new Map<string, UnitMembership['relation'][]>();
    for (const m of memberships) {
      if (!isCurrentOn(m, day)) continue;
      const list = relations.get(m.userId) ?? [];
      if (!list.includes(m.relation)) list.push(m.relation);
      relations.set(m.userId, list);
    }
    const residents = people.filter((p) => relations.has(p.userId));
    const seen = await deps.invites.seen(residents.map((p) => p.userId));
    const byUser = new Map(records.map((r) => [r.userId, r]));
    const store = deps.deliveries();

    const items = await Promise.all(
      residents.map(async (p): Promise<InviteItem> => {
        const phone = normalizeTrMobile(p.phone);
        const record = byUser.get(p.userId);
        const nextAllowed = record ? Date.parse(record.lastSentAt) + cooldownMs : undefined;
        let status: InviteStatus = phone ? 'not_invited' : 'no_phone';
        if (record) {
          const delivery = store ? await store.getDelivery(apartmentId, record.lastEventId, p.userId) : undefined;
          status = delivery ? (DELIVERY_STATUS[delivery.status] ?? 'sent') : 'queued';
        }
        if (seen.has(p.userId)) status = 'logged_in';
        const eligible = Boolean(phone) && status !== 'logged_in' && (!nextAllowed || nextAllowed <= now);
        return {
          userId: p.userId,
          fullName: p.fullName,
          ...(phone ? { phone: maskPhone(phone) ?? phone } : {}),
          relations: relations.get(p.userId) ?? [],
          status,
          ...(record ? { lastSentAt: record.lastSentAt } : {}),
          sentCount: record?.sentCount ?? 0,
          ...(nextAllowed && nextAllowed > now ? { nextAllowedAt: new Date(nextAllowed).toISOString() } : {}),
          eligible,
        };
      }),
    );
    items.sort((a, b) => a.fullName.localeCompare(b.fullName, 'tr'));
    const byStatus: Partial<Record<InviteStatus, number>> = {};
    for (const i of items) byStatus[i.status] = (byStatus[i.status] ?? 0) + 1;
    return {
      items,
      summary: {
        total: items.length,
        invited: items.filter((i) => i.sentCount > 0).length,
        loggedIn: byStatus.logged_in ?? 0,
        eligible: items.filter((i) => i.eligible).length,
        byStatus,
      },
      attestation: { version: INVITE_ATTESTATION_VERSION, text: INVITE_ATTESTATION_TEXT },
    };
  }

  /** Davet sayisi (kurulum kontrol listesi ve platform ilerlemesi). */
  async function countInvited(apartmentId: string): Promise<number> {
    return (await deps.invites.list(apartmentId)).length;
  }

  /**
   * Kurulum kontrol listesi icin hafif ozet (teslim kaydi okunmaz): davet sayisi, giris yapan guncel sakin ve
   * giris telefonu olup henuz ne davet edilmis ne giris yapmis sakin sayisi (`notInvited`).
   */
  async function stats(apartmentId: string): Promise<InviteStats> {
    const day = today();
    const [people, memberships, records] = await Promise.all([deps.listPeople(apartmentId), deps.listMemberships(apartmentId), deps.invites.list(apartmentId)]);
    const current = new Set(memberships.filter((m) => isCurrentOn(m, day)).map((m) => m.userId));
    const residents = people.filter((p) => current.has(p.userId));
    const seen = await deps.invites.seen(residents.map((p) => p.userId));
    const invited = new Set(records.map((r) => r.userId));
    let loggedIn = 0;
    let notInvited = 0;
    for (const p of residents) {
      if (seen.has(p.userId)) loggedIn++;
      else if (normalizeTrMobile(p.phone) && !invited.has(p.userId)) notInvited++;
    }
    return { invited: records.length, loggedIn, notInvited };
  }

  async function send(
    ctx: { apartmentId: string; userId: string },
    body: unknown,
  ): Promise<{ processed: number; sent: number; deferred: number; failed: number; skipped: number; notEligible: number; remaining: number }> {
    await requirePhoneLogin(ctx.apartmentId);
    const o = asObject(body ?? {});
    if (o.attestation !== true) throw new InviteError('attestation_required', 'Davet göndermek için bilgilendirme beyanını onaylayın.', 400);
    let only: Set<string> | undefined;
    if (o.userIds !== undefined) {
      if (!Array.isArray(o.userIds) || o.userIds.some((u) => typeof u !== 'string') || o.userIds.length > 1000) throw new ValidationError('userIds metin dizisi olmalı', 'userIds');
      only = new Set(o.userIds as string[]);
    }
    const channel = deps.channel();
    if (!channel) throw new InviteError('whatsapp_unavailable', 'WhatsApp gönderimi bu ortamda kapalı.', 503);

    const { items } = await list(ctx.apartmentId);
    const candidates = items.filter((i) => i.eligible && (!only || only.has(i.userId)));
    const batch = candidates.slice(0, INVITE_BATCH_MAX);
    // Gidecek kimse yoksa (hepsi davetli / giris yapmis) bos denetim kaydi yazilmaz.
    if (batch.length === 0) return { processed: 0, sent: 0, deferred: 0, failed: 0, skipped: 0, notEligible: 0, remaining: 0 };
    const site = await deps.getSite(ctx.apartmentId);
    const message = inviteMessage(site?.name ?? 'Siteniz');
    const people = new Map((await deps.listPeople(ctx.apartmentId)).map((p) => [p.userId, p]));

    const outcome: WhatsAppOutcome = { considered: 0, sent: 0, failed: 0, retry: 0, alreadySent: 0, deferred: 0, skipped: {} };
    let notEligible = 0;
    for (const item of batch) {
      const phone = normalizeTrMobile(people.get(item.userId)?.phone);
      const now = deps.now();
      const eventId = phone ? await deps.invites.reserve(ctx.apartmentId, item.userId, ctx.userId, now) : undefined;
      if (!phone || !eventId) {
        notEligible++;
        continue;
      }
      const recipient: DirectRecipient = { userId: item.userId, phone, message };
      const r = await channel.sendDirect(ctx.apartmentId, eventId, [recipient]);
      outcome.considered += r.considered;
      outcome.sent += r.sent;
      outcome.failed += r.failed + r.retry;
      outcome.deferred += r.deferred;
      for (const [k, v] of Object.entries(r.skipped)) outcome.skipped[k as keyof typeof outcome.skipped] = (outcome.skipped[k as keyof typeof outcome.skipped] ?? 0) + (v ?? 0);
    }
    const skipped = Object.values(outcome.skipped).reduce((a, b) => a + (b ?? 0), 0);
    await deps.audit({
      apartmentId: ctx.apartmentId,
      action: 'person.whatsapp_invite',
      target: { type: 'site', id: ctx.apartmentId },
      actorId: ctx.userId,
      details: {
        attestation: { version: INVITE_ATTESTATION_VERSION, text: INVITE_ATTESTATION_TEXT, by: ctx.userId, at: deps.now().toISOString() },
        requested: batch.length,
        sent: outcome.sent,
        deferred: outcome.deferred,
        failed: outcome.failed,
        skipped,
        notEligible,
      },
    });
    return { processed: batch.length, sent: outcome.sent, deferred: outcome.deferred, failed: outcome.failed, skipped, notEligible, remaining: Math.max(0, candidates.length - batch.length) };
  }

  /**
   * Giris numarasi degisince ESKI numaraya guvenlik bilgisi (en iyi caba: hata akisi bozmaz).
   * Kota ve teslim kaydi dogrudan gonderimle ayni; WhatsApp kapaliysa sessizce gecer.
   */
  async function notifyPhoneChanged(input: { apartmentId: string | undefined; userId: string; oldPhone: string | undefined; newPhone: string }): Promise<void> {
    try {
      const oldPhone = normalizeTrMobile(input.oldPhone);
      if (!input.apartmentId || !oldPhone || oldPhone === normalizeTrMobile(input.newPhone)) return;
      const channel = deps.channel();
      if (!channel) return;
      const site = await deps.getSite(input.apartmentId);
      const eventId = `PHONECHG:${input.userId}:${Math.floor(deps.now().getTime() / 1000)}`;
      const r = await channel.sendDirect(input.apartmentId, eventId, [{ userId: input.userId, phone: oldPhone, message: phoneChangedMessage(site?.name ?? 'Siteniz') }]);
      deps.log.info(JSON.stringify({ msg: 'phone_changed_notice', apartmentId: input.apartmentId, sent: r.sent, deferred: r.deferred, failed: r.failed + r.retry }));
    } catch (err) {
      deps.log.error(JSON.stringify({ level: 'error', msg: 'phone_changed_notice_failed', error: err instanceof Error ? err.name : 'unknown' }));
    }
  }

  return { list, send, countInvited, stats, notifyPhoneChanged, markSeen: (userId: string) => deps.invites.markSeen(userId, deps.now()) };
}

export type ResidentInviteService = ReturnType<typeof createResidentInviteService>;
