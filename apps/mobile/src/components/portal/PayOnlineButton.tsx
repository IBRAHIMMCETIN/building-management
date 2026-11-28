import { canPayOnline } from '@bm/shared/api/payments';
import { useQueryClient } from '@tanstack/react-query';
import { CreditCard } from '@/components/icons';
import { AppText } from '@/components/ui';
import { WebLinkButton } from '@/components/WebLinkButton';
import { useAuth } from '@/context/AuthProvider';
import { useFeature, useSiteFeatures } from '@/context/SiteFeaturesProvider';
import { portalKeys, usePaymentQuote } from '@/hooks/usePortal';
import { PAYMENT_WEB_PATH } from '@/lib/nav';

/** Online odeme yokken varsayilan not (borc ekrani). */
export const DEFAULT_PAY_HINT = 'Ödemelerinizi apartman yöneticinize elden veya banka havalesiyle yapabilirsiniz.';

/**
 * "Online öde" (web: components/portal/PayOnlineButton.tsx): yalnizca apartmanda online odeme
 * aciksa ve odenecek tutar varsa. Mobilde kart girisi YOKTUR: web odeme sayfasi uygulama ici
 * tarayicida acilir (iyzico / PayTR sayfasi). Donuste borc ve hareketler yenilenir (iOS: tarayici
 * kapaninca; Android / web: uygulama one gelince, PortalForegroundRefresh).
 * `hint`: online odeme kapaliysa elden / havale notu (`true`: varsayilan metin; metin: ekranin kendi notu,
 * ornek ana sayfada IBAN karti yaninda "IBAN'a havale / EFT").
 */
export function PayOnlineButton({ hint = false }: { hint?: boolean | string }) {
  // Adim 1: online odeme site ozelligi kapaliysa dugme yok (yalnizca elden / havale notu). Ozellikler
  // okunurken hicbir sey cizilmez (not -> dugme sicramasi yok); tutar sorgusu beklemeden baslar, yalnizca
  // ozelligin KAPALI oldugu bilinince gonderilmez.
  const { status } = useSiteFeatures();
  const featureOn = useFeature('payments.online');
  const featuresLoading = status === 'loading';
  const quote = usePaymentQuote(featureOn || featuresLoading);
  const queryClient = useQueryClient();
  const { user } = useAuth();

  if (featuresLoading) return null;
  if (featureOn && canPayOnline(quote.data)) {
    return (
      <WebLinkButton
        // Web odeme sayfasi kendi daire secimini degil, mobilde gosterilen daireyi kullanir
        // (web PaymentPage `?unitId=`'yi kullanicinin dairesiyse uygular).
        path={`${PAYMENT_WEB_PATH}?unitId=${encodeURIComponent(quote.data.unitId)}`}
        label="Online öde"
        icon={CreditCard}
        onClosed={() => void queryClient.invalidateQueries({ queryKey: portalKeys.all(user?.apartmentId ?? '', user?.sub ?? '') })}
      />
    );
  }
  if (!hint || (featureOn && quote.isPending)) return null;
  return (
    <AppText variant="small" tone="muted">
      {typeof hint === 'string' ? hint : DEFAULT_PAY_HINT}
    </AppText>
  );
}
