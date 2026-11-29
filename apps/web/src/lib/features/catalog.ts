/**
 * Adim 1 - site bazli ozellik anahtarlari (API: apps/api/src/modules/features/catalog.ts).
 * Liste API ile birebir aynidir; API testi (`site-features.test.ts`) iki listenin esitligini dogrular.
 * Etiket ve aciklamalar API'den (`catalog`) gelir; buradakiler yalnizca yedektir.
 */
export const FEATURE_KEYS = [
  'resident.restructure',
  'resident.advanceOffset',
  'resident.notificationPrefs',
  'resident.mfa',
  'admin.sharedOwnership',
  'admin.debtRestructure',
  'resident.expenseChart',
  'channels.whatsapp',
  'auth.phoneOtp',
  'payments.online',
  // Abonelik: plana baglanabilen moduller (varsayilan acik; etkin deger = site ayari VE plan).
  'modules.gate',
  'modules.reservations',
  'modules.pollsAssemblies',
  'modules.tenders',
  'modules.equipment',
  'modules.portfolio',
  'modules.bulkJobs',
  'channels.push',
  // Adim 4b: opsiyonel yonetici modulleri ve ileri finans ozellikleri (Sade: kapali, Tam: acik).
  'modules.meters',
  'modules.staff',
  'modules.bulkImport',
  'modules.auditLog',
  'modules.securityCenter',
  'finance.bankReconciliation',
  'finance.separatedLedgers',
  'finance.budget',
  'finance.periodClosing',
  'finance.advanceOffset',
] as const;

export type FeatureKey = (typeof FEATURE_KEYS)[number];
export type FeatureProfile = 'legacy' | 'simple';
export type FeatureMap = Record<FeatureKey, boolean>;

export const FEATURE_LABELS: Record<FeatureKey, string> = {
  'resident.restructure': 'Sakinde taksit planı kartı',
  'resident.advanceOffset': 'Sakinde avans mahsubu kartı',
  'resident.notificationPrefs': 'Sakinde bildirim tercihleri',
  'resident.mfa': 'Sakinde iki adımlı doğrulama',
  'admin.sharedOwnership': 'Hisseli mülkiyet ve devir sihirbazı',
  'admin.debtRestructure': 'Borç yapılandırma ve muacceliyet',
  'resident.expenseChart': 'Sakinde gider halka grafiği',
  'channels.whatsapp': 'WhatsApp bildirimleri',
  'auth.phoneOtp': 'Telefon + WhatsApp kodu ile giriş',
  'payments.online': 'Online aidat ödemesi',
  'modules.gate': 'Güvenlik kapısı',
  'modules.reservations': 'Ortak alan rezervasyonu',
  'modules.pollsAssemblies': 'Oylamalar ve genel kurul',
  'modules.tenders': 'İhale / teklif toplama',
  'modules.equipment': 'Ekipman sicili',
  'modules.portfolio': 'Yönetim firması portföyü',
  'modules.bulkJobs': 'Arka plan toplu işleri',
  'channels.push': 'Mobil bildirim (push)',
  'modules.meters': 'Sayaç dağıtımı ve okuma',
  'modules.staff': 'Ekip (personel yönetimi)',
  'modules.bulkImport': 'Toplu aktarım (Excel)',
  'modules.auditLog': 'Denetim günlüğü ekranı',
  'modules.securityCenter': 'Güvenlik merkezi',
  'finance.bankReconciliation': 'Banka (ekstre ve mutabakat)',
  'finance.separatedLedgers': 'Ayrılan cariler',
  'finance.budget': 'Bütçe (işletme projesi)',
  'finance.periodClosing': 'Dönem kapanışı',
  'finance.advanceOffset': 'Avans mahsubu',
};

/** Abonelik planinin kisitlayabildigi anahtarlar (API: `licensable`). */
export const LICENSABLE_KEYS: readonly FeatureKey[] = [
  'payments.online',
  'modules.gate',
  'modules.reservations',
  'modules.pollsAssemblies',
  'modules.tenders',
  'modules.equipment',
  'modules.portfolio',
  'modules.bulkJobs',
  'channels.push',
];

