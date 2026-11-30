import { randomUUID } from 'node:crypto';
import { DataAccessError, getTenantItem, putNewItem } from '../../config/dynamodb.js';
import { appendAudit, type AuditDraft } from '../audit/log.js';
import { apartmentRoleKeys, apartmentRoleRepository, type ApartmentRoleRepository } from '../apartment-roles/repository.js';
import type { ApartmentRoleService, RoleInviteResult } from '../apartment-roles/service.js';
import type { ApartmentRole } from '../apartment-roles/types.js';
import { CoreError, type CoreService } from '../core/service.js';
import type { Block, IsoDate, Site } from '../core/types.js';
import { ValidationError, asObject, optInt, optString, reqEnum, reqString } from '../core/validation.js';

/**
 * Adim 6-1 - Platform "Yeni site kur" sihirbazi (yalnizca `platform_admin`).
 *
 * Tek istekte: site (kurulum asamasinda, sade mod), bloklar, platform yoneticisine GECICI kurulum
 * yetkisi (`APARTMENT_ROLE` apartment_manager + `setupGrant`) ve istege bagli ilk yonetici daveti
 * (e-posta + TOTP; mevcut ekip daveti). Ozellik anahtarlari sonra platformun mevcut ozellik
 * ekraniyla ayarlanir. Daire / kisi / bakiye / aidat kurulumunu platform yoneticisi kurulum
 * baglamina gecerek yonetici ekranlarindan yapar (her yazma mevcut denetimle kayda girer).
 *
 * Idempotency: istemci `requestId` (UUID) gonderir. Kimlik once ayrilir
 * (`PK=PLATFORM#SITESETUP, SK=REQ#<requestId>`, attribute_not_exists) ve site bu kimlikle acilir;
 * ayni istek tekrar gelirse ikinci site acilmaz, eksik adimlar (blok, kurulum yetkisi) tamamlanir.
 * Ilk yonetici daveti basarisiz olsa da site acilir: sonuc `manager.status = failed` ile doner,
 * davet kurulum baglaminda Ekip ekranindan yeniden yapilir.
 */

export const SITE_SETUP_SITE_TYPES = ['apartment', 'site', 'residence'] as const;
export const SITE_SETUP_MAX_BLOCKS = 100;

export type SiteSetupRequestRecord = {
  PK: string;
  SK: string;
  entityType: 'SITE_SETUP_REQUEST';
  requestId: string;
  siteId: string;
  createdAt: string;
  createdBy: string;
};

export const siteSetupKeys = {
  request: (requestId: string) => ({ PK: 'PLATFORM#SITESETUP', SK: `REQ#${requestId}` }),
};

export type SiteSetupRequestStore = {
  get(requestId: string): Promise<SiteSetupRequestRecord | undefined>;
  /** Ilk cagrida `true`; ayni requestId zaten varsa `false`. */
  reserve(record: SiteSetupRequestRecord): Promise<boolean>;
};

export const dynamoSiteSetupRequestStore: SiteSetupRequestStore = {
  get: (requestId) => getTenantItem<SiteSetupRequestRecord>(siteSetupKeys.request(requestId)),
  async reserve(record) {
    try {
      await putNewItem(record);
      return true;
    } catch (err) {
      if (err instanceof DataAccessError && err.code === 'conflict') return false;
      throw err;
    }
  },
};

export type SiteSetupManagerResult =
  | { status: 'invited'; invitation: RoleInviteResult['invitation']; userId: string }
  | { status: 'failed'; error: string; message: string }
  | { status: 'skipped' };

export type SiteSetupResult = {
  site: Site;
  blocks: Block[];
  /** Platform yoneticisinin kurulum yetkisi (bu siteyi baglam olarak secebilir). */
  setupGrant: { userId: string; role: 'apartment_manager' };
  manager: SiteSetupManagerResult;
  /** Ayni requestId ile tekrar: site yeniden acilmadi. */
  replayed: boolean;
};

export type SiteSetupDeps = {
  core: Pick<CoreService, 'createSite' | 'getSite' | 'createBlock' | 'listBlocks'>;
  roles: Pick<ApartmentRoleService, 'invite'>;
  roleRepository: Pick<ApartmentRoleRepository, 'get' | 'create'>;
  requests: SiteSetupRequestStore;
  audit: (draft: AuditDraft) => Promise<unknown>;
  now: () => Date;
  newId: () => string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sameText = (a: string, b: string) => a.trim().toLocaleLowerCase('tr') === b.trim().toLocaleLowerCase('tr');

function parseBlocks(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) throw new ValidationError('En az bir blok girin (tek bloklu yapida "A Blok" gibi)', 'blocks');
  if (value.length > SITE_SETUP_MAX_BLOCKS) throw new ValidationError(`En fazla ${SITE_SETUP_MAX_BLOCKS} blok girilebilir`, 'blocks');
  const names: string[] = [];
  for (const raw of value) {
    const name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
    if (!name || name.length > 60) throw new ValidationError('Blok adı 1-60 karakter olmalı', 'blocks');
    if (names.some((n) => sameText(n, name))) throw new ValidationError(`Blok adı tekrar ediyor: ${name}`, 'blocks');
    names.push(name);
  }
  return names;
}

function parseManager(value: unknown): { fullName: string; email: string } | undefined {
  if (value === undefined || value === null) return undefined;
  const o = asObject(value, 'manager');
  const email = reqString(o, 'email', 254).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ValidationError('Yönetici e-postası geçersiz', 'manager.email');
  return { fullName: reqString(o, 'fullName', 100, 2).replace(/\s+/g, ' '), email };
}

