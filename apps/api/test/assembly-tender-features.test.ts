/**
 * Site ozellik anahtarlari: `modules.pollsAssemblies` (genel kurul, yazili riza, tebligat; sakin portali) ve
 * `modules.tenders` (ihale; sakin portali) kapaliysa uclar 403 `feature_disabled`; bildirim worker'i
 * modulu kapali sitenin olaylarini gondermez (islenmis sayar). Varsayilanlar mevcut siteleri degistirmez.
 */
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createMockAuthenticator, encodeMockToken } from '../src/auth/authenticators.js';
import { buildEvent } from '../src/events/publisher.js';
import type { ApartmentRole } from '../src/modules/apartment-roles/types.js';
import type { AssemblyService } from '../src/modules/assemblies/service.js';
import { FEATURE_CATALOG, resolveFeatures } from '../src/modules/features/catalog.js';
import { staticSiteFeatureReader } from '../src/modules/features/guard.js';
import type { TenderService } from '../src/modules/tenders/service.js';
import { type Notification, createNotificationWorker, featureOfEvent } from '../src/workers/notification-worker.js';

const APT = 'apt-1';
const tok = (role: string) => `Bearer ${encodeMockToken({ sub: 'u1', role, apartmentId: APT })}`;
const stub = <T>() => new Proxy({}, { get: () => async () => ({ items: [] }) }) as T;

function app(off: Partial<Record<'modules.pollsAssemblies' | 'modules.tenders', boolean>>) {
  return createApp({
    version: 'test',
    authenticate: createMockAuthenticator(),
    assemblyService: stub<AssemblyService>(),
    tenderService: stub<TenderService>(),
    siteFeatures: staticSiteFeatureReader(off),
  });
}

