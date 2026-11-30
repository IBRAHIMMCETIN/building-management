import { Hono } from 'hono';
import type { Authenticator, Role } from '../../auth/claims.js';
import { type Env, authenticateWith, handleError, publicView, readJson, requireRole } from '../../http/helpers.js';
import type { SiteSetupService } from './service.js';

/**
 * Adim 6-1 - platform site kurulum sihirbazi.
 *
 *   POST /api/admin/site-setup
 *     { requestId (UUID), name, type: apartment|site|residence, address { line1, district, city,
 *       postalCode? }, fiscalYearStartMonth?, tenantId?, blocks: string[1..100],
 *       manager?: { fullName, email } }
 *     -> 201 { site, blocks, setupGrant, manager: invited|failed|skipped, replayed }
 *     Ayni requestId tekrar: 200 + replayed: true (ikinci site acilmaz).
 */
const PLATFORM_ROLES: readonly Role[] = ['platform_admin'];

export function platformSiteSetupRoutes({ authenticate, service }: { authenticate: Authenticator; service: SiteSetupService }) {
  const r = new Hono<Env>();
  r.onError(handleError);
  r.use('*', authenticateWith(authenticate));
  r.use('*', requireRole(PLATFORM_ROLES));
  r.use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  r.post('/', async (c) => {
    const result = await service.create(c.get('claims').userId, await readJson(c));
    return c.json({ ...result, site: publicView(result.site), blocks: result.blocks.map((b) => publicView(b)) }, result.replayed ? 200 : 201);
  });

  return r;
}
