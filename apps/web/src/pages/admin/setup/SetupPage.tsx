import { CheckCircle2, Circle, CircleCheckBig, Flag, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Alert, Badge, Button, Card, CardTitle, Input, Skeleton } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import { useContexts } from '@/hooks/useContexts';
import { useCompleteSiteSetup, useSetupStepConfirmation, useSiteSetup } from '@/hooks/useSiteSetup';
import { errorMessage } from '@/lib/api/errors';
import { SETUP_STEP_INFO, type SetupStep } from '@/lib/api/siteSetup';
import { formatTRY } from '@/lib/money';
import { dayWithSuffix } from '@/lib/turkishDay';
import { PLATFORM_HOME } from '@/types/roles';
import { DuesSetupCard } from './DuesSetupCard';
import { InviteCard } from './InviteCard';

/** Adimin kisa durum ozeti (sayilar; kisisel veri yok). */
export function stepSummary(step: SetupStep): string | null {
  const d = step.detail;
  switch (step.key) {
    case 'units':
      return `${d.units ?? 0} aktif daire`;
    case 'people':
      return `${d.people ?? 0} kişi · maliki olmayan daire: ${d.unitsWithoutOwner ?? 0}`;
    case 'openingBalances':
      return `${d.balances ?? 0} açılış bakiyesi`;
    case 'duesPlan':
      return d.enabled ? `Aylık ${formatTRY(Number(d.totalAmount ?? 0))} · son ödeme ayın ${dayWithSuffix(Number(d.dueDayOfMonth ?? 1))}` : 'Otomatik aidat kapalı';
    case 'bank':
      return d.residentVisible ? 'IBAN sakinlere gösteriliyor' : `${d.accounts ?? 0} hesapta IBAN var, sakinlere gösterilen yok`;
    case 'team':
      return `${d.managers ?? 0} yönetici`;
    case 'residentInvite':
      if (!d.invited && d.loggedIn && !d.notInvited) return `Davet gerekmiyor: ${d.loggedIn} sakin zaten giriş yaptı, davet edilecek kimse kalmadı`;
      return `${d.invited ?? 0} kişiye davet gönderildi`;
    default:
      return null;
  }
}

function StatusIcon({ status }: { status: SetupStep['status'] }) {
  if (status === 'done') return <CircleCheckBig className="size-5 shrink-0 text-success" aria-label="Tamam" />;
  if (status === 'confirmed') return <CheckCircle2 className="size-5 shrink-0 text-accent" aria-label="Onaylandı" />;
  return <Circle className="size-5 shrink-0 text-muted" aria-label="Bekliyor" />;
}

function StepRow({ step, index }: { step: SetupStep; index: number }) {
  const info = SETUP_STEP_INFO[step.key];
  const confirm = useSetupStepConfirmation();
  const [note, setNote] = useState('');
  const [asking, setAsking] = useState(false);
  const summary = stepSummary(step);

  return (
    <li className="flex flex-col gap-2 py-4" aria-label={info.title}>
      <div className="flex items-start gap-3">
        <StatusIcon status={step.status} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 font-medium">
            {index + 1}. {info.title}
            {!step.required && <Badge>İsteğe bağlı</Badge>}
            {step.status === 'confirmed' && <Badge tone="accent">Onaylandı</Badge>}
          </p>
          <p className="text-small text-muted">{info.description}</p>
          {summary && <p className="text-small">{summary}</p>}
          {step.confirmation?.note && <p className="text-small text-muted">Not: {step.confirmation.note}</p>}
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          {info.to && step.status !== 'done' && (
            <Link to={info.to} className="inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-md border border-border-strong px-3 text-small font-medium hover:bg-surface-muted">
              {info.action ?? 'Aç'}
            </Link>
          )}
          {step.confirmable && step.status === 'todo' && !asking && (
            <Button size="sm" variant="secondary" className="shrink-0 whitespace-nowrap" onClick={() => setAsking(true)}>
              {info.confirmLabel ?? 'Onayla'}
            </Button>
          )}
          {step.status === 'confirmed' && (
            <Button size="sm" variant="ghost" className="shrink-0 whitespace-nowrap" loading={confirm.isPending} onClick={() => confirm.mutate({ key: step.key, on: false })}>
              <Undo2 className="size-4" aria-hidden="true" />
              Geri al
            </Button>
          )}
        </div>
      </div>
      {asking && (
        <div className="flex flex-col gap-2 pl-8 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <Input placeholder="Not (isteğe bağlı)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          </div>
          <div className="flex shrink-0 flex-wrap justify-end gap-2">
            <Button size="sm" variant="ghost" className="shrink-0 whitespace-nowrap" onClick={() => setAsking(false)}>
              Vazgeç
            </Button>
            <Button
              size="sm"
              className="shrink-0 whitespace-nowrap"
              loading={confirm.isPending}
              onClick={() => confirm.mutate({ key: step.key, on: true, note: note.trim() || undefined }, { onSuccess: () => setAsking(false) })}
            >
              {info.confirmLabel ?? 'Onayla'}
            </Button>
          </div>
        </div>
      )}
      {confirm.isError && <Alert tone="danger">{errorMessage(confirm.error)}</Alert>}
      {step.key === 'duesPlan' && step.status !== 'done' && (
        <div className="pl-8">
          <DuesSetupCard />
        </div>
      )}
      {step.key === 'residentInvite' && (
        <div className="pl-8">
          <InviteCard />
        </div>
      )}
    </li>
  );
}

