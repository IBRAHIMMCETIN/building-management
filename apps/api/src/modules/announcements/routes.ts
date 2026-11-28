import { type Context, Hono } from 'hono';
import type { Authenticator, Role } from '../../auth/claims.js';
import { type Env, authenticateWith, handleError, publicView, readJson, requireRole } from '../../http/helpers.js';
import { type SiteFeatureReader, featureAllowed, featureDisabledBody, requireFeature } from '../features/guard.js';
import { type WhatsAppDelivery, type WhatsAppDeliverySummary, summarizeDeliveries } from '../whatsapp/store.js';
import type { AnnouncementContext, AnnouncementService } from './service.js';

const READ_ROLES: readonly Role[] = ['apartment_manager', 'management_company', 'observer'];
const WRITE_ROLES: readonly Role[] = ['apartment_manager', 'management_company'];

export type AnnouncementRoutesDeps = {
  authenticate: Authenticator;
  service: AnnouncementService;
  /** Adim 4: `channels.whatsapp` kontrolu (verilmezse acik sayilir: eski testler). */
  features?: SiteFeatureReader;
  /** Adim 4: duyurunun WhatsApp teslim kayitlari (verilmezse ozet ucu yok). */
  whatsappDeliveries?: (apartmentId: string, eventId: string) => Promise<WhatsAppDelivery[]>;
};

export type AnnouncementWhatsAppView = { announcementId: string; requested: boolean; summary: WhatsAppDeliverySummary };

/**
 * `/api/announcements` - yonetici duyuru yonetimi (sakinler `/api/portal/announcements` kullanir).
 *
 *   GET   /                  ?status=draft|published|archived|all
 *   POST  /                  { title, body, blockIds?, publishAt?, expiresAt? } -> taslak
 *   GET   /:id
 *   PATCH /:id               { version, ... } (yalnizca taslak)
 *   POST  /:id/approve       { version } -> yayinda + ANNOUNCEMENT_PUBLISHED olayi
 *   POST  /:id/archive       { version }
 *   GET   /:id/whatsapp      -> { announcementId, requested, summary: { total, sent, delivered, read, failed, skipped, skippedReasons } }
 *
 * Adim 4: govdede `whatsapp: true` (POST / PATCH) site `channels.whatsapp` kapaliysa 403
 * feature_disabled; ozet ucu da ayni ozellige baglidir. Ozet yalnizca sayilar doner (kisi / numara yok).
 */
export function announcementRoutes({ authenticate, service, features, whatsappDeliveries }: AnnouncementRoutesDeps) {
  const r = new Hono<Env>();
  r.onError(handleError);
  r.use('*', authenticateWith(authenticate));
  r.use('*', async (c, next) => {
    if (!c.get('claims').apartmentId) {
      return c.json({ error: 'forbidden', message: 'Aktif apartman baglami gerekli' }, 403);
    }
    await next();
  });

  const ctx = (c: Context<Env>): AnnouncementContext => {
    const claims = c.get('claims');
    return { apartmentId: claims.apartmentId as string, userId: claims.userId };
  };
  const id = (c: Context<Env>) => c.req.param('id') ?? '';

  /** WhatsApp istegi varsa ozellik acik olmali (kapali sitede secenek hic sunulmaz). */
  const bodyWithWhatsApp = async (c: Context<Env>): Promise<{ body: unknown } | { denied: Response }> => {
    const body = await readJson(c);
    const wants = !!body && typeof body === 'object' && (body as Record<string, unknown>).whatsapp === true;
    if (wants && !(await featureAllowed(features, c.get('claims'), 'channels.whatsapp'))) {
      return { denied: c.json(featureDisabledBody('channels.whatsapp'), 403) };
    }
    return { body };
  };

  r.get('/', requireRole(READ_ROLES), async (c) => {
    const items = await service.list(ctx(c), c.req.query('status'));
    return c.json({ items: items.map(publicView) });
  });

  r.post('/', requireRole(WRITE_ROLES), async (c) => {
    const input = await bodyWithWhatsApp(c);
    if ('denied' in input) return input.denied;
    return c.json(publicView(await service.create(ctx(c), input.body)), 201);
  });

  r.get('/:id', requireRole(READ_ROLES), async (c) => c.json(publicView(await service.get(ctx(c), id(c)))));

  r.patch('/:id', requireRole(WRITE_ROLES), async (c) => {
    const input = await bodyWithWhatsApp(c);
    if ('denied' in input) return input.denied;
    return c.json(publicView(await service.update(ctx(c), id(c), input.body)));
  });

  if (whatsappDeliveries) {
    r.get('/:id/whatsapp', requireRole(READ_ROLES), requireFeature(features, 'channels.whatsapp'), async (c) => {
      const a = await service.get(ctx(c), id(c));
      const deliveries = await whatsappDeliveries(ctx(c).apartmentId, `ANNOUNCEMENT_PUBLISHED:${a.announcementId}`);
      c.header('Cache-Control', 'no-store');
      const view: AnnouncementWhatsAppView = { announcementId: a.announcementId, requested: a.whatsapp === true, summary: summarizeDeliveries(deliveries) };
      return c.json(view);
    });
  }

  r.post('/:id/approve', requireRole(WRITE_ROLES), async (c) =>
    c.json(publicView(await service.approve(ctx(c), id(c), await readJson(c)))),
  );

  r.post('/:id/archive', requireRole(WRITE_ROLES), async (c) =>
    c.json(publicView(await service.archive(ctx(c), id(c), await readJson(c)))),
  );

  return r;
}
