import { describe, expect, it } from 'vitest';
import { TURKEY_PROVINCES, canonicalLocation, districtsOf, findDistrict, findProvince } from './turkey';

describe('Turkiye il / ilce listesi', () => {
  it('81 il, 973 ilce; plaka kodlari benzersiz; iller ve ilceler Turkce alfabetik', () => {
    expect(TURKEY_PROVINCES).toHaveLength(81);
    expect(TURKEY_PROVINCES.reduce((n, p) => n + p.districts.length, 0)).toBe(973);
    expect(new Set(TURKEY_PROVINCES.map((p) => p.code)).size).toBe(81);
    const sorted = (xs: readonly string[]) => [...xs].sort((a, b) => a.localeCompare(b, 'tr'));
    expect(TURKEY_PROVINCES.map((p) => p.name)).toEqual(sorted(TURKEY_PROVINCES.map((p) => p.name)));
    for (const p of TURKEY_PROVINCES) expect(p.districts).toEqual(sorted(p.districts));
    expect(TURKEY_PROVINCES.map((p) => p.name).slice(-3)).toEqual(['Yalova', 'Yozgat', 'Zonguldak']);
  });

  it('ilceler yalnizca kendi ilinde; buyuk / kucuk harf ve bosluk farki resmi yazima cevrilir', () => {
    expect(districtsOf('Diyarbakır')).toContain('Kayapınar');
    expect(districtsOf('İzmir')).not.toContain('Kayapınar');
    expect(districtsOf(undefined)).toEqual([]);
    expect(findProvince(' DİYARBAKIR ')?.name).toBe('Diyarbakır');
    expect(findProvince('istanbul')?.name).toBe('İstanbul');
    expect(findDistrict('diyarbakır', 'kayapınar')).toBe('Kayapınar');
    expect(canonicalLocation('ankara', 'çankaya')).toEqual({ city: 'Ankara', district: 'Çankaya' });
    expect(canonicalLocation('Ankara', 'Kayapınar')).toBeUndefined();
  });
});