/**
 * Adim 4b: yonetici sol menusundeki 12 opsiyonel modul (6 cekirdek menu her zaman acik). PDF'teki
 * adlarla eslesme: modules.securityGate -> `modules.gate`, modules.polls + modules.generalAssembly ->
 * `modules.pollsAssemblies` (cift anahtar yok; eski site ayarlari ve abonelik planlari bozulmaz).
 */
export const ADMIN_MODULE_KEYS: readonly FeatureKey[] = [
  'modules.gate',
  'modules.equipment',
  'modules.reservations',
  'modules.tenders',
  'modules.meters',
  'modules.staff',
  'modules.pollsAssemblies',
  'modules.bulkImport',
  'modules.auditLog',
  'modules.securityCenter',
];

/** Adim 4b: Finans ekranindaki opsiyonel sekmeler ve "Avans mahsubu" eylemi. */
export const ADVANCED_FINANCE_KEYS: readonly FeatureKey[] = [
  'finance.bankReconciliation',
  'payments.online',
  'finance.separatedLedgers',
  'finance.budget',
  'finance.periodClosing',
  'finance.advanceOffset',
];

export type FeatureGroup = 'adminModules' | 'advancedFinance' | 'other';

export const FEATURE_GROUP_LABELS: Record<FeatureGroup, string> = {
  adminModules: 'Yönetici Modülleri',
  advancedFinance: 'İleri Finans Özellikleri',
  other: 'Sakin ekranları ve diğer ayarlar',
};

export const FEATURE_GROUP_ORDER: readonly FeatureGroup[] = ['adminModules', 'advancedFinance', 'other'];

/** Anahtarin platform ekranindaki grubu (API: `group`; yoksa yerel listeler). */
export function featureGroupOf(key: FeatureKey, group?: FeatureGroup): FeatureGroup {
  if (group) return group;
  if (ADMIN_MODULE_KEYS.includes(key)) return 'adminModules';
  if (ADVANCED_FINANCE_KEYS.includes(key)) return 'advancedFinance';
  return 'other';
}

/**
 * Yalnizca abonelikle anlamli olan modul anahtarlari (portfoy, arka plan toplu isleri, push):
 * abonelik sistemi kapaliyken ekranlarda listelenmez. Adim 4b'deki yonetici modulleri ve ileri
 * finans anahtarlari abonelikten bagimsiz site ayaridir; her zaman listelenir. (Eski kural
 * `startsWith('modules.')` yeni modul anahtarlarini da gizliyordu.)
 */
export const isPlanModuleKey = (k: FeatureKey) => LICENSABLE_KEYS.includes(k) && k !== 'payments.online' && !ADMIN_MODULE_KEYS.includes(k);

export const PROFILE_LABELS: Record<FeatureProfile, string> = {
  legacy: 'Tam mod (kurumsal / eski siteler)',
  simple: 'Sade mod',
};

export function isFeatureKey(value: unknown): value is FeatureKey {
  return typeof value === 'string' && (FEATURE_KEYS as readonly string[]).includes(value);
}

/** Tum anahtarlar ayni degerde (yukleniyor: false = gizli; saglayici yok: true = eski davranis). */
export function uniformFeatures(value: boolean): FeatureMap {
  return Object.fromEntries(FEATURE_KEYS.map((k) => [k, value])) as FeatureMap;
}

export const FEATURE_AREA_LABELS = {
  resident: 'Sakin ekranları',
  admin: 'Yönetici ekranları',
  channels: 'Bildirim kanalları',
  auth: 'Giriş',
  payments: 'Ödeme',
  modules: 'Modüller',
  finance: 'Finans',
} as const;

/**
 * Adim 4b: platform "Site Özellikleri" ve yonetici Ayarlar ekranlarinda gruplu liste: "Yönetici
 * Modülleri", "İleri Finans Özellikleri", sonra diger ayarlar. Bos grup donmez; grup ici sira korunur.
 */
export function groupFeatureDefs<D extends { key: FeatureKey; group?: FeatureGroup | undefined }>(defs: readonly D[]): { group: FeatureGroup; label: string; items: D[] }[] {
  return FEATURE_GROUP_ORDER.map((group) => ({ group, label: FEATURE_GROUP_LABELS[group], items: defs.filter((d) => featureGroupOf(d.key, d.group) === group) })).filter(
    (g) => g.items.length > 0,
  );
}
