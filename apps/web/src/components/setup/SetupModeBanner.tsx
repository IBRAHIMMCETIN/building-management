import { Wrench } from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { Alert, Button } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import { useContexts } from '@/hooks/useContexts';
import { errorMessage } from '@/lib/api/errors';
import { PLATFORM_HOME } from '@/types/roles';

/**
 * Adim 6: platform yoneticisi kurulumdaki bir sitede gecici yonetici olarak calisirken her ekranin
 * ustunde. Hangi sitede oldugunu, islemlerin denetime yazildigini gosterir ve platform paneline
 * donus saglar. Gorunurluk sunucudan: `GET /api/me/contexts` -> `isPlatformAdmin` + aktif rol.
 */
export function SetupModeBanner() {
  const { user, canLeaveApartmentContext, leaveApartmentContext } = useAuth();
  const contexts = useContexts();
  const navigate = useNavigate();
  const leave = useMutation({
    mutationFn: () => leaveApartmentContext(),
    onSuccess: () => navigate(PLATFORM_HOME, { replace: true }),
  });

  const data = contexts.data;
  if (!data?.isPlatformAdmin || !user?.apartmentId || user.role === 'platform_admin') return null;
  const site = data.contexts.find((c) => c.apartmentId === user.apartmentId && c.setup);

  return (
    <div role="status" className="flex flex-col gap-2 border-b border-accent/30 bg-accent/10 px-4 py-2 text-small md:px-8">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Wrench className="size-4 shrink-0 text-accent" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <strong>Kurulum modu:</strong> {site?.apartmentName ?? user.apartmentId} · platform yöneticisi olarak geçici yönetici yetkisiyle
          çalışıyorsunuz · her işlem sitenin denetim günlüğüne yazılıyor
        </span>
        {canLeaveApartmentContext && (
          <Button size="sm" variant="secondary" loading={leave.isPending} onClick={() => leave.mutate()}>
            Platform paneline dön
          </Button>
        )}
      </div>
      {leave.isError && <Alert tone="danger">{errorMessage(leave.error)}</Alert>}
    </div>
  );
}
