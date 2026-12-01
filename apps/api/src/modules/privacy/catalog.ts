import type { Role } from '../../auth/claims.js';

/**
 * Adim 8 - KVKK: API'nin hukuki metin katalogu, pano duyurusu ve saklama sureleri.
 *
 * Tek kaynak `packages/shared/src/legal/{documents,retention}.ts`; API ortak paketi import etmez
 * (bagimsiz paket). Bu dosya yalnizca API'nin ihtiyac duydugu alanlarin KOPYASIDIR ve esitligi
 * `apps/api/test/adim8-privacy-parity.test.ts` ile korunur: metin / surum / sure degisince test kirilir,
 * iki taraf birlikte guncellenir (docs/runbooks/hukuki-metin-guncelleme.md).
 */

export type LegalDocKey = 'kvkk' | 'privacy' | 'terms' | 'dpa';
export type LegalAudience = 'resident' | 'staff' | 'manager';
export type LegalAckKind = 'read' | 'accept';

export type LegalCatalogEntry = {
  /** Guncel surum (yeni onaylar yalnizca bu surume yazilir). */
  version: string;
  /** Onayi hala gecerli sayilan surumler (guncelden geriye ilk esasli surume kadar). */
  acceptedVersions: readonly string[];
  requiredFor: readonly LegalAudience[];
  acknowledgement: LegalAckKind;
};

export const LEGAL_CATALOG: Readonly<Record<LegalDocKey, LegalCatalogEntry>> = {
  kvkk: { version: '2026-12-01-taslak-3', acceptedVersions: ['2026-12-01-taslak-3'], requiredFor: ['resident', 'staff', 'manager'], acknowledgement: 'read' },
  privacy: { version: '2026-11-28-taslak-3', acceptedVersions: ['2026-11-28-taslak-3'], requiredFor: [], acknowledgement: 'read' },
  terms: { version: '2026-11-28-taslak-1', acceptedVersions: ['2026-11-28-taslak-1'], requiredFor: ['manager'], acknowledgement: 'accept' },
  dpa: { version: '2026-12-01-taslak-1', acceptedVersions: ['2026-12-01-taslak-1'], requiredFor: ['manager'], acknowledgement: 'accept' },
};

export const LEGAL_DOC_KEYS: readonly LegalDocKey[] = ['kvkk', 'privacy', 'terms', 'dpa'];

/** Uygulama rolunden metin kitlesi (web / mobil ile ayni: shared `legalAudienceForRole`). */
export function audienceForRole(role: Role | string | undefined): LegalAudience | undefined {
  switch (role) {
    case 'resident':
      return 'resident';
    case 'building_staff':
    case 'security_guard':
    case 'observer':
      return 'staff';
    case 'apartment_manager':
    case 'management_company':
      return 'manager';
    default:
      return undefined;
  }
}

/** Panoya asilacak A4 aydinlatma duyurusu (shared `KVKK_BOARD_NOTICE` kopyasi). */
export const BOARD_NOTICE = {
  title: 'KİŞİSEL VERİLERİN KORUNMASI HAKKINDA DUYURU',
  intro:
    '{site} yönetimi olarak, 6698 sayılı Kişisel Verilerin Korunması Kanunu (KVKK) uyarınca site sakinlerini, kat maliklerini ve kiracıları aşağıdaki konularda bilgilendiririz.',
  sections: [
    {
      heading: 'Veri sorumlusu',
      text: 'Kişisel verileriniz bakımından veri sorumlusu site yönetimidir. Site yönetimi, aidat ve yönetim işlerini YÖNESİST yazılım hizmetiyle yürütür; hizmet sağlayıcı yönetim adına veri işleyendir.',
    },
    {
      heading: 'Hangi veriler, hangi amaçla',
      text: 'Ad soyad, telefon, e-posta, blok ve daire bilgisi, malik veya kiracı sıfatı, aidat ve ödeme kayıtları; Kat Mülkiyeti Kanunu kapsamında aidat ve giderlerin hesaplanması, tahsilat, makbuz, duyuru, arıza ve güvenlik işleri için işlenir.',
    },
    {
      heading: 'Paylaşım ve saklama',
      text: 'Veriler Avrupa Birliği içindeki sunucularda saklanır. Borçlu kişilerin adları panoda veya herkese açık bir listede yayımlanmaz. Mali kayıtlar 10 yıl saklanır; siteden ayrılan kişinin iletişim bilgileri borcu yoksa 90 gün sonra silinir.',
    },
    {
      heading: 'Haklarınız ve başvuru',
      text: 'Verilerinizin işlenip işlenmediğini öğrenme, düzeltilmesini veya silinmesini isteme ve itiraz etme haklarınız vardır. Başvurularınızı YÖNESİST uygulamasında Hesabım > Kişisel verilerim bölümünden veya doğrudan site yönetimine iletebilirsiniz. Başvurular en geç 30 gün içinde yanıtlanır.',
    },
  ],
  footer: 'Bu duyuru taslaktır; hukuki inceleme sonrası güncellenecektir.',
} as const;

/** Saklama sureleri, gun (shared `RETENTION_DAYS` kopyasi; K3 / K4). */
export const RETENTION_DAYS = {
  departedContact: 90,
  departedName: 3650,
  notifications: 365,
  gate: 365,
  ticketPhotos: 730,
  demoRequests: 730,
  appLogs: 30,
  backups: 35,
} as const;

/** KVKK m.13: basvuru en gec 30 gunde yanitlanir; 20. gunde uyari (shared `privacy.ts` kopyasi). */
export const PRIVACY_REQUEST_DUE_DAYS = 30;
export const PRIVACY_REQUEST_WARN_DAYS = 20;
export const PRIVACY_REQUEST_TYPES = ['info', 'correction', 'erasure', 'objection', 'other'] as const;
export const PRIVACY_REQUEST_STATUSES = ['received', 'in_review', 'answered', 'rejected'] as const;
export const PRIVACY_REQUEST_LIMITS = { description: 2000, response: 4000, requesterName: 120, requesterContact: 200 } as const;
export const ANONYMIZE_CONFIRM_TEXT = 'ANONİMLEŞTİR';
