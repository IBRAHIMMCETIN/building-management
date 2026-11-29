import { BatchGetCommand, GetCommand, type TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { DataAccessError, getDynamo, toDataAccessError } from '../../config/dynamodb.js';
import { type AuditDraft, sendWithAudit } from '../audit/log.js';
import { maskPhone } from '../whatsapp/phone.js';

/**
 * Adim 5b - platform geneli telefon kimligi (giris numarasi -> kullanici).
 *
 *   PK = `PHONE#<e164>`, SK = `IDENTITY`  ->  { userId, phone, ... }
 *
 * Kurallar:
 *  - Bir numara platformda EN FAZLA BIR kullaniciya baglidir (`attribute_not_exists` kosullu yazim).
 *    Baska kullanicinin numarasi istenirse `409 phone_in_use`.
 *  - Ayni kullanici ayni numarayi tekrar talep ederse (ayni kisi baska daireye / siteye ekleniyor)
 *    cakisma DEGILDIR (idempotent).
 *  - Numara degisikligi eski kaydi BIRAKMA (`status: 'released'`, TTL ile duser) + yeni kaydi yazma +
 *    denetim kaydi olarak TEK `TransactWriteItems` ile yapilir; eski kayit yalnizca hala bu
 *    kullaniciya aitse birakilir. Silme yazimi YOK (proje kurali: API'nin `DeleteItem` yetkisi yok);
 *    birakilmis kayit okumada yok sayilir ve numara yeniden talep edilebilir.
 *  - Cognito `phone_number` niteligi (alias girisi) bu kaydin aynasidir; once DynamoDB kilitlenir,
 *    sonra Cognito guncellenir, Cognito basarisizsa DynamoDB telafi adimiyla geri alinir.
 *  - Bildirim tercihindeki `whatsappPhone` bu kimlik DEGILDIR (giris numarasi yalnizca yonetici
 *    daveti, toplu aktarim veya kullanicinin OTP ile dogruladigi degisiklikle olusur).
 * Denetim kayitlarinda numara her zaman maskelidir.
 */

export const PHONE_IDENTITY_SK = 'IDENTITY';

export const phoneIdentityKeys = {
  identity: (phone: string) => ({ PK: `PHONE#${phone}`, SK: PHONE_IDENTITY_SK }),
};

export type PhoneIdentity = {
  PK: string;
  SK: string;
  entityType: 'PHONE_IDENTITY';
  phone: string;
  userId: string;
  /** Alan yoksa `active` sayilir. `released`: numara birakildi (okumada yok sayilir). */
  status?: 'active' | 'released';
  createdAt: string;
  createdBy: string;
  releasedAt?: string;
  releasedBy?: string;
  /** Yalnizca birakilmis kayitta (epoch sn): tablo TTL'i ile temizlenir. */
  ttl?: number;
};

/** Birakilmis kaydin tabloda kalma suresi (denetim / destek icin), sonra TTL ile duser. */
export const RELEASED_RETENTION_SECONDS = 90 * 86_400;

const isActive = (item: Pick<PhoneIdentity, 'status'> | undefined): boolean => !!item && item.status !== 'released';

export class PhoneInUseError extends Error {
  readonly code = 'phone_in_use' as const;
  readonly httpStatus = 409 as const;
  constructor(message = 'Bu telefon numarası başka bir kullanıcıya kayıtlı') {
    super(message);
    this.name = 'PhoneInUseError';
  }
}

/** Kimlik yazimiyla ayni islemde yazilacak denetim kaydi (kapsam: verilirse apartman, yoksa platform). */
export type PhoneAudit = Omit<AuditDraft, 'target'> & { target?: AuditDraft['target'] };

export type PhoneMove = {
  userId: string;
  /** Kullanicinin bilinen eski numarasi (yoksa yalnizca yeni kayit yazilir). */
  from?: string;
  to: string;
  actorId: string;
  audit: PhoneAudit;
};

export type PhoneIdentityStore = {
  get(phone: string): Promise<PhoneIdentity | undefined>;
  /** Toplu aktarim onizlemesi: numara -> userId (yalnizca kayitli olanlar). */
  getMany(phones: readonly string[]): Promise<Map<string, string>>;
  /**
   * Numarayi kullaniciya baglar. Kayit yoksa yazar (+ denetim); ayni kullaniciya aitse hicbir sey
   * yazmaz (`created: false`); baska kullaniciya aitse `PhoneInUseError`.
   */
  claim(phone: string, userId: string, actorId: string, audit?: PhoneAudit): Promise<{ created: boolean }>;
  /** Eski kaydi (bu kullaniciya aitse) birakir + yeni kaydi yazar + denetim; atomik. */
  move(change: PhoneMove): Promise<void>;
  /** Telafi: kayit hala bu kullaniciya aitse birakir (denetimsiz; basarisiz bir islemin geri alinmasi). */
  release(phone: string, userId: string): Promise<void>;
};

const record = (phone: string, userId: string, actorId: string, now: Date): PhoneIdentity => ({
  ...phoneIdentityKeys.identity(phone),
  entityType: 'PHONE_IDENTITY',
  phone,
  userId,
  status: 'active',
  createdAt: now.toISOString(),
  createdBy: actorId,
});

/** Yeni kayit yalnizca numara bossa (hic yok ya da birakilmis) yazilir. */
const FREE_CONDITION = {
  ConditionExpression: 'attribute_not_exists(PK) OR #status = :released',
  ExpressionAttributeNames: { '#status': 'status' },
  ExpressionAttributeValues: { ':released': 'released' },
};

/** Birakma: kayit bu kullaniciya ait ve etkin olmali. */
const releaseUpdate = (tableName: string, phone: string, userId: string, actorId: string, now: Date) => ({
  TableName: tableName,
  Key: phoneIdentityKeys.identity(phone),
  UpdateExpression: 'SET #status = :released, releasedAt = :at, releasedBy = :by, #ttl = :ttl',
  ConditionExpression: 'userId = :u AND (attribute_not_exists(#status) OR #status = :active)',
  ExpressionAttributeNames: { '#status': 'status', '#ttl': 'ttl' },
  ExpressionAttributeValues: {
    ':released': 'released',
    ':active': 'active',
    ':u': userId,
    ':at': now.toISOString(),
    ':by': actorId,
    ':ttl': Math.floor(now.getTime() / 1000) + RELEASED_RETENTION_SECONDS,
  },
});

const draftOf = (audit: PhoneAudit, userId: string): AuditDraft => ({ ...audit, target: audit.target ?? { type: 'user', id: userId } });

/** Denetim ayrintisi icin maskeli numara (ham numara denetime girmez). */
export const auditPhone = (phone: string | undefined) => maskPhone(phone) ?? (phone ? 'gizli' : undefined);

export function createDynamoPhoneIdentityStore(now: () => Date = () => new Date()): PhoneIdentityStore {
  async function get(phone: string): Promise<PhoneIdentity | undefined> {
    const { client, tableName } = getDynamo();
    try {
      const out = await client.send(new GetCommand({ TableName: tableName, Key: phoneIdentityKeys.identity(phone), ConsistentRead: true }));
      const item = out.Item as PhoneIdentity | undefined;
      return isActive(item) ? item : undefined;
    } catch (err) {
      throw toDataAccessError(err);
    }
  }

  return {
    get,
    async getMany(phones) {
      const { client, tableName } = getDynamo();
      const unique = [...new Set(phones)];
      const out = new Map<string, string>();
      for (let i = 0; i < unique.length; i += 100) {
        let keys: Record<string, unknown>[] | undefined = unique.slice(i, i + 100).map((p) => phoneIdentityKeys.identity(p));
        // Islenmeyen anahtarlar (kapasite) tekrar istenir; en fazla 5 tur.
        for (let round = 0; keys?.length && round < 5; round++) {
          try {
            const res = await client.send(
              new BatchGetCommand({ RequestItems: { [tableName]: { Keys: keys, ProjectionExpression: 'phone, userId, #status', ExpressionAttributeNames: { '#status': 'status' } } } }),
            );
            for (const item of (res.Responses?.[tableName] ?? []) as Pick<PhoneIdentity, 'phone' | 'userId' | 'status'>[]) {
              if (isActive(item)) out.set(item.phone, item.userId);
            }
            keys = res.UnprocessedKeys?.[tableName]?.Keys as Record<string, unknown>[] | undefined;
          } catch (err) {
            throw toDataAccessError(err);
          }
        }
        if (keys?.length) throw new DataAccessError('throttled', 'Telefon kimlikleri okunamadi; tekrar deneyin');
      }
      return out;
    },
    async claim(phone, userId, actorId, audit) {
      const existing = await get(phone);
      if (existing) {
        if (existing.userId === userId) return { created: false };
        throw new PhoneInUseError();
      }
      const { client, tableName } = getDynamo();
      try {
        await sendWithAudit(
          client,
          [{ Put: { TableName: tableName, Item: record(phone, userId, actorId, now()), ...FREE_CONDITION } }],
          audit ? draftOf(audit, userId) : undefined,
        );
        return { created: true };
      } catch (err) {
        if (isConditionFailure(err, 0)) {
          // Es zamanli talep: kazanan ayni kullaniciysa sorun yok.
          const raced = await get(phone);
          if (raced?.userId === userId) return { created: false };
          throw new PhoneInUseError();
        }
        throw toDataAccessError(err);
      }
    },
    async move({ userId, from, to, actorId, audit }) {
      const { client, tableName } = getDynamo();
      const at = now();
      const items: NonNullable<TransactWriteCommandInput['TransactItems']> = [];
      // Eski kayit yalnizca etkin ve bu kullaniciya aitse birakilir (hic eslenmemis / baskasina ait
      // eski numaraya dokunulmaz).
      const old = from && from !== to ? await get(from) : undefined;
      if (from && old?.userId === userId) items.push({ Update: releaseUpdate(tableName, from, userId, actorId, at) });
      items.push({ Put: { TableName: tableName, Item: record(to, userId, actorId, at), ...FREE_CONDITION } });
      try {
        await sendWithAudit(client, items, draftOf(audit, userId));
      } catch (err) {
        if (isConditionFailure(err, items.length - 1)) throw new PhoneInUseError();
        if (isConditionFailure(err, 0) && items.length > 1) throw new DataAccessError('conflict', 'Eski numara kaydı başka bir kullanıcıya ait');
        throw toDataAccessError(err);
      }
    },
    async release(phone, userId) {
      const { client, tableName } = getDynamo();
      try {
        await sendWithAudit(client, [{ Update: releaseUpdate(tableName, phone, userId, userId, now()) }], undefined);
      } catch (err) {
        if (isConditionFailure(err, 0)) return;
        throw toDataAccessError(err);
      }
    },
  };
}

function isConditionFailure(err: unknown, index: number): boolean {
  return err instanceof TransactionCanceledException && err.CancellationReasons?.[index]?.Code === 'ConditionalCheckFailed';
}

/** Test / yerel: bellek ici depo (ayni kurallar). `audits` yazilan denetim taslaklarini tutar. */
export function createMemoryPhoneIdentityStore(now: () => Date = () => new Date()): PhoneIdentityStore & { items: Map<string, PhoneIdentity>; audits: AuditDraft[] } {
  const items = new Map<string, PhoneIdentity>();
  const audits: AuditDraft[] = [];
  return {
    items,
    audits,
    async get(phone) {
      return items.get(phone);
    },
    async getMany(phones) {
      const out = new Map<string, string>();
      for (const p of phones) {
        const hit = items.get(p);
        if (hit) out.set(p, hit.userId);
      }
      return out;
    },
    async claim(phone, userId, actorId, audit) {
      const existing = items.get(phone);
      if (existing) {
        if (existing.userId === userId) return { created: false };
        throw new PhoneInUseError();
      }
      items.set(phone, record(phone, userId, actorId, now()));
      if (audit) audits.push(draftOf(audit, userId));
      return { created: true };
    },
    async move({ userId, from, to, actorId, audit }) {
      if (items.has(to)) throw new PhoneInUseError();
      if (from && from !== to) {
        const old = items.get(from);
        if (old && old.userId !== userId) throw new DataAccessError('conflict', 'Eski numara kaydı başka bir kullanıcıya ait');
        items.delete(from);
      }
      items.set(to, record(to, userId, actorId, now()));
      audits.push(draftOf(audit, userId));
    },
    async release(phone, userId) {
      if (items.get(phone)?.userId === userId) items.delete(phone);
    },
  };
}
