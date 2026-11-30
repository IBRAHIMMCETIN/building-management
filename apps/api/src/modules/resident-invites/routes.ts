import { type Context, Hono } from 'hono';
import type { Authenticator, Role } from '../../auth/claims.js';
import { type Env, authenticateWith, handleError, readJson, requireRole } from '../../http/helpers.js';
import type { ResidentInviteService } from './service.js';

/**
 * Adim 6-5 - sakin davetleri (aktif apartman baglami; yonetici / yonetim firmasi).
 *
 *   GET  /api/resident-invites        -> { items[], summary, attestation { version, text } }
 *   POST /api/resident-invites/send   { attestation: true, userIds? } -> { processed, sent, deferred,
 *                                       failed, skipped, notEligible, remaining }  (istek basina en fazla 50)
 * Sitede `auth.phoneOtp` kapaliysa gonderim 403 feature_disabled; WhatsApp kapaliysa 503.
 */
const INVITE_ROLES: readonly Role[] = ['apartment_manager', 'management_company'];

export function residentInviteRoutes({ authenticate, service }: { authenticate: Authenticator; service: ResidentInviteService }) {
  const r = new Hono<Env>();
  r.onError(handleError);
  r.use('*', authenticateWith(authenticate));
  r.use('*', requireRole(INVITE_ROLES));
  r.use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });
  const ctx = (c: Context<Env>) => ({ apartmentId: c.get('claims').apartmentId as string, userId: c.get('claims').userId });
  r.get('/', async (c) => c.json(await service.list(ctx(c).apartmentId)));
  r.post('/send', async (c) => c.json(await service.send(ctx(c), await readJson(c))));
  return r;
}
