import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { type PreTokenGenerationEvent, createPreTokenHandler, toGrants } from '../src/auth/preTokenGeneration.js';
import type { ApartmentRole } from '../src/modules/apartment-roles/types.js';
import { CoreError } from '../src/modules/core/service.js';
import type { Block, Site } from '../src/modules/core/types.js';
import { isSiteInSetup } from '../src/modules/core/types.js';
import { buildContexts } from '../src/modules/me/service.js';
import { type SiteSetupDeps, type SiteSetupRequestRecord, createSiteSetupService } from '../src/modules/site-setup/service.js';

const NOW = new Date('2026-11-30T09:00:00.000Z');
const TODAY = '2026-11-30';
const ADMIN = 'admin-1';
const quiet = { info: () => {} };

const setupGrant = (apartmentId: string, over: object = {}) => ({
  entityType: 'APARTMENT_ROLE',
  apartmentId,
  role: 'apartment_manager',
  status: 'active',
  startDate: '2026-11-01',
  setupGrant: true,
  ...over,
});
const roleGrant = (apartmentId: string, role: string) => ({ entityType: 'APARTMENT_ROLE', apartmentId, role, status: 'active', startDate: '2026-01-01' });

function preToken(items: object[], attrs: Record<string, string>, groups: string[]) {
  const loadGrantItems = vi.fn(async () => items);
  const handler = createPreTokenHandler({ loadGrantItems, now: () => NOW, log: quiet, mfaPolicy: { mode: 'off', graceDays: 7 } as never });
  const event: PreTokenGenerationEvent = {
    version: '2',
    triggerSource: 'TokenGeneration_RefreshTokens',
    userName: 'u',
    request: { userAttributes: { sub: ADMIN, ...attrs }, groupConfiguration: { groupsToOverride: groups } },
    response: { claimsAndScopeOverrideDetails: null },
  };
  return handler(event).then((e) => ({ claims: e.response.claimsAndScopeOverrideDetails?.accessTokenGeneration?.claimsToAddOrOverride, loadGrantItems }));
}

