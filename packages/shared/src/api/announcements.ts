import { z } from 'zod';

/*
 * Duyuru veri modeli: semalar, tipler ve saf yardimcilar. API istemcisine (ve dolayisiyla
 * ortam yapilandirmasina) bagimli DEGILDIR; testler ve formlar buradan import eder.
 * Web uclari icin bkz. apps/web/src/lib/api/announcements.ts.
 *
 * Duyurular (apps/api/src/modules/announcements + portal).
 *   Yonetici:  GET  /api/announcements?status=draft|published|archived|all
 *              POST /api/announcements                 -> taslak
 *              PATCH /api/announcements/:id            { version, ... } (yalnizca taslak)
 *              POST /api/announcements/:id/approve     { version } -> yayinda
 *              POST /api/announcements/:id/archive     { version }
 *   Sakin:     GET  /api/portal/announcements?unitId   (yalnizca yayin penceresindekiler)
 * Yayinlanan duyuru degistirilemez; duzeltme icin arsivlenip yenisi olusturulur.
 */

export const ANNOUNCEMENT_STATUSES = ['draft', 'published', 'archived'] as const;
export type AnnouncementStatus = (typeof ANNOUNCEMENT_STATUSES)[number];
export type AnnouncementStatusFilter = AnnouncementStatus | 'all';

export const announcementSchema = z.object({
  announcementId: z.string(),
  title: z.string(),
  body: z.string(),
  status: z.enum(ANNOUNCEMENT_STATUSES),
  blockIds: z.array(z.string()).optional(),
  publishAt: z.string(),
  expiresAt: z.string().optional(),
  approvedAt: z.string().optional(),
  archivedAt: z.string().optional(),
  /** Adim 4: yayinda WhatsApp ile de gonderilsin (site `channels.whatsapp` aciksa). */
  whatsapp: z.boolean().optional(),
  /** Adim 4: acil duyuru (WhatsApp'ta "ACİL duyuru" sablonu). */
  urgent: z.boolean().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number().int(),
});

export const portalAnnouncementSchema = z.object({
  announcementId: z.string(),
  title: z.string(),
  body: z.string(),
  publishAt: z.string(),
  expiresAt: z.string().optional(),
});

export type Announcement = z.infer<typeof announcementSchema>;
export type PortalAnnouncement = z.infer<typeof portalAnnouncementSchema>;

/** Olusturma: bos alanlar gonderilmez (publishAt yoksa onay ani yayin zamani olur). */
export type CreateAnnouncementInput = {
  title: string;
  body: string;
  blockIds?: string[];
  publishAt?: string;
  expiresAt?: string;
  /** Adim 4: yalnizca `channels.whatsapp` acik sitede gonderilir (kapaliysa API 403). */
  whatsapp?: boolean;
  urgent?: boolean;
};

/** Guncelleme: `null` alani temizler (blockIds -> tum apartman, expiresAt -> suresiz). */
export type UpdateAnnouncementInput = {
  version: number;
  title: string;
  body: string;
  blockIds: string[] | null;
  publishAt: string;
  expiresAt: string | null;
  /** Adim 4: verilmezse onceki secim korunur. */
  whatsapp?: boolean;
  urgent?: boolean;
};

/**
 * Adim 4 - GET /api/announcements/:id/whatsapp: WhatsApp teslim ozeti (yalnizca sayilar; kisi / numara yok).
 * `sent`: Meta kabul etti (henuz teslim bildirimi yok), `delivered`: telefona ulasti, `read`: okundu,
 * `failed`: gonderilemedi, `skipped`: WhatsApp'a gonderilmedi (izin / numara yok, reklam kontrolu...).
 */
export const WHATSAPP_SKIP_REASONS = ['no_consent', 'opted_out', 'no_phone', 'invalid_phone', 'no_template', 'not_requested', 'blocked_content', 'rejected'] as const;
export type WhatsAppSkipReason = (typeof WHATSAPP_SKIP_REASONS)[number];

export const announcementWhatsAppSchema = z.object({
  announcementId: z.string(),
  requested: z.boolean(),
  summary: z.object({
    total: z.number().int(),
    sent: z.number().int(),
    delivered: z.number().int(),
    read: z.number().int(),
    failed: z.number().int(),
    skipped: z.number().int(),
    skippedReasons: z.record(z.string(), z.number().int()),
  }),
});
export type AnnouncementWhatsApp = z.infer<typeof announcementWhatsAppSchema>;

/** Yonetici ekranindaki WhatsApp rozetleri (sifir olanlar gosterilmez). */
export function whatsAppBadges(s: AnnouncementWhatsApp['summary']): { key: 'delivered' | 'read' | 'pending' | 'failed' | 'unreachable'; label: string; tone: 'success' | 'accent' | 'neutral' | 'danger' | 'warning' }[] {
  const reached = s.delivered + s.read;
  const out: ReturnType<typeof whatsAppBadges> = [];
  if (reached > 0) out.push({ key: 'delivered', label: `İletildi: ${reached}`, tone: 'success' });
  if (s.read > 0) out.push({ key: 'read', label: `Okundu: ${s.read}`, tone: 'accent' });
  if (s.sent > 0) out.push({ key: 'pending', label: `Gönderildi: ${s.sent}`, tone: 'neutral' });
  if (s.failed > 0) out.push({ key: 'failed', label: `Gönderilemedi: ${s.failed}`, tone: 'danger' });
  if (s.skipped > 0) out.push({ key: 'unreachable', label: `WhatsApp'a ulaşılamadı: ${s.skipped}`, tone: 'warning' });
  return out;
}

/** Ekranda gosterilen durum: yayindaki duyurunun zamanlamasi da hesaba katilir. */
export type AnnouncementDisplayStatus = 'draft' | 'scheduled' | 'published' | 'expired' | 'archived';

export function displayStatus(a: Pick<Announcement, 'status' | 'publishAt' | 'expiresAt'>, now: Date = new Date()): AnnouncementDisplayStatus {
  if (a.status !== 'published') return a.status;
  const t = now.getTime();
  if (Date.parse(a.publishAt) > t) return 'scheduled';
  if (a.expiresAt && Date.parse(a.expiresAt) <= t) return 'expired';
  return 'published';
}

export const DISPLAY_STATUS_LABELS: Record<AnnouncementDisplayStatus, string> = {
  draft: 'Taslak',
  scheduled: 'Planlandı',
  published: 'Yayında',
  expired: 'Süresi doldu',
  archived: 'Arşivlendi',
};
