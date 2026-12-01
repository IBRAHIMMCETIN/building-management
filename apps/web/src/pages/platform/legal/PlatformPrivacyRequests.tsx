import { PRIVACY_REQUEST_STATUS_LABELS, PRIVACY_REQUEST_TYPES, PRIVACY_REQUEST_TYPE_LABELS, type PrivacyRequestType, isOpenRequest } from '@bm/shared/api/privacy';
import { useState } from 'react';
import { Alert, Badge, Button, Card, FormField, Input, Select, Skeleton, Textarea } from '@/components/ui';
import { usePlatformApartments } from '@/hooks/usePlatform';
import { useCreateManualPrivacyRequest, usePlatformPrivacyRequests } from '@/hooks/usePrivacy';
import { errorMessage } from '@/lib/api/errors';
import type { PlatformPrivacyRequest } from '@/lib/api/privacy';
import { formatDate } from '@/lib/dates';

function LevelBadge({ r }: { r: PlatformPrivacyRequest }) {
  if (!isOpenRequest(r.status)) return <Badge>{PRIVACY_REQUEST_STATUS_LABELS[r.status]}</Badge>;
  if (r.level === 'overdue') return <Badge tone="danger">Süre doldu · {r.daysElapsed}. gün</Badge>;
  if (r.level === 'warning') return <Badge tone="warning">{r.daysLeft} gün kaldı</Badge>;
  return <Badge tone="accent">{r.daysLeft} gün kaldı</Badge>;
}

/** Uygulama disindan (e-posta / KEP / dilekce) gelen basvurunun kaydi; yasal sure basvurunun ulastigi gunden isler. */
function ManualRequestForm() {
  const apartments = usePlatformApartments();
  const create = useCreateManualPrivacyRequest();
  const [apartmentId, setApartmentId] = useState('');
  const [type, setType] = useState<PrivacyRequestType>('info');
  const [requesterName, setRequesterName] = useState('');
  const [requesterContact, setRequesterContact] = useState('');
  const [receivedAt, setReceivedAt] = useState('');
  const [description, setDescription] = useState('');
  const valid = apartmentId && requesterName.trim().length >= 2 && description.trim().length >= 5;
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate(
          {
            apartmentId,
            type,
            description: description.trim(),
            requesterName: requesterName.trim(),
            ...(requesterContact.trim() ? { requesterContact: requesterContact.trim() } : {}),
            ...(receivedAt ? { receivedAt } : {}),
          },
          {
            onSuccess: () => {
              setDescription('');
              setRequesterName('');
              setRequesterContact('');
              setReceivedAt('');
            },
          },
        );
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Site">
          <Select value={apartmentId} onChange={(e) => setApartmentId(e.target.value)}>
            <option value="">Site seçin</option>
            {(apartments.data?.items ?? []).map((a) => (
              <option key={a.siteId} value={a.siteId}>
                {a.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Konu">
          <Select value={type} onChange={(e) => setType(e.target.value as PrivacyRequestType)}>
            {PRIVACY_REQUEST_TYPES.map((t) => (
              <option key={t} value={t}>
                {PRIVACY_REQUEST_TYPE_LABELS[t]}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Başvuran">
          <Input value={requesterName} maxLength={120} onChange={(e) => setRequesterName(e.target.value)} />
        </FormField>
        <FormField label="İletişim (isteğe bağlı)">
          <Input value={requesterContact} maxLength={200} onChange={(e) => setRequesterContact(e.target.value)} />
        </FormField>
        <FormField label="Başvurunun ulaştığı gün" hint="Boşsa bugün. Yasal süre bu günden işler.">
          <Input type="date" value={receivedAt} onChange={(e) => setReceivedAt(e.target.value)} />
        </FormField>
      </div>
      <FormField label="Başvuru özeti">
        <Textarea rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
      </FormField>
      {create.isError && <Alert tone="danger">{errorMessage(create.error)}</Alert>}
      {create.isSuccess && <Alert tone="success">Başvuru kaydedildi; sitenin yöneticisi KVKK başvuruları kartında görür.</Alert>}
      <div>
        <Button type="submit" size="sm" disabled={!valid} loading={create.isPending}>
          Başvuruyu kaydet
        </Button>
      </div>
    </form>
  );
}

/**
 * Adim 8-5: platform KVKK basvurulari (tum siteler). Yanitlayan site yonetimidir (veri sorumlusu);
 * platform sureyi izler: 20. gunden itibaren uyari, 30. gunde gecikme (ayrica CloudWatch alarmi).
 */
export function PlatformPrivacyRequests() {
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const list = usePlatformPrivacyRequests(filter);
  const [adding, setAdding] = useState(false);
  const items = list.data?.items ?? [];
  const overdue = items.filter((r) => isOpenRequest(r.status) && r.level === 'overdue').length;
  const warning = items.filter((r) => isOpenRequest(r.status) && r.level === 'warning').length;
  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-body font-semibold">KVKK başvuruları</h2>
        <div className="flex gap-2">
          <Select aria-label="Filtre" value={filter} onChange={(e) => setFilter(e.target.value as 'open' | 'all')} className="w-40">
            <option value="open">Açık olanlar</option>
            <option value="all">Tümü</option>
          </Select>
          <Button size="sm" variant="secondary" className="shrink-0 whitespace-nowrap" onClick={() => setAdding((v) => !v)}>
            {adding ? 'Kapat' : 'Uygulama dışı başvuru ekle'}
          </Button>
        </div>
      </div>
      {overdue > 0 && <Alert tone="danger">{overdue} başvuru 30 günlük yasal süreyi aştı. Sitenin yöneticisiyle hemen iletişime geçin.</Alert>}
      {warning > 0 && <Alert tone="warning">{warning} başvurunun süresinin dolmasına 10 günden az kaldı.</Alert>}
      {adding && <ManualRequestForm />}
      {list.isPending && <Skeleton className="h-16" />}
      {list.isError && <Alert tone="danger">{errorMessage(list.error)}</Alert>}
      {list.data && items.length === 0 && <p className="text-small text-muted">{filter === 'open' ? 'Açık başvuru yok.' : 'Başvuru yok.'}</p>}
      {items.length > 0 && (
        <ul className="flex flex-col divide-y divide-border" aria-label="KVKK başvuruları listesi">
          {items.map((r) => (
            <li key={`${r.apartmentId}-${r.requestId}`} className="flex flex-col gap-1 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-small font-medium">{r.siteName ?? r.apartmentId}</span>
                <Badge>{PRIVACY_REQUEST_TYPE_LABELS[r.type]}</Badge>
                <LevelBadge r={r} />
                {r.channel === 'manual' && <Badge>Uygulama dışı</Badge>}
                <span className="text-small text-muted">{formatDate(r.createdAt.slice(0, 10))}</span>
              </div>
              <p className="text-small text-muted">{r.requesterName ?? 'Başvuru sahibi'}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
