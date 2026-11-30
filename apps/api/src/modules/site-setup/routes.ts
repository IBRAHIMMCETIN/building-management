import { type Context, Hono } from 'hono';
import type { Authenticator, Role } from '../../auth/claims.js';
import { type Env, authenticateWith, handleError, publicView, readJson, requireRole } from '../../http/helpers.js';
import type { SetupProgressService } from './progress.js';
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

export function platformSiteSetupRoutes({
  authenticate,
  service,
  progress,
  listSetupSiteIds,
}: {
  authenticate: Authenticator;
  service: SiteSetupService;
  /** Adim 6-4: kurulumdaki sitelerin sayisal ilerlemesi. */
  progress?: Pick<SetupProgressService, 'platformSummary'>;
  listSetupSiteIds?: () => Promise<string[]>;
}) {
  const r = new Hono<Env>();
  r.onError(handleError);
  r.use('*', authenticateWith(authenticate));
  r.use('*', requireRole(PLATFORM_ROLES));
  r.use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  /**
   * Adim 6-4: GET /api/admin/site-setup/progress -> { items: [{ siteId, stepsDone, stepsTotal,
   * canComplete, units, people, unitsWithoutOwner, managers, invited }] } (yalnizca sayilar).
   */
  r.get('/progress', async (c) => {
    if (!progress || !listSetupSiteIds) return c.json({ items: [] });
    const ids = await listSetupSiteIds();
    const items = (await Promise.all(ids.map((id) => progress.platformSummary(id)))).filter((s) => s !== undefined);
    return c.json({ items });
  });

  r.post('/', async (c) => {
    const result = await service.create(c.get('claims').userId, await readJson(c));
    return c.json({ ...result, site: publicView(result.site), blocks: result.blocks.map((b) => publicView(b)) }, result.replayed ? 200 : 201);
  });

  return r;
}

/**
 * Adim 6-2 / 6-3 - yonetici panelindeki kurulum kontrol listesi (aktif apartman baglami; JWT).
 *
 *   GET  /api/site-setup                        -> { mode: live } | { mode: setup, steps[], canComplete, blockers[] }
 *   POST /api/site-setup/steps/:step/confirm    { note? } -> bos birakilabilen adimi gerekceyle onaylar
 *   POST /api/site-setup/steps/:step/reopen     -> onayi geri alir
 *   POST /api/site-setup/complete               -> site canliya gecer, platform kurulum yetkisi biter
 */
const SETUP_ROLES: readonly Role[] = ['apartment_manager', 'management_company'];

export function siteSetupProgressRoutes({ authenticate, service }: { authenticate: Authenticator; service: SetupProgressService }) {
  const r = new Hono<Env>();
  r.onError(handleError);
  r.use('*', authenticateWith(authenticate));
  r.use('*', requireRole(SETUP_ROLES));
  r.use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });
  const apt = (c: Context<Env>) => c.get('claims').apartmentId as string;
  const actor = (c: Context<Env>) => c.get('claims').userId;

  r.get('/', async (c) => c.json(await service.progress(apt(c))));
  r.post('/steps/:step/confirm', async (c) => c.json(await service.confirm(actor(c), apt(c), c.req.param('step'), await readJson(c).catch(() => undefined))));
  r.post('/steps/:step/reopen', async (c) => c.json(await service.reopen(actor(c), apt(c), c.req.param('step'))));
  r.post('/complete', async (c) => c.json(await service.complete(actor(c), apt(c))));
  return r;
}
