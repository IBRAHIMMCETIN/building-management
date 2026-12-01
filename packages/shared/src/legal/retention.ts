/*
 * KVKK saklama sureleri icin TEK kaynak (Adim 8, karar K3 / K4, 01.12.2026).
 *
 * DURUM: TASLAK. Sureler avukat incelemesinden (yol haritasi Adim 12) gecene kadar onerilen
 * degerlerdir. Aydinlatma metnindeki "Saklama sureleri" bolumu bu tablodan uretilir; Adim 8-4'teki
 * zamanlanmis saklama isi ayni sayilari kullanir (API ortak paketi import etmedigi icin esitlik testle
 * korunur). Sure degisince metin surumu de yukseltilir (documents.ts).
 */

export type RetentionRuleKey =
  | 'financial'
  | 'audit'
  | 'departedContact'
  | 'departedName'
  | 'notifications'
  | 'gate'
  | 'ticketPhotos'
  | 'demoRequests'
  | 'appLogs'
  | 'backups';

export type RetentionRule = {
  key: RetentionRuleKey;
  /** Metinde gorunen veri grubu. */
  data: string;
  /** Metinde gorunen sure (sade dil). */
  period: string;
  /** Sure sonunda ne olur (sade dil). */
  outcome: string;
};

/** Saklama isinin kullandigi sayisal degerler (gun). */
export const RETENTION_DAYS = {
  /** Ayrilan sakinin telefon / e-posta / giris hesabi: ayrilistan sonra, bakiye sifirsa. */
  departedContact: 90,
  /** Ayrilan sakinin adi: son mali hareketten sonra (10 yil). */
  departedName: 3650,
  /** Bildirim ve WhatsApp teslim kayitlari, davet kayitlari. */
  notifications: 365,
  /** Guvenlik kapisi kayitlari (plaka, misafir). */
  gate: 365,
  /** Ariza fotograflari: kapanistan sonra. */
  ticketPhotos: 730,
  /** Demo talep formu (mevcut TTL). */
  demoRequests: 730,
  /** Uygulama loglari (CloudWatch). */
  appLogs: 30,
  /** DynamoDB zaman noktasina geri donus yedekleri. */
  backups: 35,
} as const;

export const RETENTION_RULES: readonly RetentionRule[] = [
  {
    key: 'financial',
    data: 'Finansal kayıtlar (defter, makbuz, banka ekstresi, fatura)',
    period: '10 yıl',
    outcome: 'silinmez; içlerindeki kişiyi tanımlayan bilgiler süre sonunda anonim hâle getirilir',
  },
  { key: 'audit', data: 'Denetim kayıtları', period: '10 yıl', outcome: 'otomatik olarak silinir' },
  {
    key: 'departedContact',
    data: 'Siteden ayrılan kişinin telefon, e-posta ve giriş hesabı',
    period: `ayrılıştan ${RETENTION_DAYS.departedContact} gün sonra (ödenmemiş borç yoksa; borç varsa tahsil edilene veya zamanaşımına kadar)`,
    outcome: 'silinir ve giriş kapanır',
  },
  { key: 'departedName', data: 'Siteden ayrılan kişinin adı', period: 'son mali hareketten 10 yıl sonra', outcome: 'anonim hâle getirilir' },
  { key: 'notifications', data: 'Bildirim, WhatsApp teslim ve davet kayıtları', period: '1 yıl', outcome: 'silinir' },
  { key: 'gate', data: 'Güvenlik kapısı kayıtları (misafir adı, araç plakası)', period: '1 yıl', outcome: 'silinir veya anonim hâle getirilir' },
  { key: 'ticketPhotos', data: 'Arıza ve talep fotoğrafları', period: 'talebin kapanmasından 2 yıl sonra', outcome: 'silinir' },
  { key: 'demoRequests', data: 'Demo talep formu kayıtları', period: 'talepten itibaren 2 yıl', outcome: 'otomatik olarak silinir; silme talebinizde kişisel alanlar hemen kaldırılır' },
  { key: 'appLogs', data: 'Uygulama kayıtları (loglar)', period: `${RETENTION_DAYS.appLogs} gün`, outcome: 'otomatik olarak silinir' },
  {
    key: 'backups',
    data: 'Yedekler',
    period: `en fazla ${RETENTION_DAYS.backups} gün`,
    outcome: 'silinen veya anonim hâle getirilen veriler yedeklerden de bu süre içinde düşer',
  },
];

/** Aydinlatma metnindeki "Saklama sureleri" maddeleri. */
export function retentionNoticeItems(rules: readonly RetentionRule[] = RETENTION_RULES): string[] {
  return [
    ...rules.map((r) => `${r.data}: ${r.period}; ${r.outcome}.`),
    'Diğer kayıtlar: işleme amacının gerektirdiği süre; süre dolunca silinir, yok edilir veya anonim hâle getirilir.',
  ];
}
