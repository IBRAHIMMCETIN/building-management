import { type Context, Hono } from 'hono';
import type { Authenticator, Role } from '../../auth/claims.js';
import { type Env, authenticateWith, handleError, readJson, requireRole } from '../../http/helpers.js';
import type { PrivacyService } from './service.js';

/**
 * Adim 8 - `/api/privacy` (aktif apartman baglami). Kimlik ve apartman JWT'den; govdede kullanici yok.
 *
 *   GET  /legal-stats                    yonetici: okundu / kabul oranlari
 *   GET  /notice                         yonetici: panoya asilacak aydinlatma duyurusu (imzali PDF)
 *   GET  /me                             herkes: okudugum surumler, basvurularim, bugunku indirme hakki
 *   POST /me/export                      herkes: { pdf, json } imzali linkler (gunde 3)
 *   POST /me/requests                    herkes: { type, description } -> basvuru (30 gun sure)
 *   GET  /requests                       yonetici: sitenin basvurulari
 *   POST /requests/:requestId/respond    yonetici: { status, response?, expectedVersion }
 *   GET  /people                         yonetici: ayrilmis kisiler ve saklama takvimi (+ 30 gunde silinecek sayisi)
 *   GET  /people/:userId/anonymize       yonetici: onizleme + onay jetonu
 *   POST /people/:userId/anonymize       yonetici: { confirmToken, confirmText, reason } (geri alinamaz)
 * Destek oturumu (platform, salt okunur) yazma uclarini kullanamaz (merkezi kural).
 */
const MANAGER_ROLES: readonly Role[] = ['apartment_manager', 'management_company'];

export function privacyRoutes({ authenticate, service }: { authenticate: Authenticator; service: PrivacyService }) {
  const r = new Hono<Env>();
  r.onError(handleError);
  r.use('*', authenticateWith(authenticate));
  r.use('*', async (c, next) => {
    if (!c.get('claims').apartmentId) return c.json({ error: 'forbidden', message: 'Aktif apartman bağlamı gerekli' }, 403);
    await next();
    c.header('Cache-Control', 'no-store');
  });
  const ctx = (c: Context<Env>) => ({ apartmentId: c.get('claims').apartmentId as string, userId: c.get('claims').userId });

  r.get('/legal-stats', requireRole(MANAGER_ROLES), async (c) => c.json(await service.legal.siteStats(ctx(c).apartmentId)));
  r.get('/notice', requireRole(MANAGER_ROLES), async (c) => c.json(await service.boardNotice(ctx(c).apartmentId)));
  r.get('/me', async (c) => c.json(await service.mine(ctx(c), c.get('claims'))));
  r.post('/me/export', async (c) => c.json(await service.exporter.run(ctx(c))));
  r.post('/me/requests', async (c) => c.json(await service.requests.create(ctx(c), await readJson(c)), 201));
  r.get('/requests', requireRole(MANAGER_ROLES), async (c) => c.json(await service.requests.listForSite(ctx(c).apartmentId)));
  r.post('/requests/:requestId/respond', requireRole(MANAGER_ROLES), async (c) =>
    c.json(await service.requests.respond(ctx(c), c.req.param('requestId'), await readJson(c))),
  );
  r.get('/people', requireRole(MANAGER_ROLES), async (c) => c.json(await service.anonymizer.listDeparted(ctx(c).apartmentId)));
  r.get('/people/:userId/anonymize', requireRole(MANAGER_ROLES), async (c) => c.json(await service.anonymizer.preview(ctx(c).apartmentId, c.req.param('userId'))));
  r.post('/people/:userId/anonymize', requireRole(MANAGER_ROLES), async (c) =>
    c.json(await service.anonymizer.manual(ctx(c), c.req.param('userId'), await readJson(c))),
  );
  return r;
}

/**
 * `/api/admin/privacy` (yalnizca platform_admin; destek oturumu degil):
 *   GET  /legal-stats             site bazinda okundu / kabul sayilari
 *   GET  /requests?filter=open|all  tum basvurular, sure durumuyla (20. gun uyari, 30. gun gecikme)
 *   POST /requests                uygulama disindan gelen basvuruyu kaydet { apartmentId, type, description, requesterName, requesterContact?, receivedAt? }
 */
export function platformPrivacyRoutes({ authenticate, service }: { authenticate: Authenticator; service: PrivacyService }) {
  const r = new Hono<Env>();
  r.onError(handleError);
  r.use('*', authenticateWith(authenticate));
  r.use('*', requireRole(['platform_admin']));
  r.use('*', async (c, next) => {
    if (c.get('claims').supportSessionId) return c.json({ error: 'forbidden', message: 'Destek oturumunda kullanılamaz' }, 403);
    await next();
    c.header('Cache-Control', 'no-store');
  });
  r.get('/legal-stats', async (c) => c.json(await service.legal.platformStats()));
  r.get('/requests', async (c) => c.json(await service.requests.listAll(c.req.query('filter') === 'all' ? 'all' : 'open')));
  r.post('/requests', async (c) => c.json(await service.requests.createManual(c.get('claims').userId, await readJson(c)), 201));
  return r;
}
