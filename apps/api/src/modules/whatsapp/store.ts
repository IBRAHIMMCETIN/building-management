import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { DataAccessError, getDynamo, getTenantItem, putNewItem, queryTenantAll, skKey, tenantPk, toDataAccessError } from '../../config/dynamodb.js';
import type { WhatsAppTemplateName } from './templates.js';

/**
 * Adim 4 - WhatsApp gonderim / teslim kayitlari (DynamoDB, tek tablo). Hepsi ekleme-tabanli:
 * silme YOK; eski kayitlar TTL ile (90 gun) duser.
 *
 *  - Teslim kaydi (alici + olay basina bir tane):
 *      PK=APT#<site>  SK=WADLV#<eventId>#<userId>
 *    Sonuc: `sent` (Meta kabul etti; webhook ile `delivered` / `read` / `failed`e ilerler), `failed`
 *    (gonderimde kalici red) veya `skipped` (izin yok, numara yok / gecersiz, sablon yok, reklam).
 *    Kayit varsa olay yeniden islense de bu aliciya ikinci mesaj GITMEZ.
 *  - Deneme kilidi (mukerrer gonderim korumasi; yalnizca PutItem + attribute_not_exists):
 *      SK=WATRY#<eventId>#<userId>#A<n>   n. deneme basladi
 *      SK=WATRY#<eventId>#<userId>#R<n>   n. deneme mesaj GITMEDEN gecici hatayla bitti (serbest)
 *    Serbest birakilmamis bir deneme varsa (calisiyor ya da sonucu bilinmiyor) yeni deneme
 *    baslatilmaz: Meta istek basina idempotency anahtari sunmadigi icin "en fazla bir kez" tercih edilir.
 *  - Mesaj kimligi dizini (webhook icin; apartmana kilitli degil, yalnizca kimlik tasir):
 *      PK=WAMSG#<wamid>  SK=WAMSG            -> { apartmentId, eventId, userId }
 *      PK=WAMSG#<wamid>  SK=STATUS#<durum>   webhook durum gunlugu (durum basina bir kez; Meta'nin
 *                                            yeniden gonderdigi ayni durum kosullu yazimla elenir)
 */

const TTL_SECONDS = 90 * 24 * 3600;
const MESSAGE_ID = /^[A-Za-z0-9._=:+/-]{1,256}$/;

export const WHATSAPP_DELIVERY_STATUSES = ['sent', 'delivered', 'read', 'failed', 'skipped'] as const;
export type WhatsAppDeliveryStatus = (typeof WHATSAPP_DELIVERY_STATUSES)[number];
export type WebhookStatus = 'sent' | 'delivered' | 'read' | 'failed';

/** Durum ilerleme sirasi: geri gitmez (gec gelen `sent`, `read`'i ezmez). */
export const STATUS_RANK: Record<WebhookStatus, number> = { sent: 1, delivered: 2, read: 3, failed: 4 };

export type WhatsAppSkipReason =
  | 'no_consent'
  | 'opted_out'
  | 'no_phone'
  | 'invalid_phone'
  | 'no_template'
  | 'not_requested'
  | 'blocked_content'
  | 'rejected';

export type WhatsAppDelivery = {
  apartmentId: string;
  eventId: string;
  userId: string;
  status: WhatsAppDeliveryStatus;
  template?: WhatsAppTemplateName;
  reason?: WhatsAppSkipReason;
  messageId?: string;
  errorCode?: string;
  at: string;
  statusAt?: string;
};

export type MessageRef = { apartmentId: string; eventId: string; userId: string };

export type WhatsAppStore = {
  getDelivery(apartmentId: string, eventId: string, userId: string): Promise<WhatsAppDelivery | undefined>;
  /** Yeni deneme kilidi; serbest olmayan deneme varsa veya es zamanli alindiysa `undefined`. */
  claim(apartmentId: string, eventId: string, userId: string): Promise<number | undefined>;
  /** Mesaj GITMEDEN biten denemeyi serbest birakir (sonraki teslimde yeniden denenir). */
  release(apartmentId: string, eventId: string, userId: string, attempt: number, code: string): Promise<void>;
  /** Teslim kaydini (ve `sent` ise mesaj kimligi dizinini) yazar; kayit zaten varsa sessizce gecer. */
  recordDelivery(delivery: WhatsAppDelivery): Promise<void>;
  findMessage(messageId: string): Promise<MessageRef | undefined>;
  /** Durum gunlugune ekler; ayni (mesaj, durum) daha once yazildiysa `false`. */
  appendStatus(messageId: string, status: WebhookStatus, info: { at: string; errorCode?: string }): Promise<boolean>;
  /** Teslim kaydinin son durumunu ilerletir; daha ileri bir durum zaten varsa `false`. */
  advanceStatus(ref: MessageRef, status: WebhookStatus, info: { at: string; errorCode?: string }): Promise<boolean>;
  listDeliveries(apartmentId: string, eventId: string): Promise<WhatsAppDelivery[]>;
};

