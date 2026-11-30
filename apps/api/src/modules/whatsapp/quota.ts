import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { GetCommand, QueryCommand, type QueryCommandOutput, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { getDynamo, putNewItem, toDataAccessError, DataAccessError } from '../../config/dynamodb.js';
import type { NotificationCategory } from '../notifications/categories.js';
import type { WhatsAppMessage } from './templates.js';

/**
 * Adim 5a - WhatsApp gunluk gonderim kotasi ve ertesi gune kayan mesajlar.
 *
 * Meta, dogrulanmamis isletme hesabinda isletmenin baslattigi gorusmeleri 24 saatte 250 FARKLI
 * aliciyla sinirlar. Kota Istanbul takvim gunu basina farkli kullanici sayisidir (yaklasik ama
 * tutucu): ayni kullaniciya ayni gun giden ikinci mesaj kotadan dusmez.
 *
 *   PK = `WAQUOTA#<gun>`  SK = `COUNT`        o gun kotaya yazilan farkli alici sayisi
 *   PK = `WAQUOTA#<gun>`  SK = `U#<userId>`   alici o gun sayildi (numara degil kullanici kimligi)
 *   PK = `WADEFER#<gun>`  SK = `<apt>#<olay>#<kullanici>`   o gunun sabahi gonderilecek mesaj
 *
 * Giris kodlari (OTP) icin `otpReserve` kadar pay ayrilir: bildirimler `dailyLimit - otpReserve`
 * sinirinda durur; giris kodu kotaya hic TAKILMAZ (pay bitse de gonderilir, sayilir, alarm metrigi).
 * Kotayi asan bildirim kaybolmaz: ertesi gunun `WADEFER#` kaydina yazilir, scheduler'in
 * `whatsapp_deferred` isi sabah gonderir (teslim kaydi / deneme kilidi mukerrerligi onler).
 * `dailyLimit = 0`: kota kapali (dogrulanmis hesap), hicbir kayit yazilmaz.
 */

export type QuotaKind = 'notification' | 'otp';

export type QuotaConfig = { dailyLimit: number; otpReserve: number };

export type QuotaDecision = { allowed: boolean; day: string; count?: number; nearLimit?: boolean };

export type WhatsAppQuota = {
  readonly config: QuotaConfig;
  consume(userId: string, kind: QuotaKind, now: Date): Promise<QuotaDecision>;
};

export type DeferredMessage = {
  apartmentId: string;
  eventId: string;
  userId: string;
  category?: NotificationCategory;
  message: WhatsAppMessage;
  /** Ilk erteleme gunu (tekrar ertelenirse korunur). */
  firstDeferredOn: string;
  /**
   * Adim 6-5: dogrudan gonderim (davet, numara degisti): alici numarasi (E.164). Rıza / kategori
   * kapisindan gecmez; kayit TTL ile duser.
   */
  phone?: string;
};

export type DeferredStore = {
  put(day: string, record: DeferredMessage): Promise<boolean>;
  list(day: string): Promise<DeferredMessage[]>;
};

const DAY = 86_400_000;
export const istanbulDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(d);
export const nextIstanbulDay = (d: Date) => istanbulDay(new Date(d.getTime() + DAY));
const ttlAfterDays = (day: string, days: number) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000) + days * 86_400;

export const quotaKeys = {
  count: (day: string) => ({ PK: `WAQUOTA#${day}`, SK: 'COUNT' }),
  user: (day: string, userId: string) => ({ PK: `WAQUOTA#${day}`, SK: `U#${userId}` }),
  deferred: (day: string, r: Pick<DeferredMessage, 'apartmentId' | 'eventId' | 'userId'>) => ({ PK: `WADEFER#${day}`, SK: `${r.apartmentId}#${r.eventId}#${r.userId}` }),
};

