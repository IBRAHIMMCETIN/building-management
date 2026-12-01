import type { TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { DataAccessError, getDynamo, toDataAccessError } from '../../config/dynamodb.js';
import { type AuditDraft, auditedPutVersioned, sendWithAudit } from '../audit/log.js';
import { apartmentRoleGsi1, apartmentRoleRepository } from '../apartment-roles/repository.js';
import { type ApartmentRole, MANAGING_ROLES } from '../apartment-roles/types.js';
import { coreRepository, siteDirectoryKeys } from '../core/repository.js';
import { CoreError } from '../core/service.js';
import type { IsoDate, Site, SiteSetupState } from '../core/types.js';
import { isSiteInSetup } from '../core/types.js';
import { ValidationError, asObject, optString } from '../core/validation.js';
import { bankRepository } from '../finance/bank/repository.js';
import { importRepository } from '../imports/repository.js';
import { createDynamoInviteStore } from '../resident-invites/store.js';
import { membershipRepository } from '../memberships/repository.js';
import type { UnitMembership } from '../portal/types.js';

/**
 * Adim 6-2 / 6-3 - yonetici panelindeki "Kurulum" kontrol listesi ve "Kurulumu tamamla".
 *
 * Adimlar mevcut veriden kendiliginden hesaplanir (ek kayit yok); bos kalabilecek adimlar
 * (acilis bakiyesi yok, otomatik aidat kullanilmayacak...) yonetici tarafindan gerekceyle "onaylanir"
 * (`site.setup.confirmations`, denetimli). Zorunlu adimlar: daireler ve gercek bir yonetici
 * (platformun gecici kurulum yetkisi sayilmaz). Sakin daveti (6-5) tamamlamayi engellemez.
 *
 * Tamamla (tek atomik yazim + denetim `site.setup_completed`): site `setup.status = completed`;
 * sitedeki TUM platform kurulum yetkileri (`setupGrant`) `inactive` + `endDate = bugun`. Kurulum
 * bitince zamanlanmis isler ve bildirimler acilir (scheduler / notification worker kapilari).
 */

export const SETUP_STEP_KEYS = ['units', 'people', 'openingBalances', 'accountChart', 'duesPlan', 'bank', 'team', 'residentInvite'] as const;
export type SetupStepKey = (typeof SETUP_STEP_KEYS)[number];

/** Gerekceyle "onaylanabilen" (bos birakilabilen) adimlar. */
export const CONFIRMABLE_STEPS: readonly SetupStepKey[] = ['people', 'openingBalances', 'accountChart', 'duesPlan', 'bank', 'residentInvite'];
/** Tamamlamayi engellemeyen adimlar. */
export const OPTIONAL_STEPS: readonly SetupStepKey[] = ['residentInvite'];

export type SetupConfirmation = { at: string; by: string; note?: string };
export type SiteSetupStateWithConfirmations = SiteSetupState & { confirmations?: Partial<Record<SetupStepKey, SetupConfirmation>> };

export type SetupStepStatus = 'done' | 'confirmed' | 'todo';

export type PlatformSetupSummary = {
  siteId: string;
  stepsDone: number;
  stepsTotal: number;
  canComplete: boolean;
  units: number;
  people: number;
  unitsWithoutOwner: number;
  managers: number;
  invited: number;
};

export type SetupStepView = {
  key: SetupStepKey;
  status: SetupStepStatus;
  required: boolean;
  confirmable: boolean;
  detail: Record<string, number | boolean>;
  confirmation?: SetupConfirmation;
};

export type SiteSetupProgress =
  | { mode: 'live'; setup?: SiteSetupState }
  | { mode: 'setup'; setup: SiteSetupStateWithConfirmations; steps: SetupStepView[]; canComplete: boolean; blockers: SetupStepKey[] };

export type SetupProgressDeps = {
  getSite: (apartmentId: string) => Promise<Site | undefined>;
  listUnits: (apartmentId: string) => Promise<{ unitId: string; status: string }[]>;
  listMemberships: (apartmentId: string) => Promise<Pick<UnitMembership, 'unitId' | 'userId' | 'relation' | 'status' | 'startDate' | 'endDate'>[]>;
  listRoles: (apartmentId: string) => Promise<ApartmentRole[]>;
  listImports: (apartmentId: string) => Promise<{ status: string; totals?: { balances?: number }; counts?: { balance?: { created?: number } } }[]>;
  listBankProfiles: (apartmentId: string) => Promise<{ residentVisible: boolean; iban?: string }[]>;
  /** Adim 6-5: davet gonderilmis kisi sayisi (WAINV#). */
  /** Davet sayilari (resident-invites `stats`). */
  inviteStats: (apartmentId: string) => Promise<{ invited: number; loggedIn: number; notInvited: number }>;
  writer: SetupWriter;
  now: () => Date;
};

export type SetupWriter = {
  /** Site kaydini (onaylar) surum kontrolluyle yazar + denetim. */
  saveSetup(site: Site, expectedVersion: number, draft: AuditDraft): Promise<void>;
  /** Site + kurulum yetkilerinin bitisi tek atomik yazimda + denetim. */
  complete(site: Site, expectedVersion: number, grants: { record: ApartmentRole; expectedVersion: number }[], draft: AuditDraft): Promise<void>;
};

type TransactItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number];

