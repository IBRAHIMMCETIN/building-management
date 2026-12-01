import {
  AdminDeleteUserCommand,
  AdminListGroupsForUserCommand,
  CognitoIdentityProviderClient,
  UserNotFoundException,
} from '@aws-sdk/client-cognito-identity-provider';
import { DeleteObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { QueryCommand, type QueryCommandOutput, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { queryGrantItems, toGrants } from '../../auth/preTokenGeneration.js';
import { getDynamo, queryTenantAll, toDataAccessError } from '../../config/dynamodb.js';
import { appendAudit, sendWithAudit } from '../audit/log.js';
import { apartmentRoleRepository } from '../apartment-roles/repository.js';
import { financeRepository } from '../finance/repository.js';
import { createDynamoPhoneIdentityStore } from '../identity/phoneIdentity.js';
import { membershipRepository } from '../memberships/repository.js';
import { inviteKeys } from '../resident-invites/store.js';
import { personRepository } from '../residents/repository.js';
import { ticketRepository } from '../tickets/repository.js';
import { TERMINAL_STATUSES } from '../tickets/types.js';
import type { AnonymizerPorts } from './anonymize.js';
import type { Key, RetentionPorts } from './retention.js';

/**
 * Adim 8-4 - anonimlestirme ve saklama isinin AWS baglantilari (DynamoDB, S3, Cognito).
 * DynamoDB'de silme yazimi YOK (proje kurali): silinecek kayit `ttl = simdi` ile isaretlenir, tablo TTL'i
 * siler (genelde 48 saat icinde; okumalar suresi gecen kaydi zaten filtrelemez, bu yuzden kayitlar artik
 * listelenmeyen / anlami kalmayan kayitlardir). Cognito hesabi `AdminDeleteUser` ile silinir; platform
 * yoneticisi grubundaki hesaba asla dokunulmaz.
 */

const istanbulDate = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(d);
const epoch = (d: Date) => Math.floor(d.getTime() / 1000);

async function queryUserPartition(userId: string): Promise<{ PK: string; SK: string }[]> {
  const { client, tableName } = getDynamo();
  const out: { PK: string; SK: string }[] = [];
  let startKey: QueryCommandOutput['LastEvaluatedKey'];
  do {
    const res = (await client.send(
      new QueryCommand({
        TableName: tableName,
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': `USER#${userId}` },
        ProjectionExpression: 'PK, SK',
        ...(startKey ? { ExclusiveStartKey: startKey } : {}),
      }),
    )) as QueryCommandOutput;
    out.push(...((res.Items ?? []) as { PK: string; SK: string }[]));
    startKey = res.LastEvaluatedKey;
  } while (startKey);
  return out;
}

/** `ttl = simdi` (kayit varsa); isaretlenen sayisi. */
export async function expireKeys(keys: Key[], now: Date): Promise<number> {
  const { client, tableName } = getDynamo();
  let n = 0;
  for (const Key of keys) {
    try {
      await client.send(
        new UpdateCommand({
          TableName: tableName,
          Key,
          UpdateExpression: 'SET #ttl = :ttl',
          ConditionExpression: 'attribute_exists(PK)',
          ExpressionAttributeNames: { '#ttl': 'ttl' },
          ExpressionAttributeValues: { ':ttl': epoch(now) },
        }),
      );
      n++;
    } catch (err) {
      if ((err as { name?: string }).name === 'ConditionalCheckFailedException') continue;
      throw toDataAccessError(err);
    }
  }
  return n;
}

/** Kullanici duzeyi kayitlar (giris hesabi silinince): bildirim tercihi, cihazlar, ilk giris, MFA sureci. Okundu kayitlari KALIR. */
const USER_EXPIRE = (sk: string) => sk === 'NOTIFPREF' || sk === 'SEEN' || sk === 'MFAGRACE' || sk.startsWith('PUSHDEV#') || sk.startsWith('PUSHRATE#');

export function createDynamoAnonymizerPorts(env: NodeJS.ProcessEnv = process.env, deps: { cognito?: Pick<CognitoIdentityProviderClient, 'send'> } = {}): AnonymizerPorts {
  const phones = createDynamoPhoneIdentityStore();
  const userPoolId = env.COGNITO_USER_POOL_ID?.trim();
  let cognito = deps.cognito;
  return {
    getPerson: (apt, userId) => personRepository.get(apt, userId),
    listPeople: (apt) => personRepository.list(apt),
    listMemberships: (apt) => membershipRepository.list(apt),
    listRoles: (apt) => apartmentRoleRepository.list(apt),
    listAccounts: async (apt) => (await financeRepository.listAccounts(apt)).map((a) => ({ accountId: a.accountId, balance: a.balance, ...(a.holder ? { holder: a.holder } : {}), updatedAt: a.updatedAt })),
    async hasOtherSiteGrants(userId, apt) {
      return toGrants(await queryGrantItems(userId), istanbulDate(new Date())).some((g) => g.apartmentId !== apt);
    },
    async writeErasure({ person, expectedVersion, roles, audit }) {
      const { client, tableName } = getDynamo();
      const versioned = (Item: Record<string, unknown>, v: number) => ({
        Put: {
          TableName: tableName,
          Item,
          ConditionExpression: 'attribute_exists(PK) AND #version = :v',
          ExpressionAttributeNames: { '#version': 'version' },
          ExpressionAttributeValues: { ':v': v },
        },
      });
      try {
        await sendWithAudit(client, [versioned(person, expectedVersion), ...roles.map((r) => versioned(r.record, r.expectedVersion))], audit);
      } catch (err) {
        throw toDataAccessError(err);
      }
    },
    releasePhone: (phone, userId) => phones.release(phone, userId),
    async expireInviteMarkers(apt, userId) {
      await expireKeys([inviteKeys.invite(apt, userId), inviteKeys.seen(userId)], new Date());
    },
    async deleteLogin(userId) {
      if (userPoolId) {
        cognito ??= new CognitoIdentityProviderClient({});
        try {
          const groups = await cognito.send(new AdminListGroupsForUserCommand({ UserPoolId: userPoolId, Username: userId }));
          if ((groups.Groups ?? []).some((g) => g.GroupName === 'platform_admin')) return;
          await cognito.send(new AdminDeleteUserCommand({ UserPoolId: userPoolId, Username: userId }));
        } catch (err) {
          if (!(err instanceof UserNotFoundException)) throw err;
        }
      }
      const items = (await queryUserPartition(userId)).filter((k) => USER_EXPIRE(k.SK));
      if (items.length) await expireKeys(items, new Date());
    },
    now: () => new Date(),
  };
}

/** Kapi kayitlarinin tarihi (en yeni anlamli alan). */
type GateItem = { PK: string; SK: string; entityType?: string; at?: string; validUntil?: string; createdAt?: string; updatedAt?: string; ttl?: number };
const GATE_PREFIXES = ['GLOG#', 'GLOGU#', 'GPASS#', 'GPU#', 'GCOUR#', 'GCU#'] as const;
const gateStamp = (i: GateItem) => [i.at, i.validUntil, i.updatedAt, i.createdAt].filter((v): v is string => Boolean(v)).sort().at(-1);

export function createDynamoRetentionPorts(anonymizer: RetentionPorts['anonymizer'], env: NodeJS.ProcessEnv = process.env): RetentionPorts {
  const bucket = env.DOCUMENTS_BUCKET?.trim();
  let s3: S3Client | undefined;
  return {
    anonymizer,
    async listExpiredGate(apt, cutoffIso, limit) {
      const out: Key[] = [];
      for (const prefix of GATE_PREFIXES) {
        for (const item of await queryTenantAll<GateItem>(apt, prefix)) {
          if (item.ttl) continue;
          const stamp = gateStamp(item);
          // Gecis: gecerlilik bitisi (gun) kesimden once olmali; digerleri zaman damgasi.
          if (stamp && stamp < cutoffIso) out.push({ PK: item.PK, SK: item.SK });
          if (out.length >= limit) return out;
        }
      }
      return out;
    },
    async listExpiredInvites(apt, cutoffIso) {
      const items = await queryTenantAll<{ PK: string; SK: string; lastSentAt?: string; ttl?: number }>(apt, inviteKeys.prefix);
      return items.filter((i) => !i.ttl && i.lastSentAt && i.lastSentAt < cutoffIso).map((i) => ({ PK: i.PK, SK: i.SK }));
    },
    expire: expireKeys,
    async listTicketsForPhotoPurge(apt, cutoffIso) {
      const tickets = await ticketRepository.list(apt, { consistent: false });
      return tickets
        .filter((t) => TERMINAL_STATUSES.includes(t.status) && t.photoCount > 0 && !(t as { photosPurgedAt?: string }).photosPurgedAt)
        .filter((t) => {
          const end = t.closedAt ?? t.cancelledAt;
          return Boolean(end && end < cutoffIso);
        })
        .map((t) => t.ticketId);
    },
    async purgeTicketPhotos(apt, ticketId) {
      if (!bucket) return 0;
      s3 ??= new S3Client({});
      const prefix = `apartments/${apt}/tickets/${ticketId}/`;
      let deleted = 0;
      let token: string | undefined;
      do {
        const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ...(token ? { ContinuationToken: token } : {}) }));
        const objects = (page.Contents ?? []).map((o) => ({ Key: o.Key as string }));
        // S3 nesnesi (DynamoDB kaydi degil): tek tek silinir; talep basina fotograf sayisi sinirli.
        for (const o of objects) {
          await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: o.Key }));
          deleted++;
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
      return deleted;
    },
    async markTicketPhotosPurged(apt, ticketId, at) {
      const { client, tableName } = getDynamo();
      try {
        await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { PK: `APT#${apt}`, SK: `TICKET#${ticketId}` },
            UpdateExpression: 'SET photosPurgedAt = :at, #version = #version + :one',
            ConditionExpression: 'attribute_exists(PK)',
            ExpressionAttributeNames: { '#version': 'version' },
            ExpressionAttributeValues: { ':at': at, ':one': 1 },
          }),
        );
      } catch (err) {
        throw toDataAccessError(err);
      }
    },
    audit: (draft) => appendAudit(draft),
    now: () => new Date(),
  };
}

