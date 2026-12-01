import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { QueryCommand, type QueryCommandOutput } from '@aws-sdk/lib-dynamodb';
import type { AuthClaims, AuthIdentity } from '../../auth/claims.js';
import { getDynamo, queryTenantAll, tenantPk, toDataAccessError } from '../../config/dynamodb.js';
import { type AuditDraft, sendWithAudit } from '../audit/log.js';
import { ValidationError, asObject } from '../core/validation.js';
import { PrivacyError } from './errors.js';
import { LEGAL_CATALOG, LEGAL_DOC_KEYS, type LegalAckKind, type LegalAudience, type LegalDocKey, audienceForRole } from './catalog.js';

/**
 * Adim 8-2 - surumlu "okudum" / "kabul ediyorum" kayitlari (riza degil; aydinlatma ispati ve sozlesmesel kabul).
 *
 *   PK = USER#<sub>   SK = LEGALACK#<apartmentId>#<doc>#<version>   kullanicinin kendi kayitlari
 *   PK = APT#<site>   SK = LEGALACK#<doc>#<version>#<sub>           site bazinda sayim (yonetici / platform)
 * Iki kayit + denetim (`legal.acknowledged`, kisisel veri yok) tek `TransactWriteItems`. Kayitlar
 * SILINMEZ (ispat yuku); kisi anonimlestiginde de yalnizca takma ad kimligi (`sub`) tasir.
 * Onay site bazindadir: veri sorumlusu site yonetimidir; iki sitede oturan kisi iki ayri aydinlatma alir.
 */

export type AckRecord = {
  PK: string;
  SK: string;
  entityType: 'LEGAL_ACK';
  userId: string;
  apartmentId: string;
  doc: LegalDocKey;
  version: string;
  kind: LegalAckKind;
  at: string;
  channel: 'web' | 'mobile';
};
export type SiteAckRecord = Omit<AckRecord, 'entityType' | 'channel'> & { entityType: 'LEGAL_ACK_SITE' };

export const ackKeys = {
  user: (userId: string, apartmentId: string, doc: LegalDocKey, version: string) => ({ PK: `USER#${userId}`, SK: `LEGALACK#${apartmentId}#${doc}#${version}` }),
  site: (apartmentId: string, doc: LegalDocKey, version: string, userId: string) => ({ PK: tenantPk(apartmentId), SK: `LEGALACK#${doc}#${version}#${userId}` }),
  sitePrefix: (doc: LegalDocKey) => `LEGALACK#${doc}#`,
};

export type AckStore = {
  listForUser(userId: string): Promise<AckRecord[]>;
  listForSite(apartmentId: string, doc: LegalDocKey): Promise<SiteAckRecord[]>;
  /** Yazilmamis olanlari yazar (+ denetim). Kayit zaten varsa idempotent. */
  write(records: AckRecord[], audit: AuditDraft): Promise<void>;
};

export function createDynamoAckStore(): AckStore {
  return {
    async listForUser(userId) {
      const { client, tableName } = getDynamo();
      const items: AckRecord[] = [];
      let startKey: QueryCommandOutput['LastEvaluatedKey'];
      try {
        do {
          const out = (await client.send(
            new QueryCommand({
              TableName: tableName,
              KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
              ExpressionAttributeValues: { ':pk': `USER#${userId}`, ':sk': 'LEGALACK#' },
              ConsistentRead: true,
              ...(startKey ? { ExclusiveStartKey: startKey } : {}),
            }),
          )) as QueryCommandOutput;
          items.push(...((out.Items ?? []) as AckRecord[]));
          startKey = out.LastEvaluatedKey;
        } while (startKey);
      } catch (err) {
        throw toDataAccessError(err);
      }
      return items;
    },
    listForSite: (apartmentId, doc) => queryTenantAll<SiteAckRecord>(apartmentId, ackKeys.sitePrefix(doc)),
    async write(records, audit) {
      if (records.length === 0) return;
      const { client, tableName } = getDynamo();
      const put = (Item: Record<string, unknown>) => ({ Put: { TableName: tableName, Item, ConditionExpression: 'attribute_not_exists(PK)' } });
      const items = records.flatMap((r) => {
        const { channel: _c, ...rest } = r;
        const site: SiteAckRecord = { ...rest, ...ackKeys.site(r.apartmentId, r.doc, r.version, r.userId), entityType: 'LEGAL_ACK_SITE' };
        return [put(r), put(site)];
      });
      try {
        await sendWithAudit(client, items, audit);
      } catch (err) {
        // Ayni onay es zamanli iki istekle geldi: digeri yazdi (idempotent).
        if (err instanceof ConditionalCheckFailedException || (err as { name?: string }).name === 'TransactionCanceledException') return;
        throw toDataAccessError(err);
      }
    },
  };
}