const versioned = (tableName: string, item: Record<string, unknown>, expectedVersion: number): TransactItem => ({
  Put: {
    TableName: tableName,
    Item: item,
    ConditionExpression: 'attribute_exists(PK) AND #version = :v',
    ExpressionAttributeNames: { '#version': 'version' },
    ExpressionAttributeValues: { ':v': expectedVersion },
  },
});

export const dynamoSetupWriter: SetupWriter = {
  saveSetup: (site, expectedVersion, draft) => auditedPutVersioned({ ...site, ...siteDirectoryKeys(site.siteId) }, expectedVersion, draft),
  async complete(site, expectedVersion, grants, draft) {
    const { client, tableName } = getDynamo();
    const items: TransactItem[] = [
      versioned(tableName, { ...site, ...siteDirectoryKeys(site.siteId) }, expectedVersion),
      ...grants.map((g) => versioned(tableName, { ...g.record, ...apartmentRoleGsi1(g.record) }, g.expectedVersion)),
    ];
    try {
      await sendWithAudit(client, items, draft);
    } catch (err) {
      if (err instanceof TransactionCanceledException) throw new DataAccessError('conflict', 'Kurulum başka bir işlemle değişti; sayfayı yenileyip tekrar deneyin', { cause: err });
      throw err instanceof DataAccessError ? err : toDataAccessError(err);
    }
  },
};

const isCurrentOn = (r: { status?: string; startDate?: string; endDate?: string }, day: IsoDate) => r.status === 'active' && (!r.startDate || r.startDate <= day) && (!r.endDate || r.endDate >= day);
/** Koltuk tutan (bugun gecerli veya ileri tarihli) kayit: davet edilmis yonetici de sayilir. */
const holdsSeat = (r: { status?: string; endDate?: string }, day: IsoDate) => r.status === 'active' && (!r.endDate || r.endDate >= day);

