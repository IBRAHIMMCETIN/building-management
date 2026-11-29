/** Adim 5c: giris yontemi. Sakinler icin telefon varsayilan; son secim cihazda hatirlanir. */
export type LoginMethod = 'phone' | 'email';

export const LOGIN_METHOD_KEY = 'bm.login-method';

/**
 * Ilk acilan sekme: telefonla giris destekleniyorsa telefon (sakin, gorevli, guvenlik); e-posta ile
 * gelinmisse (sifre sifirlama, bildirim) veya cihazda son secilen e-postaysa e-posta.
 */
export function initialLoginMethod(opts: { phoneSupported: boolean; email?: string; stored?: string | null }): LoginMethod {
  if (!opts.phoneSupported) return 'email';
  if (opts.email) return 'email';
  return opts.stored === 'email' ? 'email' : 'phone';
}

export function readStoredLoginMethod(): string | null {
  try {
    return localStorage.getItem(LOGIN_METHOD_KEY);
  } catch {
    return null;
  }
}

export function storeLoginMethod(method: LoginMethod): void {
  try {
    localStorage.setItem(LOGIN_METHOD_KEY, method);
  } catch {
    // depolama yoksa yalnizca bu oturum
  }
}
