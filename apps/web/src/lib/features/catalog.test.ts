import { describe, expect, it } from 'vitest';
import { ADMIN_MODULE_KEYS, ADVANCED_FINANCE_KEYS, FEATURE_KEYS, FEATURE_LABELS, groupFeatureDefs, isPlanModuleKey } from './catalog';

describe('Adim 4b: web ozellik katalogu', () => {
  it('Site Özellikleri gruplari: Yönetici Modülleri, İleri Finans Özellikleri, diger', () => {
    const groups = groupFeatureDefs(FEATURE_KEYS.map((key) => ({ key })));
    expect(groups.map((g) => g.label)).toEqual(['Yönetici Modülleri', 'İleri Finans Özellikleri', 'Sakin ekranları ve diğer ayarlar']);
    expect(groups[0]?.items.map((d) => d.key)).toEqual(FEATURE_KEYS.filter((k) => ADMIN_MODULE_KEYS.includes(k)));
    expect(groups[1]?.items.map((d) => d.key)).toEqual(FEATURE_KEYS.filter((k) => ADVANCED_FINANCE_KEYS.includes(k)));
    // API'nin `group` alani yerel listeden onceliklidir.
    expect(groupFeatureDefs([{ key: 'modules.portfolio', group: 'adminModules' as const }])[0]?.group).toBe('adminModules');
  });

  it('isPlanModuleKey: yalnizca abonelige ozel moduller; yeni yonetici modulleri abonelik kapaliyken de listelenir', () => {
    expect(FEATURE_KEYS.filter(isPlanModuleKey)).toEqual(['modules.portfolio', 'modules.bulkJobs', 'channels.push']);
    for (const k of ADMIN_MODULE_KEYS) expect(isPlanModuleKey(k)).toBe(false);
  });

  it('her anahtarin yerel etiketi var', () => {
    for (const k of FEATURE_KEYS) expect(FEATURE_LABELS[k]).toBeTruthy();
  });
});
