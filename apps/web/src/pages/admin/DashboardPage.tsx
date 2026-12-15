import { ChartColumn } from 'lucide-react';
import { Alert, Button, Card, CardTitle, Skeleton } from '@/components/ui';
import { useSiteFeatures } from '@/context/SiteFeaturesContext';
import { useAuth } from '@/hooks/useAuth';
import { useDashboardPending } from '@/hooks/useDashboardPending';
import { useFinancePermissions } from '@/hooks/useFinance';
import { useFinanceDashboard } from '@/hooks/useFinancePeriods';
import { useTicketBoard, useTicketPermissions } from '@/hooks/useTickets';
import { errorMessage } from '@/lib/api/errors';
import { formatDate } from '@/lib/dates';
import { ROLE_LABELS } from '@/types/roles';
import { KpiStrip } from './dashboard/KpiStrip';
import { DuesReminder } from './dashboard/DuesReminder';
import { CHART_BLOCK_HEIGHT } from './dashboard/MonthlyBarsChart';
import { MonthBreakdownCard } from './dashboard/MonthBreakdownCard';
import { PendingCard } from './dashboard/PendingCard';
import { QuickActions } from './dashboard/QuickActions';
import { RecentActivityCard } from './dashboard/RecentActivityCard';
import { TrendCard } from './dashboard/TrendCard';

const istanbulToday = (now: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(now);

/**
 * Genel Bakis (/admin). Finans rolleri (yonetici, yonetim firmasi, denetci): gostergeler, 12 aylik
 * tahakkuk / tahsilat ve gelir / gider, bekleyen isler, ayin dagilimi, son hareketler. Her kart kendi
 * sorgusunu okur; biri okunamazsa yalnizca o kart hata gosterir. Kapali modullerin kalemleri ve
 * sorgulari yoktur. Borclu / sakin adi bu ekranda hic gosterilmez (ortak ekranda acik kalabilir).
 * Diger roller (bina gorevlisi, guvenlik): aktif baglam ve kendi bekleyen isleri.
 */
export function DashboardPage({ now = new Date() }: { now?: Date }) {
  const { canRead } = useFinancePermissions();
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-title font-bold tracking-tight">Genel Bakış</h1>
          <p className="text-small text-muted">
            {formatDate(istanbulToday(now))} itibarıyla {canRead ? 'aidat, kasa ve bekleyen işler.' : 'bekleyen işleriniz.'}
          </p>
        </div>
        <QuickActions />
      </div>
      {canRead ? <ManagerOverview now={now} /> : <FieldOverview now={now} />}
    </div>
  );
}

function ManagerOverview({ now }: { now: Date }) {
  const finance = useFinanceDashboard();
  const { canSeeBoard } = useTicketPermissions();
  const board = useTicketBoard(canSeeBoard);
  const pending = useDashboardPending(now);
  // Adim 4b: kapali modulun verisi Genel Bakis'ta gorunmez (butce karti, son hareketler / denetim).
  const { isEnabled } = useSiteFeatures();
  const budget = isEnabled('finance.budget') && finance.data ? finance.data.budget : undefined;
  const auditOn = isEnabled('modules.auditLog');

  return (
    <div className="flex flex-col gap-5">
      {finance.data && <DuesReminder thisMonth={finance.data.thisMonth} />}
      <KpiStrip finance={finance} {...(canSeeBoard ? { board } : {})} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        {finance.isPending ? (
          <Card className="flex flex-col gap-4">
            <CardTitle className="flex items-center gap-2">
              <ChartColumn className="size-5 text-muted" aria-hidden="true" />
              Son 12 ay
            </CardTitle>
            {/* Grafik blogu kadar yuksek: veri gelince yerlesim kaymaz. */}
            <div role="status" aria-label="Grafik yükleniyor">
              <Skeleton className="w-full" style={{ height: CHART_BLOCK_HEIGHT }} />
            </div>
          </Card>
        ) : finance.isError ? (
          <Card className="flex flex-col items-start gap-3">
            <CardTitle className="flex items-center gap-2">
              <ChartColumn className="size-5 text-muted" aria-hidden="true" />
              Son 12 ay
            </CardTitle>
            <Alert tone="danger">{errorMessage(finance.error)}</Alert>
            <Button variant="secondary" onClick={() => void finance.refetch()}>
              Tekrar dene
            </Button>
          </Card>
        ) : (
          <TrendCard data={finance.data} />
        )}
        <PendingCard items={pending.items} isPending={pending.isPending} isLoadingMore={pending.isLoadingMore} failed={pending.failed} lockedThrough={pending.lockedThrough} />
      </div>
      <div className={auditOn ? 'grid gap-5 lg:grid-cols-2' : 'grid gap-5'}>
        <MonthBreakdownCard {...(budget ? { budget } : {})} now={now} />
        {auditOn && <RecentActivityCard />}
      </div>
    </div>
  );
}

/** Bina gorevlisi / guvenlik: aktif baglam ve (gorebildigi) ariza / bakim / ekipman isleri. */
function FieldOverview({ now }: { now: Date }) {
  const pending = useDashboardPending(now);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <ContextCard />
      {pending.enabled && <PendingCard items={pending.items} isPending={pending.isPending} isLoadingMore={pending.isLoadingMore} failed={pending.failed} />}
    </div>
  );
}

function ContextCard() {
  const { user } = useAuth();
  return (
    <Card>
      <CardTitle>Aktif bağlam</CardTitle>
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-small">
        <dt className="text-muted">Rol</dt>
        <dd>{user?.role ? ROLE_LABELS[user.role] : '—'}</dd>
        <dt className="text-muted">Apartman</dt>
        <dd>
          <code>{user?.apartmentId ?? '—'}</code>
        </dd>
      </dl>
    </Card>
  );
}
