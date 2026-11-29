import { useSiteFeatures } from '@/context/SiteFeaturesProvider';
import { useIsActiveOwner } from '@/hooks/useContexts';
import { residentMoreFor } from '@/lib/nav';

/**
 * Adim 4b: "Diğer" sekmesinde gosterilecek opsiyonel modul var mi? (Ziyaretçi, Rezervasyon, Oylamalar,
 * Genel Kurul, Tüketimim, İhaleler; web: residentNav "Diğer" cekmecesi ile ayni kural.) Site ozellikleri
 * yuklenirken / okunamazken hepsi kapali sayilir (fail closed): yalnizca 4 cekirdek sekme gorunur.
 */
export function useHasResidentMore(): boolean {
  const { isEnabled } = useSiteFeatures();
  return residentMoreFor(useIsActiveOwner(), undefined, isEnabled).length > 0;
}
