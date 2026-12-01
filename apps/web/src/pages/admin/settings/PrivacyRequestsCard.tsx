import {
  PRIVACY_REQUEST_STATUS_LABELS,
  PRIVACY_REQUEST_TYPE_LABELS,
  type PrivacyRequest,
  isOpenRequest,
  requestDeadline,
} from '@bm/shared/api/privacy';
import { Inbox } from 'lucide-react';
import { useState } from 'react';
import { Alert, Badge, Button, Card, CardTitle, FormField, Select, Skeleton, Textarea } from '@/components/ui';
import { useRespondPrivacyRequest, useSitePrivacyRequests } from '@/hooks/usePrivacy';
import { errorMessage } from '@/lib/api/errors';
import { formatDate } from '@/lib/dates';

/** Sure rozeti: 20. gunden itibaren uyari, 30. gunde gecikme (KVKK m.13). */
export function DeadlineBadge({ createdAt, now = new Date() }: { createdAt: string; now?: Date }) {
  const d = requestDeadline(createdAt, now);
  if (d.level === 'overdue') return <Badge tone="danger">Süre doldu ({d.daysElapsed}. gün)</Badge>;
  if (d.level === 'warning') return <Badge tone="warning">{d.daysLeft} gün kaldı</Badge>;
  return <Badge>{d.daysLeft} gün kaldı</Badge>;
}

function RespondForm({ request, onDone }: { request: PrivacyRequest; onDone: () => void }) {
  const respond = useRespondPrivacyRequest();
  const [status, setStatus] = useState<'in_review' | 'answered' | 'rejected'>('answered');
  const [response, setResponse] = useState('');
  const needsText = status !== 'in_review';
  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        respond.mutate(
          { requestId: request.requestId, status, ...(response.trim() ? { response: response.trim() } : {}), expectedVersion: request.version },
          { onSuccess: onDone },
        );
      }}
    >
      <FormField label="Sonuç">
        <Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="answered">Yanıtlandı</option>
          <option value="rejected">Reddedildi (gerekçeli)</option>
          <option value="in_review">İnceleniyor (henüz yanıt yok)</option>
        </Select>
      </FormField>
      <FormField label={status === 'rejected' ? 'Ret gerekçesi' : 'Yanıt'} hint="Başvuru sahibi bu metni Hesabım → Kişisel verilerim’de görür.">
        <Textarea rows={4} maxLength={4000} value={response} onChange={(e) => setResponse(e.target.value)} />
      </FormField>
      {respond.isError && <Alert tone="danger">{errorMessage(respond.error)}</Alert>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" loading={respond.isPending} disabled={needsText && response.trim().length < 10}>
          Kaydet
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Vazgeç
        </Button>
      </div>
    </form>
  );
}

/**
 * Adim 8-5: yonetici "KVKK başvuruları" (veri sorumlusu site yonetimi). Yasal sure 30 gun; 20. gunden
 * itibaren uyari. Silme talebinde ayrilan kisi "Ayrılan kişiler" kartindan anonimlestirilir.
 */
export function PrivacyRequestsCard() {
  const list = useSitePrivacyRequests();
  const [responding, setResponding] = useState<string>();
  const items = list.data?.items ?? [];
  const open = items.filter((r) => isOpenRequest(r.status));
  return (
    <Card className="flex flex-col gap-4">
      <CardTitle className="flex items-center gap-2">
        <Inbox className="size-5 text-muted" aria-hidden="true" />
        KVKK başvuruları
        {open.length > 0 && <Badge tone="warning">{open.length} açık</Badge>}
      </CardTitle>
      <p className="text-small text-muted">
        Sakinlerin ve çalışanların kişisel verileriyle ilgili başvuruları (bilgi, düzeltme, silme, itiraz). Yasal süre 30 gündür; yanıt
        başvuru sahibine uygulamada gösterilir.
      </p>
      {list.isPending && <Skeleton className="h-16" />}
      {list.isError && <Alert tone="danger">{errorMessage(list.error)}</Alert>}
      {list.data && items.length === 0 && <p className="text-small text-muted">Başvuru yok.</p>}
      {items.length > 0 && (
        <ul className="flex flex-col divide-y divide-border" aria-label="KVKK başvuruları">
          {items.map((r) => (
            <li key={r.requestId} className="flex flex-col gap-2 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-small font-medium">{r.requesterName ?? 'Başvuru sahibi'}</span>
                <Badge>{PRIVACY_REQUEST_TYPE_LABELS[r.type]}</Badge>
                <Badge tone={isOpenRequest(r.status) ? 'accent' : 'neutral'}>{PRIVACY_REQUEST_STATUS_LABELS[r.status]}</Badge>
                {isOpenRequest(r.status) && <DeadlineBadge createdAt={r.createdAt} />}
                <span className="text-small text-muted">{formatDate(r.createdAt.slice(0, 10))}</span>
              </div>
              <p className="text-small whitespace-pre-line">{r.description}</p>
              {r.response && <p className="text-small text-muted whitespace-pre-line">Yanıt: {r.response}</p>}
              {isOpenRequest(r.status) &&
                (responding === r.requestId ? (
                  <RespondForm request={r} onDone={() => setResponding(undefined)} />
                ) : (
                  <div>
                    <Button size="sm" variant="secondary" onClick={() => setResponding(r.requestId)}>
                      Yanıtla
                    </Button>
                  </div>
                ))}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