export const whatsappKeys = {
  delivery: (apartmentId: string, eventId: string, userId: string) => ({ PK: tenantPk(apartmentId), SK: skKey('WADLV', eventId, userId) }),
  deliveryPrefix: (eventId: string) => `${skKey('WADLV', eventId)}#`,
  attemptPrefix: (eventId: string, userId: string) => `${skKey('WATRY', eventId, userId)}#`,
  attempt: (apartmentId: string, eventId: string, userId: string, kind: 'A' | 'R', n: number) => ({
    PK: tenantPk(apartmentId),
    SK: skKey('WATRY', eventId, userId, `${kind}${n}`),
  }),
  message: (messageId: string) => {
    if (!MESSAGE_ID.test(messageId)) throw new Error('Gecersiz WhatsApp mesaj kimligi');
    return { PK: `WAMSG#${messageId}`, SK: 'WAMSG' as const };
  },
  status: (messageId: string, status: WebhookStatus) => {
    if (!MESSAGE_ID.test(messageId)) throw new Error('Gecersiz WhatsApp mesaj kimligi');
    return { PK: `WAMSG#${messageId}`, SK: `STATUS#${status}` };
  },
};

export const isValidMessageId = (v: unknown): v is string => typeof v === 'string' && MESSAGE_ID.test(v);

/** Deneme kayitlarindan sonraki deneme numarasi; serbest olmayan deneme varsa `undefined`. */
export function nextAttempt(sortKeys: readonly string[]): number | undefined {
  const started = new Set<number>();
  const released = new Set<number>();
  for (const sk of sortKeys) {
    const m = /#([AR])(\d+)$/.exec(sk);
    if (!m) continue;
    (m[1] === 'A' ? started : released).add(Number(m[2]));
  }
  for (const n of started) if (!released.has(n)) return undefined;
  return started.size === 0 ? 1 : Math.max(...started) + 1;
}

async function putIgnoringConflict(item: { PK: string; SK: string; [k: string]: unknown }): Promise<boolean> {
  try {
    await putNewItem(item);
    return true;
  } catch (err) {
    if (err instanceof DataAccessError && err.code === 'conflict') return false;
    throw err;
  }
}

export function createDynamoWhatsAppStore(now: () => Date = () => new Date()): WhatsAppStore {
  const ttl = () => Math.floor(now().getTime() / 1000) + TTL_SECONDS;
  return {
    async getDelivery(apartmentId, eventId, userId) {
      return getTenantItem<WhatsAppDelivery>(whatsappKeys.delivery(apartmentId, eventId, userId));
    },
    async claim(apartmentId, eventId, userId) {
      const items = await queryTenantAll<{ SK: string }>(apartmentId, whatsappKeys.attemptPrefix(eventId, userId), { ConsistentRead: true, ProjectionExpression: 'SK' });
      const n = nextAttempt(items.map((i) => i.SK));
      if (n === undefined) return undefined;
      const ok = await putIgnoringConflict({
        ...whatsappKeys.attempt(apartmentId, eventId, userId, 'A', n),
        entityType: 'WHATSAPP_ATTEMPT',
        eventId,
        userId,
        attempt: n,
        at: now().toISOString(),
        ttl: ttl(),
      });
      return ok ? n : undefined;
    },
    async release(apartmentId, eventId, userId, attempt, code) {
      await putIgnoringConflict({
        ...whatsappKeys.attempt(apartmentId, eventId, userId, 'R', attempt),
        entityType: 'WHATSAPP_ATTEMPT_RELEASE',
        eventId,
        userId,
        attempt,
        code,
        at: now().toISOString(),
        ttl: ttl(),
      });
    },
    async recordDelivery(d) {
      if (d.status === 'sent' && d.messageId) {
        // Dizin once: teslim kaydi yazilmadan cokerse webhook yine eslesir.
        await putIgnoringConflict({
          ...whatsappKeys.message(d.messageId),
          entityType: 'WHATSAPP_MESSAGE',
          apartmentId: d.apartmentId,
          eventId: d.eventId,
          userId: d.userId,
          at: d.at,
          ttl: ttl(),
        });
      }
      await putIgnoringConflict({
        ...whatsappKeys.delivery(d.apartmentId, d.eventId, d.userId),
        entityType: 'WHATSAPP_DELIVERY',
        ...d,
        ...(d.status === 'sent' ? { waRank: STATUS_RANK.sent } : {}),
        ttl: ttl(),
      });
    },
    async findMessage(messageId) {
      const item = await getTenantItem<MessageRef>(whatsappKeys.message(messageId));
      return item ? { apartmentId: item.apartmentId, eventId: item.eventId, userId: item.userId } : undefined;
    },
    async appendStatus(messageId, status, info) {
      return putIgnoringConflict({
        ...whatsappKeys.status(messageId, status),
        entityType: 'WHATSAPP_STATUS',
        status,
        at: info.at,
        ...(info.errorCode ? { errorCode: info.errorCode } : {}),
        receivedAt: now().toISOString(),
        ttl: ttl(),
      });
    },
    async advanceStatus(ref, status, info) {
      const { client, tableName } = getDynamo();
      try {
        await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: whatsappKeys.delivery(ref.apartmentId, ref.eventId, ref.userId),
            UpdateExpression: `SET #st = :st, waRank = :rank, statusAt = :at${info.errorCode ? ', errorCode = :ec' : ''}`,
            ConditionExpression: 'attribute_exists(PK) AND (attribute_not_exists(waRank) OR waRank < :rank)',
            ExpressionAttributeNames: { '#st': 'status' },
            ExpressionAttributeValues: { ':st': status, ':rank': STATUS_RANK[status], ':at': info.at, ...(info.errorCode ? { ':ec': info.errorCode } : {}) },
          }),
        );
        return true;
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) return false;
        throw toDataAccessError(err);
      }
    },
    async listDeliveries(apartmentId, eventId) {
      return queryTenantAll<WhatsAppDelivery>(apartmentId, whatsappKeys.deliveryPrefix(eventId));
    },
  };
}

