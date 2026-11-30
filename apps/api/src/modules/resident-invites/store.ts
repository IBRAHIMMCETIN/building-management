import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { BatchGetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { getDynamo, queryTenantAll, skKey, tenantPk, toDataAccessError } from '../../config/dynamodb.js';

/**
 * Adim 6-5 - sakin davetleri ve ilk giris isareti (ana tablo).
 *
 *   PK = APT#<site>   SK = WAINV#<userId>   son davet: { lastSentAt, lastEventId, sentCount, lastBy }
 *     Kisi basina 7 gunde en fazla bir davet: kosullu yazim (`lastSentAt <= simdi - 7 gun` veya yok);
 *     es zamanli iki istekten yalnizca biri gecer. Silme yok.
 *   PK = USER#<sub>   SK = SEEN             { firstSeenAt } (ilk oturum; "girdi" durumu)
 *     Web / mobil acilisinda `GET /api/me/contexts` bir kez yazar (attribute_not_exists).
 */

export const INVITE_COOLDOWN_DAYS = 7;

export type InviteRecord = {
  PK: string;
  SK: string;
  entityType: 'WA_INVITE';
  apartmentId: string;
  userId: string;
  lastSentAt: string;
  lastEventId: string;
  lastBy: string;
  sentCount: number;
};

export const inviteKeys = {
  invite: (apartmentId: string, userId: string) => ({ PK: tenantPk(apartmentId), SK: skKey('WAINV', userId) }),
  prefix: 'WAINV#',
  seen: (userId: string) => ({ PK: `USER#${userId}`, SK: 'SEEN' }),
};

export type InviteStore = {
  list(apartmentId: string): Promise<InviteRecord[]>;
  /**
   * Bekleme suresi dolmussa (veya ilk davetse) kaydi `now` ile gunceller ve davet olay kimligini
   * dondurur; dolmamissa `undefined`.
   */
  reserve(apartmentId: string, userId: string, actor: string, now: Date): Promise<string | undefined>;
  /** Ilk giris zamani (yoksa haritada yok). */
  seen(userIds: readonly string[]): Promise<Map<string, string>>;
  markSeen(userId: string, now: Date): Promise<void>;
};

export const inviteEventId = (userId: string, now: Date) => `INVITE:${userId}:${Math.floor(now.getTime() / 1000)}`;

export function createDynamoInviteStore(): InviteStore {
  return {
    list: (apartmentId) => queryTenantAll<InviteRecord>(apartmentId, inviteKeys.prefix, { ConsistentRead: true }),
    async reserve(apartmentId, userId, actor, now) {
      const { client, tableName } = getDynamo();
      const eventId = inviteEventId(userId, now);
      const threshold = new Date(now.getTime() - INVITE_COOLDOWN_DAYS * 86_400_000).toISOString();
      try {
        await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: inviteKeys.invite(apartmentId, userId),
            UpdateExpression: 'SET #et = :et, #apt = :apt, #uid = :uid, #at = :now, #ev = :ev, #by = :by ADD #n :one',
            ConditionExpression: 'attribute_not_exists(#at) OR #at <= :threshold',
            ExpressionAttributeNames: { '#et': 'entityType', '#apt': 'apartmentId', '#uid': 'userId', '#at': 'lastSentAt', '#ev': 'lastEventId', '#by': 'lastBy', '#n': 'sentCount' },
            ExpressionAttributeValues: { ':et': 'WA_INVITE', ':apt': apartmentId, ':uid': userId, ':now': now.toISOString(), ':ev': eventId, ':by': actor, ':one': 1, ':threshold': threshold },
          }),
        );
        return eventId;
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) return undefined;
        throw toDataAccessError(err);
      }
    },
    async seen(userIds) {
      const out = new Map<string, string>();
      const { client, tableName } = getDynamo();
      const unique = [...new Set(userIds)];
      for (let i = 0; i < unique.length; i += 100) {
        let keys: Record<string, unknown>[] | undefined = unique.slice(i, i + 100).map((u) => inviteKeys.seen(u));
        for (let round = 0; keys && keys.length > 0 && round < 5; round++) {
          try {
            const res = await client.send(new BatchGetCommand({ RequestItems: { [tableName]: { Keys: keys, ProjectionExpression: 'PK, firstSeenAt' } } }));
            for (const item of res.Responses?.[tableName] ?? []) {
              const pk = String(item.PK ?? '');
              if (pk.startsWith('USER#') && typeof item.firstSeenAt === 'string') out.set(pk.slice(5), item.firstSeenAt);
            }
            keys = res.UnprocessedKeys?.[tableName]?.Keys as Record<string, unknown>[] | undefined;
          } catch (err) {
            throw toDataAccessError(err);
          }
        }
      }
      return out;
    },
    async markSeen(userId, now) {
      const { client, tableName } = getDynamo();
      try {
        await client.send(
          new PutCommand({
            TableName: tableName,
            Item: { ...inviteKeys.seen(userId), entityType: 'USER_SEEN', userId, firstSeenAt: now.toISOString() },
            ConditionExpression: 'attribute_not_exists(PK)',
          }),
        );
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) return;
        throw toDataAccessError(err);
      }
    },
  };
}

/** Bellek ici (testler). */
export function createMemoryInviteStore(): InviteStore & { records: Map<string, InviteRecord>; seenAt: Map<string, string> } {
  const records = new Map<string, InviteRecord>();
  const seenAt = new Map<string, string>();
  return {
    records,
    seenAt,
    list: async (apartmentId) => [...records.values()].filter((r) => r.apartmentId === apartmentId),
    async reserve(apartmentId, userId, actor, now) {
      const key = `${apartmentId}|${userId}`;
      const prev = records.get(key);
      if (prev && Date.parse(prev.lastSentAt) > now.getTime() - INVITE_COOLDOWN_DAYS * 86_400_000) return undefined;
      const eventId = inviteEventId(userId, now);
      records.set(key, { ...inviteKeys.invite(apartmentId, userId), entityType: 'WA_INVITE', apartmentId, userId, lastSentAt: now.toISOString(), lastEventId: eventId, lastBy: actor, sentCount: (prev?.sentCount ?? 0) + 1 });
      return eventId;
    },
    async seen(userIds) {
      return new Map(userIds.filter((u) => seenAt.has(u)).map((u) => [u, seenAt.get(u) as string]));
    },
    async markSeen(userId, now) {
      if (!seenAt.has(userId)) seenAt.set(userId, now.toISOString());
    },
  };
}
