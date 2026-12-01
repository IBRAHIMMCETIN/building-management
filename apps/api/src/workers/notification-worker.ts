import { DataAccessError, getTenantItem, putNewItem, skKey, tenantPk } from '../config/dynamodb.js';
import { type DomainEvent, EVENT_TYPES, type EventType } from '../events/publisher.js';
import { type CoreRepository, coreRepository } from '../modules/core/repository.js';
import type { FeatureKey } from '../modules/features/catalog.js';
import { type SiteFeatureReader, createSiteFeatureReader, legacySiteFeatureReader } from '../modules/features/guard.js';
import { type IsoDate, type LiableParty, type Site, isSiteInSetup } from '../modules/core/types.js';
import { type MembershipRepository, membershipRepository } from '../modules/memberships/repository.js';
import { categoryOfEvent } from '../modules/notifications/categories.js';
import { createNotifierFromEnv } from '../modules/notifications/email.js';
import type { DeliveryResult, Notification, NotificationLine, NotificationTemplate, Notifier } from '../modules/notifications/notifier.js';
import { type PushChannel, type PushOutcome, createPushChannelFromEnv } from '../modules/notifications/push.js';
import { type WhatsAppChannel, type WhatsAppOutcome, createWhatsAppChannelFromEnv } from '../modules/whatsapp/channel.js';
import { type UnitMembership, visibleParties } from '../modules/portal/types.js';
import { type ApartmentRoleRepository, apartmentRoleRepository } from '../modules/apartment-roles/repository.js';
import type { ApartmentRole } from '../modules/apartment-roles/types.js';
import { isTicketEvent, operationsDigestRecipients, ticketRecipients } from '../modules/tickets/notifications.js';
import { type CourierSnapshot, gateRecipients, isGateEvent } from '../modules/gate/notifications.js';
import { type GateRepository, gateRepository } from '../modules/gate/repository.js';
import { type Courier, gateKeys } from '../modules/gate/types.js';
import { type BookingSnapshot, isReservationEvent, refundSettling, reservationRecipients } from '../modules/reservations/notifications.js';
import { type ReservationRepository, reservationRepository } from '../modules/reservations/repository.js';
import {
  type AssemblyCallSnapshot,
  type AssemblyNoticeSnapshot,
  assemblyCallRecipients,
  assemblyNoticeRecipients,
  isAssemblyEvent,
  isAssemblyNoticeEvent,
  meetingHash,
} from '../modules/assemblies/notifications.js';
import { type AssemblyRepository, assemblyRepository } from '../modules/assemblies/repository.js';
import { type TenderSnapshot, isTenderEvent, tenderRecipients } from '../modules/tenders/notifications.js';
import { type TenderRepository, tenderRepository } from '../modules/tenders/repository.js';
import { billingRecipients, isBillingEvent } from '../modules/subscriptions/notifications.js';
import { createEntitlementReader, type entitlementOf, licensedFeatures } from '../modules/subscriptions/entitlements.js';
import { type SiteFeatureSettings, resolveFeatures } from '../modules/features/catalog.js';
import { subscriptionRepository } from '../modules/subscriptions/repository.js';
import { bulkJobRecipients, isBulkJobEvent } from '../modules/bulkjobs/notifications.js';
import {
  type SnsLambdaEvent,
  type SuppressionService,
  createDynamoSuppressionStore,
  createSuppressionService,
  handleSesFeedback,
  isSnsEvent,
} from '../modules/notifications/suppressions.js';
import { type PlanRequestSnapshot, isRestructureEvent, restructureRecipients } from '../modules/finance/planRequestNotifications.js';
import { type PlanRequestRepository, planRequestRepository } from '../modules/finance/planRequests.js';
import { installLogMasking } from '../observability/pii.js';

export type { DeliveryResult, Notification, NotificationTemplate, Notifier } from '../modules/notifications/notifier.js';
export { createLogNotifier } from '../modules/notifications/notifier.js';

