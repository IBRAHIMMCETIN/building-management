import { Lock, Send } from 'lucide-react';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Alert, Button, Card, CardTitle, FormField, Textarea } from '@/components/ui';
import { useSiteFeatures } from '@/context/SiteFeaturesContext';
import { useCanRequestFeature, useRequestFeature, useSiteFeatureRequests } from '@/hooks/useSiteFeatureAdmin';
import { errorMessage } from '@/lib/api/errors';
import { FEATURE_LABELS, type FeatureKey } from '@/lib/features/catalog';

/** Ozelligin okunur adi (API katalogu, yoksa yerel yedek). */
export function useFeatureLabel(key: FeatureKey): string {
  const { catalog } = useSiteFeatures();
  return catalog.find((d) => d.key === key)?.label ?? FEATURE_LABELS[key];
}

/**
 * Yoneticinin "acilmasini istiyorum" dugmesi: talep platform ekibine gider (denetim kaydiyla).
 * Bekleyen talep varsa durum gosterilir; yonetici disindaki rollerde hicbir sey cizilmez.
 */
export function RequestFeatureButton({ feature, compact = false }: { feature: FeatureKey; compact?: boolean }) {
  const canRequest = useCanRequestFeature();
  const requests = useSiteFeatureRequests();
  const request = useRequestFeature();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');

  if (!canRequest) return null;
  const pending = (requests.data ?? []).some((r) => r.feature === feature) || request.isSuccess;
  if (pending) {
    return (
      <p role="status" className="text-small text-muted">
        Açılma talebiniz platform ekibine iletildi.
      </p>
    );
  }
  if (!open) {
    return (
      <Button size={compact ? 'sm' : 'md'} variant="secondary" onClick={() => setOpen(true)}>
        <Send className="size-4" aria-hidden="true" />
        Açtırmak istiyorum
      </Button>
    );
  }
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        request.mutate({ feature, note: note.trim() || undefined });
      }}
    >
      <FormField label="Not (isteğe bağlı)" hint="Neden ihtiyaç duyduğunuzu kısaca yazabilirsiniz.">
        <Textarea value={note} maxLength={500} rows={2} onChange={(e) => setNote(e.target.value)} />
      </FormField>
      {request.isError && <Alert tone="danger">{errorMessage(request.error)}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={request.isPending}>
          Talebi gönder
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Vazgeç
        </Button>
      </div>
    </form>
  );
}

/**
 * Kapali ozellik gorunumu: kapali bir ekrana / sekmeye dogrudan adresle gelindiginde gosterilir.
 * Ozellikler yuklenirken bos kalir (yanlis "kapali" mesaji gostermemek icin).
 */
export function FeatureDisabledNotice({ feature, title }: { feature: FeatureKey; title?: string }) {
  const { status } = useSiteFeatures();
  const label = useFeatureLabel(feature);
  if (status === 'loading') return <div role="status" aria-label="Yükleniyor" className="h-24" />;
  return (
    <Card className="flex flex-col items-start gap-3">
      <CardTitle className="flex items-center gap-2">
        <Lock className="size-5 text-muted" aria-hidden="true" />
        {title ?? label}
      </CardTitle>
      <p className="text-small text-muted">
        {status === 'error'
          ? 'Site ayarları şu an yüklenemedi. Lütfen biraz sonra tekrar deneyin.'
          : 'Bu özellik siteniz için kapalı. Açılması için platform ekibine talep gönderebilirsiniz.'}
      </p>
      {status !== 'error' && <RequestFeatureButton feature={feature} />}
    </Card>
  );
}

/** Adim 4b: kapali ozellik nedeniyle Genel Bakis'a yonlendirmede tasinan konum durumu. */
export type FeatureRedirectState = { featureDisabled?: FeatureKey };

export function isFeatureRedirectState(state: unknown): state is { featureDisabled: FeatureKey } {
  return !!state && typeof state === 'object' && typeof (state as FeatureRedirectState).featureDisabled === 'string';
}

/**
 * Adim 4b: kapali bir ekrana / sekmeye dogrudan adresle gelinip Genel Bakis'a yonlendirildiginde,
 * acilis sayfasinin ustunde nazik bir bilgi notu (kapatilabilir) ve yoneticiye "Açtırmak istiyorum".
 */
export function FeatureRedirectNotice({ feature, onDismiss, homeLabel = 'Genel Bakış' }: { feature: FeatureKey; onDismiss: () => void; homeLabel?: string }) {
  const label = useFeatureLabel(feature);
  return (
    <div className="mb-6">
      <Alert tone="info">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p>
            <strong>{label}</strong> siteniz için kapalı olduğundan {homeLabel} sayfasına yönlendirildiniz.
          </p>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <RequestFeatureButton feature={feature} compact />
            <Button size="sm" variant="ghost" onClick={onDismiss}>
              Tamam
            </Button>
          </div>
        </div>
      </Alert>
    </div>
  );
}

/** Duzen (layout) icinde: yonlendirme durumu varsa bilgi notunu gosterir; "Tamam" durumu temizler. */
export function FeatureRedirectBanner() {
  const location = useLocation();
  const navigate = useNavigate();
  if (!isFeatureRedirectState(location.state)) return null;
  return (
    <FeatureRedirectNotice
      feature={location.state.featureDisabled}
      homeLabel={location.pathname.startsWith('/app') ? 'Ana Sayfa' : 'Genel Bakış'}
      onDismiss={() => void navigate(`${location.pathname}${location.search}`, { replace: true, state: null })}
    />
  );
}
