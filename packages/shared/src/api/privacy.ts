import { z } from 'zod';

/*
 * Adim 8 - KVKK: web + mobil ortak semalar, etiketler ve saf hesaplar (API: apps/api/src/modules/privacy).
 *
 *   GET  /api/me/legal                         ilk oturum / esasli surum degisikligi: bekleyen onaylar
 *   POST /api/me/legal/acknowledge              { documents: [{ key, version }] }
 *   GET  /api/privacy/legal-stats               yonetici: sitedeki okundu / kabul oranlari
 *   GET  /api/privacy/notice                    yonetici: panoya asilacak aydinlatma duyurusu (imzali PDF linki)
 *   GET  /api/privacy/me                        kisi: kendi metinleri, okundugu surumler, basvurulari
 *   POST /api/privacy/me/export                 kisi: sade PDF ozet + JSON (imzali linkler)
 *   POST /api/privacy/me/requests               kisi: basvuru { type, description }
 *   GET  /api/privacy/requests                  yonetici: sitenin basvurulari
 *   POST /api/privacy/requests/:id/respond      yonetici: { status, response, expectedVersion }
 *   GET  /api/privacy/people/:userId/anonymize  yonetici: anonimlestirme onizlemesi (+ onay jetonu)
 *   POST /api/privacy/people/:userId/anonymize  yonetici: { confirmToken, reason, confirmText }
 *   GET  /api/admin/privacy/requests            platform: tum basvurular, 20. gun uyari / 30. gun gecikme
 *   POST /api/admin/privacy/requests            platform: uygulama disindan (e-posta / KEP) gelen basvuruyu kaydet
 *   GET  /api/admin/privacy/legal-stats         platform: site bazinda okundu / kabul sayilari
 */

export const LEGAL_DOC_KEYS = ['kvkk', 'privacy', 'terms', 'dpa'] as const;
const docKey = z.enum(LEGAL_DOC_KEYS);

export const legalStatusSchema = z.object({
  /** Kullanicinin aktif baglamdaki kitlesi; platform yoneticisi / destek oturumu / baglamsiz: null. */
  audience: z.enum(['resident', 'staff', 'manager']).nullable(),
  siteName: z.string().optional(),
  pending: z.array(z.object({ key: docKey, version: z.string(), acknowledgement: z.enum(['read', 'accept']) })),
  acknowledgements: z.array(z.object({ key: docKey, version: z.string(), kind: z.enum(['read', 'accept']), at: z.string(), apartmentId: z.string() })),
});
export type LegalStatus = z.infer<typeof legalStatusSchema>;

const ratio = z.object({ total: z.number().int(), done: z.number().int() });
export const siteLegalStatsSchema = z.object({
  siteId: z.string(),
  siteName: z.string().optional(),
  residents: ratio,
  staff: ratio,
  managers: ratio,
  /** Yonetici: kullanim kosullari + veri isleme sozlesmesi kabulu. */
  managerAcceptances: ratio,
});
export type SiteLegalStats = z.infer<typeof siteLegalStatsSchema>;
export const platformLegalStatsSchema = z.object({ items: z.array(siteLegalStatsSchema) });

export const signedFileSchema = z.object({ url: z.string(), fileName: z.string(), contentType: z.string(), expiresAt: z.string() });
export type SignedFile = z.infer<typeof signedFileSchema>;
export const privacyExportSchema = z.object({ pdf: signedFileSchema, json: signedFileSchema });

/** Veri sahibi basvurusu (KVKK m.11, m.13). */
export const PRIVACY_REQUEST_TYPES = ['info', 'correction', 'erasure', 'objection', 'other'] as const;
export type PrivacyRequestType = (typeof PRIVACY_REQUEST_TYPES)[number];
export const PRIVACY_REQUEST_TYPE_LABELS: Record<PrivacyRequestType, string> = {
  info: 'Bilgi talebi (verilerim işleniyor mu, nasıl?)',
  correction: 'Düzeltme',
  erasure: 'Silme / anonimleştirme',
  objection: 'İtiraz',
  other: 'Diğer',
};
export const PRIVACY_REQUEST_STATUSES = ['received', 'in_review', 'answered', 'rejected'] as const;
export type PrivacyRequestStatus = (typeof PRIVACY_REQUEST_STATUSES)[number];
export const PRIVACY_REQUEST_STATUS_LABELS: Record<PrivacyRequestStatus, string> = {
  received: 'Alındı',
  in_review: 'İnceleniyor',
  answered: 'Yanıtlandı',
  rejected: 'Reddedildi',
};
/** KVKK m.13: en gec 30 gun. 20. gunde uyari. */
export const PRIVACY_REQUEST_DUE_DAYS = 30;
export const PRIVACY_REQUEST_WARN_DAYS = 20;
export const PRIVACY_REQUEST_LIMITS = { description: 2000, response: 4000, requesterName: 120, requesterContact: 200 } as const;

