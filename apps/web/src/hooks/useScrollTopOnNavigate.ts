import { useLayoutEffect } from 'react';

/**
 * Sayfa her acilista ustten baslar (Adim 6 UX duzeltmesi).
 *
 * Tarayici F5'te onceki kaydirma konumunu geri yukler; uygulama icerigi oturum geri yuklendikten sonra
 * cizildigi icin bu konum gec uygulanir ve yapiskan ust barin altinda kalan uyari bantlari ("Kurulum modu",
 * destek modu, MFA) ile sayfa basligi gizlenir, icerik ustten kirpilmis gorunur. Uygulama ici gecislerde de
 * yeni sayfa onceki sayfanin kaydirma konumunda acilmaz.
 */
export function useScrollTopOnNavigate(pathname: string): void {
  useLayoutEffect(() => {
    if (typeof history !== 'undefined' && 'scrollRestoration' in history) history.scrollRestoration = 'manual';
  }, []);
  useLayoutEffect(() => {
    window.scrollTo?.(0, 0);
  }, [pathname]);
}