/** Bellek ici depo (testler ve yerel calisma). Ayni sozlesme, ayni kosullar. */
export function createMemoryWhatsAppStore(): WhatsAppStore & { items: Map<string, Record<string, unknown>> } {
  const items = new Map<string, Record<string, unknown>>();
  const k = (key: { PK: string; SK: string }) => `${key.PK}|${key.SK}`;
  const putNew = (key: { PK: string; SK: string }, value: Record<string, unknown>) => {
    if (items.has(k(key))) return false;
    items.set(k(key), { ...key, ...value });
    return true;
  };
  return {
    items,
    async getDelivery(a, e, u) {
      return items.get(k(whatsappKeys.delivery(a, e, u))) as WhatsAppDelivery | undefined;
    },
    async claim(a, e, u) {
      const prefix = `${tenantPk(a)}|${whatsappKeys.attemptPrefix(e, u)}`;
      const sks = [...items.keys()].filter((key) => key.startsWith(prefix)).map((key) => key.split('|')[1] as string);
      const n = nextAttempt(sks);
      if (n === undefined) return undefined;
      return putNew(whatsappKeys.attempt(a, e, u, 'A', n), { attempt: n }) ? n : undefined;
    },
    async release(a, e, u, attempt, code) {
      putNew(whatsappKeys.attempt(a, e, u, 'R', attempt), { attempt, code });
    },
    async recordDelivery(d) {
      if (d.status === 'sent' && d.messageId) putNew(whatsappKeys.message(d.messageId), { apartmentId: d.apartmentId, eventId: d.eventId, userId: d.userId });
      putNew(whatsappKeys.delivery(d.apartmentId, d.eventId, d.userId), { ...d, ...(d.status === 'sent' ? { waRank: STATUS_RANK.sent } : {}) });
    },
    async findMessage(id) {
      const item = items.get(k(whatsappKeys.message(id)));
      return item ? { apartmentId: item.apartmentId as string, eventId: item.eventId as string, userId: item.userId as string } : undefined;
    },
    async appendStatus(id, status, info) {
      return putNew(whatsappKeys.status(id, status), { status, ...info });
    },
    async advanceStatus(ref, status, info) {
      const item = items.get(k(whatsappKeys.delivery(ref.apartmentId, ref.eventId, ref.userId)));
      if (!item) return false;
      const rank = typeof item.waRank === 'number' ? item.waRank : 0;
      if (rank >= STATUS_RANK[status]) return false;
      Object.assign(item, { status, waRank: STATUS_RANK[status], statusAt: info.at, ...(info.errorCode ? { errorCode: info.errorCode } : {}) });
      return true;
    },
    async listDeliveries(a, e) {
      const prefix = `${tenantPk(a)}|${whatsappKeys.deliveryPrefix(e)}`;
      return [...items.entries()].filter(([key]) => key.startsWith(prefix)).map(([, v]) => v as unknown as WhatsAppDelivery);
    },
  };
}

export type WhatsAppDeliverySummary = {
  total: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  skipped: number;
  /** Atlama nedenleri (yonetici ekraninda "ulasilamadi" ayrintisi; kisi adi yok). */
  skippedReasons: Partial<Record<WhatsAppSkipReason, number>>;
};

/** Yonetici ozeti: yalnizca sayilar (alici kimligi / numara donmez). */
export function summarizeDeliveries(deliveries: readonly WhatsAppDelivery[]): WhatsAppDeliverySummary {
  const out: WhatsAppDeliverySummary = { total: 0, sent: 0, delivered: 0, read: 0, failed: 0, skipped: 0, skippedReasons: {} };
  for (const d of deliveries) {
    if (!(WHATSAPP_DELIVERY_STATUSES as readonly string[]).includes(d.status)) continue;
    out.total++;
    out[d.status]++;
    if (d.status === 'skipped' && d.reason) out.skippedReasons[d.reason] = (out.skippedReasons[d.reason] ?? 0) + 1;
  }
  return out;
}