/**
 * Bildirim worker'i (SQS tuketicisi).
 *
 * Akis: API -> SNS (events) -> SQS (notification, raw delivery) -> bu Lambda.
 *  1. Mesaj govdesi = domain olayi JSON'u (raw delivery). SNS zarfi gelirse de acilir.
 *  2. Idempotency: `NOTIF#<eventId>` kaydi varsa olay daha once islenmistir -> atlanir.
 *     (SQS at-least-once teslim eder; ayni olay iki kez gelebilir.)
 *  3. Alicilar DynamoDB'den cozulur (yalnizca o an gecerli daire uyelikleri):
 *       PAYMENT_RECEIVED       -> odemenin yapildigi alt cariyi goren uyeler
 *       DUE_GENERATED          -> her kalemin dairesinde ilgili alt cariyi goren uyeler
 *                                 (toplu tahakkuk kalemleri HARIC: onlar DUES_BATCH_SUMMARY ile)
 *       DUES_BATCH_SUMMARY     -> kullanici basina TEK ozet: gordugu tum kalemler bir arada
 *       ANNOUNCEMENT_PUBLISHED -> apartmandaki (blok hedefliyse o bloklardaki) tum uyeler
 *       POLL_PUBLISHED         -> kat malikleri oylamasinda malikler, sakin oylamasinda tum uyeler
 *       LATE_FEE_POSTED        -> tazminat yazilan alt cariyi goren uyeler
 *       DUES_REMINDER          -> hatirlatilan alt cariyi goren uyeler (ilk kalem)
 *       TICKET_*               -> yonetim / gorevli / talep tarafi (modules/tickets/notifications.ts)
 *       OPERATIONS_DIGEST      -> gunluk ozet: yonetim tumu, gorevli kendi kalemleri
 *       GATE_COURIER_ARRIVED   -> bolumde oturan guncel uyeler; kurye kaydi okunur (beklemiyorsa yok)
 *       GATE_GUEST_ENTERED     -> gecisi olusturan sakin (hala oturuyorsa)  (modules/gate/notifications.ts)
 *       RESERVATION_*          -> rezervasyonu yapan sakin (hala uyeyse); gerekce ve ucret iadesinin
 *                                 guncel durumu rezervasyon kaydindan (modules/reservations/notifications.ts)
 *       ASSEMBLY_CALLED        -> cagri kaydindaki malik kullanicilar (hala apartman uyesiyse); toplanti
 *                                 iptal edildiyse / basladiysa kimse (modules/assemblies/notifications.ts)
 *       ASSEMBLY_CANCELLED / _RESCHEDULED -> toplantinin tum cagrilarindaki alicilar (hala uyeyse);
 *                                 kayit olayla uyusmuyorsa (eski erteleme, iptal edilmemis) kimse
 *       TENDER_PUBLISHED / _DECIDED / _CANCELLED -> apartmanin guncel uyeleri; ihalenin guncel durumu
 *                                 olayla uyusmuyorsa kimse. TENDER_REPLIED -> yanitlanan acik sorularin
 *                                 yazarlari (hala uyeyse) (modules/tenders/notifications.ts)
 *       SUBSCRIPTION_*         -> apartmanin guncel yoneticileri + yonetim firmasi (abonelik / lisans;
 *                                 tercih kategorisi `billing`; modules/subscriptions/notifications.ts)
 *       BULK_JOB_FINISHED      -> toplu isi baslatan yonetici (o gun aktif yonetim rolu varsa)
 *                                 (modules/bulkjobs/notifications.ts)
 *       RESTRUCTURE_REQUESTED  -> yonetim (yonetici + firma); RESTRUCTURE_APPROVED / _REJECTED -> talebi
 *                                 acan sakin; talebin guncel durumu olayla uyusmuyorsa veya sitede
 *                                 `admin.debtRestructure` kapaliysa kimse
 *                                 (modules/finance/planRequestNotifications.ts)
 *  4. Her aliciya `Notifier` ile bildirim gonderilir: NOTIFICATION_CHANNEL=log (yapilandirilmis
 *     log) veya ses (e-posta; tercih, adres ve alici bazli tekrar korumasi kanal icinde, bkz.
 *     modules/notifications/email.ts). SMS / WhatsApp ayni arayuzle eklenecek.
 *  5. Mobil bildirim (PUSH_CHANNEL=expo): ayni bildirimler alicinin aktif Expo cihazlarina push
 *     olarak da gider (push tercihi e-postadan bagimsiz; cihaz bazli `NOTIFPUSH#` tekrar korumasi;
 *     bkz. modules/notifications/push.ts). E-posta kanali hata verse de push denenir; hata olay
 *     sonunda firlatilir.
 *  5b. WhatsApp (Adim 4, WHATSAPP_PROVIDER=mock|meta): site `channels.whatsapp` aciksa ayni bildirimlerden
 *     onayli sablonu olanlar (aidat hatirlatma, yeni aidat, odeme alindi, gecikme, yoneticinin WhatsApp
 *     istedigi duyuru) acik riza veren sakinin numarasina gider (bkz. modules/whatsapp/channel.ts).
 *     Ek kanaldir: WhatsApp gitmese de e-posta ve push aynen gider; WhatsApp hatasi da olay sonunda
 *     firlatilir (alici bazli kayit ikinci mesaji engeller).
 *  6. Basariyla islenen olay icin `NOTIF#` kaydi yazilir (30 gun TTL).
 *  Site ozellik anahtari (Adim 1): olayin modulu sitede kapaliysa (oylama / genel kurul
 *  `modules.pollsAssemblies`, ihale `modules.tenders`) kimseye gonderilmez; olay islenmis sayilir (`skipped: feature_disabled`),
 *  zamanlanmis islerdeki kuralla ayni.
 * Hatali mesajlar `batchItemFailures` ile yalnizca kendileri yeniden denenir; 5 denemeden
 * sonra DLQ'ya duser (Terraform: maxReceiveCount = 5) ve alarm uretir.
 *
 * Bir alicinin gecici hatasinda olay yeniden denenir; e-posta kanali `NOTIFSENT#` kaydiyla
 * onceki alicilara ikinci kez gondermez (log kanalinda dis etki yoktur); push kanali da yalnizca
 * sonuclanmamis cihazlara tekrar gonderir.
 */

// ---------------------------------------------------------------------------
// SQS olay tipleri (yalnizca kullanilan alanlar)
// ---------------------------------------------------------------------------

export type SqsRecord = { messageId: string; body: string; receiptHandle?: string };
export type SqsEvent = { Records: SqsRecord[] };
export type SqsBatchResponse = { batchItemFailures: { itemIdentifier: string }[] };

