import { KVKK_IN_APP_SUMMARY, LEGAL_DOCUMENTS, type LegalDocument } from '@bm/shared/legal/documents';
import { ShieldCheck } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { BrandMark } from '@/components/BrandMark';
import { Alert, Button, Card, FullPageSpinner } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import { useAcknowledgeLegal, useLegalStatus } from '@/hooks/usePrivacy';
import { errorMessage } from '@/lib/api/errors';
import { LegalDocumentDialog } from './LegalDocumentDialog';

/**
 * Adim 8-2 (K1): ilk oturumda ve esasli metin degisikliginde tam ekran kisa ozet + "Okudum, devam et".
 * Yonetici / yonetim firmasi ayrica kullanim kosullarini ve veri isleme sozlesmesini site adina kabul eder
 * ("Kabul ediyorum"). Bu bir RIZA degildir (hizmet rizaya bagli degil, K2); aydinlatmanin yapildigini
 * gosteren surumlu kayittir. Platform yoneticisi, destek oturumu ve kurulum yetkisinde gosterilmez.
 * Durum okunamazsa (ag / sunucu hatasi) uygulama ACIK kalir: aydinlatma bir sonraki acilista istenir.
 */
export function LegalGate({ children }: { children: ReactNode }) {
  const status = useLegalStatus();
  if (status.isPending && status.fetchStatus !== 'idle') return <FullPageSpinner />;
  const pending = status.data?.pending ?? [];
  if (pending.length === 0) return <>{children}</>;
  return <LegalAcknowledgementScreen siteName={status.data?.siteName} pending={pending} />;
}

type Pending = { key: keyof typeof LEGAL_DOCUMENTS; version: string; acknowledgement: 'read' | 'accept' };

export function LegalAcknowledgementScreen({ siteName, pending }: { siteName?: string; pending: Pending[] }) {
  const { signOut } = useAuth();
  const ack = useAcknowledgeLegal();
  const [viewing, setViewing] = useState<LegalDocument | null>(null);
  const toAccept = pending.filter((p) => p.acknowledgement === 'accept');
  const [accepted, setAccepted] = useState<Record<string, boolean>>({});
  const site = siteName ?? 'Siteniz';
  const needsKvkk = pending.some((p) => p.key === 'kvkk');
  const ready = toAccept.every((p) => accepted[p.key]);
  const draft = pending.some((p) => LEGAL_DOCUMENTS[p.key].status === 'draft');

  return (
    <div className="flex min-h-dvh items-start justify-center bg-bg px-4 py-8 sm:items-center">
      <Card className="flex w-full max-w-xl flex-col gap-5">
        <div className="flex items-center gap-3">
          <BrandMark className="size-9" />
          <h1 className="text-title font-bold tracking-tight">Kişisel verileriniz hakkında</h1>
        </div>
        {needsKvkk && (
          <ul className="flex list-disc flex-col gap-3 pl-5 text-body leading-relaxed text-text marker:text-muted">
            {KVKK_IN_APP_SUMMARY.map((line) => (
              <li key={line}>{line.replace('{site}', site)}</li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          {pending.map((p) => (
            <Button key={p.key} variant="secondary" size="sm" className="shrink-0 whitespace-nowrap" onClick={() => setViewing(LEGAL_DOCUMENTS[p.key])}>
              {LEGAL_DOCUMENTS[p.key].title}
            </Button>
          ))}
        </div>
        {toAccept.length > 0 && (
          <fieldset className="flex flex-col gap-3 rounded-lg border border-border p-4">
            <legend className="px-1 text-small font-semibold">{site} adına</legend>
            {toAccept.map((p) => (
              <label key={p.key} className="inline-flex items-start gap-3 text-body">
                <input
                  type="checkbox"
                  className="mt-1 size-5 accent-accent"
                  checked={Boolean(accepted[p.key])}
                  onChange={(e) => setAccepted((a) => ({ ...a, [p.key]: e.target.checked }))}
                />
                <span>{LEGAL_DOCUMENTS[p.key].title} metnini okudum, kabul ediyorum.</span>
              </label>
            ))}
          </fieldset>
        )}
        {draft && <p className="text-small text-muted">Metinler taslaktır; hukuki inceleme sonrası güncellenecektir.</p>}
        {ack.isError && <Alert tone="danger">{errorMessage(ack.error)}</Alert>}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Button className="h-12 text-body" disabled={!ready} loading={ack.isPending} onClick={() => ack.mutate(pending.map((p) => ({ key: p.key, version: p.version })))}>
            <ShieldCheck className="size-5" aria-hidden="true" />
            {toAccept.length > 0 ? 'Okudum, kabul ediyorum, devam et' : 'Okudum, devam et'}
          </Button>
          <button type="button" className="text-small text-muted underline underline-offset-4" onClick={() => void signOut()}>
            Çıkış yap
          </button>
        </div>
      </Card>
      <LegalDocumentDialog doc={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}
