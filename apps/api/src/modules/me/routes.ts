import { Hono, type MiddlewareHandler } from 'hono';
import type { AuthIdentity, IdentityResolver } from '../../auth/claims.js';
import { handleError } from '../../http/helpers.js';
import { setRequestActor } from '../audit/context.js';
import { accessTokenFrom } from '../mfa/routes.js';
import type { MfaService } from '../mfa/service.js';
import { DeviceRateLimitError, type DeviceService } from '../notifications/devices.js';
import { type PreferencesService, whatsappView } from '../notifications/preferences.js';
import type { MeService } from './service.js';
import { PhoneChangeError, type PhoneChangeService } from './phoneChange.js';
import { PhoneInUseError } from '../identity/phoneIdentity.js';
import { type SiteFeatureReader, featureAllowed, featureDisabledBody } from '../features/guard.js';
import type { FeatureKey } from '../features/catalog.js';
import type { LegalService } from '../privacy/acks.js';

type MeEnv = { Variables: { identity: AuthIdentity } };

export type MeRoutesDeps = {
  identify: IdentityResolver;
  service: MeService;
  /** Bildirim tercihleri; verilmezse uclar 404 (yalnizca testler / eski cagiranlar). */
  preferences?: PreferencesService;
  /** Mobil push cihaz kaydi; verilmezse `/devices` uclari yok (yalnizca eski testler). */
  devices?: DeviceService;
  /** TOTP kurulumu; verilmezse `/mfa` uclari yok (yalnizca eski testler). */
  mfa?: MfaService;
  /**
   * Adim 1: aktif baglami `resident` olan kullanicida `resident.notificationPrefs` / `resident.mfa`
   * kapaliysa ilgili uclar 403 feature_disabled. Yonetim rolleri (zorunlu MFA dahil) etkilenmez.
   */
  features?: SiteFeatureReader;
  /** Adim 5b: kullanicinin kendi giris numarasi degisikligi (WhatsApp koduyla); verilmezse uclar yok. */
  phone?: PhoneChangeService;
  /** Adim 8-2: ilk oturum / esasli metin degisikligi onaylari; verilmezse uclar yok. */
  legal?: LegalService;
};

/**
 * `/api/me` - oturum sahibinin kendi bilgileri. Diger modullerden farkli olarak ROL
 * GEREKTIRMEZ: birden fazla apartmani olup henuz secim yapmamis kullanicinin token'inda
 * rol claim'i yoktur, ama secim ekrani icin baglamlarini listeleyebilmelidir.
 * Buradan hicbir apartman verisi donmez; yalnizca kullanicinin kendi yetkileri.
 *
 *   GET /contexts  -> { userId, isPlatformAdmin, active, contexts[] }
 *   GET  /legal              -> { audience, siteName?, pending[{ key, version, acknowledgement }], acknowledgements[] }
 *   POST /legal/acknowledge    { documents: [{ key, version }], channel?: web|mobile } (Adim 8-2; 409 legal_version_outdated)
 *   GET /notification-preferences -> { email: { enabled, <kategori>? }, push: { enabled, <kategori>? } }
 *                                   (kayit yoksa varsayilan: hepsi acik)
 *   PUT /notification-preferences   { email?: { enabled?, <kategori>? }, push?: { enabled?, <kategori>? } }
 *                                   (verilmeyen alanda onceki secim korunur)
 *   GET    /devices              -> { devices: [{ deviceId, platform, appVersion?, locale?, status, createdAt, lastSeenAt }] }
 *   POST   /devices                { token: "ExponentPushToken[...]", platform: ios|android, appVersion?, locale? }
 *                                -> 201 (yeni / yeniden etkin / baska kullanicidan tasindi) | 200 (tazeleme) { device }
 *                                   (yeni kayit gunde en fazla 20: 429 + Retry-After; tazeleme sayilmaz)
 *   DELETE /devices/:deviceId    -> { device } (pasife alir; oturum kapatmada; baska kullanicinin cihazi 404)
 *   GET /whatsapp               -> { enabled, phone? (maskeli), consentVersion?, consentAt?, currentConsentVersion, consentCurrent }
 *   PUT /whatsapp                 { enabled: true, phone?, consentVersion } (acik riza) | { enabled: false } (geri alma)
 *                                 Adim 4: aktif sitede `channels.whatsapp` kapaliysa 403 feature_disabled (tum roller).
 *                                 Bildirim tercih ekrani kapali sade sitelerde de calisir (riza burada alinir).
 * Tercih ve cihazlar kullanicinin kendisine aittir: kimlik JWT'den gelir, govdede kullanici kimligi yoktur.
 *
 * Zorunlu MFA (G2) kurulumu da buradadir; `MFA_REQUIRED` durumundaki kullanici yalnizca bu
 * uclari kullanabilir (merkezi MFA ara katmani `/api/me`'ye uygulanmaz):
 *   GET  /mfa                -> { mode, graceDays, roleRequiresMfa, enabled, status, graceUntil? }
 *   POST /mfa/totp/setup     -> { secretCode, otpauthUri, issuer, account }   (AssociateSoftwareToken)
 *   POST /mfa/totp/verify      { code, deviceName? } -> { enabled: true }
 *                               (VerifySoftwareToken + SetUserMFAPreference; denetim: mfa.totp.enable)
 * Adim 5b - kullanicinin kendi giris numarasi (aktif sitede `auth.phoneOtp` acik olmali; degilse 403):
 *   GET  /phone          -> { phone? (maskeli), pending? }
 *   POST /phone/start      { phone } -> { phone (maskeli), codeLength, expiresInSeconds, attemptsLeft }
 *                          (yeni numaraya WhatsApp giris kodu; 409 phone_in_use / phone_unchanged, 429 rate_limited)
 *   POST /phone/verify     { code } -> { phone (maskeli) }  (400 otp_invalid + attemptsLeft, 400 otp_expired, 429 otp_locked)
 * Kurulum uclari kullanicinin Cognito access token'ini `X-Cognito-Access-Token` basliginda
 * ister (yoksa Authorization'daki token denenir). Basarili kurulumdan sonra istemci token'i
 * yenilemelidir (`mfa_enabled` claim'i).
 */