export function createSiteSetupService(overrides: Partial<SiteSetupDeps> & Pick<SiteSetupDeps, 'core' | 'roles'>) {
  const deps: SiteSetupDeps = {
    roleRepository: apartmentRoleRepository,
    requests: dynamoSiteSetupRequestStore,
    audit: appendAudit,
    now: () => new Date(),
    newId: () => randomUUID(),
    ...overrides,
  };
  const today = (): IsoDate => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(deps.now());

  /** Platform yoneticisinin gecici kurulum yetkisi (varsa dokunulmaz). */
  async function ensureSetupGrant(siteId: string, actor: string): Promise<void> {
    const existing = await deps.roleRepository.get(siteId, actor, 'apartment_manager');
    if (existing) return;
    const ts = deps.now().toISOString();
    const record: ApartmentRole = {
      ...apartmentRoleKeys.role(siteId, actor, 'apartment_manager'),
      entityType: 'APARTMENT_ROLE',
      userId: actor,
      apartmentId: siteId,
      role: 'apartment_manager',
      displayName: 'Platform kurulum',
      setupGrant: true,
      status: 'active',
      startDate: today(),
      createdAt: ts,
      createdBy: actor,
      updatedAt: ts,
      updatedBy: actor,
      version: 1,
    };
    try {
      await deps.roleRepository.create(record);
    } catch (err) {
      // Es zamanli tekrar: kayit zaten yazildi.
      if (!(err instanceof DataAccessError && err.code === 'conflict')) throw err;
    }
  }

  async function ensureBlocks(actor: string, siteId: string, names: string[]): Promise<Block[]> {
    const existing = await deps.core.listBlocks(siteId, 'active');
    for (const name of names) {
      if (existing.some((b) => sameText(b.name, name))) continue;
      try {
        existing.push(await deps.core.createBlock(actor, siteId, { name }));
      } catch (err) {
        if (!(err instanceof CoreError && err.code === 'conflict')) throw err;
      }
    }
    return existing;
  }

  async function inviteManager(actor: string, siteId: string, manager: { fullName: string; email: string }): Promise<SiteSetupManagerResult> {
    try {
      // Davet, kurulum yetkisiyle (apartment_manager) yapilir; Faz 1 ekip davetiyle ayni kurallar.
      const result = await deps.roles.invite({ apartmentId: siteId, userId: actor, role: 'apartment_manager' }, { role: 'apartment_manager', fullName: manager.fullName, email: manager.email });
      return { status: 'invited', invitation: result.invitation, userId: result.role.userId };
    } catch (err) {
      const code = (err as { code?: unknown })?.code;
      return { status: 'failed', error: typeof code === 'string' ? code : 'invite_failed', message: err instanceof Error ? err.message : 'Davet gönderilemedi' };
    }
  }

  async function create(actor: string, input: unknown): Promise<SiteSetupResult> {
    const o = asObject(input);
    const requestId = typeof o.requestId === 'string' && UUID.test(o.requestId) ? o.requestId : undefined;
    if (!requestId) throw new ValidationError('requestId (UUID) zorunludur', 'requestId');
    const name = reqString(o, 'name', 120);
    const type = reqEnum(o, 'type', SITE_SETUP_SITE_TYPES);
    const address = asObject(o.address, 'address');
    const fiscalYearStartMonth = optInt(o, 'fiscalYearStartMonth', 1, 12);
    const tenantId = optString(o, 'tenantId', 64);
    const blocks = parseBlocks(o.blocks);
    const manager = parseManager(o.manager);

    // Kimligi ayir: ayni istek ikinci kez site acmaz.
    const siteId = deps.newId();
    const reserved = await deps.requests.reserve({
      ...siteSetupKeys.request(requestId),
      entityType: 'SITE_SETUP_REQUEST',
      requestId,
      siteId,
      createdAt: deps.now().toISOString(),
      createdBy: actor,
    });
    if (!reserved) {
      const prior = await deps.requests.get(requestId);
      if (!prior || prior.createdBy !== actor) throw new CoreError('conflict', 'Bu istek kimliği başka bir işlemde kullanıldı');
      const site = await deps.core.getSite(prior.siteId).catch(() => undefined);
      if (!site) throw new CoreError('conflict', 'Site kurulumu sürüyor; birkaç saniye sonra tekrar deneyin');
      await ensureSetupGrant(site.siteId, actor);
      return { site, blocks: await ensureBlocks(actor, site.siteId, blocks), setupGrant: { userId: actor, role: 'apartment_manager' }, manager: { status: 'skipped' }, replayed: true };
    }

    const site = await deps.core.createSite(
      actor,
      tenantId ?? deps.newId(),
      { name, type, address, ...(fiscalYearStartMonth ? { fiscalYearStartMonth } : {}) },
      { setup: true, siteId },
    );
    await ensureSetupGrant(siteId, actor);
    const createdBlocks = await ensureBlocks(actor, siteId, blocks);
    const managerResult: SiteSetupManagerResult = manager ? await inviteManager(actor, siteId, manager) : { status: 'skipped' };

    await deps.audit({
      apartmentId: siteId,
      action: 'site.setup_started',
      target: { type: 'site', id: siteId },
      actorId: actor,
      details: { name, type, blocks: createdBlocks.length, setupGrant: true, managerInvite: managerResult.status },
    });
    return { site, blocks: createdBlocks, setupGrant: { userId: actor, role: 'apartment_manager' }, manager: managerResult, replayed: false };
  }

  return { create };
}

export type SiteSetupService = ReturnType<typeof createSiteSetupService>;