const get = async (a: ReturnType<typeof app>, path: string, role = 'apartment_manager') => {
  const res = await a.request(path, { headers: { authorization: tok(role) } });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

describe('ozellik anahtarlari', () => {
  it('Adim 4b: Tam (eski) sitelerde acik, Sade modda kapali (platform tek tikla acar)', () => {
    for (const key of ['modules.pollsAssemblies', 'modules.tenders'] as const) {
      expect(FEATURE_CATALOG[key].defaults).toEqual({ legacy: true, simple: false });
      expect(resolveFeatures(undefined)[key]).toBe(true);
      expect(resolveFeatures({ profile: 'simple', overrides: {} })[key]).toBe(false);
      expect(resolveFeatures({ profile: 'simple', overrides: { [key]: true } })[key]).toBe(true);
    }
  });

  it('genel kurul kapaliyken yonetim, yazili riza ve portal uclari 403; ihale etkilenmez', async () => {
    const a = app({ 'modules.pollsAssemblies': false });
    for (const path of ['/api/assemblies', '/api/assemblies/consents', '/api/assemblies/asm1/service']) {
      expect(await get(a, path)).toMatchObject({ status: 403, body: { error: 'feature_disabled', feature: 'modules.pollsAssemblies' } });
    }
    expect((await get(a, '/api/portal/assemblies', 'resident')).body).toMatchObject({ error: 'feature_disabled' });
    expect((await get(a, '/api/tenders')).status).toBe(200);
    expect((await get(app({}), '/api/assemblies')).status).toBe(200);
  });

  it('ihale kapaliyken yonetim ve portal uclari 403', async () => {
    const a = app({ 'modules.tenders': false });
    expect(await get(a, '/api/tenders')).toMatchObject({ status: 403, body: { error: 'feature_disabled', feature: 'modules.tenders' } });
    expect((await get(a, '/api/tenders/assembly-decisions')).status).toBe(403);
    expect((await get(a, '/api/portal/tenders', 'resident')).status).toBe(403);
    expect((await get(a, '/api/assemblies')).status).toBe(200);
  });

  it('ihale: genel kurul kapaliysa karar secicisi bos, karar bagi kurulamaz (403)', async () => {
    const calls: string[] = [];
    const tenderService = {
      assemblyDecisionOptions: async () => (calls.push('options'), { items: [{ assemblyId: 'asm1' }] }),
      decide: async () => (calls.push('decide'), { tender: {} }),
      linkAssemblyDecision: async () => (calls.push('link'), { tender: {} }),
    } as unknown as TenderService;
    const build = (on: boolean) =>
      createApp({ version: 'test', authenticate: createMockAuthenticator(), assemblyService: stub<AssemblyService>(), tenderService, siteFeatures: staticSiteFeatureReader({ 'modules.pollsAssemblies': on }) });
    const post = async (a: ReturnType<typeof build>, path: string, body: unknown) =>
      (await a.request(path, { method: 'POST', headers: { authorization: tok('apartment_manager'), 'content-type': 'application/json' }, body: JSON.stringify(body) })).status;
    const off = build(false);
    expect((await get(off, '/api/tenders/assembly-decisions')).body).toEqual({ items: [] });
    expect(await post(off, '/api/tenders/t1/decide', { version: 1, quoteId: 'q', reason: 'Uygun teklif seçildi', assemblyDecision: { assemblyId: 'asm1', itemId: 'a1' } })).toBe(403);
    expect(await post(off, '/api/tenders/t1/assembly-decision', { version: 1, assemblyDecision: { assemblyId: 'asm1', itemId: 'a1' } })).toBe(403);
    // Bagsiz karar ve bag kaldirma etkilenmez.
    expect(await post(off, '/api/tenders/t1/decide', { version: 1, quoteId: 'q', reason: 'Uygun teklif seçildi' })).toBe(200);
    expect(await post(off, '/api/tenders/t1/assembly-decision', { version: 1, assemblyDecision: null })).toBe(200);
    expect(calls).toEqual(['decide', 'link']);
    expect((await get(build(true), '/api/tenders/assembly-decisions')).body).toEqual({ items: [{ assemblyId: 'asm1' }] });
  });

  it('ihale portali: genel kurul kapaliysa karar baglantisi (portalLink) verilmez', async () => {
    const tenderService = { portalGet: async () => ({ tender: { tenderId: 't1', assemblyDecision: { assemblyId: 'asm1', portalLink: true } } }) } as unknown as TenderService;
    const build = (off: boolean) =>
      createApp({ version: 'test', authenticate: createMockAuthenticator(), assemblyService: stub<AssemblyService>(), tenderService, siteFeatures: staticSiteFeatureReader({ 'modules.pollsAssemblies': !off }) });
    expect((await get(build(false), '/api/portal/tenders/t1', 'resident')).body).toMatchObject({ tender: { assemblyDecision: { portalLink: true } } });
    expect((await get(build(true), '/api/portal/tenders/t1', 'resident')).body).toMatchObject({ tender: { assemblyDecision: { portalLink: false } } });
  });

  it('worker: modulu kapali sitenin olayi gonderilmez, islenmis sayilir; diger olaylar etkilenmez', async () => {
    expect(featureOfEvent('ASSEMBLY_RESCHEDULED')).toBe('modules.pollsAssemblies');
    expect(featureOfEvent('TENDER_REPLIED')).toBe('modules.tenders');
    expect(featureOfEvent('POLL_PUBLISHED')).toBeUndefined();
    const sent: Notification[] = [];
    const processed: string[] = [];
    const logs: string[] = [];
    let reads = 0;
    const worker = createNotificationWorker({
      memberships: { list: async () => [] },
      core: { listUnits: async () => [] },
      roles: { list: async () => [] as ApartmentRole[] },
      assemblies: { get: async () => (reads++, undefined), getCall: async () => undefined, listCalls: async () => [] },
      tenders: { get: async () => (reads++, undefined), listComments: async () => [] },
      features: staticSiteFeatureReader({ 'modules.pollsAssemblies': false, 'modules.tenders': false }),
      notifier: { channel: 'test', send: async (n) => void sent.push(n) },
      isProcessed: async () => false,
      markProcessed: async (_a, id) => void processed.push(id),
      now: () => new Date('2026-11-27T09:00:00.000Z'),
      log: { info: (m: string) => void logs.push(m), error: () => {} },
    });
    const events = [
      buildEvent({ eventId: 'ASSEMBLY_CANCELLED:asm1', type: 'ASSEMBLY_CANCELLED', apartmentId: APT, actorId: 'm', payload: { assemblyId: 'asm1', scheduledAt: '2026-12-15T16:00:00.000Z', kind: 'ordinary' } }),
      buildEvent({ eventId: 'TENDER_PUBLISHED:t1', type: 'TENDER_PUBLISHED', apartmentId: APT, actorId: 'm', payload: { tenderId: 't1' } }),
    ];
    const res = await worker({ Records: events.map((e, i) => ({ messageId: `m${i}`, body: JSON.stringify(e) })) });
    expect(res.batchItemFailures).toEqual([]);
    expect(sent).toEqual([]);
    expect(reads).toBe(0);
    expect(processed).toEqual(['ASSEMBLY_CANCELLED:asm1', 'TENDER_PUBLISHED:t1']);
    expect(logs.every((l) => JSON.parse(l).reason === 'feature_disabled')).toBe(true);
  });
});
