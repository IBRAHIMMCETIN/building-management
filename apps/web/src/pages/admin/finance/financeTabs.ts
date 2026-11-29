import type { FeatureKey } from '@/lib/features/catalog';

/**
 * Adim 4b: 4 cekirdek sekme (Aidat durumu ilk sekme, Hareketler, Tedarikçiler, Raporlar) her zaman
 * acik; kalanlar site ozelligine baglidir (Sade mod: kapali, Tam mod: acik).
 */
export const TABS = [
  { id: 'dues', label: 'Aidat durumu' },
  { id: 'transactions', label: 'Hareketler' },
  { id: 'payables', label: 'Tedarikçiler' },
  // Finans 2.4: raporlar, butce / isletme projesi, donem kapanisi (/admin/finance?tab=closing).
  { id: 'reports', label: 'Raporlar' },
  { id: 'bank', label: 'Banka' },
  { id: 'online', label: 'Online ödemeler' },
  { id: 'former', label: 'Ayrılan cariler' },
  { id: 'budget', label: 'Bütçe' },
  { id: 'closing', label: 'Dönem kapanışı' },
  { id: 'ownership', label: 'Paydaşlar / hisse' },
  { id: 'plans', label: 'Taksit planları' },
] as const;
export type TabId = (typeof TABS)[number]['id'];

/** Adim 4b: adres parametresi olmadan acilan sekme. */
export const DEFAULT_TAB: TabId = 'dues';

/**
 * Sekme -> site ozelligi. Kapali sekme listede gorunmez; adresle (?tab=bank) gelinirse kullanici
 * nazikce Genel Bakış'a yonlendirilir (asil kontrol API'de: 403 feature_disabled).
 */
export const TAB_FEATURES: Partial<Record<TabId, FeatureKey>> = {
  bank: 'finance.bankReconciliation',
  online: 'payments.online',
  former: 'finance.separatedLedgers',
  budget: 'finance.budget',
  closing: 'finance.periodClosing',
  ownership: 'admin.sharedOwnership',
  plans: 'admin.debtRestructure',
};

/** Ozellik durumuna gore gorunen sekmeler (sirali). */
export function visibleFinanceTabs(isEnabled: (key: FeatureKey) => boolean) {
  return TABS.filter((t) => !TAB_FEATURES[t.id] || isEnabled(TAB_FEATURES[t.id] as FeatureKey));
}
