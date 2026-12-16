import { type Query, type QueryClient, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, createContext, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { FullPageSpinner } from '@/components/ui';
import { authAdapter } from '@/lib/auth';
import { needsMfaSetup } from '@/lib/auth/mfa';
import type { ActiveContext, AuthSession, PhoneCodeResult, PhoneSignInStart, SessionClaims, SignInStep } from '@/lib/auth/session';
import { type SupportMode, sessionManager } from '@/lib/auth/sessionManager';

export type AuthContextValue = {
  session: AuthSession | null;
  /**
   * Arayuzun esas aldigi kullanici. Destek modunda platform yoneticisi, oturumun apartmaninda
   * DENETCI (`observer`) olarak gorunur; API de istegi ayni sekilde (salt okunur) ele alir.
   */
  user: SessionClaims | null;
  /** Platform yoneticisinin aktif destek oturumu (yoksa undefined). */
  support?: SupportMode;
  /** Destek oturumu acildiktan sonra modu baslatir (onbellek temizlenir). */
  startSupport: (mode: Omit<SupportMode, 'sub'>) => void;
  /** Destek modundan cikar (API'de oturumu bitirme cagrisi ayrica yapilir). */
  leaveSupport: () => void;
  isAuthenticated: boolean;
  /** Oturum var ama aktif apartman/rol secilmemis (token'da rol claim'i yok). */
  needsContext: boolean;
  /** Rol zorunlu MFA kapsaminda ve TOTP kurulmamis: yalnizca kurulum ekrani acilir. */
  mfaSetupRequired: boolean;
  /** Token'i yeniler (MFA kurulumundan sonra `mfa_enabled` claim'i icin). */
  refreshSession: () => Promise<AuthSession>;
  signIn: (input: { email: string; password: string }) => Promise<SignInStep>;
  confirmNewPassword: (newPassword: string) => Promise<SignInStep>;
  confirmTotp: (code: string) => Promise<SignInStep>;
  /** Adim 5c: telefon + WhatsApp kodu ile giris (adapter desteklemiyorsa false). */
  phoneSignInSupported: boolean;
  startPhoneSignIn: (phone: string) => Promise<PhoneSignInStart>;
  confirmPhoneCode: (code: string) => Promise<PhoneCodeResult>;
  signOut: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<{ destination?: string }>;
  confirmPasswordReset: (input: { email: string; code: string; newPassword: string }) => Promise<void>;
  setActiveContext: (context: ActiveContext) => Promise<AuthSession>;
  /** Adim 6: kurulum baglamindan platform paneline donus (adapter desteklemiyorsa false). */
  canLeaveApartmentContext: boolean;
  leaveApartmentContext: () => Promise<AuthSession>;
};

export const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Apartman / rol degisiminde onbellek: apartmana bagli her sey ve bekleyen mutasyonlar temizlenir; yalnizca
 * ayni kullanicinin portfoyu (`['portfolio', sub]`, apartmandan bagimsiz, sunucu her istekte yetkiyi
 * yeniden dogrular) kalir. Boylece portfoyden bir apartmana gecip geri donmek tum sayfalari yeniden yuklemez.
 *
 * Bu fonksiyon yeni oturum yayimlandiktan SONRA calisir: o anda yeni baglamin ekranlari (ornek
 * `SiteFeaturesProvider`'in site ozellikleri sorgusu) sorgularini baslatmis olur. Aktif (gozlemcili)
 * sorgu SILINMEZ: silinen sorgunun istegi sessizce iptal edilir ve gozlemci olu sorguda "yukleniyor"
 * durumunda takili kalir (kurulum moduna geciste Toplu Aktarim menuden kayboluyor, sayfa bos kaliyordu).
 * Aktif sorgular sifirlanir (onceki baglamin verisi gorunmez) ve yeni token'la yeniden yuklenir;
 * gozlemcisiz sorgular eskisi gibi silinir.
 */
export function clearForContextSwitch(queryClient: QueryClient, sub: string | undefined): void {
  queryClient.getMutationCache().clear();
  const drop = (q: Query) => !(sub && q.queryKey[0] === 'portfolio' && q.queryKey[1] === sub);
  queryClient.removeQueries({ type: 'inactive', predicate: drop });
  void queryClient.resetQueries({ type: 'active', predicate: drop });
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const state = useSyncExternalStore(sessionManager.subscribe, sessionManager.getState);
  const session = state.session;

  const value = useMemo<AuthContextValue>(() => {
    // Kullanici/baglam degisince onceki tenant'in onbellegi yeni oturuma sizmasin.
    const resetCache = <T,>(step: T) => {
      queryClient.clear();
      return step;
    };
    const support = state.support;
    const claims = session?.claims ?? null;
    const user: SessionClaims | null =
      claims && support ? { ...claims, role: 'observer', apartmentId: support.apartmentId, organizationId: undefined } : claims;
    return {
      session,
      user,
      ...(support ? { support } : {}),
      startSupport: (mode) => {
        sessionManager.startSupport(mode);
        queryClient.clear();
      },
      leaveSupport: () => {
        sessionManager.endSupport('ended');
        queryClient.clear();
      },
      isAuthenticated: session !== null,
      needsContext: session !== null && !user?.role,
      mfaSetupRequired: needsMfaSetup(session?.claims, state.mfaRequired),
      refreshSession: () => sessionManager.refresh(),
      signIn: (input) => sessionManager.signIn(input).then(resetCache),
      confirmNewPassword: (pw) => sessionManager.confirmNewPassword(pw).then(resetCache),
      confirmTotp: (code) => sessionManager.confirmTotp(code).then(resetCache),
      phoneSignInSupported: sessionManager.phoneSignInSupported,
      startPhoneSignIn: (phone) => sessionManager.startPhoneSignIn(phone),
      confirmPhoneCode: (code) =>
        sessionManager.confirmPhoneCode(code).then((r) => {
          if (r.type === 'signedIn') queryClient.clear();
          return r;
        }),
      signOut: () => sessionManager.signOut().then(() => queryClient.clear()),
      requestPasswordReset: (email) => authAdapter.requestPasswordReset(email),
      confirmPasswordReset: (input) => authAdapter.confirmPasswordReset(input),
      // Basarisiz secimde de temizlenir: oturum yeni (dogrulanamayan) token'la degismis olabilir, onceki
      // apartmanin verisi kalmasin. Kullaniciya ozel portfoy onbellegi korunur (apartmandan bagimsiz).
      setActiveContext: (ctx) => {
        const sub = session?.claims.sub;
        return sessionManager.setActiveContext(ctx).then(
          (next) => {
            clearForContextSwitch(queryClient, sub);
            return next;
          },
          (err: unknown) => {
            clearForContextSwitch(queryClient, sub);
            throw err;
          },
        );
      },
      canLeaveApartmentContext: sessionManager.canLeaveApartmentContext,
      leaveApartmentContext: () => {
        const sub = session?.claims.sub;
        return sessionManager.leaveApartmentContext().then(
          (next) => {
            clearForContextSwitch(queryClient, sub);
            return next;
          },
          (err: unknown) => {
            clearForContextSwitch(queryClient, sub);
            throw err;
          },
        );
      },
    };
  }, [session, state.mfaRequired, state.support, queryClient]);

  // Destek modu sunucu tarafinda (401) veya sure dolumuyla kapanirsa apartman verisi onbellekte kalmasin.
  // YALNIZCA acik -> kapali gecisinde: ilk yuklemede calisirsa (geri yuklenen oturumda alt bilesenlerin
  // efektleri once calisir) yeni baslamis sorgulari (ornek site ozellikleri) siler; gozlemci olu sorguda
  // takili kalir ve ozellige bagli her sey (menu, halka grafik, "Online öde") gizli kalirdi.
  const prevSupport = useRef(state.support);
  useEffect(() => {
    const wasSupport = prevSupport.current;
    prevSupport.current = state.support;
    if (wasSupport && !state.support) queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' && q.queryKey[0] !== 'platform' });
  }, [state.support, queryClient]);

  // Saklanan oturum geri yuklenmeden guard'lar calismasin (yanlis /login yonlendirmesi olur).
  if (state.status === 'initializing') return <FullPageSpinner />;

  return <AuthContext value={value}>{children}</AuthContext>;
}
