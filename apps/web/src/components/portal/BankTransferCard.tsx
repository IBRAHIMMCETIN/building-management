import { Check, Copy, Landmark } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, Card, Skeleton } from '@/components/ui';
import { useMyPaymentReference } from '@/hooks/useBank';
import { groupIban } from '@/lib/bank/allocation';

type CopyState = 'idle' | 'copied' | 'failed';

/**
 * Tek tikla kopyala: kisa sure "Kopyalandı" geri bildirimi; ekran okuyucuya da okunur (dugmenin
 * `aria-label`'i sabit oldugu icin metin degisimi okunmaz). Pano kullanilamazsa (eski tarayici,
 * guvenli olmayan baglanti) elle kopyalama yolu soylenir; deger tek dokunusla secilebilir.
 */
function CopyButton({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<CopyState>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const t = setTimeout(() => setState('idle'), state === 'copied' ? 2000 : 6000);
    return () => clearTimeout(t);
  }, [state]);

  return (
    // Adim 4b: satir izgarasinin sag sutunu; dar ekranda (390px) da tum satirlarda ayni yerde ve ayni
    // genislikte durur ("Kopyala" / "Kopyalandı" degisiminde kayma olmaz).
    <div className="flex flex-col items-end gap-1 justify-self-end">
      <Button
        size="md"
        variant="secondary"
        className="min-w-30 justify-center whitespace-nowrap"
        aria-label={`${label} kopyala`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setState('copied');
          } catch {
            setState('failed');
          }
        }}
      >
        {state === 'copied' ? <Check className="size-4 text-success" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
        {state === 'copied' ? 'Kopyalandı' : 'Kopyala'}
      </Button>
      {/* Soluk satir zemininde text-danger AA'nin altinda (4.4:1): hata notu metin renginde. */}
      <span role="status" className={state === 'failed' ? 'max-w-48 text-right text-xs font-medium text-text' : 'sr-only'}>
        {state === 'copied' ? `${label} kopyalandı` : state === 'failed' ? 'Kopyalanamadı; yazıyı seçip elle kopyalayın.' : ''}
      </span>
    </div>
  );
}

/**
 * Gruplu deger (IBAN): gruplar bosluk karakteriyle degil kenar boslugu ile ayrilir; boylece elle secip
 * kopyalayan sakin bankaya bosluksuz IBAN yapistirir. Dar kartta gruplarin arasindan alt satira iner.
 * Ekran okuyucu gruplu metni okur (gorunen gruplar ondan gizli; gizli metin secime girmez).
 */
function GroupedValue({ value }: { value: string }) {
  return (
    <>
      <span className="sr-only select-none">{value}</span>
      <span aria-hidden="true" className="select-all">
        {value.split(' ').map((g, i) => (
          <span key={i} className="mr-2 inline-block last:mr-0">
            {g}
          </span>
        ))}
      </span>
    </>
  );
}

/**
 * Adim 4b: iki sutunlu izgara (deger | Kopyala). Uzun deger (IBAN) sol sutunda satir kirar, dugme alt
 * satira inmez; kopyalanabilir tum satirlarda dugme ayni hizada kalir (dar ekran 390px dahil).
 */
function Row({ term, value, copyValue, mono, grouped }: { term: string; value: string; copyValue?: string; mono?: boolean; grouped?: boolean }) {
  return (
    <div
      className={
        copyValue ? 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-md bg-surface-muted p-3' : 'rounded-md bg-surface-muted p-3'
      }
      data-testid="bank-transfer-row"
    >
      <div className="min-w-0">
        <dt className="text-small text-muted">{term}</dt>
        {/* select-all: tek dokunus tum degeri secer (pano kullanilamazsa elle kopyalama). */}
        <dd className={mono ? 'font-mono font-semibold tracking-wide break-words' : 'font-semibold break-words'}>
          {grouped ? <GroupedValue value={value} /> : <span className="select-all">{value}</span>}
        </dd>
      </div>
      {copyValue && <CopyButton value={copyValue} label={term} />}
    </div>
  );
}

/**
 * Havale / EFT ile odeme: apartmanin tahsilat IBAN'i, hesap sahibi ve sakinin kisisel odeme referans
 * kodu. Kod aciklamaya yazilirsa banka ekstresinde odeme otomatik ve kesin eslesir.
 */
export function BankTransferCard() {
  const ref = useMyPaymentReference();

  if (ref.isPending) {
    return (
      <Card role="status" aria-label="Havale bilgileri yükleniyor" className="flex flex-col gap-3">
        <Skeleton className="h-5 w-1/3" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </Card>
    );
  }
  // Uyelik/daire secimi hatalarini ozet kart zaten gosterir.
  if (ref.isError || !ref.data.bank) return null;
  const { bank, references, unitLabel } = ref.data;

  return (
    <Card className="flex flex-col gap-4" aria-labelledby="bank-transfer-title">
      <div className="flex items-start gap-3">
        <Landmark className="mt-0.5 size-5 text-accent" aria-hidden="true" />
        <div>
          <h2 id="bank-transfer-title" className="text-heading font-semibold">
            Havale / EFT ile Öde
          </h2>
          {/* Birden fazla dairesi olan sakin: referans kodu hangi dairenin (borc kartindaki gibi). */}
          <p className="text-small font-medium text-text-secondary" data-testid="bank-transfer-unit">
            {unitLabel}
          </p>
          <p className="text-small text-muted">
            Açıklamaya ödeme referans kodunuzu yazın; ödemeniz banka hesabına geçtiğinde otomatik olarak borcunuza işlenir.
          </p>
        </div>
      </div>
      <dl className="flex flex-col gap-2">
        <Row term="IBAN" value={groupIban(bank.iban)} copyValue={bank.iban} mono grouped />
        <Row term="Hesap sahibi" value={bank.accountHolderName} copyValue={bank.accountHolderName} />
        {bank.bankName && <Row term="Banka" value={bank.bankName} />}
        {references.map((r) => (
          <Row key={r.liableParty} term={references.length > 1 ? `Ödeme referans kodu (${r.label})` : 'Ödeme referans kodu'} value={r.code} copyValue={r.code} mono />
        ))}
      </dl>
      {references.length > 1 && (
        <p className="text-small text-muted">Kat maliki ve sakin borçları ayrı izlenir: hangi borcu ödüyorsanız o kodu yazın.</p>
      )}
    </Card>
  );
}
