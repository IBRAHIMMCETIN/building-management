import {
  PRIVACY_REQUEST_LIMITS,
  PRIVACY_REQUEST_STATUS_LABELS,
  PRIVACY_REQUEST_TYPES,
  PRIVACY_REQUEST_TYPE_LABELS,
  type PrivacyRequestType,
  isOpenRequest,
  requestDeadline,
} from '@bm/shared/api/privacy';
import { LEGAL_DOCUMENTS, type LegalDocument, type LegalDocumentKey, legalAudienceForRole, legalDocumentsFor } from '@bm/shared/legal/documents';
import { FileDown, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { LegalDocumentDialog } from '@/components/legal/LegalDocumentDialog';
import { Alert, Badge, Button, Card, CardTitle, FormField, Select, Skeleton, Textarea } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import { useCreatePrivacyRequest, useExportMine, useMyPrivacy } from '@/hooks/usePrivacy';
import { errorMessage } from '@/lib/api/errors';
import { formatDate, formatDateTime } from '@/lib/dates';

/**
 * Adim 8-5: Hesabım → "Kişisel verilerim" (aktif sitede; veri sorumlusu site yonetimi).
 *  - Metinler ve okudugum / kabul ettigim surumler
 *  - Verilerimi indir: sade PDF ozet + JSON (gunde 3; linkler 5 dk gecerli)
 *  - Basvuru: bilgi, duzeltme, silme / anonimlestirme, itiraz, diger (yasal sure 30 gun)
 * Platform yoneticisinde ve destek oturumunda gosterilmez.
 */
export function MyPrivacyCard() {
  const { user, support } = useAuth();
  const audience = legalAudienceForRole(user?.role);
  const enabled = Boolean(user?.apartmentId && audience && !support);
  if (!enabled || !audience) return null;
  return <MyPrivacyBody audience={audience} />;
}

function MyPrivacyBody({ audience }: { audience: NonNullable<ReturnType<typeof legalAudienceForRole>> }) {
  const mine = useMyPrivacy();
  const exporter = useExportMine();
  const create = useCreatePrivacyRequest();
  const [viewing, setViewing] = useState<LegalDocument | null>(null);
  const [type, setType] = useState<PrivacyRequestType>('info');
  const [description, setDescription] = useState('');
  const docs = legalDocumentsFor(audience);
  const ackOf = (key: LegalDocumentKey) => mine.data?.acknowledgements.find((a) => a.key === key);

  return (
    <Card className="flex flex-col gap-5" id="kisisel-verilerim">
      <CardTitle className="flex items-center gap-2">
        <ShieldCheck className="size-5 text-muted" aria-hidden="true" />
        Kişisel verilerim
      </CardTitle>
      <p className="text-small text-muted">
        Bu sitedeki kişisel verileriniz bakımından veri sorumlusu site yönetimidir. Verilerinizi indirebilir, düzeltilmesini veya silinmesini
        isteyebilirsiniz; başvurular en geç 30 gün içinde yanıtlanır.
      </p>

      <section className="flex flex-col gap-2" aria-labelledby="my-legal-title">
        <h3 id="my-legal-title" className="text-small font-semibold">
          Metinler
        </h3>
        <ul className="flex flex-col divide-y divide-border">
          {docs.map((d) => {
            const ack = ackOf(d.key);
            return (
              <li key={d.key} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-small font-medium">{d.title}</p>
                  <p className="text-small text-muted">
                    {ack ? `${ack.kind === 'accept' ? 'Kabul ettiniz' : 'Okudunuz'}: sürüm ${ack.version}, ${formatDateTime(ack.at)}` : `Sürüm ${d.version}`}
                  </p>
                </div>
                <Button size="sm" variant="ghost" className="shrink-0 whitespace-nowrap" onClick={() => setViewing(LEGAL_DOCUMENTS[d.key])}>
                  Görüntüle
                </Button>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="flex flex-col gap-2 border-t border-border pt-4" aria-labelledby="my-export-title">
        <h3 id="my-export-title" className="text-small font-semibold">
          Verilerimi indir
        </h3>
        <p className="text-small text-muted">
          Kimlik ve iletişim bilgileriniz, daireleriniz, ödemeleriniz, talepleriniz ve izinleriniz: okunur bir PDF özet ve makine okunur JSON
          dosyası. {mine.data ? `Bugün ${mine.data.exportsLeftToday} hakkınız kaldı.` : ''}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" loading={exporter.isPending} disabled={mine.data?.exportsLeftToday === 0} onClick={() => exporter.mutate()}>
            <FileDown className="size-4" aria-hidden="true" />
            Hazırla
          </Button>
          {exporter.data && (
            <>
              <a className="inline-flex h-8 items-center rounded-md px-3 text-small font-medium text-accent underline underline-offset-4" href={exporter.data.pdf.url}>
                PDF özeti indir
              </a>
              <a className="inline-flex h-8 items-center rounded-md px-3 text-small font-medium text-accent underline underline-offset-4" href={exporter.data.json.url}>
                JSON indir
              </a>
            </>
          )}
        </div>
        {exporter.data && <p className="text-small text-muted">Bağlantılar 5 dakika geçerlidir.</p>}
        {exporter.isError && <Alert tone="danger">{errorMessage(exporter.error)}</Alert>}
      </section>

      <section className="flex flex-col gap-3 border-t border-border pt-4" aria-labelledby="my-request-title">
        <h3 id="my-request-title" className="text-small font-semibold">
          Başvuru
        </h3>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate({ type, description: description.trim() }, { onSuccess: () => setDescription('') });
          }}
        >
          <FormField label="Konu">
            <Select value={type} onChange={(e) => setType(e.target.value as PrivacyRequestType)}>
              {PRIVACY_REQUEST_TYPES.map((t) => (
                <option key={t} value={t}>
                  {PRIVACY_REQUEST_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label="Açıklama" hint="Ne istediğinizi kısaca yazın (ör. hangi bilgi yanlış).">
            <Textarea rows={4} maxLength={PRIVACY_REQUEST_LIMITS.description} value={description} onChange={(e) => setDescription(e.target.value)} />
          </FormField>
          {create.isError && <Alert tone="danger">{errorMessage(create.error)}</Alert>}
          {create.isSuccess && <Alert tone="success">Başvurunuz site yönetimine iletildi. En geç 30 gün içinde yanıtlanır.</Alert>}
          <div>
            <Button type="submit" size="sm" loading={create.isPending} disabled={description.trim().length < 5}>
              Gönder
            </Button>
          </div>
        </form>
        {mine.isPending && <Skeleton className="h-10" />}
        {mine.data && mine.data.requests.length > 0 && (
          <ul className="flex flex-col divide-y divide-border" aria-label="Başvurularım">
            {mine.data.requests.map((r) => (
              <li key={r.requestId} className="flex flex-col gap-1 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-small font-medium">{PRIVACY_REQUEST_TYPE_LABELS[r.type]}</span>
                  <Badge tone={isOpenRequest(r.status) ? 'accent' : 'neutral'}>{PRIVACY_REQUEST_STATUS_LABELS[r.status]}</Badge>
                  <span className="text-small text-muted">
                    {formatDate(r.createdAt.slice(0, 10))}
                    {isOpenRequest(r.status) && ` · en geç ${formatDate(r.dueAt.slice(0, 10))} (${requestDeadline(r.createdAt, new Date()).daysLeft} gün)`}
                  </span>
                </div>
                {r.response && <p className="text-small whitespace-pre-line">Yanıt: {r.response}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
      <LegalDocumentDialog doc={viewing} onClose={() => setViewing(null)} />
    </Card>
  );
}
