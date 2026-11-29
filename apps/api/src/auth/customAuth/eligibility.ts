import type { Role } from '../claims.js';
import { isMfaRole } from '../mfa.js';
import { type GrantItem, toGrants } from '../preTokenGeneration.js';
import type { ResolvedFeatures } from '../../modules/features/catalog.js';

/**
 * Adim 5a - telefon + WhatsApp kodu ile giris uygunlugu (29.11.2026 kararlari).
 *
 *  1. Kullanici bulunmali ve Cognito'da telefonu dogrulanmis olmali (`phone_number_verified`).
 *     Telefon yalnizca yonetici daveti / toplu aktarim / OTP ile numara degisikligiyle atanir;
 *     bildirim tercihindeki `whatsappPhone` giris kimligi DEGILDIR.
 *  2. Zorunlu TOTP kapsamindaki hicbir rolu olmamali (platform yoneticisi, yonetim firmasi,
 *     apartman yoneticisi, denetci): bu kullanicilar her zaman e-posta + sifre + TOTP ile girer.
 *     Rol bir sitede bile varsa telefonla giris reddedilir (ikinci faktor atlanamaz).
 *  3. Aktif (bugun gecerli) sakin uyeligi veya `building_staff` / `security_guard` rolu olmali.
 *  4. Bu uyeliklerin sitelerinden EN AZ BIRINDE `auth.phoneOtp` acik olmali.
 *
 * Herhangi bir kosul saglanmazsa kod GONDERILMEZ; istemciye tek tip "telefonla giris yapilamiyor,
 * e-posta ile giris yapin" mesaji gosterilir (neden istemciye bildirilmez; yalnizca loglanir).
 */

export const PHONE_LOGIN_ROLES = ['resident', 'building_staff', 'security_guard'] as const satisfies readonly Role[];

export type IneligibleReason = 'not_found' | 'phone_unverified' | 'mfa_role' | 'no_membership' | 'feature_off';

export type Eligibility = { eligible: true; apartmentIds: string[] } | { eligible: false; reason: IneligibleReason };

export type EligibilityDeps = {
  loadGrantItems: (userId: string) => Promise<GrantItem[]>;
  /** Cognito `platform_admin` grubu (grup yalnizca platform rolunu tasir). */
  isPlatformAdmin: (userName: string) => Promise<boolean>;
  features: { resolve(apartmentId: string): Promise<ResolvedFeatures> };
  now: () => Date;
};

const istanbulDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(d);

export async function checkPhoneLoginEligibility(
  user: { userName: string; attributes: Record<string, string | undefined> } | undefined,
  deps: EligibilityDeps,
): Promise<Eligibility> {
  const sub = user?.attributes.sub;
  if (!user || !sub) return { eligible: false, reason: 'not_found' };
  if (user.attributes.phone_number_verified !== 'true' || !user.attributes.phone_number) return { eligible: false, reason: 'phone_unverified' };

  const grants = toGrants(await deps.loadGrantItems(sub), istanbulDay(deps.now()));
  if (grants.some((g) => isMfaRole(g.role))) return { eligible: false, reason: 'mfa_role' };
  if (await deps.isPlatformAdmin(user.userName)) return { eligible: false, reason: 'mfa_role' };

  const apartmentIds = [...new Set(grants.filter((g) => (PHONE_LOGIN_ROLES as readonly string[]).includes(g.role)).map((g) => g.apartmentId))];
  if (apartmentIds.length === 0) return { eligible: false, reason: 'no_membership' };

  const enabled: string[] = [];
  for (const apartmentId of apartmentIds) {
    if ((await deps.features.resolve(apartmentId))['auth.phoneOtp']) enabled.push(apartmentId);
  }
  if (enabled.length === 0) return { eligible: false, reason: 'feature_off' };
  return { eligible: true, apartmentIds: enabled };
}