// ---------------------------------------------------------------------------
// Ayristirma
// ---------------------------------------------------------------------------

export class InvalidEventError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidEventError';
  }
}

/**
 * Olay bilerek ertelendi (hata degil): kayit henuz son durumuna ulasmadi. Mesaj SQS gorunurluk
 * suresi sonunda yeniden teslim edilir; erteleme kosulu zamana baglidir (bkz. `refundSettling`).
 */
export class DeferredEventError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeferredEventError';
  }
}

export function parseDomainEvent(body: string): DomainEvent {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    throw new InvalidEventError('Mesaj govdesi JSON degil');
  }
  // Raw delivery kapaliysa SNS zarfi gelir: { Type: 'Notification', Message: '<json>' }
  if (isObject(raw) && raw.Type === 'Notification' && typeof raw.Message === 'string') {
    return parseDomainEvent(raw.Message);
  }
  if (!isObject(raw)) throw new InvalidEventError('Olay bir nesne olmalidir');
  const { eventId, type, apartmentId, payload } = raw;
  if (typeof eventId !== 'string' || !eventId) throw new InvalidEventError('eventId eksik');
  if (typeof type !== 'string' || !(EVENT_TYPES as readonly string[]).includes(type)) {
    throw new InvalidEventError(`Bilinmeyen olay turu: ${String(type)}`);
  }
  if (typeof apartmentId !== 'string' || !apartmentId) throw new InvalidEventError('apartmentId eksik');
  if (!isObject(payload)) throw new InvalidEventError('payload eksik');
  return raw as DomainEvent;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// ---------------------------------------------------------------------------
// Alici cozumleme (saf)
// ---------------------------------------------------------------------------

function isCurrent(m: UnitMembership, day: IsoDate): boolean {
  return m.status === 'active' && m.startDate <= day && (!m.endDate || m.endDate >= day);
}

const seesParty = (m: UnitMembership, party: LiableParty) => visibleParties(m).includes(party);

/** Kalem bu uyeye mi? Paydasa ozel kalemde (`userId`, Finans 2.1) yalnizca o paydas. */
const receives = (m: UnitMembership, item: { unitId: string; userId?: string }, party: LiableParty) =>
  m.unitId === item.unitId && seesParty(m, party) && (!item.userId || m.userId === item.userId);

/**
 * Worker'in olay icin ayrica okudugu kayitlar (payload kisisel veri / serbest metin tasimaz).
 * `now`: zamana bagli kurallar (kurye yanit suresi); verilmezse su an.
 */
export type NotificationRecords = {
  now?: Date;
  courier?: CourierSnapshot;
  booking?: BookingSnapshot;
  assemblyCall?: AssemblyCallSnapshot;
  assemblyNotice?: AssemblyNoticeSnapshot;
  tender?: TenderSnapshot;
  planRequest?: PlanRequestSnapshot;
};

