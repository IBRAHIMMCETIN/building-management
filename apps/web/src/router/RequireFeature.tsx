import { Navigate, Outlet } from 'react-router';
import { FeatureDisabledNotice, type FeatureRedirectState } from '@/components/features/FeatureDisabledNotice';
import { useSiteFeatures } from '@/context/SiteFeaturesContext';
import { useAuth } from '@/hooks/useAuth';
import { isPlatformRole } from '@/types/roles';
import type { FeatureKey } from '@/lib/features/catalog';

/**
 * Rota korumasi. Yalnizca arayuz; asil kontrol API'de (403 feature_disabled).
 *
 * Adim 4b: ozellik sitede kapaliysa kullanici nazikce acilis sayfasina (`redirectTo`; yonetimde
 * Genel Bakış, sakinde Ana Sayfa) yonlendirilir ve orada kapatilabilir bir bilgi notu gorur. Ozellikler
 * yuklenirken / okunamazken yonlendirme yapilmaz (yanlis "kapali" kararina karsi bekleme gorunumu).
 */
export function RequireFeature({ feature, title, redirectTo = '/admin' }: { feature: FeatureKey; title?: string; redirectTo?: string }) {
  const { status, isEnabled } = useSiteFeatures();
  if (isEnabled(feature)) return <Outlet />;
  if (status === 'ready') return <FeatureRedirect feature={feature} to={redirectTo} />;
  return <FeatureDisabledNotice feature={feature} {...(title ? { title } : {})} />;
}

/** Kapali ozellik: acilis sayfasina yonlendirme (gecmise yeni kayit eklemez). */
export function FeatureRedirect({ feature, to }: { feature: FeatureKey; to: string }) {
  const state: FeatureRedirectState = { featureDisabled: feature };
  return <Navigate to={to} replace state={state} />;
}

/** Denetim gunlugu: platform yoneticisi kendi zincirini her zaman gorur; apartman rolleri `modules.auditLog`. */
export function AuditRoute() {
  const { user } = useAuth();
  if (isPlatformRole(user?.role)) return <Outlet />;
  return <RequireFeature feature="modules.auditLog" title="Denetim Günlüğü" />;
}