export function meRoutes({ identify, service, preferences, devices, mfa, features, phone, legal }: MeRoutesDeps) {
  const r = new Hono<MeEnv>();
  r.onError((err, c) => {
    if (err instanceof PhoneChangeError) {
      c.header('cache-control', 'no-store');
      if (err.code === 'rate_limited') c.header('retry-after', '900');
      return c.json({ error: err.code, message: err.message, ...(err.attemptsLeft !== undefined ? { attemptsLeft: err.attemptsLeft } : {}) }, err.httpStatus);
    }
    if (err instanceof PhoneInUseError) return c.json({ error: err.code, message: err.message }, 409);
    return handleError(err, c);
  });
  r.use('*', async (c, next) => {
    const identity = await identify(c);
    if (!identity) return c.json({ error: 'unauthorized' }, 401);
    c.set('identity', identity);
    setRequestActor({ userId: identity.userId, role: identity.claims?.role ?? 'user' });
    await next();
  });

  // Yalnizca sakin baglaminda uygulanir; secim yapilmamis / yonetim baglaminda kontrol yok.
  const residentFeature = (key: FeatureKey): MiddlewareHandler<MeEnv> => async (c, next) => {
    const claims = c.get('identity').claims;
    if (claims?.role === 'resident' && !(await featureAllowed(features, claims, key))) {
      c.header('cache-control', 'no-store');
      return c.json(featureDisabledBody(key), 403);
    }
    await next();
  };

  // Adim 4: WhatsApp aktif sitenin ozelligine baglidir (rol fark etmez; baglam yoksa 403).
  const whatsappFeature: MiddlewareHandler<MeEnv> = async (c, next) => {
    const claims = c.get('identity').claims;
    if (!claims?.apartmentId || !(await featureAllowed(features, claims, 'channels.whatsapp'))) {
      c.header('cache-control', 'no-store');
      return c.json(featureDisabledBody('channels.whatsapp'), 403);
    }
    await next();
  };

  r.get('/contexts', async (c) => {
    c.header('cache-control', 'no-store');
    return c.json(await service.contexts(c.get('identity')));
  });

  // Adim 8-2: aktif baglamda (site + rol) bekleyen aydinlatma okundusu / kosul kabulu. Platform yoneticisi,
  // destek oturumu ve kurulum yetkisinde bos doner. Onay site bazindadir (veri sorumlusu site yonetimi).
  if (legal) {
    r.get('/legal', async (c) => {
      c.header('cache-control', 'no-store');
      return c.json(await legal.status(c.get('identity')));
    });
    r.post('/legal/acknowledge', async (c) => {
      const body = await c.req.json().catch(() => undefined);
      c.header('cache-control', 'no-store');
      return c.json(await legal.acknowledge(c.get('identity'), body));
    });
  }

  if (preferences) {
    r.use('/notification-preferences', residentFeature('resident.notificationPrefs'));
    r.get('/notification-preferences', async (c) => {
      c.header('cache-control', 'no-store');
      return c.json(await preferences.get(c.get('identity').userId));
    });
    r.put('/notification-preferences', async (c) => {
      const body = await c.req.json().catch(() => undefined);
      // WhatsApp alani yalnizca `channels.whatsapp` acik sitede kabul edilir.
      const claims = c.get('identity').claims;
      if (body && typeof body === 'object' && 'whatsapp' in body && (!claims?.apartmentId || !(await featureAllowed(features, claims, 'channels.whatsapp')))) {
        return c.json(featureDisabledBody('channels.whatsapp'), 403);
      }
      return c.json(await preferences.update(c.get('identity').userId, body));
    });

    r.use('/whatsapp', whatsappFeature);
    r.get('/whatsapp', async (c) => {
      c.header('cache-control', 'no-store');
      return c.json(whatsappView(await preferences.get(c.get('identity').userId)));
    });
    r.put('/whatsapp', async (c) => {
      const body = await c.req.json().catch(() => undefined);
      c.header('cache-control', 'no-store');
      return c.json(whatsappView(await preferences.update(c.get('identity').userId, { whatsapp: body })));
    });
  }

  if (devices) {
    r.get('/devices', async (c) => {
      c.header('cache-control', 'no-store');
      return c.json(await devices.list(c.get('identity').userId));
    });
    r.post('/devices', async (c) => {
      const body = await c.req.json().catch(() => undefined);
      c.header('cache-control', 'no-store');
      try {
        const { device, created } = await devices.register(c.get('identity').userId, body);
        return c.json({ device }, created ? 201 : 200);
      } catch (err) {
        if (!(err instanceof DeviceRateLimitError)) throw err;
        c.header('retry-after', String(err.retryAfterSeconds));
        return c.json({ error: 'rate_limited', message: err.message }, 429);
      }
    });
    r.delete('/devices/:deviceId', async (c) => c.json(await devices.remove(c.get('identity').userId, c.req.param('deviceId'))));
  }

  if (phone) {
    // Giris numarasi yalnizca telefonla girisin acik oldugu sitede anlamlidir (baglam yoksa 403).
    const phoneFeature: MiddlewareHandler<MeEnv> = async (c, next) => {
      const claims = c.get('identity').claims;
      if (!claims?.apartmentId || !(await featureAllowed(features, claims, 'auth.phoneOtp'))) {
        c.header('cache-control', 'no-store');
        return c.json(featureDisabledBody('auth.phoneOtp'), 403);
      }
      await next();
    };
    r.use('/phone', phoneFeature);
    r.use('/phone/*', phoneFeature);
    r.get('/phone', async (c) => {
      c.header('cache-control', 'no-store');
      return c.json(await phone.status(c.get('identity')));
    });
    r.post('/phone/start', async (c) => {
      const body = await c.req.json().catch(() => undefined);
      c.header('cache-control', 'no-store');
      return c.json(await phone.start(c.get('identity'), body));
    });
    r.post('/phone/verify', async (c) => {
      const body = await c.req.json().catch(() => undefined);
      c.header('cache-control', 'no-store');
      return c.json(await phone.verify(c.get('identity'), body));
    });
  }

  if (mfa) {
    // Durum okuma (GET /mfa) acik kalir; sakinde kurulum uclari ozellige baglidir.
    r.use('/mfa/totp/*', residentFeature('resident.mfa'));
    r.get('/mfa', async (c) => {
      c.header('cache-control', 'no-store');
      return c.json(await mfa.status(c.get('identity')));
    });
    r.post('/mfa/totp/setup', async (c) => {
      c.header('cache-control', 'no-store');
      return c.json(await mfa.beginSetup(c.get('identity'), accessTokenFrom(c)));
    });
    r.post('/mfa/totp/verify', async (c) => {
      const body = await c.req.json().catch(() => undefined);
      return c.json(await mfa.completeSetup(c.get('identity'), accessTokenFrom(c), body));
    });
  }

  return r;
}
