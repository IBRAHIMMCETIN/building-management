import { type LegalDocument, draftLegalDocuments, legalDocumentsFor } from '@bm/shared/legal/documents';
import { FileDown, Scale } from 'lucide-react';
import { useState } from 'react';
import { LegalDocumentDialog } from '@/components/legal/LegalDocumentDialog';
import { Alert, Badge, Button, Card, CardTitle } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import { useBoardNotice, useSiteLegalStats } from '@/hooks/usePrivacy';
import { errorMessage } from '@/lib/api/errors';
import { ratioText } from '@/lib/api/privacy';
import { formatDate } from '@/lib/dates';
import { LEGAL_STATUS_LABELS } from '@/lib/legal/labels';

/**
 * Adim 8-1: yonetici Ayarlar → "KVKK ve metinler". Site yonetimi sakin verileri bakimindan veri
 * sorumlusudur; platform veri isleyendir. Taslak uyarisi metin durumundan otomatik gelir.
 * Adim 8-2: okundu / kabul oranlari ve panoya asilacak A4 aydinlatma duyurusu (K7; yonetici / yonetim firmasi).
 */
export function LegalSettingsCard() {
  const [viewing, setViewing] = useState<LegalDocument | null>(null);
  const docs = legalDocumentsFor('manager');
  const drafts = draftLegalDocuments(docs);
  const { user } = useAuth();
  const isManager = user?.role === 'apartment_manager' || user?.role === 'management_company';
  const stats = useSiteLegalStats(isManager);
  const notice = useBoardNotice();

  return (
    <Card className="flex flex-col gap-4">
      <CardTitle className="flex items-center gap-2">
        <Scale className="size-5 text-muted" aria-hidden="true" />
        KVKK ve metinler
      </CardTitle>
      <p className="text-small text-muted">
        Sitenizdeki sakin ve çalışan verileri bakımından <strong className="font-medium text-text">veri sorumlusu site yönetimidir</strong>; YÖNESİST,
        yönetim adına veri işleyendir. Sakinler aydınlatma metnini uygulamaya ilk girişlerinde görür.
      </p>
      {drafts.length > 0 && (
        <Alert tone="warning">Metinler taslaktır; hukuki inceleme bekleniyor. Kesin metinler yayımlandığında burada ve uygulamada kendiliğinden güncellenir.</Alert>
      )}
      <ul className="flex flex-col divide-y divide-border" aria-label="Hukuki metinler">
        {docs.map((doc) => (
          <li key={doc.key} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-small font-medium">{doc.title}</p>
              <p className="text-small text-muted">
                Sürüm {doc.version} · {formatDate(doc.updatedAt)}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Badge tone={doc.status === 'draft' ? 'warning' : 'success'}>{LEGAL_STATUS_LABELS[doc.status]}</Badge>
              <Button size="sm" variant="secondary" className="shrink-0 whitespace-nowrap" onClick={() => setViewing(doc)}>
                Görüntüle
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {isManager && (
        <section className="flex flex-col gap-3 border-t border-border pt-4" aria-labelledby="legal-stats-title">
          <h3 id="legal-stats-title" className="text-small font-semibold">
            Okundu ve kabul durumu
          </h3>
          {stats.isError && <Alert tone="danger">{errorMessage(stats.error)}</Alert>}
          {stats.data && (
            <dl className="grid gap-x-6 gap-y-1 text-small sm:grid-cols-[max-content_1fr]">
              <dt className="text-muted">Sakinler (aydınlatma okundu)</dt>
              <dd className="tabular-nums">{ratioText(stats.data.residents)}</dd>
              <dt className="text-muted">Görevliler ve denetçiler</dt>
              <dd className="tabular-nums">{ratioText(stats.data.staff)}</dd>
              <dt className="text-muted">Yöneticiler (koşullar ve sözleşme kabulü)</dt>
              <dd className="tabular-nums">{ratioText(stats.data.managerAcceptances)}</dd>
            </dl>
          )}
          <p className="text-small text-muted">
            Uygulamaya hiç girmeyen sakinler için aydınlatma duyurusunu site panosuna asın. Duyuruda isim, daire veya borç bilgisi yoktur.
          </p>
          <div>
            <Button
              variant="secondary"
              size="sm"
              className="shrink-0 whitespace-nowrap"
              loading={notice.isPending}
              onClick={() =>
                notice.mutate(undefined, {
                  onSuccess: (f) => {
                    window.open(f.url, '_blank', 'noopener');
                  },
                })
              }
            >
              <FileDown className="size-4" aria-hidden="true" />
              Pano duyurusunu indir (A4 PDF)
            </Button>
          </div>
          {notice.isError && <Alert tone="danger">{errorMessage(notice.error)}</Alert>}
        </section>
      )}
      <LegalDocumentDialog doc={viewing} onClose={() => setViewing(null)} />
    </Card>
  );
}