export function createMemoryAckStore() {
  const items = new Map<string, AckRecord | SiteAckRecord>();
  const audits: AuditDraft[] = [];
  const store: AckStore = {
    listForUser: async (userId) => [...items.values()].filter((r): r is AckRecord => r.entityType === 'LEGAL_ACK' && r.userId === userId),
    listForSite: async (apartmentId, doc) =>
      [...items.values()].filter((r): r is SiteAckRecord => r.entityType === 'LEGAL_ACK_SITE' && r.apartmentId === apartmentId && r.doc === doc),
    async write(records, audit) {
      if (records.some((r) => items.has(`${r.PK}|${r.SK}`))) return;
      for (const r of records) {
        items.set(`${r.PK}|${r.SK}`, r);
        const { channel: _c, ...rest } = r;
        const site = { ...rest, ...ackKeys.site(r.apartmentId, r.doc, r.version, r.userId), entityType: 'LEGAL_ACK_SITE' as const };
        items.set(`${site.PK}|${site.SK}`, site);
      }
      audits.push(audit);
    },
  };
  return { store, items, audits };
}

export type LegalStatusView = {
  audience: LegalAudience | null;
  siteName?: string;
  pending: { key: LegalDocKey; version: string; acknowledgement: LegalAckKind }[];
  acknowledgements: { key: LegalDocKey; version: string; kind: LegalAckKind; at: string; apartmentId: string }[];
};

export type RatioView = { total: number; done: number };
export type SiteLegalStats = { siteId: string; siteName?: string; residents: RatioView; staff: RatioView; managers: RatioView; managerAcceptances: RatioView };

export type LegalServiceDeps = {
  acks: AckStore;
  getSiteName: (apartmentId: string) => Promise<string | undefined>;
  /** Sitenin guncel sakinleri (uyeligi bugun gecerli kisiler). */
  listResidentIds: (apartmentId: string) => Promise<string[]>;
  /** Sitenin guncel ekip rolleri (platform kurulum yetkisi haric). */
  listRoleHolders: (apartmentId: string) => Promise<{ userId: string; role: string }[]>;
  listSiteIds: () => Promise<{ siteId: string; name?: string }[]>;
  now: () => Date;
};

/** Aydinlatma / kabul istenmeyen baglamlar: platform yoneticisi, destek oturumu, kurulum yetkisi. */
export function legalAudienceOf(claims: AuthClaims | null | undefined): LegalAudience | undefined {
  if (!claims?.apartmentId || claims.supportSessionId || claims.setupGrant) return undefined;
  return audienceForRole(claims.role);
}

const parseChannel = (v: unknown): 'web' | 'mobile' => (v === 'mobile' ? 'mobile' : 'web');

