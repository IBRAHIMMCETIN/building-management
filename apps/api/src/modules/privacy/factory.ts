import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { getDynamo, toDataAccessError } from '../../config/dynamodb.js';
import { appendAudit } from '../audit/log.js';
import { apartmentRoleRepository } from '../apartment-roles/repository.js';
import { coreRepository } from '../core/repository.js';
import { createDocumentStoreFromEnv, type DocumentStore } from '../documents/store.js';
import { membershipRepository } from '../memberships/repository.js';
import { createDynamoPreferencesRepository } from '../notifications/preferences.js';
import { portalRepository } from '../portal/repository.js';
import { personRepository } from '../residents/repository.js';
import { ticketRepository } from '../tickets/repository.js';
import { type AckStore, createDynamoAckStore, createLegalService } from './acks.js';
import { createAnonymizer } from './anonymize.js';
import { createPrivacyExporter } from './export.js';
import { createDynamoAnonymizerPorts, createDynamoRetentionPorts } from './ports.js';
import { createDynamoPrivacyRequestStore, createPrivacyRequestService } from './requests.js';
import { createRetention } from './retention.js';
import { createPrivacyService } from './service.js';

/** Adim 8 - KVKK servislerinin uretim baglantilari (API Lambda ve zamanlanmis worker). */

const istanbulToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
const isCurrent = (x: { status?: string; startDate?: string; endDate?: string }, today: string) =>
  x.status === 'active' && (!x.startDate || x.startDate <= today) && (!x.endDate || x.endDate >= today);

async function siteName(apartmentId: string): Promise<string | undefined> {
  return (await coreRepository.getSite(apartmentId))?.name;
}

async function listSites(): Promise<{ siteId: string; name?: string }[]> {
  const ids = await coreRepository.listSiteIds();
  const out: { siteId: string; name?: string }[] = [];
  for (const id of ids) out.push({ siteId: id, name: await siteName(id).catch(() => undefined) });
  return out;
}

/** Gunluk disa aktarma hakki: USER#<sub> / PRIVEXPORT#<gun> sayaci (2 gun TTL). */
async function consumeQuota(userId: string, day: string, limit: number): Promise<boolean> {
  const { client, tableName } = getDynamo();
  try {
    await client.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { PK: `USER#${userId}`, SK: `PRIVEXPORT#${day}` },
        UpdateExpression: 'ADD #count :one SET #ttl = if_not_exists(#ttl, :ttl), entityType = :et',
        ConditionExpression: 'attribute_not_exists(#count) OR #count < :limit',
        ExpressionAttributeNames: { '#count': 'count', '#ttl': 'ttl' },
        ExpressionAttributeValues: { ':one': 1, ':limit': limit, ':ttl': Math.floor(Date.now() / 1000) + 2 * 86_400, ':et': 'PRIVACY_EXPORT_QUOTA' },
      }),
    );
    return true;
  } catch (err) {
    if ((err as { name?: string }).name === 'ConditionalCheckFailedException') return false;
    throw toDataAccessError(err);
  }
}

async function usedToday(userId: string, day: string): Promise<number> {
  const { client, tableName } = getDynamo();
  try {
    const out = await client.send(new GetCommand({ TableName: tableName, Key: { PK: `USER#${userId}`, SK: `PRIVEXPORT#${day}` } }));
    return typeof out.Item?.count === 'number' ? out.Item.count : 0;
  } catch (err) {
    throw toDataAccessError(err);
  }
}

export function createPrivacyModuleFromEnv(env: NodeJS.ProcessEnv = process.env, overrides: { acks?: AckStore; store?: () => DocumentStore | undefined } = {}) {
  const acks = overrides.acks ?? createDynamoAckStore();
  let documentStore: DocumentStore | undefined | null = null;
  const store = overrides.store ?? (() => (documentStore === null ? (documentStore = createDocumentStoreFromEnv(env)) : documentStore));
  const legal = createLegalService({
    acks,
    getSiteName: siteName,
    async listResidentIds(apt) {
      const today = istanbulToday();
      return (await membershipRepository.list(apt)).filter((m) => isCurrent(m, today)).map((m) => m.userId);
    },
    async listRoleHolders(apt) {
      const today = istanbulToday();
      return (await apartmentRoleRepository.list(apt)).filter((r) => !r.setupGrant && isCurrent(r, today)).map((r) => ({ userId: r.userId, role: r.role }));
    },
    listSiteIds: listSites,
    now: () => new Date(),
  });
  const requests = createPrivacyRequestService({
    store: createDynamoPrivacyRequestStore(),
    getPersonName: async (apt, userId) => (await personRepository.get(apt, userId))?.fullName,
    listSites,
    siteExists: async (apt) => Boolean(await coreRepository.getSite(apt)),
    now: () => new Date(),
  });
  const preferences = createDynamoPreferencesRepository();
  const exporter = createPrivacyExporter({
    getSiteName: siteName,
    getPerson: (apt, userId) => personRepository.get(apt, userId),
    listMemberships: (apt) => membershipRepository.list(apt),
    listRoles: (apt) => apartmentRoleRepository.list(apt),
    async unitLabels(apt) {
      const [blocks, units] = await Promise.all([coreRepository.listBlocks(apt), coreRepository.listUnits(apt)]);
      const blockName = new Map(blocks.map((b) => [b.blockId, b.name]));
      return new Map(units.map((u) => [u.unitId, `${blockName.get(u.blockId) ?? ''} ${u.number}`.trim()]));
    },
    listUnitPayments: (apt, unitId) => portalRepository.listUnitPayments(apt, unitId),
    listTickets: async (apt) => (await ticketRepository.list(apt, { consistent: false })).map((t) => ({ ticketId: t.ticketId, number: t.number, title: t.title, status: t.status, createdAt: t.createdAt, createdBy: t.createdBy })),
    async getWhatsApp(userId) {
      const w = (await preferences.get(userId)).whatsapp;
      return w ? { enabled: w.enabled === true, ...(w.consentVersion ? { consentVersion: w.consentVersion } : {}), ...(w.consentAt ? { consentAt: w.consentAt } : {}) } : undefined;
    },
    listAcks: (userId) => acks.listForUser(userId),
    listRequests: (apt, userId) => requests.listMine(apt, userId),
    consumeQuota,
    usedToday,
    store,
    audit: (draft) => appendAudit(draft),
    now: () => new Date(),
  });
  const anonymizer = createAnonymizer(createDynamoAnonymizerPorts(env));
  const service = createPrivacyService({ legal, requests, exporter, anonymizer, store, getSiteName: siteName, now: () => new Date() });
  return { service, legal, requests, exporter, anonymizer, retention: createRetention(createDynamoRetentionPorts(anonymizer, env)) };
}

export type PrivacyModule = ReturnType<typeof createPrivacyModuleFromEnv>;