function int(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} negatif olmayan tam sayi olmali`);
  return n;
}

export function loadQuotaConfig(env: NodeJS.ProcessEnv = process.env): QuotaConfig {
  const dailyLimit = int(env, 'WHATSAPP_DAILY_RECIPIENT_LIMIT', 250);
  const otpReserve = int(env, 'WHATSAPP_OTP_RESERVE', 50);
  if (dailyLimit > 0 && otpReserve >= dailyLimit) throw new Error('WHATSAPP_OTP_RESERVE gunluk sinirdan kucuk olmali');
  return { dailyLimit, otpReserve };
}

/** `nearLimit`: gunluk sinirin %90'i asildi (WhatsAppQuotaNearLimit metrigi). */
const near = (count: number, cfg: QuotaConfig) => cfg.dailyLimit > 0 && count >= Math.ceil(cfg.dailyLimit * 0.9);

export function createDynamoWhatsAppQuota(config: QuotaConfig = loadQuotaConfig()): WhatsAppQuota {
  return {
    config,
    async consume(userId, kind, now) {
      const day = istanbulDay(now);
      if (config.dailyLimit === 0) return { allowed: true, day };
      const { client, tableName } = getDynamo();
      const ttl = ttlAfterDays(day, 3);
      const cap = config.dailyLimit - config.otpReserve;
      try {
        await client.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Put: {
                  TableName: tableName,
                  Item: { ...quotaKeys.user(day, userId), entityType: 'WHATSAPP_QUOTA_USER', kind, ttl },
                  ConditionExpression: 'attribute_not_exists(PK)',
                },
              },
              {
                Update: {
                  TableName: tableName,
                  Key: quotaKeys.count(day),
                  UpdateExpression: 'ADD #n :one SET #et = :et, #ttl = if_not_exists(#ttl, :ttl)',
                  ...(kind === 'notification' ? { ConditionExpression: 'attribute_not_exists(#n) OR #n < :cap' } : {}),
                  ExpressionAttributeNames: { '#n': 'count', '#et': 'entityType', '#ttl': 'ttl' },
                  ExpressionAttributeValues: { ':one': 1, ':et': 'WHATSAPP_QUOTA', ':ttl': ttl, ...(kind === 'notification' ? { ':cap': cap } : {}) },
                },
              },
            ],
          }),
        );
      } catch (err) {
        if (err instanceof TransactionCanceledException) {
          const [userReason, countReason] = err.CancellationReasons ?? [];
          // Bu kullanici bugun zaten sayildi: kotadan dusmez.
          if (userReason?.Code === 'ConditionalCheckFailed') return { allowed: true, day };
          if (countReason?.Code === 'ConditionalCheckFailed') return { allowed: false, day, count: cap, nearLimit: near(cap, config) };
        }
        throw toDataAccessError(err);
      }
      const out = await client.send(new GetCommand({ TableName: tableName, Key: quotaKeys.count(day), ProjectionExpression: '#n', ExpressionAttributeNames: { '#n': 'count' } }));
      const count = Number(out.Item?.count ?? 0);
      return { allowed: true, day, count, nearLimit: near(count, config) };
    },
  };
}

/** Bellek ici kota (testler / yerel). */
export function createMemoryWhatsAppQuota(config: QuotaConfig): WhatsAppQuota & { counted: Map<string, Set<string>> } {
  const counted = new Map<string, Set<string>>();
  return {
    config,
    counted,
    async consume(userId, kind, now) {
      const day = istanbulDay(now);
      if (config.dailyLimit === 0) return { allowed: true, day };
      const users = counted.get(day) ?? new Set<string>();
      counted.set(day, users);
      if (users.has(userId)) return { allowed: true, day, count: users.size };
      if (kind === 'notification' && users.size >= config.dailyLimit - config.otpReserve) return { allowed: false, day, count: users.size, nearLimit: near(users.size, config) };
      users.add(userId);
      return { allowed: true, day, count: users.size, nearLimit: near(users.size, config) };
    },
  };
}

export function createDynamoDeferredStore(): DeferredStore {
  return {
    async put(day, record) {
      try {
        await putNewItem({ ...quotaKeys.deferred(day, record), entityType: 'WHATSAPP_DEFERRED', day, ...record, ttl: ttlAfterDays(day, 7) });
        return true;
      } catch (err) {
        if (err instanceof DataAccessError && err.code === 'conflict') return false;
        if (err instanceof ConditionalCheckFailedException) return false;
        throw err;
      }
    },
    async list(day) {
      const { client, tableName } = getDynamo();
      const items: DeferredMessage[] = [];
      let startKey: QueryCommandOutput['LastEvaluatedKey'];
      try {
        do {
          const out = (await client.send(
            new QueryCommand({
              TableName: tableName,
              KeyConditionExpression: 'PK = :pk',
              ExpressionAttributeValues: { ':pk': `WADEFER#${day}` },
              ...(startKey ? { ExclusiveStartKey: startKey } : {}),
            }),
          )) as QueryCommandOutput;
          for (const i of out.Items ?? []) {
            items.push({
              apartmentId: String(i.apartmentId),
              eventId: String(i.eventId),
              userId: String(i.userId),
              ...(i.category ? { category: i.category as NotificationCategory } : {}),
              message: i.message as WhatsAppMessage,
              firstDeferredOn: String(i.firstDeferredOn ?? day),
            });
          }
          startKey = out.LastEvaluatedKey;
        } while (startKey);
      } catch (err) {
        throw toDataAccessError(err);
      }
      return items;
    },
  };
}

export function createMemoryDeferredStore(): DeferredStore & { days: Map<string, Map<string, DeferredMessage>> } {
  const days = new Map<string, Map<string, DeferredMessage>>();
  return {
    days,
    async put(day, record) {
      const m = days.get(day) ?? new Map<string, DeferredMessage>();
      days.set(day, m);
      const k = quotaKeys.deferred(day, record).SK;
      if (m.has(k)) return false;
      m.set(k, record);
      return true;
    },
    async list(day) {
      return [...(days.get(day)?.values() ?? [])];
    },
  };
}