describe('Adim 6-1: kurulum yetkisi (Pre Token)', () => {
  it('toGrants: kurulum yetkisi normal hesapta sayilmaz; setup: true yalnizca kurulum yoneticisini dondurur', () => {
    const items = [setupGrant('s1'), roleGrant('s2', 'apartment_manager'), setupGrant('s3', { endDate: '2026-11-29' })];
    expect(toGrants(items, TODAY)).toEqual([{ apartmentId: 's2', role: 'apartment_manager' }]);
    expect(toGrants(items, TODAY, { setup: true })).toEqual([{ apartmentId: 's1', role: 'apartment_manager' }]);
    expect(toGrants([setupGrant('s4', { role: 'observer' })], TODAY, { setup: true })).toEqual([]);
  });

  it('platform yoneticisi siteyi acikca secmediyse platform_admin kalir (DynamoDB okunmaz)', async () => {
    const r = await preToken([setupGrant('s1')], {}, ['platform_admin']);
    expect(r.claims).toEqual({ role: 'platform_admin' });
    expect(r.loadGrantItems).not.toHaveBeenCalled();
  });

  it('platform yoneticisi kurulumdaki siteyi secince o sitenin apartment_manager baglami', async () => {
    const r = await preToken([setupGrant('s1')], { 'custom:active_apartment': 's1' }, ['platform_admin']);
    expect(r.claims).toMatchObject({ role: 'apartment_manager', apartmentId: 's1' });
  });

  it('kurulum yetkisi olmayan site veya normal yetki: platform_admin kalir', async () => {
    expect((await preToken([roleGrant('s2', 'apartment_manager')], { 'custom:active_apartment': 's2' }, ['platform_admin'])).claims).toEqual({ role: 'platform_admin' });
    expect((await preToken([setupGrant('s1', { status: 'inactive' })], { 'custom:active_apartment': 's1' }, ['platform_admin'])).claims).toEqual({ role: 'platform_admin' });
    expect((await preToken([setupGrant('s1')], { 'custom:active_apartment': 'platform' }, ['platform_admin'])).claims).toEqual({ role: 'platform_admin' });
  });

  it('platform grubunda olmayan kullanici kurulum yetkisiyle baglam alamaz', async () => {
    const r = await preToken([setupGrant('s1')], { 'custom:active_apartment': 's1' }, []);
    expect(r.claims).toEqual({});
  });

  it('baglam listesi: platform yoneticisine yalnizca kurulum siteleri, setup isaretiyle', () => {
    const names = { sites: new Map([['s1', 'Lale Sitesi']]), units: new Map() };
    expect(buildContexts([setupGrant('s1'), roleGrant('s2', 'observer')] as never, TODAY, names, { setup: true })).toEqual([
      { apartmentId: 's1', apartmentName: 'Lale Sitesi', role: 'apartment_manager', setup: true },
    ]);
    expect(buildContexts([setupGrant('s1')] as never, TODAY, names)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Site kurulum servisi
// ---------------------------------------------------------------------------

const REQ = '6f1c2a4e-8b7d-4c3a-9e2f-1a2b3c4d5e6f';

function world(opts: { inviteFails?: boolean } = {}) {
  const sites = new Map<string, Site>();
  const blocks = new Map<string, Block[]>();
  const roles = new Map<string, ApartmentRole>();
  const requests = new Map<string, SiteSetupRequestRecord>();
  const audits: unknown[] = [];
  const invites: unknown[] = [];
  let seq = 0;
  const newId = () => `id-${++seq}`;
  const deps: Pick<SiteSetupDeps, 'core' | 'roles'> & Partial<SiteSetupDeps> = {
    core: {
      async createSite(actor, tenantId, input, options) {
        const o = input as { name: string; type: Site['type']; address: Site['address'] };
        const siteId = options?.siteId ?? newId();
        const site = {
          PK: `APT#${siteId}`,
          SK: 'SITE',
          entityType: 'SITE',
          status: 'active',
          siteId,
          tenantId,
          name: o.name,
          type: o.type,
          address: o.address,
          fiscalYearStartMonth: 1,
          settings: {} as Site['settings'],
          ...(options?.setup ? { setup: { status: 'in_progress', startedAt: NOW.toISOString(), startedBy: actor } } : {}),
          createdAt: NOW.toISOString(),
          createdBy: actor,
          updatedAt: NOW.toISOString(),
          updatedBy: actor,
          version: 1,
        } as Site;
        sites.set(siteId, site);
        return site;
      },
      async getSite(id) {
        const s = sites.get(id);
        if (!s) throw new CoreError('not_found', 'Site bulunamadi');
        return s;
      },
      async listBlocks(id) {
        return [...(blocks.get(id) ?? [])];
      },
      async createBlock(_actor, id, input) {
        const name = (input as { name: string }).name;
        const list = blocks.get(id) ?? [];
        const b = { blockId: newId(), siteId: id, name } as Block;
        blocks.set(id, [...list, b]);
        return b;
      },
    },
    roles: {
      async invite(ctx, body) {
        invites.push({ ctx, body });
        if (opts.inviteFails) throw Object.assign(new Error('Bu kişi bu rolle zaten ekipte'), { code: 'conflict' });
        return { role: { userId: 'mgr-1' }, invitation: 'sent', reactivated: false } as never;
      },
    },
    roleRepository: {
      get: async (apt, user, role) => roles.get(`${apt}|${user}|${role}`),
      create: async (r) => void roles.set(`${r.apartmentId}|${r.userId}|${r.role}`, r),
    },
    requests: {
      get: async (id) => requests.get(id),
      async reserve(r) {
        if (requests.has(r.requestId)) return false;
        requests.set(r.requestId, r);
        return true;
      },
    },
    audit: async (d) => void audits.push(d),
    now: () => NOW,
    newId,
  };
  return { service: createSiteSetupService(deps), sites, blocks, roles, requests, audits, invites };
}

const body = (over: object = {}) => ({
  requestId: REQ,
  name: 'Lale Sitesi',
  type: 'site',
  address: { line1: 'Kayapınar Cd. 12', district: 'Kayapınar', city: 'Diyarbakır' },
  blocks: ['A Blok', 'B Blok', 'C Blok'],
  manager: { fullName: 'Ahmet Yılmaz', email: 'Ahmet@Ornek.com' },
  ...over,
});

describe('Adim 6-1: platform "Yeni site kur"', () => {
  it('site kurulum asamasinda acilir; bloklar, platform kurulum yetkisi ve ilk yonetici daveti', async () => {
    const w = world();
    const r = await w.service.create(ADMIN, body());
    expect(isSiteInSetup(r.site)).toBe(true);
    expect(r.site.setup).toMatchObject({ status: 'in_progress', startedBy: ADMIN });
    expect(r.blocks.map((b) => b.name)).toEqual(['A Blok', 'B Blok', 'C Blok']);
    const grant = w.roles.get(`${r.site.siteId}|${ADMIN}|apartment_manager`);
    expect(grant).toMatchObject({ setupGrant: true, status: 'active', startDate: TODAY, role: 'apartment_manager' });
    expect(w.invites[0]).toMatchObject({ ctx: { apartmentId: r.site.siteId, userId: ADMIN, role: 'apartment_manager' }, body: { role: 'apartment_manager', email: 'ahmet@ornek.com' } });
    expect(r.manager).toEqual({ status: 'invited', invitation: 'sent', userId: 'mgr-1' });
    expect(w.audits).toContainEqual(expect.objectContaining({ apartmentId: r.site.siteId, action: 'site.setup_started' }));
    expect(r.replayed).toBe(false);
  });

  it('ayni requestId tekrar: ikinci site acilmaz, eksik bloklar tamamlanir, davet tekrar gonderilmez', async () => {
    const w = world();
    const first = await w.service.create(ADMIN, body());
    const again = await w.service.create(ADMIN, body({ blocks: ['A Blok', 'D Blok'] }));
    expect(again.replayed).toBe(true);
    expect(again.site.siteId).toBe(first.site.siteId);
    expect(w.sites.size).toBe(1);
    expect(again.blocks.map((b) => b.name)).toEqual(['A Blok', 'B Blok', 'C Blok', 'D Blok']);
    expect(w.invites).toHaveLength(1);
    expect(again.manager).toEqual({ status: 'skipped' });
  });

  it('baska platform yoneticisinin requestId si ile acilamaz', async () => {
    const w = world();
    await w.service.create(ADMIN, body());
    await expect(w.service.create('admin-2', body())).rejects.toMatchObject({ code: 'conflict' });
  });

  it('yonetici daveti basarisiz olsa da site acilir (failed + mesaj)', async () => {
    const w = world({ inviteFails: true });
    const r = await w.service.create(ADMIN, body());
    expect(w.sites.size).toBe(1);
    expect(r.manager).toMatchObject({ status: 'failed', error: 'conflict' });
  });

  it('yonetici verilmezse davet yok; dogrulama: requestId, blok listesi, tekrar eden blok, e-posta', async () => {
    const w = world();
    expect((await w.service.create(ADMIN, body({ manager: undefined }))).manager).toEqual({ status: 'skipped' });
    await expect(w.service.create(ADMIN, body({ requestId: 'x' }))).rejects.toMatchObject({ field: 'requestId' });
    await expect(w.service.create(ADMIN, body({ requestId: randomUUID(), blocks: [] }))).rejects.toMatchObject({ field: 'blocks' });
    await expect(w.service.create(ADMIN, body({ requestId: randomUUID(), blocks: ['A Blok', 'a blok'] }))).rejects.toMatchObject({ field: 'blocks' });
    await expect(w.service.create(ADMIN, body({ requestId: randomUUID(), manager: { fullName: 'Ali Veli', email: 'gecersiz' } }))).rejects.toMatchObject({ field: 'manager.email' });
  });
});
