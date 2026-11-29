import { ArrowRight, Receipt, ReceiptText } from 'lucide-react';
import { Link } from 'react-router';
import { Alert, Button, Card, CardTitle, Skeleton } from '@/components/ui';
import { usePortalUnit } from '@/context/PortalUnitContext';
import { useOpenDocument } from '@/hooks/useOpenDocument';
import { useMyReceipts } from '@/hooks/usePortal';
import { documentsApi } from '@/lib/api/documents';
import { RECEIPT_METHOD_LABEL, latestValidReceipts } from '@/lib/api/portal';
import { formatDate } from '@/lib/dates';
import { formatTRY } from '@/lib/money';

/**
 * Son 3 odeme (makbuz). Daire secimi hatalarini borc karti gosterdigi icin burada sessiz kalinir.
 * Adim 4b: her satirda makbuz PDF'ine hizli erisim (yeni sekmede, kisa sureli imzali baglanti).
 */
export function RecentPaymentsCard() {
  const q = useMyReceipts();
  const docs = useOpenDocument();
  const { unitId } = usePortalUnit();
  if (q.isError) return null;
  const items = latestValidReceipts(q.data);

  return (
    <Card className="flex flex-col gap-4">
      <CardTitle className="flex items-center gap-2">
        <Receipt className="size-5 text-muted" aria-hidden="true" />
        Son ödemeleriniz
      </CardTitle>
      {q.isPending ? (
        <div role="status" aria-label="Ödemeler yükleniyor" className="flex flex-col gap-2">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : items.length === 0 ? (
        <p className="text-small text-muted">Henüz kayıtlı ödemeniz yok.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {items.map((p) => (
            <li key={p.paymentId} className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
              <span className="flex min-w-0 flex-col">
                <span className="font-medium">{formatDate(p.paidAt)}</span>
                <span className="text-small text-muted">{RECEIPT_METHOD_LABEL[p.method]}</span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <span className="font-semibold tabular-nums">{formatTRY(p.amount)}</span>
                <Button
                  size="xs"
                  variant="subtle"
                  loading={docs.pendingId === p.paymentId}
                  aria-label={`${p.receiptNumber} numaralı makbuzu aç`}
                  title={`Makbuz ${p.receiptNumber}`}
                  onClick={() => void docs.open(p.paymentId, () => documentsApi.myReceipt(p.paymentId, unitId))}
                >
                  {docs.pendingId !== p.paymentId && <ReceiptText className="size-3.5" aria-hidden="true" />}
                  Makbuz
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {docs.error && <Alert tone="danger">{docs.error}</Alert>}
      {/* mt-auto: masaustunde yanindaki kartla ayni boya uzayinca baglanti kartin dibinde kalir. */}
      <div className="mt-auto border-t border-border pt-3">
        <Link to="/app/dues" className="inline-flex items-center gap-1 text-small font-medium text-accent underline-offset-4 hover:underline">
          Tüm ödemeler ve borç ayrıntısı
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
    </Card>
  );
}
