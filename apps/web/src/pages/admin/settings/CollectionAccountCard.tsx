import { Landmark, Pencil } from 'lucide-react';
import { useState } from 'react';
import { Alert, Badge, Button, Card, CardTitle, Skeleton } from '@/components/ui';
import { useBankAccounts } from '@/hooks/useBank';
import { errorMessage } from '@/lib/api/errors';
import { groupIban } from '@/lib/bank/allocation';
import { ProfileDialog } from '../finance/bank/BankPanel';

/**
 * Adim 4b: sakinlerin "Havale / EFT ile Öde" kartinda gorunen IBAN, hesap sahibi ve banka. Banka
 * (ekstre / mutabakat) sekmesi kapali olsa da yonetici bu bilgiyi buradan girer; API'de hesap listesi
 * ve profil ucu `finance.bankReconciliation` ozelliginden bagimsiz aciktir.
 */
export function CollectionAccountCard({ canWrite }: { canWrite: boolean }) {
  const accounts = useBankAccounts();
  const [editing, setEditing] = useState<string | null>(null);
  const items = accounts.data ?? [];
  const editingAccount = items.find((a) => a.accountId === editing);

  return (
    <Card className="flex flex-col gap-4">
      <div>
        <CardTitle className="flex items-center gap-2">
          <Landmark className="size-5 text-muted" aria-hidden="true" />
          Havale / EFT bilgileri
        </CardTitle>
        <p className="text-small text-muted">Sakinlerin ödeme ekranında gösterilen IBAN, hesap sahibi ve banka adı.</p>
      </div>
      {accounts.isPending && <Skeleton className="h-16" />}
      {accounts.isError && <Alert tone="danger">{errorMessage(accounts.error)}</Alert>}
      {accounts.isSuccess && items.length === 0 && <Alert>Henüz banka hesabı tanımlı değil. Platform ekibinden banka hesabı açılmasını isteyebilirsiniz.</Alert>}
      {items.length > 0 && (
        <ul className="flex flex-col divide-y divide-border" aria-label="Banka hesapları">
          {items.map((a) => (
            <li key={a.accountId} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-small font-medium">
                  {a.name}
                  {a.profile?.residentVisible && <Badge tone="success">Sakinlere gösteriliyor</Badge>}
                </p>
                {a.profile ? (
                  <p className="text-small break-all text-muted">
                    <span className="font-mono">{groupIban(a.profile.iban)}</span> · {a.profile.accountHolderName}
                    {a.profile.bankName ? ` · ${a.profile.bankName}` : ''}
                  </p>
                ) : (
                  <p className="text-small text-muted">IBAN girilmedi.</p>
                )}
              </div>
              {canWrite && (
                <Button size="sm" variant="secondary" className="shrink-0" onClick={() => setEditing(a.accountId)}>
                  <Pencil className="size-4" aria-hidden="true" />
                  {a.profile ? 'Düzenle' : 'IBAN gir'}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <ProfileDialog open={!!editingAccount} onClose={() => setEditing(null)} account={editingAccount} />
    </Card>
  );
}
