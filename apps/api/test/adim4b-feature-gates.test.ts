/**
 * Adim 4b - yonetici paneli sadelestirme: kapatilan ileri finans sekmelerinin ve eylemlerinin API
 * uclari 403 `feature_disabled` doner; cekirdek finans uclari (tahsilat, gider, aidat, raporlar,
 * ayrilan sakin listesi) etkilenmez. Modul onekleri (sayac, toplu aktarim, denetim, guvenlik, banka,
 * online odeme listesi) `FEATURE_ROUTES` uzerinden merkezden korunur (subscriptions.test.ts).
 */
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { createMockAuthenticator, encodeMockToken } from '../src/auth/authenticators.js';
import type { Env } from '../src/http/helpers.js';
import { resolveFeatures, simpleModeFeatures } from '../src/modules/features/catalog.js';
import { type SiteFeatureReader, staticSiteFeatureReader } from '../src/modules/features/guard.js';
import { financeRoutes } from '../src/modules/finance/routes.js';
import { portalRoutes } from '../src/modules/portal/routes.js';
import { featureForRequest } from '../src/modules/subscriptions/entitlements.js';

const APT = 'apt-1';
const stub = <T>() => new Proxy({}, { get: () => async () => ({ items: [] }) }) as T;
const headers = (role: string) => ({ authorization: `Bearer ${encodeMockToken({ sub: 'u1', role, apartmentId: APT })}`, 'content-type': 'application/json' });

function app(features: SiteFeatureReader) {
  const authenticate = createMockAuthenticator();
  const a = new Hono<Env>();
  a.route(
    '/api/finance',
    financeRoutes({
      authenticate,
      service: stub(),
      offsets: stub(),
      periods: stub(),
      budgets: stub(),
      reports: stub(),
      features,
    } as unknown as Parameters<typeof financeRoutes>[0]),
  );
  a.route('/api/portal', portalRoutes({ authenticate, service: stub(), offsets: stub(), features } as unknown as Parameters<typeof portalRoutes>[0]));
  const call = async (method: string, path: string, role = 'apartment_manager') => {
    const res = await a.request(path, { method, headers: headers(role), ...(method === 'GET' ? {} : { body: '{}' }) });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
  };
  return { call };
}

const simple = staticSiteFeatureReader(resolveFeatures(simpleModeFeatures()));
const full = staticSiteFeatureReader(resolveFeatures(undefined));

describe('Adim 4b: ileri finans uclari', () => {
  it('Sade modda kapali sekme / eylem uclari 403 feature_disabled', async () => {
    const { call } = app(simple);
    for (const [method, path, feature] of [
      ['GET', '/api/finance/periods', 'finance.periodClosing'],
      ['POST', '/api/finance/periods/2026-10/close', 'finance.periodClosing'],
      ['GET', '/api/finance/budgets', 'finance.budget'],
      ['POST', '/api/finance/budgets/b1/approve', 'finance.budget'],
      ['GET', '/api/finance/reports/budget-vs-actual', 'finance.budget'],
      ['POST', '/api/finance/offsets/preview', 'finance.advanceOffset'],
      ['GET', '/api/finance/offset-requests', 'finance.advanceOffset'],
    ] as const) {
      const r = await call(method, path);
      expect({ path, status: r.status, error: r.body.error, feature: r.body.feature }).toEqual({ path, status: 403, error: 'feature_disabled', feature });
    }
  });

  it('sakin mahsup karti yonetici tarafi kapaliyken de 403 (resident.advanceOffset acik olsa bile)', async () => {
    const reader = staticSiteFeatureReader({ ...resolveFeatures(undefined), 'finance.advanceOffset': false });
    const { call } = app(reader);
    const r = await call('GET', '/api/portal/offset-options', 'resident');
    expect(r).toMatchObject({ status: 403, body: { error: 'feature_disabled', feature: 'finance.advanceOffset' } });
  });

  it('cekirdek finans uclari Sade modda acik (raporlar, ayrilan sakin listesi)', async () => {
    const { call } = app(simple);
    expect((await call('GET', '/api/finance/reports/debtors')).status).toBe(200);
    expect((await call('GET', '/api/finance/former-accounts')).status).toBe(200);
  });

  it('Tam modda (eski siteler) tum uclar acik', async () => {
    const { call } = app(full);
    expect((await call('GET', '/api/finance/periods')).status).toBe(200);
    expect((await call('GET', '/api/finance/budgets')).status).toBe(200);
    expect((await call('GET', '/api/finance/reports/budget-vs-actual')).status).toBe(200);
    expect((await call('POST', '/api/finance/offsets/preview')).status).toBe(200);
  });

  it('platform yoneticisi ozellik kontrolunden muaf (kurulum)', async () => {
    const { call } = app(simple);
    // Rol kontrolu ayrica uygulanir; burada yalnizca ozellik kapisinin devreye girmedigi dogrulanir.
    expect((await call('GET', '/api/finance/periods', 'platform_admin')).body.error).not.toBe('feature_disabled');
  });
});

describe('Adim 4b: modul onekleri (merkezi tablo)', () => {
  it('12 opsiyonel menu modulunun ekranlari ve banka / online odeme listesi korunur', () => {
    expect(featureForRequest('GET', '/api/gate/log')).toBe('modules.gate');
    expect(featureForRequest('GET', '/api/equipment')).toBe('modules.equipment');
    expect(featureForRequest('GET', '/api/reservations')).toBe('modules.reservations');
    expect(featureForRequest('GET', '/api/tenders')).toBe('modules.tenders');
    expect(featureForRequest('GET', '/api/polls')).toBe('modules.pollsAssemblies');
    expect(featureForRequest('GET', '/api/assemblies')).toBe('modules.pollsAssemblies');
    expect(featureForRequest('GET', '/api/metering/periods')).toBe('modules.meters');
    expect(featureForRequest('GET', '/api/meter-readings')).toBe('modules.meters');
    expect(featureForRequest('POST', '/api/imports')).toBe('modules.bulkImport');
    expect(featureForRequest('GET', '/api/audit/integrity')).toBe('modules.auditLog');
    expect(featureForRequest('POST', '/api/mfa/users/u1/reset')).toBe('modules.securityCenter');
    expect(featureForRequest('GET', '/api/bank/reconciliation')).toBe('finance.bankReconciliation');
    expect(featureForRequest('GET', '/api/finance/online-payments/account')).toBe('payments.online');
  });

  it('cekirdek ekranlar ve istisnalar korunmaz', () => {
    for (const [method, path] of [
      ['GET', '/api/finance/dues-status'],
      ['POST', '/api/finance/payments'],
      ['POST', '/api/finance/expenses'],
      ['POST', '/api/finance/dues'],
      ['GET', '/api/tickets'],
      ['GET', '/api/announcements'],
      ['GET', '/api/residents'],
      ['GET', '/api/bank/accounts'],
      ['PUT', '/api/bank/accounts/b1/profile'],
      ['GET', '/api/apartment-roles/current'],
      ['GET', '/api/support/sessions'],
    ] as const) {
      expect(featureForRequest(method, path), `${method} ${path}`).toBeUndefined();
    }
  });
});