/**
 * Adim 6-2 / 6-3: yonetici panelinde "Kurulum" kontrol listesi. Adimlar mevcut veriden kendiliginden
 * isaretlenir; bos kalabilecekler gerekceyle onaylanir. "Kurulumu tamamla" siteyi canliya alir
 * (zamanlanmis isler ve bildirimler acilir) ve platformun gecici kurulum yetkisini bitirir.
 */
export function SetupPage() {
  const progress = useSiteSetup();
  const complete = useCompleteSiteSetup();
  const contexts = useContexts();
  const { canLeaveApartmentContext, leaveApartmentContext } = useAuth();
  const navigate = useNavigate();
  const [sure, setSure] = useState(false);

  if (progress.isPending) {
    return (
      <div role="status" aria-label="Kurulum yükleniyor" className="flex flex-col gap-3">
        <Skeleton className="h-8 w-1/3" />
        <Skeleton className="h-40" />
      </div>
    );
  }
  if (progress.isError) return <Alert tone="danger">{errorMessage(progress.error)}</Alert>;

  const data = progress.data;
  if (data.mode === 'live') {
    return (
      <div className="flex max-w-3xl flex-col gap-4">
        <h1 className="text-title font-bold tracking-tight">Kurulum</h1>
        <Alert tone="success">Bu sitenin kurulumu tamamlandı; site kullanımda.</Alert>
      </div>
    );
  }

  const doneCount = data.steps.filter((s) => s.status !== 'todo').length;
  const finish = () =>
    complete.mutate(undefined, {
      onSuccess: async () => {
        // Platform yoneticisinin kurulum yetkisi bitti: platform paneline doner.
        if (contexts.data?.isPlatformAdmin && canLeaveApartmentContext) {
          await leaveApartmentContext().catch(() => undefined);
          navigate(PLATFORM_HOME, { replace: true });
        } else {
          navigate('/admin', { replace: true });
        }
      },
    });

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div>
        <h1 className="text-title font-bold tracking-tight">Kurulum</h1>
        <p className="text-small text-muted">
          Site kurulum aşamasında: otomatik aidat, hatırlatmalar, gecikme tazminatı ve sakin bildirimleri kurulum tamamlanana kadar çalışmaz.{' '}
          {doneCount}/{data.steps.length} adım tamam.
        </p>
      </div>

      <Card>
        <ol className="flex flex-col divide-y divide-border">
          {data.steps.map((s, i) => (
            <StepRow key={s.key} step={s} index={i} />
          ))}
        </ol>
      </Card>

      <Card className="flex flex-col gap-3">
        <CardTitle className="flex items-center gap-2">
          <Flag className="size-5 text-muted" aria-hidden="true" />
          Kurulumu tamamla
        </CardTitle>
        {!data.canComplete && (
          <Alert>Önce şu adımları tamamlayın veya onaylayın: {data.blockers.map((k) => SETUP_STEP_INFO[k].title).join(', ')}.</Alert>
        )}
        {data.canComplete && (
          <>
            <p className="text-small text-muted">
              Site kullanıma açılır: otomatik aidat (açıksa ayın 1’inde), hatırlatmalar ve bildirimler başlar. Platformun geçici kurulum yetkisi
              kapanır. Bu işlem denetim günlüğüne yazılır.
            </p>
            <label className="inline-flex items-center gap-2 text-small">
              <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />
              Bilgileri kontrol ettim, site kullanıma açılsın
            </label>
          </>
        )}
        {complete.isError && <Alert tone="danger">{errorMessage(complete.error)}</Alert>}
        <div className="flex justify-end">
          <Button disabled={!data.canComplete || !sure} loading={complete.isPending} onClick={finish}>
            Kurulumu tamamla
          </Button>
        </div>
      </Card>
    </div>
  );
}