export function createLegalService(deps: LegalServiceDeps) {
  function pendingFor(audience: LegalAudience, acks: AckRecord[], apartmentId: string) {
    return LEGAL_DOC_KEYS.filter((key) => LEGAL_CATALOG[key].requiredFor.includes(audience))
      .filter((key) => !acks.some((a) => a.apartmentId === apartmentId && a.doc === key && LEGAL_CATALOG[key].acceptedVersions.includes(a.version)))
      .map((key) => ({ key, version: LEGAL_CATALOG[key].version, acknowledgement: LEGAL_CATALOG[key].acknowledgement }));
  }

  async function status(identity: Pick<AuthIdentity, 'userId' | 'claims'>): Promise<LegalStatusView> {
    const acks = await deps.acks.listForUser(identity.userId);
    const acknowledgements = acks
      .map((a) => ({ key: a.doc, version: a.version, kind: a.kind, at: a.at, apartmentId: a.apartmentId }))
      .sort((a, b) => b.at.localeCompare(a.at));
    const audience = legalAudienceOf(identity.claims);
    if (!audience) return { audience: null, pending: [], acknowledgements };
    const apartmentId = identity.claims?.apartmentId as string;
    const siteName = await deps.getSiteName(apartmentId).catch(() => undefined);
    return { audience, ...(siteName ? { siteName } : {}), pending: pendingFor(audience, acks, apartmentId), acknowledgements };
  }

  async function acknowledge(identity: Pick<AuthIdentity, 'userId' | 'claims'>, body: unknown): Promise<LegalStatusView> {
    const audience = legalAudienceOf(identity.claims);
    if (!audience) throw new PrivacyError('no_context', 'Bu oturumda onay gerekmez', 400);
    const apartmentId = identity.claims?.apartmentId as string;
    const o = asObject(body);
    if (!Array.isArray(o.documents) || o.documents.length === 0 || o.documents.length > LEGAL_DOC_KEYS.length) {
      throw new ValidationError('documents 1-4 öğeli bir liste olmalı', 'documents');
    }
    const now = deps.now().toISOString();
    const channel = parseChannel(o.channel);
    const records: AckRecord[] = [];
    for (const raw of o.documents) {
      const d = asObject(raw, 'documents');
      const key = d.key as LegalDocKey;
      if (!LEGAL_DOC_KEYS.includes(key)) throw new ValidationError('Bilinmeyen metin', 'documents');
      const entry = LEGAL_CATALOG[key];
      if (!entry.requiredFor.includes(audience)) throw new PrivacyError('not_required', 'Bu metin için onay istenmiyor', 400);
      // Eski sekmeden gelen onay: kullanici guncel metni gormeden kayit olusmasin.
      if (d.version !== entry.version) throw new PrivacyError('legal_version_outdated', 'Metin güncellendi; sayfayı yenileyip yeni sürümü okuyun.', 409);
      records.push({
        ...ackKeys.user(identity.userId, apartmentId, key, entry.version),
        entityType: 'LEGAL_ACK',
        userId: identity.userId,
        apartmentId,
        doc: key,
        version: entry.version,
        kind: entry.acknowledgement,
        at: now,
        channel,
      });
    }
    const existing = await deps.acks.listForUser(identity.userId);
    const fresh = records.filter((r) => !existing.some((e) => e.SK === r.SK));
    await deps.acks.write(fresh, {
      apartmentId,
      action: 'legal.acknowledged',
      target: { type: 'user', id: identity.userId },
      actorId: identity.userId,
      details: { documents: fresh.map((r) => ({ key: r.doc, version: r.version, kind: r.kind })), channel },
    });
    return status(identity);
  }

  async function siteStats(apartmentId: string, siteName?: string): Promise<SiteLegalStats> {
    const [residents, roles, kvkk, terms, dpa] = await Promise.all([
      deps.listResidentIds(apartmentId),
      deps.listRoleHolders(apartmentId),
      deps.acks.listForSite(apartmentId, 'kvkk'),
      deps.acks.listForSite(apartmentId, 'terms'),
      deps.acks.listForSite(apartmentId, 'dpa'),
    ]);
    const acked = (records: SiteAckRecord[], key: LegalDocKey) =>
      new Set(records.filter((r) => LEGAL_CATALOG[key].acceptedVersions.includes(r.version)).map((r) => r.userId));
    const read = acked(kvkk, 'kvkk');
    const accepted = acked(terms, 'terms');
    const dpaAccepted = acked(dpa, 'dpa');
    const unique = (ids: string[]) => [...new Set(ids)];
    const residentIds = unique(residents);
    const staffIds = unique(roles.filter((r) => audienceForRole(r.role) === 'staff').map((r) => r.userId));
    const managerIds = unique(roles.filter((r) => audienceForRole(r.role) === 'manager').map((r) => r.userId));
    const ratio = (ids: string[], done: (id: string) => boolean) => ({ total: ids.length, done: ids.filter(done).length });
    return {
      siteId: apartmentId,
      ...(siteName ? { siteName } : {}),
      residents: ratio(residentIds, (id) => read.has(id)),
      staff: ratio(staffIds, (id) => read.has(id)),
      managers: ratio(managerIds, (id) => read.has(id)),
      managerAcceptances: ratio(managerIds, (id) => accepted.has(id) && dpaAccepted.has(id)),
    };
  }

  async function platformStats(): Promise<{ items: SiteLegalStats[] }> {
    const sites = await deps.listSiteIds();
    const items: SiteLegalStats[] = [];
    for (const s of sites) items.push(await siteStats(s.siteId, s.name));
    return { items };
  }

  return { status, acknowledge, siteStats, platformStats };
}

export type LegalService = ReturnType<typeof createLegalService>;
