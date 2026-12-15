import { LEGAL_ALL_KEYS, LEGAL_DOCUMENTS, LEGAL_DOCUMENT_HISTORY, type LegalDocument, draftLegalDocuments } from '@bm/shared/legal/documents';
import { Scale } from 'lucide-react';
import { useState } from 'react';
import { LegalDocumentDialog } from '@/components/legal/LegalDocumentDialog';
import { PlatformPrivacyRequests } from './PlatformPrivacyRequests';
import { Alert, Badge, Button, Card, Skeleton } from '@/components/ui';
import { usePlatformLegalStats } from '@/hooks/usePrivacy';
import { errorMessage } from '@/lib/api/errors';
import { ratioText } from '@/lib/api/privacy';
import { formatDate } from '@/lib/dates';
import { LEGAL_AUDIENCE_LABELS, LEGAL_STATUS_LABELS, acknowledgementText } from '@/lib/legal/labels';

/**
 * Adim 8-1: platform "Hukuki metinler". Metinler kodda tek kaynaktadir (packages/shared/src/legal/
 * documents.ts); bu ekran durumlarini, surum gecmisini ve kimden onay istendigini gosterir. Metin bu
 * ekrandan duzenlenmez: kesin metin avukat incelemesinden sonra dagitimla gelir
 * (docs/runbooks/hukuki-metin-guncelleme.md). Adim 8-2: site bazinda okundu / kabul sayilari.
 */
export function PlatformLegalPage() {
  const [viewing, setViewing] = useState<LegalDocument | null>(null);
  const docs = LEGAL_ALL_KEYS.map((k) => LEGAL_DOCUMENTS[k]);
  const drafts = draftLegalDocuments(docs);
  const stats = usePlatformLegalStats();

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="inline-flex items-center gap-2 text-title font-bold tracking-tight">
          <Scale className="size-5" aria-hidden="true" />
          Hukuki metinler
        </h1>
        <p className="text-small text-muted">
          KVKK aydınlatma metni, gizlilik politikası, kullanım koşulları ve veri işleme sözleşmesi. Sitelerde veri sorumlusu site yönetimi, platform
          veri işleyendir. Metinler bu ekrandan düzenlenmez; değişiklik yeni sürüm olarak yayımlanır ve eski sürümler saklanır.
        </p>
      </div>

      {drafts.length > 0 && (
        <Alert tone="warning">
          <strong className="font-semibold">{drafts.length} metin taslak.</strong> Hukuki inceleme (yol haritası Adım 12) tamamlanana kadar kullanıcılara
          “Taslak” uyarısıyla gösterilir. Kesin metin gelince sürüm yükseltilip durum “Kesin” yapılır.
        </Alert>
      )}

      <ul className="flex flex-col gap-4" aria-label="Hukuki metinler">
        {docs.map((doc) => (
          <li key={doc.key}>
            <Card className="flex flex-col gap-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <h2 className="text-body font-semibold">{doc.title}</h2>
                  <p className="text-small text-muted">
                    Sürüm {doc.version} · {formatDate(doc.updatedAt)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge tone={doc.status === 'draft' ? 'warning' : 'success'}>{LEGAL_STATUS_LABELS[doc.status]}</Badge>
                  <Button size="sm" variant="secondary" className="shrink-0 whitespace-nowrap" onClick={() => setViewing(doc)}>
                    Metni görüntüle
                  </Button>
                </div>
              </div>
              <dl className="grid gap-x-6 gap-y-1 text-small sm:grid-cols-[max-content_1fr]">
                <dt className="text-muted">Kimlere gösterilir</dt>
                <dd>{doc.audience.map((a) => LEGAL_AUDIENCE_LABELS[a]).join(', ')}</dd>
                <dt className="text-muted">Onay</dt>
                <dd>{acknowledgementText(doc)}</dd>
                <dt className="text-muted">Sürüm değişince</dt>
                <dd>{doc.reacknowledge ? 'Yeniden onay istenir' : 'Yeniden onay istenmez'}</dd>
                <dt className="text-muted">Bu sürümde</dt>
                <dd>{doc.changeNote}</dd>
              </dl>
              {LEGAL_DOCUMENT_HISTORY[doc.key].length > 1 && (
                <details className="text-small">
                  <summary className="cursor-pointer text-muted">Sürüm geçmişi ({LEGAL_DOCUMENT_HISTORY[doc.key].length})</summary>
                  <ol className="mt-2 flex flex-col gap-1">
                    {LEGAL_DOCUMENT_HISTORY[doc.key].map((h) => (
                      <li key={h.version}>
                        <span className="font-mono text-xs">{h.version}</span> · {formatDate(h.updatedAt)} · {LEGAL_STATUS_LABELS[h.status]} — {h.changeNote}
                      </li>
                    ))}
                  </ol>
                </details>
              )}
            </Card>
          </li>
        ))}
      </ul>

      {/* Adim 8-5: tum sitelerin KVKK basvurulari ve yasal sure takibi. */}
      <PlatformPrivacyRequests />

      <Card className="flex flex-col gap-3">
        <h2 className="text-body font-semibold">Site bazında okundu ve kabul</h2>
        <p className="text-small text-muted">
          Sakin ve görevliler aydınlatma metnini ilk girişte okur; yöneticiler kullanım koşullarını ve veri işleme sözleşmesini site adına kabul eder.
          Yalnızca güncel sürüm (veya yalnızca yazım düzeltmesi yapılmış önceki sürüm) sayılır.
        </p>
        {stats.isPending && <Skeleton className="h-24" />}
        {stats.isError && <Alert tone="danger">{errorMessage(stats.error)}</Alert>}
        {stats.data && stats.data.items.length === 0 && <p className="text-small text-muted">Henüz site yok.</p>}
        {stats.data && stats.data.items.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-small">
              <thead className="bg-surface-muted text-xs uppercase text-muted">
                <tr>
                  <th className="px-3 py-2 text-left">Site</th>
                  <th className="px-3 py-2 text-right">Sakinler</th>
                  <th className="px-3 py-2 text-right">Görevliler</th>
                  <th className="px-3 py-2 text-right">Yönetici kabulü</th>
                </tr>
              </thead>
              <tbody>
                {stats.data.items.map((s) => (
                  <tr key={s.siteId} className="border-t border-border">
                    <td className="px-3 py-2">{s.siteName ?? s.siteId}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{ratioText(s.residents)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{ratioText(s.staff)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{ratioText(s.managerAcceptances)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <LegalDocumentDialog doc={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}