export const privacyRequestSchema = z.object({
  requestId: z.string(),
  apartmentId: z.string(),
  type: z.enum(PRIVACY_REQUEST_TYPES),
  description: z.string(),
  status: z.enum(PRIVACY_REQUEST_STATUSES),
  channel: z.enum(['app', 'manual']),
  /** Uygulama ici basvuruda basvuran kullanici; elle kayitta yok. */
  userId: z.string().optional(),
  /** Yonetici ve platform gorunumunde basvuranin adi (kisi kaydindan veya elle kayittan). */
  requesterName: z.string().optional(),
  requesterContact: z.string().optional(),
  createdAt: z.string(),
  dueAt: z.string(),
  response: z.string().optional(),
  respondedAt: z.string().optional(),
  respondedBy: z.string().optional(),
  version: z.number().int(),
});
export type PrivacyRequest = z.infer<typeof privacyRequestSchema>;
export const privacyRequestListSchema = z.object({ items: z.array(privacyRequestSchema) });

export const myPrivacySchema = z.object({
  acknowledgements: legalStatusSchema.shape.acknowledgements,
  requests: z.array(privacyRequestSchema),
  exportsLeftToday: z.number().int(),
});
export type MyPrivacy = z.infer<typeof myPrivacySchema>;

export const anonymizePreviewSchema = z.object({
  userId: z.string(),
  fullName: z.string(),
  eligible: z.boolean(),
  /** Engel nedenleri (sade dil): guncel uyelik, ekip rolu, sifir olmayan bakiye, zaten anonim. */
  blockers: z.array(z.string()),
  /** Silinecek / anonimlesecek kalemler (sade dil). */
  effects: z.array(z.string()),
  /** Durum ozeti; onayda ayni olmali (arada degisiklik olduysa 409). */
  confirmToken: z.string(),
});
export type AnonymizePreview = z.infer<typeof anonymizePreviewSchema>;
/** Ikinci onay: yonetici bu ifadeyi aynen yazar. */
export const ANONYMIZE_CONFIRM_TEXT = 'ANONİMLEŞTİR';

/** Basvurunun yasal sureye gore durumu (gun, Istanbul takvimi onemsiz: 24 saatlik dilimler). */
export function requestDeadline(createdAt: string, now: Date): { daysElapsed: number; daysLeft: number; level: 'ok' | 'warning' | 'overdue' } {
  const elapsedMs = now.getTime() - Date.parse(createdAt);
  const daysElapsed = Math.max(0, Math.floor(elapsedMs / 86_400_000));
  const daysLeft = PRIVACY_REQUEST_DUE_DAYS - daysElapsed;
  return { daysElapsed, daysLeft, level: daysElapsed >= PRIVACY_REQUEST_DUE_DAYS ? 'overdue' : daysElapsed >= PRIVACY_REQUEST_WARN_DAYS ? 'warning' : 'ok' };
}

export const isOpenRequest = (status: PrivacyRequestStatus) => status === 'received' || status === 'in_review';

/** Adim 8-4: yonetici "Ayrilan kisiler" listesi (saklama takvimi; bakiye sifir degilse tarih yok). */
export const departedPeopleSchema = z.object({
  items: z.array(
    z.object({
      userId: z.string(),
      fullName: z.string(),
      departedOn: z.string(),
      balance: z.number().int(),
      contactErased: z.boolean(),
      anonymized: z.boolean(),
      contactEraseOn: z.string().optional(),
      nameAnonymizeOn: z.string().optional(),
    }),
  ),
  dueIn30Days: z.number().int(),
});
export type DepartedPeople = z.infer<typeof departedPeopleSchema>;
