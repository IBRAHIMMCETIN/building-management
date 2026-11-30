import { ListChecks, Wrench } from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router';
import { Alert, Button } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import { useContexts } from '@/hooks/useContexts';
import { useSiteSetup } from '@/hooks/useSiteSetup';
import { errorMessage } from '@/lib/api/errors';
import { PLATFORM_HOME } from '@/types/roles';

const SETUP_PATH = '/admin/kurulum';

/**
 * Adim 6: kurulum asamasindaki sitede her ekranin ustunde.
 *  - Platform yoneticisi (gecici kurulum yetkisi): hangi sitede oldugu, islemlerin denetime yazildigi,
 *    "Platform paneline dön".
 *  - Sitenin kendi yoneticisi: site kurulumda, otomatik isler / bildirimler kapali.
 * Her ikisinde "Kurulum listesi" baglantisi. Gorunurluk sunucudan (`/api/me/contexts`, `/api/site-setup`).
 */
export function SetupModeBanner() {
  const { user, canLeaveApartmentContext, leaveApartmentContext } = useAuth();
  const contexts = useContexts();
  const setup = useSiteSetup();
  const navigate = useNavigate();
  const leave = useMutation({
    mutationFn: () => leaveApartmentContext(),
    onSuccess: () => navigate(PLATFORM_HOME, { replace: true }),
  });

  if (!user?.apartmentId || user.role === 'platform_admin') return null;
  // Token'daki `setup_grant` ilk render'da bilinir (F5 sonrasi bant kaybolmaz); baglam listesi yedektir.
  const platformSetup = Boolean(user.setupGrant || contexts.data?.isPlatformAdmin);
  const inSetup = platformSetup || setup.data?.mode === 'setup';
  if (!inSetup) return null;
  const site = contexts.data?.contexts.find((c) => c.apartmentId === user.apartmentId);

  return (
    <div role="status" className="flex flex-col gap-2 border-b border-accent/30 bg-accent/10 px-4 py-2 text-small md:px-8">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Wrench className="size-4 shrink-0 text-accent" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          {platformSetup ? (
            <>
              <strong>Kurulum modu:</strong> {site?.apartmentName ?? 'kurulumdaki site'} · platform yöneticisi olarak geçici yönetici yetkisiyle
              çalışıyorsunuz · her işlem sitenin denetim günlüğüne yazılıyor
            </>
          ) : (
            <>
              <strong>Site kurulum aşamasında:</strong> otomatik aidat, hatırlatmalar ve sakin bildirimleri kurulum tamamlanınca başlar
            </>
          )}
        </span>
        {inSetup && (
          <Link to={SETUP_PATH} className="inline-flex items-center gap-1 font-medium underline underline-offset-4">
            <ListChecks className="size-4" aria-hidden="true" />
            Kurulum listesi
          </Link>
        )}
        {platformSetup && canLeaveApartmentContext && (
          <Button size="sm" variant="secondary" loading={leave.isPending} onClick={() => leave.mutate()}>
            Platform paneline dön
          </Button>
        )}
      </div>
      {leave.isError && <Alert tone="danger">{errorMessage(leave.error)}</Alert>}
    </div>
  );
}