export function createSetupProgressService(overrides: Partial<SetupProgressDeps> = {}) {
  const deps: SetupProgressDeps = {
    getSite: (id) => coreRepository.getSite(id),
    listUnits: (id) => coreRepository.listUnits(id),
    listMemberships: (id) => membershipRepository.list(id),
    listRoles: (id) => apartmentRoleRepository.list(id),
    listImports: (id) => importRepository.listJobs(id),
    listBankProfiles: (id) => bankRepository.listProfiles(id),
    // Uygulamada resident-invites servisi baglanir; varsayilan yalnizca davet kayitlarini sayar.
    inviteStats: async (id) => ({ invited: (await createDynamoInviteStore().list(id)).length, loggedIn: 0, notInvited: 0 }),
    writer: dynamoSetupWriter,
    now: () => new Date(),
    ...overrides,
  };
  const today = (): IsoDate => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(deps.now());

  async function requireSite(apartmentId: string): Promise<Site> {
    const site = await deps.getSite(apartmentId);
    if (!site) throw new CoreError('not_found', 'Site bulunamadi');
    return site;
  }

  function requireSetup(site: Site): SiteSetupStateWithConfirmations {
    if (!isSiteInSetup(site)) throw new CoreError('conflict', 'Site kurulum aşamasında değil');
    return site.setup as SiteSetupStateWithConfirmations;
  }

  async function computeSteps(site: Site): Promise<SetupStepView[]> {
    const apartmentId = site.siteId;
    const day = today();
    const [units, memberships, roles, imports, profiles, invites] = await Promise.all([
      deps.listUnits(apartmentId),
      deps.listMemberships(apartmentId),
      deps.listRoles(apartmentId),
      deps.listImports(apartmentId),
      deps.listBankProfiles(apartmentId),
      deps.inviteStats(apartmentId),
    ]);
    const active = units.filter((u) => u.status === 'active');
    const current = memberships.filter((m) => isCurrentOn(m, day));
    const owned = new Set(current.filter((m) => m.relation === 'owner').map((m) => m.unitId));
    const unitsWithoutOwner = active.filter((u) => !owned.has(u.unitId)).length;
    const people = new Set(current.map((m) => m.userId)).size;
    const balances = imports.filter((j) => j.status === 'completed').reduce((s, j) => s + (j.counts?.balance?.created ?? j.totals?.balances ?? 0), 0);
    const plan = site.settings.monthlyDuesPlan;
    const managers = roles.filter((r) => !r.setupGrant && MANAGING_ROLES.includes(r.role) && holdsSeat(r, day)).length;
    const visibleIban = profiles.some((p) => p.residentVisible);
    const confirmations = (site.setup as SiteSetupStateWithConfirmations | undefined)?.confirmations ?? {};

    const step = (key: SetupStepKey, done: boolean, detail: Record<string, number | boolean>): SetupStepView => {
      const confirmation = confirmations[key];
      const confirmable = CONFIRMABLE_STEPS.includes(key);
      return {
        key,
        status: done ? 'done' : confirmable && confirmation ? 'confirmed' : 'todo',
        required: !OPTIONAL_STEPS.includes(key),
        confirmable,
        detail,
        ...(confirmation ? { confirmation } : {}),
      };
    };

    return [
      step('units', active.length > 0, { units: active.length }),
      step('people', active.length > 0 && unitsWithoutOwner === 0, { people, unitsWithoutOwner }),
      step('openingBalances', balances > 0, { balances }),
      // Varsayilan hesap plani hazirdir; yonetici gozden gecirdigini onaylar.
      step('accountChart', false, {}),
      step('duesPlan', Boolean(plan?.enabled && plan.totalAmount > 0), { enabled: Boolean(plan?.enabled), totalAmount: plan?.totalAmount ?? 0, dueDayOfMonth: site.settings.dueDayOfMonth, lateFeeMonthlyBasisPoints: site.settings.lateFeeMonthlyBasisPoints }),
      step('bank', visibleIban, { accounts: profiles.length, residentVisible: visibleIban }),
      step('team', managers > 0, { managers }),
      // Adim 6-5: en az bir sakine davet gittiyse tamam; istege bagli (kurulumu engellemez). Davet gidecek kimse
      // kalmadiysa da tamam: giris telefonu olan herkes zaten giris yapmis (yonetici "Davet daha sonra" demek zorunda kalmaz).
      step('residentInvite', invites.invited > 0 || (invites.loggedIn > 0 && invites.notInvited === 0), {
        invited: invites.invited,
        loggedIn: invites.loggedIn,
        notInvited: invites.notInvited,
      }),
    ];
  }

  async function progress(apartmentId: string): Promise<SiteSetupProgress> {
    const site = await requireSite(apartmentId);
    if (!isSiteInSetup(site)) return { mode: 'live', ...(site.setup ? { setup: site.setup } : {}) };
    const steps = await computeSteps(site);
    const blockers = steps.filter((s) => s.required && s.status === 'todo').map((s) => s.key);
    return { mode: 'setup', setup: site.setup as SiteSetupStateWithConfirmations, steps, canComplete: blockers.length === 0, blockers };
  }

  function stepKey(raw: string): SetupStepKey {
    if (!(SETUP_STEP_KEYS as readonly string[]).includes(raw)) throw new ValidationError('Bilinmeyen kurulum adımı', 'step');
    const key = raw as SetupStepKey;
    if (!CONFIRMABLE_STEPS.includes(key)) throw new ValidationError('Bu adım onayla geçilemez; gerekli kaydı oluşturun', 'step');
    return key;
  }

  async function setConfirmation(actor: string, apartmentId: string, rawKey: string, body: unknown, on: boolean): Promise<SiteSetupProgress> {
    const key = stepKey(rawKey);
    const site = await requireSite(apartmentId);
    const setup = requireSetup(site);
    const o = body === undefined || body === null ? {} : asObject(body);
    const note = optString(o, 'note', 300);
    const confirmations = { ...(setup.confirmations ?? {}) };
    if (on) confirmations[key] = { at: deps.now().toISOString(), by: actor, ...(note ? { note } : {}) };
    else delete confirmations[key];
    const next: Site = { ...site, setup: { ...setup, confirmations }, updatedAt: deps.now().toISOString(), updatedBy: actor, version: site.version + 1 };
    await deps.writer.saveSetup(next, site.version, {
      apartmentId,
      action: on ? 'site.setup_step_confirmed' : 'site.setup_step_reopened',
      target: { type: 'site', id: apartmentId },
      actorId: actor,
      details: { step: key, ...(note ? { note } : {}) },
    });
    return progress(apartmentId);
  }

  async function complete(actor: string, apartmentId: string): Promise<{ setup: SiteSetupState; endedSetupGrants: number }> {
    const site = await requireSite(apartmentId);
    const setup = requireSetup(site);
    const steps = await computeSteps(site);
    const blockers = steps.filter((s) => s.required && s.status === 'todo').map((s) => s.key);
    if (blockers.length > 0) throw new CoreError('conflict', `Kurulum tamamlanamaz; eksik adımlar: ${blockers.join(', ')}`);

    const ts = deps.now().toISOString();
    const day = today();
    const grants = (await deps.listRoles(apartmentId))
      .filter((r) => r.setupGrant && r.status === 'active')
      .map((r) => ({
        record: { ...r, status: 'inactive' as const, endDate: day < r.startDate ? r.startDate : day, endReason: 'Kurulum tamamlandı', updatedAt: ts, updatedBy: actor, version: r.version + 1 },
        expectedVersion: r.version,
      }));
    const completed: SiteSetupStateWithConfirmations = { ...setup, status: 'completed', completedAt: ts, completedBy: actor };
    const next: Site = { ...site, setup: completed, updatedAt: ts, updatedBy: actor, version: site.version + 1 };
    await deps.writer.complete(next, site.version, grants, {
      apartmentId,
      action: 'site.setup_completed',
      target: { type: 'site', id: apartmentId },
      actorId: actor,
      details: {
        endedSetupGrants: grants.map((g) => g.record.userId),
        confirmed: Object.keys(setup.confirmations ?? {}),
        steps: Object.fromEntries(steps.map((s) => [s.key, s.status])),
      },
    });
    return { setup: completed, endedSetupGrants: grants.length };
  }

  /**
   * Adim 6-4: platform listesi icin kurulum ilerlemesi (YALNIZCA sayilar; ad, telefon, tutar yok).
   * Tenant izolasyonu: platform yoneticisi site verisini okumaz, sunucu sayimi kendi yapar.
   */
  async function platformSummary(apartmentId: string): Promise<PlatformSetupSummary | undefined> {
    const site = await deps.getSite(apartmentId);
    if (!site || !isSiteInSetup(site)) return undefined;
    const steps = await computeSteps(site);
    const num = (key: SetupStepKey, field: string) => Number(steps.find((s) => s.key === key)?.detail[field] ?? 0);
    return {
      siteId: apartmentId,
      stepsDone: steps.filter((s) => s.status !== 'todo').length,
      stepsTotal: steps.length,
      canComplete: steps.every((s) => !s.required || s.status !== 'todo'),
      units: num('units', 'units'),
      people: num('people', 'people'),
      unitsWithoutOwner: num('people', 'unitsWithoutOwner'),
      managers: num('team', 'managers'),
      invited: num('residentInvite', 'invited'),
    };
  }

  return {
    progress,
    platformSummary,
    confirm: (actor: string, apartmentId: string, key: string, body: unknown) => setConfirmation(actor, apartmentId, key, body, true),
    reopen: (actor: string, apartmentId: string, key: string) => setConfirmation(actor, apartmentId, key, undefined, false),
    complete,
  };
}

export type SetupProgressService = ReturnType<typeof createSetupProgressService>;
