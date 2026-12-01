import { ANONYMIZE_CONFIRM_TEXT } from '@bm/shared/api/privacy';
import { UserX } from 'lucide-react';
import { useState } from 'react';
import { Alert, Badge, Button, Card, CardTitle, Dialog, FormField, Input, Skeleton, Textarea } from '@/components/ui';
import { useAnonymize, useAnonymizePreview, useDepartedPeople } from '@/hooks/usePrivacy';
import { errorMessage } from '@/lib/api/errors';
import { formatDate } from '@/lib/dates';
import { formatTRY } from '@/lib/money';

/**
 * Adim 8-4: iki adimli elle anonimlestirme. 1) Onizleme: engeller (guncel uyelik / rol, bakiye) ve
 * etkiler. 2) Gerekce (en az 10 karakter) + onay ifadesi aynen yazilir. Sunucu onizleme jetonunu yeniden
 * dogrular (arada degisiklik olduysa 409). Geri alinamaz; denetime yazilir.
 */
export function AnonymizeDialog({ userId, onClose }: { userId: string | undefined; onClose: () => void }) {
  const preview = useAnonymizePreview(userId);
  const anonymize = useAnonymize();
  const [reason, setReason] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const p = preview.data;
  const ready = Boolean(p?.eligible) && reason.trim().length >= 10 && confirmText === ANONYMIZE_CONFIRM_TEXT;
  return (
    <Dialog open={userId !== undefined} onClose={onClose} title="Kişiyi anonimleştir" variant="wide">
      <div className="flex flex-col gap-4">
        {preview.isPending && <Skeleton className="h-24" />}
        {preview.isError && <Alert tone="danger">{errorMessage(preview.error)}</Alert>}
        {anonymize.isSuccess ? (
          <>
            <Alert tone="success">Kişi anonimleştirildi{anonymize.data.loginDeleted ? '; giriş hesabı silindi' : ''}. İşlem denetim günlüğüne yazıldı.</Alert>
            <div>
              <Button onClick={onClose}>Kapat</Button>
            </div>
          </>
        ) : (
          p && (
            <>
              <p className="text-body font-medium">{p.fullName}</p>
              {p.blockers.map((b) => (
                <Alert key={b} tone="danger">
                  {b}
                </Alert>
              ))}
              <ul className="flex list-disc flex-col gap-1 pl-5 text-small text-text-secondary">
                {p.effects.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
              {p.eligible && (
                <>
                  <FormField label="Gerekçe" hint="Ör. KVKK silme başvurusu (tarih / başvuru no). En az 10 karakter.">
                    <Textarea rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
                  </FormField>
                  <FormField label={`Onaylamak için “${ANONYMIZE_CONFIRM_TEXT}” yazın`}>
                    <Input autoComplete="off" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />
                  </FormField>
                </>
              )}
              {anonymize.isError && <Alert tone="danger">{errorMessage(anonymize.error)}</Alert>}
              <div className="flex gap-2">
                <Button
                  variant="danger"
                  disabled={!ready}
                  loading={anonymize.isPending}
                  onClick={() => userId && anonymize.mutate({ userId, confirmToken: p.confirmToken, confirmText, reason: reason.trim() })}
                >
                  Anonimleştir (geri alınamaz)
                </Button>
                <Button variant="ghost" onClick={onClose}>
                  Vazgeç
                </Button>
              </div>
            </>
          )
        )}
      </div>
    </Dialog>
  );
}

/**
 * Adim 8-4: "Ayrılan kişiler ve saklama" (yonetici / yonetim firmasi). Bakiyesi sifir olan ayrilan kisinin
 * iletisim / giris bilgisi 90 gun sonra, adi son mali hareketten 10 yil sonra kendiliginden silinir /
 * anonimlesir (gunluk is). Silme basvurusunda yonetici kisiyi hemen anonimlestirebilir.
 */
export function DepartedPeopleCard() {
  const list = useDepartedPeople();
  const [target, setTarget] = useState<string>();
  const items = list.data?.items ?? [];
  return (
    <Card className="flex flex-col gap-4">
      <CardTitle className="flex items-center gap-2">
        <UserX className="size-5 text-muted" aria-hidden="true" />
        Ayrılan kişiler ve saklama süreleri
      </CardTitle>
      <p className="text-small text-muted">
        Borcu olmayan ayrılan kişinin telefon, e-posta ve giriş hesabı ayrılıştan 90 gün sonra silinir; adı son mali hareketten 10 yıl sonra
        anonimleşir. Mali kayıtlar silinmez. Silme başvurusunda kişiyi hemen anonimleştirebilirsiniz.
      </p>
      {list.data && list.data.dueIn30Days > 0 && <Alert tone="info">Önümüzdeki 30 günde {list.data.dueIn30Days} kişinin verisi kendiliğinden silinecek / anonimleşecek.</Alert>}
      {list.isPending && <Skeleton className="h-16" />}
      {list.isError && <Alert tone="danger">{errorMessage(list.error)}</Alert>}
      {list.data && items.length === 0 && <p className="text-small text-muted">Ayrılan kişi yok.</p>}
      {items.length > 0 && (
        <ul className="flex flex-col divide-y divide-border" aria-label="Ayrılan kişiler">
          {items.map((x) => (
            <li key={x.userId} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-small font-medium">{x.fullName}</p>
                <p className="text-small text-muted">
                  Ayrılış {formatDate(x.departedOn)}
                  {x.balance !== 0 && ` · bakiye ${formatTRY(x.balance)} (silme bekler)`}
                  {x.contactEraseOn && ` · iletişim silinecek: ${formatDate(x.contactEraseOn)}`}
                  {x.contactErased && !x.anonymized && x.nameAnonymizeOn && ` · ad anonimleşecek: ${formatDate(x.nameAnonymizeOn)}`}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {x.anonymized ? <Badge>Anonim</Badge> : x.contactErased ? <Badge>İletişim silindi</Badge> : null}
                {!x.anonymized && (
                  <Button size="sm" variant="secondary" className="shrink-0 whitespace-nowrap" onClick={() => setTarget(x.userId)}>
                    Anonimleştir
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <AnonymizeDialog userId={target} onClose={() => setTarget(undefined)} />
    </Card>
  );
}
