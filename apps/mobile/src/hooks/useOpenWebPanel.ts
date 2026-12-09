import { errorMessage } from '@bm/shared/api/errors';
import { useCallback } from 'react';
import { openInAppBrowser, webAppUrl } from '@/lib/openExternal';
import { useServices } from '@/services';

/**
 * Web yonetim panelindeki bir sayfayi uygulama ici tarayicida acar (Özet bekleyen isleri, "Diğer"
 * baglantilari). Adres yapilandirilmamissa veya tarayici acilamazsa ust bantta not gosterilir.
 */
export function useOpenWebPanel() {
  const { env, notices } = useServices();
  return useCallback(
    (path: string) => {
      const url = webAppUrl(env.webUrl, path);
      if (!url) {
        notices.show('Web uygulamasının adresi yapılandırılmadı.', 'warning');
        return;
      }
      openInAppBrowser(url).catch((err: unknown) => notices.show(errorMessage(err), 'warning'));
    },
    [env.webUrl, notices],
  );
}
