import { ArrowRight, CalendarDays, ChevronDown, CircleCheck, ClipboardList, Landmark, Lock, Scale, Tag, Vote, Wallet, Wrench } from 'lucide-react';
import { type ComponentType, useState } from 'react';
import { Link } from 'react-router';
import { Alert, Badge, Button, Card, CardTitle, Skeleton } from '@/components/ui';
import type { PendingSourceState } from '@/hooks/useDashboardPending';
import { errorMessage } from '@/lib/api/errors';
import type { PendingArea, PendingItem, PendingTone } from '@/lib/dashboard/pending';
import { formatDate } from '@/lib/dates';

const AREA_ICON: Record<PendingArea, ComponentType<{ className?: string }>> = {
  tickets: Wrench,
  maintenance: CalendarDays,
  finance: Wallet,
  bank: Landmark,
  reservations: CalendarDays,
  tenders: Scale,
  equipment: Tag,
  assemblies: Vote,
};

/** Ikon rengi aciliyeti destekler; acil satir ayrica "Acil" rozeti tasir (renk tek basina durum degildir). */
const TONE_ICON: Record<PendingTone, string> = { danger: 'text-danger', warning: 'text-warning', info: 'text-muted' };

/** Ilk bakista gosterilen satir; fazlasi "N is daha" ile acilir (acil olanlar hep ustte). */
export const PENDING_VISIBLE = 7;

type Props = {
  items: PendingItem[];
  isPending: boolean;
  isLoadingMore: boolean;
  failed: PendingSourceState[];
  lockedThrough?: string | null;
};

/**
 * Bekleyen isler: acil once, sonra onay / eslestirme bekleyenler, sonra takip kalemleri. Her satir
 * isin acildigi ekrana gider; yalnizca sayi ve tarih (kisi adi yok).
 */
export function PendingCard({ items, isPending, isLoadingMore, failed, lockedThrough }: Props) {
  const [expanded, setExpanded] = useState(false);
  const urgent = items.filter((i) => i.tone === 'danger').length;
  const shown = expanded ? items : items.slice(0, Math.max(PENDING_VISIBLE, urgent));
  const hidden = items.length - shown.length;
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <CardTitle className="flex items-center gap-2">
          <ClipboardList className="size-5 text-muted" aria-hidden="true" />
          Bekleyen işler
        </CardTitle>
        {urgent > 0 && <Badge tone="danger">{urgent} acil</Badge>}
      </div>

      {isPending ? (
        <div role="status" aria-label="Bekleyen işler yükleniyor" className="flex flex-col gap-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-4/5" />
        </div>
      ) : items.length === 0 ? (
        failed.length === 0 &&
        !isLoadingMore && (
          <p className="flex items-center gap-2 text-small text-muted">
            <CircleCheck className="size-4 text-success" aria-hidden="true" />
            Bekleyen iş yok.
          </p>
        )
      ) : (
        <>
          <ul id="pending-list" className="flex flex-col divide-y divide-border text-small" aria-label="Bekleyen işler">
            {shown.map((p) => {
              const Icon = AREA_ICON[p.area];
              return (
                <li key={p.key}>
                  <Link to={p.to} className="flex items-center gap-3 py-2.5 hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
                    <Icon className={`size-4 shrink-0 ${TONE_ICON[p.tone]}`} aria-hidden="true" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span>{p.message}</span>
                      {p.detail && <span className="text-xs text-muted">{p.detail}</span>}
                    </span>
                    {p.tone === 'danger' && <Badge tone="danger">Acil</Badge>}
                    {p.count !== undefined && <span className="rounded-full bg-surface-muted px-2 text-xs tabular-nums">{p.count.toLocaleString('tr-TR')}</span>}
                    <ArrowRight className="size-3.5 shrink-0 text-muted" aria-hidden="true" />
                  </Link>
                </li>
              );
            })}
          </ul>
          {(hidden > 0 || expanded) && items.length > PENDING_VISIBLE && (
            <Button variant="subtle" size="sm" className="self-start" aria-expanded={expanded} aria-controls="pending-list" onClick={() => setExpanded((v) => !v)}>
              <ChevronDown className={`size-4 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
              {expanded ? 'Daha az göster' : `${hidden} iş daha göster`}
            </Button>
          )}
        </>
      )}
      {!isPending && isLoadingMore && (
        <div role="status" aria-label="Diğer bekleyen işler yükleniyor">
          <Skeleton className="h-5 w-3/4" />
        </div>
      )}

      {failed.length > 0 && (
        <div className="flex flex-col items-start gap-2">
          <Alert tone="danger">
            Okunamadı: {failed.map((f) => f.label).join(', ')}. {errorMessage(failed[0]?.error)}
          </Alert>
          <Button variant="secondary" size="sm" onClick={() => failed.forEach((f) => f.retry())}>
            Tekrar dene
          </Button>
        </div>
      )}

      {lockedThrough !== undefined && (
        <p className="mt-auto flex items-center gap-1.5 border-t border-border pt-3 text-xs text-muted">
          <Lock className="size-3.5" aria-hidden="true" />
          {lockedThrough ? `Defter ${formatDate(lockedThrough)} dahil öncesine kilitli` : 'Henüz dönem kapanışı yapılmadı'}
        </p>
      )}
    </Card>
  );
}
