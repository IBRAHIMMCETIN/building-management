import { z } from 'zod';
import type { FeatureKey } from '../features/catalog';

/**
 * GET|PUT /api/me/notification-preferences (kayit yoksa varsayilan: e-posta ve mobil bildirim acik). Rol claim'i gerektirmez.
 * Kategori bazli e-posta (API ile ayni kimlikler: apps/api/src/modules/notifications/categories.ts):
 * yalnizca acikca secilen kategori doner, verilmeyen ACIK sayilir; ana anahtar kapaliysa hicbiri gitmez.
 * PUT yalnizca DEGISEN alani gonderir (ana anahtar dahil istege bagli): sunucu okumadan yalnizca o
 * alani yazar, iki cihaz / eski sekme birbirinin secimini ezmez.
 * Semalar ve etiketler web + mobil ortak; uclar: apps/web/src/lib/api/notificationPreferences.ts.
 */
export const NOTIFICATION_CATEGORIES = ['finance', 'announcements', 'tickets', 'gate', 'reservations', 'polls', 'assemblies', 'tenders'] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

/**
 * Yalnizca yonetim rollerine (yonetici, yonetim firmasi) giden kategoriler: abonelik / lisans
 * bildirimleri. Sakin ve saha ekranlari (mobil dahil) `NOTIFICATION_CATEGORIES` listesini gosterir.
 */
export const MANAGEMENT_NOTIFICATION_CATEGORIES = ['billing'] as const;
export type ManagementNotificationCategory = (typeof MANAGEMENT_NOTIFICATION_CATEGORIES)[number];
export type AnyNotificationCategory = NotificationCategory | ManagementNotificationCategory;

const optionalFlag = z.boolean().optional();

const channelSchema = z.object({
  enabled: z.boolean(),
  finance: optionalFlag,
  announcements: optionalFlag,
  tickets: optionalFlag,
  gate: optionalFlag,
  reservations: optionalFlag,
  polls: optionalFlag,
  assemblies: optionalFlag,
  tenders: optionalFlag,
  billing: optionalFlag,
});

/** Kanallar: e-posta ve mobil bildirim (Expo push). Birbirinden bagimsiz; ayni kategoriler. */
export type NotificationChannel = 'email' | 'push';
/** Adim 4: WhatsApp dahil tum kanallar (WhatsApp ana anahtari acik riza; ayri ekrandan). */
export type AnyNotificationChannel = NotificationChannel | 'whatsapp';

/** Adim 4: WhatsApp kanali (acik riza; numara maskeli). Kayit yoksa alan yok = KAPALI. */
const whatsappChannelSchema = channelSchema.extend({
  phone: z.string().optional(),
  consentVersion: z.string().optional(),
  consentAt: z.string().optional(),
});

/** WhatsApp sablonu olan kategoriler (tercih ekraninda yalnizca bunlar gosterilir). */
export const WHATSAPP_CATEGORIES = ['finance', 'announcements'] as const satisfies readonly NotificationCategory[];

export const notificationPreferencesSchema = z.object({
  email: channelSchema,
  /** Mobil bildirim tercihi (push altyapisindan once yazilmis API yanitinda yok: varsayilan acik). */
  push: channelSchema.optional(),
  whatsapp: whatsappChannelSchema.optional(),
  updatedAt: z.string().optional(),
});
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;
export type ChannelPreferencesInput = { enabled?: boolean } & Partial<Record<AnyNotificationCategory, boolean>>;
/**
 * PUT govdesi: yalnizca degisen alan (en az bir alan; `email`, `push` ve/veya `whatsapp`). WhatsApp
 * kategorileri yalnizca sakin kategorileri: `billing` (yonetim) WhatsApp'tan hic gitmez.
 */
export type NotificationPreferencesInput = { email?: ChannelPreferencesInput; push?: ChannelPreferencesInput; whatsapp?: Partial<Record<NotificationCategory, boolean>> };

/** Kanalin ana anahtari: kayitli tercih yoksa acik (WhatsApp: acik riza yoksa KAPALI). */
export const channelEnabled = (p: NotificationPreferences, channel: AnyNotificationChannel = 'email') =>
  channel === 'whatsapp' ? p.whatsapp?.enabled === true : p[channel]?.enabled !== false;

/** Kategori bildirimleri (varsayilan e-posta): kayitli tercih yoksa acik. */
export const categoryEnabled = (p: NotificationPreferences, category: AnyNotificationCategory, channel: AnyNotificationChannel = 'email') =>
  p[channel]?.[category] !== false;

/** Ariza e-postalari: kayitli tercih yoksa acik. */
export const ticketEmailsEnabled = (p: NotificationPreferences) => categoryEnabled(p, 'tickets');

/** Hesabim ekranindaki kategori satirlari (Turkce etiket + aciklama). */
export const NOTIFICATION_CATEGORY_META: Record<AnyNotificationCategory, { label: string; description: string }> = {
  finance: { label: 'Aidat ve tahsilat', description: 'Tahakkuk, toplu aidat özeti, tahsilat makbuzu, gecikme tazminatı ve ödeme hatırlatmaları.' },
  announcements: { label: 'Duyurular', description: 'Yönetimin yayınladığı duyurular.' },
  tickets: { label: 'Arıza ve talepler', description: 'Arıza / talep açılması, atanması, çözülmesi ve yorum bildirimleri ile günlük operasyon özeti.' },
  gate: { label: 'Ziyaretçi ve kurye', description: 'Kapıdaki kurye için onay isteği ve misafir geçişinizle yapılan girişler. Ziyaretçi ekranı açıkken kurye istekleri ayrıca kendiliğinden yenilenir.' },
  reservations: { label: 'Rezervasyon', description: 'Ortak alan rezervasyonunuzun onaylanması, reddedilmesi ve yönetim tarafından iptali (ücret iadesi dahil).' },
  polls: { label: 'Anket ve oylama', description: 'Yönetimin başlattığı yeni anket ve oylamalar.' },
  assemblies: {
    label: 'Genel kurul',
    description: 'Kat malikleri kurulu toplantı çağrıları (kat maliklerine). Bilgilendirme amaçlıdır; yasal çağrı yönetiminizce ayrıca yapılır.',
  },
  tenders: { label: 'İhale ve teklifler', description: 'Yönetimin teklifleri sakinlerle paylaşması, ihalenin karara bağlanması veya iptali ve ihaleye yazdığınız soruların yanıtlanması.' },
  billing: { label: 'Abonelik ve faturalar', description: 'Deneme süresinin bitmesi, abonelik faturası, geciken ödeme, askıya alma ve yeniden açılma. Yalnızca yönetime gönderilir.' },
};

/**
 * Adim 4b: opsiyonel modullere ait konular. Hesabım -> Bildirimler ekraninda yalnizca ilgili modul
 * aktif sitede aciksa listelenir (kayitli tercih silinmez; modul yeniden acilinca aynen gorunur).
 */
export const NOTIFICATION_CATEGORY_FEATURES: Partial<Record<AnyNotificationCategory, FeatureKey>> = {
  gate: 'modules.gate',
  reservations: 'modules.reservations',
  polls: 'modules.pollsAssemblies',
  assemblies: 'modules.pollsAssemblies',
  tenders: 'modules.tenders',
};

/** Aktif sitede acik modullere ait konular (sira korunur). */
export function visibleNotificationCategories<C extends AnyNotificationCategory>(categories: readonly C[], isEnabled: (key: FeatureKey) => boolean): C[] {
  return categories.filter((c) => {
    const feature = NOTIFICATION_CATEGORY_FEATURES[c];
    return !feature || isEnabled(feature);
  });
}
