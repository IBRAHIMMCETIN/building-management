import { type Context, Hono } from 'hono';
import type { Authenticator, Role } from '../../auth/claims.js';
import { type Env, authenticateWith, handleError, readJson, requireRole } from '../../http/helpers.js';
import { type ResidentsContext, ResidentsError, type ResidentsService } from './service.js';

const READ_ROLES: readonly Role[] = ['apartment_manager', 'management_company', 'observer'];
const WRITE_ROLES: readonly Role[] = ['apartment_manager', 'management_company'];

export type ResidentsRoutesDeps = { authenticate: Authenticator; service: ResidentsService };

/**
 * `/api/residents` - apartmanin kisileri (ad/e-posta) ve sakin daveti.
 * Apartman YALNIZCA JWT `apartmentId` claim'inden gelir.
 *
 *   GET  /         -> { items: [{ userId, fullName, email?, phone? }] }  (observer: e-posta / telefon maskeli)
 *   POST /invite   { unitId, email?, phone?, fullName, relation, startDate?, residesInUnit?, ownershipShare?, endDate? }
 *                  (Adim 5b: email veya phone, en az biri; telefonla davette mesaj gonderilmez)
 *                  -> 201 { person, membership, invitation: 'sent' | 'pending' | 'phone' | 'existing_user' }
 *                  409 phone_in_use: numara baska bir kullaniciya kayitli
 *                  409 phone_mismatch: e-postayla bulunan kisinin farkli bir giris numarasi var
 *   PATCH /:userId/phone { phone, reason } -> { person }   (Adim 5b: yonetici numara duzeltmesi;
 *                  gerekce 5-300 karakter, denetim: person.phone_change; kisinin oturumlari dusurulur)
 *   DELETE /:userId/phone { reason } -> { person }   (numarayi Cognito'dan da kaldirir; e-postasiz kisi 409 phone_required)
 */
export function residentRoutes({ authenticate, service }: ResidentsRoutesDeps) {
  const r = new Hono<Env>();
  r.onError((err, c) =>
    err instanceof ResidentsError
      ? c.json({ error: err.code, message: err.message }, err.httpStatus)
      : handleError(err, c),
  );
  r.use('*', authenticateWith(authenticate));
  r.use('*', async (c, next) => {
    if (!c.get('claims').apartmentId) {
      return c.json({ error: 'forbidden', message: 'Aktif apartman baglami gerekli' }, 403);
    }
    await next();
  });

  const ctx = (c: Context<Env>): ResidentsContext => {
    const claims = c.get('claims');
    return { apartmentId: claims.apartmentId as string, userId: claims.userId, role: claims.role };
  };

  r.get('/', requireRole(READ_ROLES), async (c) => c.json({ items: await service.list(ctx(c)) }));

  r.post('/invite', requireRole(WRITE_ROLES), async (c) =>
    c.json(await service.invite(ctx(c), await readJson(c)), 201),
  );

  r.patch('/:userId/phone', requireRole(WRITE_ROLES), async (c) => {
    c.header('cache-control', 'no-store');
    return c.json({ person: await service.correctPhone(ctx(c), c.req.param('userId'), await readJson(c)) });
  });

  r.delete('/:userId/phone', requireRole(WRITE_ROLES), async (c) => {
    c.header('cache-control', 'no-store');
    return c.json({ person: await service.removePhone(ctx(c), c.req.param('userId'), await readJson(c)) });
  });

  return r;
}
