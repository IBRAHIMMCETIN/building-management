import { ArrowRight, History } from 'lucide-react';
import { Link } from 'react-router';
import { Alert, Button, Card, CardTitle, Skeleton } from '@/components/ui';
import { useRecentActivity } from '@/hooks/useSecurity';
import { errorMessage } from '@/lib/api/errors';
import { plainActionLabel, roleLabel } from '@/lib/audit/labels';
import { formatDateTime } from '@/lib/dates';

/**
 * Son hareketler: denetim gunlugunun en yeni kayitlari, sade (islem adi, rol, zaman). Kisi adi,
 * gerekce ve kayit ayrintisi gosterilmez; ayrinti icin Denetim Gunlugu. Okuma rolu yoksa kart yok.
 */
export function RecentActivityCard() {
  const { enabled, query: q } = useRecentActivity(8);
  if (!enabled) return null;

  return (
    <Card className="flex flex-col gap-3">
      <CardTitle className="flex items-center gap-2">
        <History className="size-5 text-muted" aria-hidden="true" />
        Son hareketler
      </CardTitle>
      {q.isPending ? (
        <div role="status" aria-label="Son hareketler yükleniyor" className="flex flex-col gap-2">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-4 w-3/5" />
        </div>
      ) : q.isError ? (
        <div className="flex flex-col items-start gap-3">
          <Alert tone="danger">{errorMessage(q.error)}</Alert>
          <Button variant="secondary" onClick={() => void q.refetch()}>
            Tekrar dene
          </Button>
        </div>
      ) : q.data.length === 0 ? (
        <p className="text-small text-muted">Henüz kayıtlı işlem yok.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border text-small" aria-label="Son hareketler">
          {q.data.map((e) => (
            <li key={e.seq} className="flex items-baseline justify-between gap-3 py-2 first:pt-0 last:pb-0">
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{plainActionLabel(e.action)}</span>
                <span className="text-xs text-muted">
                  {roleLabel(e.actor.role)}
                  {e.actor.supportSessionId ? ' · destek' : ''}
                </span>
              </span>
              <time dateTime={e.at} className="shrink-0 text-xs text-muted tabular-nums">
                {formatDateTime(e.at)}
              </time>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-auto border-t border-border pt-3">
        <Link to="/admin/audit" className="inline-flex items-center gap-1 text-small font-medium text-accent underline-offset-4 hover:underline">
          Denetim günlüğünün tamamı
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
    </Card>
  );
}
