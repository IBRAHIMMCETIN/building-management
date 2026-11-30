import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { getDynamo, toDataAccessError } from '../../config/dynamodb.js';

/**
 * Adim 5a - giris kodu sayaclari ve tek kullanimlik bilet kaydi (ana tablo, TTL ile duser).
 *
 *   PK = `OTPTHR#ph#<hmac(numara)>`  SK = `W#<pencere>`   numara: kisa pencere (15 dk'da 3)
 *   PK = `OTPTHR#ph#<hmac(numara)>`  SK = `D#<gun>`       numara: gunluk (10)
 *   PK = `OTPTHR#ph#<hmac(numara)>`  SK = `C#LAST`        numara: son kod zamani (60 sn bekleme)
 *   PK = `OTPTHR#ip#<hmac(ip)>`      SK = `W#<pencere>`   IP: saatlik giris baslatma (20)
 *   PK = `OTPTKT#<nonce>`            SK = `USED`          baslatma bileti kullanildi (tek kullanim)
 *
 * Ham numara, IP ve kod hicbir kayitta yoktur. Silme yazimi yok: kayitlar `ttl` ile duser.
 */

export type OtpStore = {
  /** `count < limit` iken 1 artirir; sinir doluysa `ok: false` (sayac artmaz). */
  hit(pk: string, sk: string, opts: { limit: number; ttl: number }): Promise<{ ok: boolean; count: number }>;
  /** Ilk cagrida `true` (kayit yazilir); ayni anahtar ikinci kez `false`. */
  consumeOnce(pk: string, sk: string, opts: { ttl: number }): Promise<boolean>;
  /**
   * Bekleme suresi: son kayit `now - seconds`'tan eskiyse (ya da yoksa) zamani `now` yapar ve
   * `true`; daha yeniyse `false` (kayit degismez). Kosullu yazim: es zamanli iki istekten biri gecer.
   */
  cooldown(pk: string, sk: string, opts: { now: number; seconds: number; ttl: number }): Promise<boolean>;
};

export const otpKeys = {
  phone: (phoneMac: string) => `OTPTHR#ph#${phoneMac.slice(0, 40)}`,
  ip: (ipMac: string) => `OTPTHR#ip#${ipMac.slice(0, 40)}`,
  window: (windowStart: number) => `W#${windowStart}`,
  day: (day: string) => `D#${day}`,
  cooldown: () => 'C#LAST',
  ticket: (nonce: string) => ({ PK: `OTPTKT#${nonce}`, SK: 'USED' }),
};

export function createDynamoOtpStore(): OtpStore {
  return {
    async hit(pk, sk, opts) {
      const { client, tableName } = getDynamo();
      try {
        const out = await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { PK: pk, SK: sk },
            UpdateExpression: 'ADD #count :one SET #et = :et, #ttl = if_not_exists(#ttl, :ttl)',
            ConditionExpression: 'attribute_not_exists(#count) OR #count < :limit',
            ExpressionAttributeNames: { '#count': 'count', '#et': 'entityType', '#ttl': 'ttl' },
            ExpressionAttributeValues: { ':one': 1, ':et': 'OTP_THROTTLE', ':ttl': opts.ttl, ':limit': opts.limit },
            ReturnValues: 'UPDATED_NEW',
          }),
        );
        return { ok: true, count: Number(out.Attributes?.count ?? 1) };
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) return { ok: false, count: opts.limit };
        throw toDataAccessError(err);
      }
    },
    async cooldown(pk, sk, opts) {
      const { client, tableName } = getDynamo();
      try {
        await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { PK: pk, SK: sk },
            UpdateExpression: 'SET #at = :now, #et = :et, #ttl = :ttl',
            ConditionExpression: 'attribute_not_exists(#at) OR #at <= :threshold',
            ExpressionAttributeNames: { '#at': 'lastAt', '#et': 'entityType', '#ttl': 'ttl' },
            ExpressionAttributeValues: { ':now': opts.now, ':et': 'OTP_COOLDOWN', ':ttl': opts.ttl, ':threshold': opts.now - opts.seconds },
          }),
        );
        return true;
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) return false;
        throw toDataAccessError(err);
      }
    },
    async consumeOnce(pk, sk, opts) {
      const { client, tableName } = getDynamo();
      try {
        await client.send(
          new PutCommand({
            TableName: tableName,
            Item: { PK: pk, SK: sk, entityType: 'OTP_TICKET_USED', ttl: opts.ttl },
            ConditionExpression: 'attribute_not_exists(PK)',
          }),
        );
        return true;
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) return false;
        throw toDataAccessError(err);
      }
    },
  };
}

/** Bellek ici depo (testler / yerel). */
export function createMemoryOtpStore(): OtpStore & { counts: Map<string, number>; used: Set<string>; lastAt: Map<string, number> } {
  const counts = new Map<string, number>();
  const used = new Set<string>();
  const lastAt = new Map<string, number>();
  return {
    counts,
    used,
    lastAt,
    async cooldown(pk, sk, opts) {
      const key = `${pk}|${sk}`;
      const last = lastAt.get(key);
      if (last !== undefined && last > opts.now - opts.seconds) return false;
      lastAt.set(key, opts.now);
      return true;
    },
    async hit(pk, sk, opts) {
      const key = `${pk}|${sk}`;
      const n = counts.get(key) ?? 0;
      if (n >= opts.limit) return { ok: false, count: opts.limit };
      counts.set(key, n + 1);
      return { ok: true, count: n + 1 };
    },
    async consumeOnce(pk, sk) {
      const key = `${pk}|${sk}`;
      if (used.has(key)) return false;
      used.add(key);
      return true;
    },
  };
}