/** Olaydan alici bazli bildirimleri uretir (ayni kullaniciya ayni olay icin tek bildirim). */
export function buildNotifications(
  event: DomainEvent,
  memberships: UnitMembership[],
  unitBlocks: Map<string, string>,
  day: IsoDate,
  roles: readonly ApartmentRole[] = [],
  records: NotificationRecords = {},
): Notification[] {
  const current = memberships.filter((m) => m.apartmentId === event.apartmentId && isCurrent(m, day));
  const out = new Map<string, Notification>();
  const add = (userId: string, template: NotificationTemplate, data: Notification['data']) => {
    if (!out.has(userId)) {
      out.set(userId, { eventId: event.eventId, apartmentId: event.apartmentId, userId, template, data });
    }
  };

  if (event.type === 'OPERATIONS_DIGEST') {
    return operationsDigestRecipients(event, roles, day).map((r) => ({ eventId: event.eventId, apartmentId: event.apartmentId, userId: r.userId, template: r.template, data: r.data }));
  }
  if (isBulkJobEvent(event)) {
    return bulkJobRecipients(event, roles, day).map((r) => ({ eventId: event.eventId, apartmentId: event.apartmentId, userId: r.userId, template: r.template, data: r.data }));
  }
  if (isGateEvent(event)) {
    return gateRecipients(event, memberships, day, { now: records.now ?? new Date(), ...('courier' in records ? { courier: records.courier } : {}) }).map((r) => ({
      eventId: event.eventId,
      apartmentId: event.apartmentId,
      userId: r.userId,
      template: r.template,
      data: r.data,
    }));
  }
  if (isReservationEvent(event)) {
    return reservationRecipients(event, memberships, day, records.booking).map((r) => ({
      eventId: event.eventId,
      apartmentId: event.apartmentId,
      userId: r.userId,
      template: r.template,
      data: r.data,
    }));
  }
  if (isAssemblyEvent(event)) {
    return assemblyCallRecipients(event, memberships, day, records.now ?? new Date(), records.assemblyCall).map((r) => ({
      eventId: event.eventId,
      apartmentId: event.apartmentId,
      userId: r.userId,
      template: r.template,
      data: r.data,
    }));
  }
  if (isAssemblyNoticeEvent(event)) {
    return assemblyNoticeRecipients(event, memberships, day, records.now ?? new Date(), records.assemblyNotice).map((r) => ({
      eventId: event.eventId,
      apartmentId: event.apartmentId,
      userId: r.userId,
      template: r.template,
      data: r.data,
    }));
  }
  if (isTenderEvent(event)) {
    return tenderRecipients(event, memberships, day, records.tender).map((r) => ({
      eventId: event.eventId,
      apartmentId: event.apartmentId,
      userId: r.userId,
      template: r.template,
      data: r.data,
    }));
  }
  if (isBillingEvent(event)) {
    return billingRecipients(event, roles, day).map((r) => ({
      eventId: event.eventId,
      apartmentId: event.apartmentId,
      userId: r.userId,
      template: r.template,
      data: r.data,
      ...(r.essential ? { essential: true } : {}),
    }));
  }
  if (isRestructureEvent(event)) {
    return restructureRecipients(event, memberships, roles, day, records.planRequest).map((r) => ({
      eventId: event.eventId,
      apartmentId: event.apartmentId,
      userId: r.userId,
      template: r.template,
      data: r.data,
    }));
  }
  if (isTicketEvent(event)) {
    return ticketRecipients(event, memberships, roles, day).map((r) => ({
      eventId: event.eventId,
      apartmentId: event.apartmentId,
      userId: r.userId,
      template: r.template,
      data: r.data,
    }));
  }

  switch (event.type) {
    case 'PAYMENT_RECEIVED': {
      const p = event.payload;
      // Ayrilan sakin/malik carisine tahsilat: ilk surumde ayrilan kisinin portal/bildirim erisimi
      // yok; dairenin bugunku sakinine de gitmemeli.
      if (p.receivableAccountId) break;
      for (const m of current) {
        if (m.unitId === p.unitId && seesParty(m, p.liableParty)) {
          add(m.userId, 'payment_received', {
            unitId: p.unitId,
            amount: p.amount,
            receiptNumber: p.receiptNumber,
            paidAt: p.paidAt,
          });
        }
      }
      break;
    }
    case 'DUE_GENERATED': {
      const p = event.payload;
      // Toplu tahakkuk kalemi: sakine kalem kalem degil, DUES_BATCH_SUMMARY ile tek ozet gider.
      if (p.mode === 'bulk' && p.batchId) break;
      for (const item of p.items) {
        for (const m of current) {
          if (receives(m, item, item.liableParty ?? p.liableParty)) {
            add(m.userId, 'due_generated', {
              unitId: item.unitId,
              amount: item.amount,
              dueDate: p.dueDate,
              description: p.description,
            });
          }
        }
      }
      break;
    }
    case 'DUES_BATCH_SUMMARY': {
      const p = event.payload;
      const perUser = new Map<string, NotificationLine[]>();
      for (const item of p.items) {
        for (const m of current) {
          if (receives(m, item, item.liableParty)) {
            const list = perUser.get(m.userId) ?? [];
            // Ayni kullanici ayni daireyi iki uyelikle gorse de kalem bir kez.
            if (!list.some((l) => l.unitId === item.unitId)) list.push({ unitId: item.unitId, amount: item.amount });
            perUser.set(m.userId, list);
          }
        }
      }
      for (const [userId, items] of perUser) {
        add(userId, 'dues_batch_summary', {
          batchId: p.batchId,
          description: p.description,
          dueDate: p.dueDate,
          total: items.reduce((sum, i) => sum + i.amount, 0),
          items,
        });
      }
      break;
    }
    case 'METER_PERIOD_REVERSED': {
      const p = event.payload;
      const perUser = new Map<string, NotificationLine[]>();
      for (const item of p.items) {
        for (const m of current) {
          if (receives(m, item, item.liableParty)) {
            const list = perUser.get(m.userId) ?? [];
            if (!list.some((l) => l.unitId === item.unitId)) list.push({ unitId: item.unitId, amount: item.amount });
            perUser.set(m.userId, list);
          }
        }
      }
      for (const [userId, items] of perUser) {
        add(userId, 'dues_reversed', { batchId: p.batchId, description: p.description, total: items.reduce((s, i) => s + i.amount, 0), items });
      }
      break;
    }
    case 'LATE_FEE_POSTED': {
      const p = event.payload;
      for (const item of p.items) {
        for (const m of current) {
          if (receives(m, item, item.liableParty)) {
            add(m.userId, 'late_fee_posted', { unitId: item.unitId, amount: item.amount, period: p.period });
          }
        }
      }
      break;
    }
    case 'DUES_REMINDER': {
      const p = event.payload;
      for (const item of p.items) {
        for (const m of current) {
          if (receives(m, item, item.liableParty)) {
            add(m.userId, `dues_reminder_${item.kind}`, { unitId: item.unitId, amount: item.amount, dueDate: item.dueDate });
          }
        }
      }
      break;
    }
    case 'ANNOUNCEMENT_PUBLISHED': {
      const p = event.payload;
      const blocks = new Set(p.blockIds);
      for (const m of current) {
        const blockId = unitBlocks.get(m.unitId);
        if (blocks.size === 0 || (blockId !== undefined && blocks.has(blockId))) {
          add(m.userId, 'announcement_published', {
            announcementId: p.announcementId,
            title: p.title,
            ...(p.whatsapp ? { whatsapp: 1 } : {}),
            ...(p.urgent ? { urgent: 1 } : {}),
          });
        }
      }
      break;
    }
    case 'POLL_PUBLISHED': {
      // Y1: kat malikleri oylamasi malik uyeliklerine, sakin oylamasi tum guncel uyelere.
      const p = event.payload;
      for (const m of current) {
        if (p.audience === 'residents' || m.relation === 'owner') {
          add(m.userId, 'poll_published', { pollId: p.pollId, title: p.title, audience: p.audience, opensAt: p.opensAt, closesAt: p.closesAt });
        }
      }
      break;
    }
  }
  return [...out.values()];
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

const PROCESSED_TTL_SECONDS = 30 * 24 * 3600;

/** Olay turu on eki -> modulun site ozellik anahtari (kapaliysa bildirim gitmez). */
const EVENT_FEATURES: [prefix: string, key: FeatureKey][] = [
  ['ASSEMBLY_', 'modules.pollsAssemblies'],
  ['TENDER_', 'modules.tenders'],
];
export const featureOfEvent = (type: string): FeatureKey | undefined => EVENT_FEATURES.find(([p]) => type.startsWith(p))?.[1];

export type WorkerDeps = {
  memberships: Pick<MembershipRepository, 'list'>;
  core: Pick<CoreRepository, 'listUnits'>;
  /** O1-2: talep olaylarinda yonetim / gorevli alicilari. */
  roles: Pick<ApartmentRoleRepository, 'list'>;
  /** Guvenlik kapisi: kurye kaydinin guncel durumu ve firmasi. */
  gate: Pick<GateRepository, 'get'>;
  /** Rezervasyon: gerekce / not ve ucret iadesinin guncel durumu. */
  reservations: Pick<ReservationRepository, 'getBooking'>;
  /** Genel kurul cagrisi: cagri kaydi (alicilar) ve toplantinin guncel durumu; iptal / ertelemede tum cagrilar. */
  assemblies: Pick<AssemblyRepository, 'get' | 'getCall' | 'listCalls'>;
  /** Ihale: guncel durum (bayat olay elenir) ve yanit olayinda yorumlar. */
  tenders: Pick<TenderRepository, 'get' | 'listComments'>;
  /** Yapilandirma talebi: guncel durum (bayat olay elenir), alici ve tutarlar. */
  planRequests: Pick<PlanRequestRepository, 'get'>;
  /**
   * Site ozellikleri (yalnizca modulu anahtarli olaylarda okunur): `admin.debtRestructure` kapaliysa
   * RESTRUCTURE_*, `modules.pollsAssemblies` kapaliysa ASSEMBLY_*, `modules.tenders` kapaliysa TENDER_* gonderilmez.
   */
  features: Pick<SiteFeatureReader, 'resolve'>;
  notifier: Notifier;
  /** Mobil bildirim kanali; null: kapali (PUSH_CHANNEL=off). */
  push: PushChannel | null;
  /** Adim 4: WhatsApp kanali; null: kapali (WHATSAPP_PROVIDER=disabled, varsayilan). */
  whatsapp: WhatsAppChannel | null;
  /** Etkin `channels.push`: site ayari VE abonelik plani (aboneligi olmayan / legacy: site ayari). */
  pushAllowed: (apartmentId: string) => Promise<boolean>;
  /**
   * Adim 6-2: site kurulum asamasinda mi (platform sihirbazi; "Kurulumu tamamla" oncesi)? Oyleyse
   * hicbir kanaldan bildirim gonderilmez (yarim veriyle sakinlere mesaj gitmesin); olay islenmis
   * sayilir ve kurulum bitince yeniden gonderilmez.
   */
  siteInSetup: (apartmentId: string) => Promise<boolean>;
  /** Olay daha once islendi mi? */
  isProcessed: (apartmentId: string, eventId: string) => Promise<boolean>;
  markProcessed: (apartmentId: string, eventId: string, info: { type: EventType; recipients: number }) => Promise<void>;
  now: () => Date;
  log: Pick<Console, 'info' | 'error'>;
};

const processedKey = (apartmentId: string, eventId: string) => ({
  PK: tenantPk(apartmentId),
  SK: skKey('NOTIF', eventId),
});

/**
 * Etkin `channels.push` (site ayari VE abonelik plani), konteyner icinde onbellekli (60 sn). Abonelik
 * sistemi kapaliyken / ayar okunamazken plan okunmaz (sifir etki); site anahtari okunamazsa push
 * acik kalir (abonelik oncesi davranis). Sistem aciksa abonelik okuma hatasi olayi yeniden denetir.
 */
export function createPushGate(source: {
  getSettings: () => Promise<{ enabled: boolean }>;
  getSubscription: (apartmentId: string) => Promise<Parameters<typeof entitlementOf>[0]>;
  getSiteFeatures: (apartmentId: string) => Promise<SiteFeatureSettings | undefined>;
  ttlMs?: number;
} = {
  getSettings: () => subscriptionRepository.getSettings(),
  getSubscription: (id) => subscriptionRepository.peekSubscription(id),
  getSiteFeatures: (id) => subscriptionRepository.peekSiteFeatures(id),
}) {
  const ttlMs = source.ttlMs ?? 60_000;
  const entitlements = createEntitlementReader({ getSubscription: source.getSubscription, getSettings: source.getSettings, ttlMs });
  const sites = new Map<string, { at: number; value: SiteFeatureSettings | undefined }>();
  return async (apartmentId: string): Promise<boolean> => {
    let site = sites.get(apartmentId);
    if (!site || Date.now() - site.at >= ttlMs) {
      try {
        site = { at: Date.now(), value: await source.getSiteFeatures(apartmentId) };
        sites.set(apartmentId, site);
      } catch {
        site = { at: Date.now(), value: undefined };
      }
    }
    return licensedFeatures(resolveFeatures(site.value), await entitlements.resolve(apartmentId))['channels.push'];
  };
}

/** Kurulum durumu okuyucu (konteyner icinde 30 sn onbellek; okunamazsa kurulumda DEGIL sayilir). */
export function createSiteSetupReader(getSite: (apartmentId: string) => Promise<Pick<Site, 'setup'> | undefined>, ttlMs = 30_000) {
  const cache = new Map<string, { at: number; value: boolean }>();
  return async (apartmentId: string): Promise<boolean> => {
    const hit = cache.get(apartmentId);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    const site = await getSite(apartmentId);
    const value = site ? isSiteInSetup(site) : false;
    cache.set(apartmentId, { at: Date.now(), value });
    return value;
  };
}

export function createNotificationWorker(overrides: Partial<WorkerDeps> = {}) {
  const now = overrides.now ?? (() => new Date());
  let pushGate: ((apartmentId: string) => Promise<boolean>) | undefined;
  let setupReader: ((apartmentId: string) => Promise<boolean>) | undefined;
  const deps: WorkerDeps = {
    memberships: membershipRepository,
    core: coreRepository,
    roles: apartmentRoleRepository,
    gate: gateRepository,
    reservations: reservationRepository,
    assemblies: assemblyRepository,
    tenders: tenderRepository,
    planRequests: planRequestRepository,
    // Sahte depolarla kurulan testler (core verilmis, ozellik okuyucu yok): eski davranis, tum ozellikler acik.
    features: overrides.features ?? (overrides.core ? legacySiteFeatureReader : createSiteFeatureReader({ getSite: (id) => coreRepository.getSite(id) })),
    // Sahte depolarla kurulan testler (core verilmis) veya veri deposu yoksa: kurulum kapisi yok (eski davranis).
    siteInSetup:
      overrides.siteInSetup ??
      (overrides.core
        ? async () => false
        : async (apartmentId) => {
            if (!process.env.DYNAMODB_TABLE_NAME) return false;
            setupReader ??= createSiteSetupReader((id) => coreRepository.getSite(id));
            return setupReader(apartmentId);
          }),
    notifier: overrides.notifier ?? createNotifierFromEnv(),
    push: overrides.push !== undefined ? overrides.push : createPushChannelFromEnv(process.env, { now }),
    whatsapp: overrides.whatsapp !== undefined ? overrides.whatsapp : createWhatsAppChannelFromEnv(process.env, { now }),
    // Etkin `channels.push` = site ayari VE abonelik plani (sistem kapaliyken / abonelik yoksa yalnizca
    // site ayari). Veri deposu yapilandirilmamissa (yalnizca test) acik; okuma hatasi olayi yeniden denetir.
    pushAllowed: async (apartmentId) => {
      if (!process.env.DYNAMODB_TABLE_NAME) return true;
      const gate = (pushGate ??= createPushGate());
      return gate(apartmentId);
    },
    isProcessed: async (apt, id) => Boolean(await getTenantItem(processedKey(apt, id))),
    markProcessed: async (apt, id, info) => {
      try {
        await putNewItem({
          ...processedKey(apt, id),
          entityType: 'NOTIFICATION_LOG',
          eventId: id,
          eventType: info.type,
          recipients: info.recipients,
          processedAt: now().toISOString(),
          ttl: Math.floor(now().getTime() / 1000) + PROCESSED_TTL_SECONDS,
        });
      } catch (err) {
        // Es zamanli ikinci teslim zaten isaretlemis: sorun degil.
        if (err instanceof DataAccessError && err.code === 'conflict') return;
        throw err;
      }
    },
    now,
    log: console,
    ...overrides,
  };

  const today = (): IsoDate =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(deps.now());

  type Outcome = {
    skipped: boolean;
    reason?: 'feature_disabled' | 'site_in_setup';
    recipients: number;
    sent?: number;
    skippedRecipients?: Record<string, number>;
    push?: PushOutcome;
    whatsapp?: WhatsAppOutcome;
  };

  /** Olayin ihtiyac duydugu kayitlar (yalnizca ilgili olay turlerinde okunur). */
  async function recordsFor(event: DomainEvent): Promise<NotificationRecords> {
    if (event.type === 'GATE_COURIER_ARRIVED') {
      const { courierId } = event.payload;
      const c = await deps.gate.get<Courier>(event.apartmentId, gateKeys.courier(event.apartmentId, courierId).SK);
      return { now: deps.now(), courier: c && c.apartmentId === event.apartmentId ? { courierId: c.courierId, unitId: c.unitId, status: c.status, ...(c.company ? { company: c.company } : {}) } : null };
    }
    if (isReservationEvent(event)) {
      const b = await deps.reservations.getBooking(event.apartmentId, event.payload.bookingId);
      return {
        now: deps.now(),
        booking:
          b && b.apartmentId === event.apartmentId
            ? {
                bookingId: b.bookingId,
                unitId: b.unitId,
                status: b.status,
                feeStatus: b.fee.status,
                ...(b.fee.error ? { feeError: true } : {}),
                ...(b.decisionNote ? { decisionNote: b.decisionNote } : {}),
                ...(b.cancelReason ? { cancelReason: b.cancelReason } : {}),
                ...(b.cancelledAt ? { cancelledAt: b.cancelledAt } : {}),
              }
            : null,
      };
    }
    if (isAssemblyEvent(event)) {
      const { assemblyId, callSeq } = event.payload;
      const [a, call] = await Promise.all([deps.assemblies.get(event.apartmentId, assemblyId), deps.assemblies.getCall(event.apartmentId, assemblyId, callSeq)]);
      return {
        now: deps.now(),
        assemblyCall:
          a && call && a.apartmentId === event.apartmentId && call.apartmentId === event.apartmentId
            ? {
                assemblyId,
                seq: call.seq,
                status: a.status,
                scheduledAt: a.scheduledAt,
                recipientUserIds: call.recipientUserIds,
                ...(a.calls?.find((c) => c.seq === call.seq)?.meetingHash ? { callMeetingHash: a.calls.find((c) => c.seq === call.seq)?.meetingHash } : {}),
                currentMeetingHash: meetingHash(a),
              }
            : null,
      };
    }
    if (isAssemblyNoticeEvent(event)) {
      const { assemblyId } = event.payload;
      const [a, calls] = await Promise.all([deps.assemblies.get(event.apartmentId, assemblyId), deps.assemblies.listCalls(event.apartmentId, assemblyId)]);
      return {
        now: deps.now(),
        assemblyNotice:
          a && a.apartmentId === event.apartmentId
            ? {
                assemblyId,
                status: a.status,
                kind: a.kind,
                scheduledAt: a.scheduledAt,
                ...(a.location ? { location: a.location } : {}),
                ...(a.onlineUrl ? { onlineUrl: a.onlineUrl } : {}),
                ...(a.cancelReason ? { cancelReason: a.cancelReason } : {}),
                ...(a.secondMeetingPlan ? { secondMeetingPlan: a.secondMeetingPlan } : {}),
                reschedules: a.reschedules ?? [],
                currentMeetingHash: meetingHash(a),
                recipientUserIds: [...new Set(calls.filter((c) => c.apartmentId === event.apartmentId).flatMap((c) => c.recipientUserIds))],
              }
            : null,
      };
    }
    if (isTenderEvent(event)) {
      const { tenderId } = event.payload;
      const [t, comments] = await Promise.all([
        deps.tenders.get(event.apartmentId, tenderId),
        event.type === 'TENDER_REPLIED' ? deps.tenders.listComments(event.apartmentId, tenderId) : Promise.resolve(undefined),
      ]);
      return { now: deps.now(), tender: t && t.apartmentId === event.apartmentId ? { tender: t, ...(comments ? { comments: comments.filter((c) => c.apartmentId === event.apartmentId) } : {}) } : null };
    }
    if (isRestructureEvent(event)) {
      // Borc yapilandirma sitede kapatildiysa (sonradan da olsa) talep bildirimi gitmez.
      if (!(await deps.features.resolve(event.apartmentId))['admin.debtRestructure']) return { now: deps.now(), planRequest: null };
      const r = await deps.planRequests.get(event.apartmentId, event.payload.requestId);
      return { now: deps.now(), planRequest: r && r.apartmentId === event.apartmentId ? r : null };
    }
    return { now: deps.now() };
  }

  async function processEvent(event: DomainEvent): Promise<Outcome> {
    if (await deps.isProcessed(event.apartmentId, event.eventId)) {
      return { skipped: true, recipients: 0 };
    }
    if (await deps.siteInSetup(event.apartmentId)) {
      await deps.markProcessed(event.apartmentId, event.eventId, { type: event.type, recipients: 0 });
      return { skipped: true, reason: 'site_in_setup', recipients: 0 };
    }
    const feature = featureOfEvent(event.type);
    if (feature && !(await deps.features.resolve(event.apartmentId))[feature]) {
      await deps.markProcessed(event.apartmentId, event.eventId, { type: event.type, recipients: 0 });
      return { skipped: true, reason: 'feature_disabled', recipients: 0 };
    }
    const memberships = await deps.memberships.list(event.apartmentId);
    const unitBlocks =
      event.type === 'ANNOUNCEMENT_PUBLISHED' && event.payload.blockIds.length > 0
        ? new Map((await deps.core.listUnits(event.apartmentId)).map((u) => [u.unitId, u.blockId]))
        : new Map<string, string>();

    const roles =
      isTicketEvent(event) || event.type === 'OPERATIONS_DIGEST' || isBillingEvent(event) || isBulkJobEvent(event) || event.type === 'RESTRUCTURE_REQUESTED'
        ? await deps.roles.list(event.apartmentId)
        : [];
    const records = await recordsFor(event);
    // Yonetim iptalinin hemen ardindaki ucret iadesi henuz yazilmadiysa sonucu beklenir (sinirli).
    if (refundSettling(event, records.booking, deps.now())) throw new DeferredEventError('Ucret iadesi sonucu bekleniyor');
    // Tercih kategorisi olay turunden (kanal kullanicinin kapattigi kategoriyi atlar).
    const category = categoryOfEvent(event.type);
    const notifications = buildNotifications(event, memberships, unitBlocks, today(), roles, records).map((n) => (category && !n.category ? { ...n, category } : n));
    let sent = 0;
    const skippedRecipients: Record<string, number> = {};
    let failure: unknown;
    try {
      for (const n of notifications) {
        // Hata firlatirsa olay yeniden denenir (gonderilmis alicilar kanalda atlanir).
        const result: DeliveryResult | void = await deps.notifier.send(n);
        if (!result || result.status === 'sent') sent++;
        else skippedRecipients[result.reason] = (skippedRecipients[result.reason] ?? 0) + 1;
      }
    } catch (err) {
      failure = err;
    }
    // Push ayri saglayici: e-posta hatasi (or. SES kisitlamasi) push'u geciktirmez. Iki kanal da
    // gonderdiklerini kaydettigi icin yeniden denemede yalnizca kalanlar gider.
    let push: PushOutcome | undefined;
    // Abonelik plani mobil bildirimi kapsamiyorsa push gonderilmez (e-posta etkilenmez).
    if (deps.push && notifications.length > 0 && (await deps.pushAllowed(event.apartmentId))) {
      try {
        push = await deps.push.deliver(event.apartmentId, event.eventId, notifications);
      } catch (err) {
        failure ??= err;
      }
    }
    // WhatsApp ek kanal: e-posta / push hatasindan bagimsiz denenir; kendi hatasi da diger kanallari
    // geri almaz (alici bazli kayitlar sayesinde yeniden denemede yalnizca kalanlar gider).
    let whatsapp: WhatsAppOutcome | undefined;
    if (deps.whatsapp && notifications.length > 0) {
      try {
        whatsapp = await deps.whatsapp.deliver(event.apartmentId, event.eventId, notifications);
      } catch (err) {
        failure ??= err;
      }
    }
    if (failure) throw failure;
    await deps.markProcessed(event.apartmentId, event.eventId, { type: event.type, recipients: notifications.length });
    return { skipped: false, recipients: notifications.length, sent, skippedRecipients, ...(push ? { push } : {}), ...(whatsapp ? { whatsapp } : {}) };
  }

  return async (sqsEvent: SqsEvent): Promise<SqsBatchResponse> => {
    const failures: SqsBatchResponse['batchItemFailures'] = [];
    for (const record of sqsEvent.Records ?? []) {
      let event: DomainEvent | undefined;
      try {
        event = parseDomainEvent(record.body);
        const result = await processEvent(event);
        deps.log.info(
          JSON.stringify({
            msg: 'event_processed',
            messageId: record.messageId,
            eventId: event.eventId,
            type: event.type,
            apartmentId: event.apartmentId,
            channel: deps.notifier.channel,
            ...result,
          }),
        );
      } catch (err) {
        if (err instanceof DeferredEventError) {
          deps.log.info(JSON.stringify({ msg: 'event_deferred', messageId: record.messageId, eventId: event?.eventId, type: event?.type, reason: err.message }));
          failures.push({ itemIdentifier: record.messageId });
          continue;
        }
        deps.log.error(
          JSON.stringify({
            msg: 'event_failed',
            messageId: record.messageId,
            eventId: event?.eventId,
            type: event?.type,
            error: err instanceof Error ? `${err.name}: ${err.message}` : 'unknown',
          }),
        );
        failures.push({ itemIdentifier: record.messageId });
      }
    }
    return { batchItemFailures: failures };
  };
}

/**
 * Lambda giris noktasi: SQS bildirim kuyrugu (event source mapping) ve SES geri bildirim SNS topic'i
 * (infra/ses_feedback.tf; Lambda aboneligi, asenkron cagri). SNS kaydi gelirse geri donus / sikayet
 * engeli yazilir (modules/notifications/suppressions.ts), aksi halde bildirim olaylari islenir.
 */
export function createWorkerEntry(
  deps: { sqs?: (e: SqsEvent) => Promise<SqsBatchResponse>; suppressions?: Pick<SuppressionService, 'record'>; sesFeedbackTopicArn?: string } = {},
) {
  let sqs = deps.sqs;
  let suppressions = deps.suppressions;
  return async (event: SqsEvent | SnsLambdaEvent): Promise<SqsBatchResponse | Awaited<ReturnType<typeof handleSesFeedback>>> => {
    if (isSnsEvent(event)) {
      suppressions ??= createSuppressionService({ store: createDynamoSuppressionStore() });
      // Yalnizca yapilandirilmis SES geri bildirim topic'i (infra/worker.tf SES_FEEDBACK_TOPIC_ARN).
      return handleSesFeedback(event, { service: suppressions, topicArn: deps.sesFeedbackTopicArn ?? process.env.SES_FEEDBACK_TOPIC_ARN });
    }
    sqs ??= createNotificationWorker();
    return sqs(event as SqsEvent);
  };
}

/** Lambda giris noktasi (Terraform: handler = "notification-worker.handler"). */
// Adim 8-3: loglarda kisisel veri maskelenir (Lambda giris noktasi).
installLogMasking();
export const handler = createWorkerEntry();
