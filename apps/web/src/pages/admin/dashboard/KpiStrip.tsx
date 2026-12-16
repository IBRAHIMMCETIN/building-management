import type { UseQueryResult } from '@tanstack/react-query';
import { Clock, Landmark, TrendingUp, Wrench } from 'lucide-react';
import { Alert, Button, Card, Kpi, Skeleton } from '@/components/ui';
import { errorMessage } from '@/lib/api/errors';
import { type FinanceDashboard, formatPeriod } from '@/lib/api/financePeriods';
import type { TicketBoard } from '@/lib/api/tickets';
import { COLLECTION_SERIES, formatPct, meterPct } from '@/lib/dashboard/chart';
import { formatTRY } from '@/lib/money';

/** Cozum bekleyen (SLA isleyen) talep durumlari: panonun "cozuldu" sutunu acik sayilmaz. */
const OPEN_STATUSES = new Set(['open', 'assigned', 'in_progress', 'on_hold']);

export function openTicketCount(board: Pick<TicketBoard, 'columns'>): number {
  return board.columns.filter((c) => OPEN_STATUSES.has(c.status)).reduce((s, c) => s + c.count, 0);
}

/**
 * Ust gosterge seridi: bu ay tahsilat (oran cubugu), vadesi gecmis alacak, kasa + banka, acik talep.
 * Finans ve talep panosu ayri sorgulardir: biri okunamazsa yalnizca onun kutulari hata gosterir.
 * Borclu adi yoktur; yalnizca toplam ve bolum sayisi.
 */
export function KpiStrip({ finance, board }: { finance: UseQueryResult<FinanceDashboard>; board?: UseQueryResult<TicketBoard> }) {
  const cols = board ? 'lg:grid-cols-4' : 'lg:grid-cols-3';
  return (
    <div className={`grid gap-5 sm:grid-cols-2 ${cols}`}>
      <FinanceTiles q={finance} />
      {board && <TicketTile q={board} />}
    </div>
  );
}

function FinanceTiles({ q }: { q: UseQueryResult<FinanceDashboard> }) {
  if (q.isPending) {
    return (
      <>
        {/* Gosterge kutusu yuksekligi (etiket + deger + cubuk + ayrinti): veri gelince yerlesim kaymaz. */}
        <div role="status" aria-label="Finans göstergeleri yükleniyor">
          <Skeleton className="h-44 rounded-2xl" />
        </div>
        <Skeleton className="h-44 rounded-2xl" />
        <Skeleton className="h-44 rounded-2xl" />
      </>
    );
  }
  if (q.isError) {
    return (
      <Card className="flex flex-col items-start gap-3 sm:col-span-2 lg:col-span-3">
        <Alert tone="danger">Finans göstergeleri okunamadı: {errorMessage(q.error)}</Alert>
        <Button variant="secondary" onClick={() => void q.refetch()}>
          Tekrar dene
        </Button>
      </Card>
    );
  }
  const x = q.data;
  const rate = x.thisMonth.collectionRatePct;
  return (
    <>
      <Kpi
        icon={TrendingUp}
        tone="success"
        label={`${formatPeriod(x.thisMonth.period)} tahsilatı`}
        value={rate === undefined ? formatTRY(x.thisMonth.collected) : formatPct(rate)}
        detail={x.thisMonth.charged > 0 ? `Aidat ${formatTRY(x.thisMonth.charged)} · tahsil ${formatTRY(x.thisMonth.collected)}` : 'Bu ay henüz aidat oluşturulmadı'}
      >
        {rate !== undefined && (
          <div
            role="meter"
            aria-label="Bu ay tahsilat oranı"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={meterPct(rate)}
            aria-valuetext={formatPct(rate)}
            className="my-1 h-2 w-full overflow-hidden rounded-full bg-surface-muted"
          >
            {/* Grafikteki "Tahsilat" serisiyle ayni renk (dataviz: renk varliga bagli). */}
            <div className="h-full rounded-full" style={{ width: `${meterPct(rate)}%`, background: COLLECTION_SERIES[1].color }} />
          </div>
        )}
      </Kpi>
      {/* Adim 4b sade dil: "Sakin alacakları" -> "Bekleyen aidatlar" (toplam; gecikme ayrintida). */}
      <Kpi
        icon={Clock}
        tone="primary"
        label="Bekleyen aidatlar"
        value={formatTRY(x.receivables)}
        detail={
          x.overdue > 0
            ? `${formatTRY(x.overdue)} vadesi geçmiş · ${x.overdueUnitCount.toLocaleString('tr-TR')} bağımsız bölüm gecikmede`
            : x.receivables > 0
              ? 'Vadesi geçen borç yok'
              : 'Ödenmemiş aidat yok'
        }
        warn={x.overdue > 0}
      />
      <Kpi icon={Landmark} label="Kasa + banka" value={formatTRY(x.funds.total)} detail={`Kasa ${formatTRY(x.funds.cash)} · Banka ${formatTRY(x.funds.bank)}`} />
    </>
  );
}

function TicketTile({ q }: { q: UseQueryResult<TicketBoard> }) {
  if (q.isPending) {
    return (
      <div role="status" aria-label="Talep göstergesi yükleniyor">
        <Skeleton className="h-44 rounded-2xl" />
      </div>
    );
  }
  if (q.isError) {
    return (
      <Card className="flex flex-col items-start gap-3">
        <Alert tone="danger">Arıza talepleri okunamadı: {errorMessage(q.error)}</Alert>
        <Button variant="secondary" onClick={() => void q.refetch()}>
          Tekrar dene
        </Button>
      </Card>
    );
  }
  const open = openTicketCount(q.data);
  const sla = q.data.overdueCount;
  const urgent = q.data.urgentOpenCount;
  const parts = [sla > 0 ? `${sla} SLA aşımı` : 'SLA aşımı yok', ...(urgent > 0 ? [`${urgent} acil`] : [])];
  return <Kpi icon={Wrench} tone="primary" label="Açık arıza talebi" value={open.toLocaleString('tr-TR')} detail={parts.join(' · ')} warn={sla > 0} />;
}
