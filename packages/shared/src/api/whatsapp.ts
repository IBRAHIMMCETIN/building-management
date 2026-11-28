import { z } from 'zod';

/**
 * Adim 4 - Sakinin WhatsApp bildirim izni (KVKK acik riza).
 *
 *   GET /api/me/whatsapp -> { enabled, phone? (maskeli), consentVersion?, consentAt?, currentConsentVersion, consentCurrent }
 *   PUT /api/me/whatsapp   { enabled: true, phone?, consentVersion } | { enabled: false }
 * Aktif sitede `channels.whatsapp` kapaliysa 403 feature_disabled. Varsayilan KAPALI; yalnizca sakin
 * kendi numarasini girip asagidaki metni onaylayarak acar, istedigi an kapatir.
 *
 * Riza metni TASLAKTIR (Adim 8 KVKK / avukat): metin degisince surum degisir ve sakinden yeniden onay
 * istenir. Surum API ile ayni olmali: apps/api/src/modules/notifications/preferences.ts.
 */
export const WHATSAPP_CONSENT_VERSION = '2026-11-taslak-1';

export const WHATSAPP_CONSENT_TEXT = [
  'Site yönetimi bildirimlerinin (aidat hatırlatma, yeni aidat, ödeme alındı, gecikme ve yönetim duyuruları) girdiğim cep telefonu numarasına WhatsApp üzerinden gönderilmesini kabul ediyorum.',
  'Mesajlar yalnızca bilgilendirme amaçlıdır; reklam veya kampanya gönderilmez.',
  'Numaram yalnızca bu bildirimler için kullanılır, diğer sakinlerle paylaşılmaz. Mesajların iletimi için numaram ve mesaj içeriği Meta Platforms (WhatsApp) ile paylaşılır.',
  'Bu izni istediğim zaman bu ekrandan geri alabilirim; e-posta ve uygulama bildirimleri sürer.',
] as const;

export const whatsappConsentSchema = z.object({
  enabled: z.boolean(),
  phone: z.string().optional(),
  consentVersion: z.string().optional(),
  consentAt: z.string().optional(),
  currentConsentVersion: z.string(),
  consentCurrent: z.boolean(),
});
export type WhatsAppConsent = z.infer<typeof whatsappConsentSchema>;

export type WhatsAppConsentInput = { enabled: true; phone?: string; consentVersion: string } | { enabled: false };

/** Istemci tarafi on kontrol (API ayni kurali uygular): TR cep telefonu -> E.164; gecersizse undefined. */
export function normalizeTrMobile(value: string): string | undefined {
  const compact = value.trim().replace(/[\s().-]/g, '');
  const m = /^(?:\+90|0090|90|0)?(5\d{9})$/.exec(compact);
  return m ? `+90${m[1]}` : undefined;
}
