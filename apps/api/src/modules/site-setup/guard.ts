import type { Context } from 'hono';
import type { Authenticator } from '../../auth/claims.js';
import { apartmentRoleRepository } from '../apartment-roles/repository.js';

/**
 * Adim 6-3: kurulum baglami (`setup_grant` claim'li token) her istekte yeniden dogrulanir. Kurulum
 * tamamlaninca (veya yetki ekipten bitirilince) platform yoneticisinin elindeki eski token, suresi
 * dolmadan da reddedilir (401 -> istemci token yeniler -> Pre Token platform_admin baglami verir).
 * Yalnizca isaretli token'larda tek GetItem; diger kullanicilara etkisi yok.
 */
export type SetupGrantCheck = (apartmentId: string, userId: string) => Promise<boolean>;

export const dynamoSetupGrantCheck: SetupGrantCheck = async (apartmentId, userId) => {
  const r = await apartmentRoleRepository.get(apartmentId, userId, 'apartment_manager');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
  return Boolean(r?.setupGrant && r.status === 'active' && r.startDate <= today && (!r.endDate || r.endDate >= today));
};

export function withSetupGrantCheck(authenticate: Authenticator, check: SetupGrantCheck = dynamoSetupGrantCheck): Authenticator {
  return async (c: Context) => {
    const claims = await authenticate(c);
    if (!claims?.setupGrant) return claims;
    if (!claims.apartmentId || claims.role !== 'apartment_manager') return null;
    return (await check(claims.apartmentId, claims.userId)) ? claims : null;
  };
}
