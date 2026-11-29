import { Search, Smartphone } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { formatTrPhone, normalizeTrMobile } from '@bm/shared/auth/phone';
import { Alert, Button, Dialog, FormField, Input, Skeleton, Textarea } from '@/components/ui';
import { useCorrectPhone } from '@/hooks/usePhone';
import { usePeople } from '@/hooks/useUnits';
import { ApiError, errorMessage } from '@/lib/api/errors';
import type { Person } from '@/lib/api/units';

export const REASON_MIN = 5;
export const REASON_MAX = 300;

/** Duzeltme formu dogrulamasi (API ile ayni: telefon TR cep, gerekce 5-300 karakter). */
export function phoneCorrectionErrors(v: { phone: string; reason: string }): { phone?: string; reason?: string } {
  const e: { phone?: string; reason?: string } = {};
  if (!normalizeTrMobile(v.phone)) e.phone = 'Geçerli bir cep telefonu girin (örnek 0532 123 45 67).';
  const n = v.reason.trim().length;
  if (n < REASON_MIN) e.reason = `Gerekçe en az ${REASON_MIN} karakter olmalı.`;
  else if (n > REASON_MAX) e.reason = `Gerekçe en fazla ${REASON_MAX} karakter olabilir.`;
  return e;
}

function correctionMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'phone_in_use') return 'Bu numara başka bir kullanıcıya kayıtlı.';
    if (err.code === 'not_found') return 'Kişi bu sitede bulunamadı.';
    if (err.status === 503) return 'Numara düzeltme şu anda yapılamıyor (kimlik servisi kullanılamıyor). Biraz sonra tekrar deneyin.';
  }
  return errorMessage(err);
}

const displayPhone = (phone?: string) => (phone ? (phone.includes('*') ? phone : formatTrPhone(phone)) : undefined);

/**
 * Adim 5c - yonetici: kisinin giris telefonunu gerekceyle duzeltir (`PATCH /api/residents/:userId/phone`).
 * Basarili duzeltmede kisinin acik oturumlari duser; yeni numarayla WhatsApp koduyla girer. Denetim kaydi
 * `person.phone_change` (eski / yeni numara maskeli).
 */
export function PhoneCorrectionForm({ person, onDone, onCancel }: { person: Person; onDone: (p: Person) => void; onCancel: () => void }) {
  const correct = useCorrectPhone();
  const [phone, setPhone] = useState(() => (person.phone && !person.phone.includes('*') ? formatTrPhone(person.phone) : ''));
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const errors = phoneCorrectionErrors({ phone, reason });
  const show = (k: 'phone' | 'reason') => (touched ? errors[k] : undefined);

  const submit = () => {
    setTouched(true);
    const e164 = normalizeTrMobile(phone);
    if (Object.keys(errors).length > 0 || !e164) return;
    correct.mutate({ userId: person.userId, phone: e164, reason: reason.trim() }, { onSuccess: (r) => onDone(r.person) });
  };

  return (
    <form
      className="flex flex-col gap-3 rounded-md border border-border p-3"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <p className="text-small font-medium">{person.fullName} · giriş numarasını düzelt</p>
      {correct.isError && <Alert tone="danger">{correctionMessage(correct.error)}</Alert>}
      <FormField label="Yeni cep telefonu" error={show('phone')}>
        <Input type="tel" inputMode="tel" placeholder="+90 5__ ___ __ __" value={phone} onChange={(e) => setPhone(formatTrPhone(e.target.value))} autoFocus />
      </FormField>
      <FormField label="Gerekçe" error={show('reason')} hint="Denetim kaydına yazılır (ör. Sakin numarasını değiştirdi, telefonla teyit edildi).">
        <Textarea value={reason} maxLength={REASON_MAX} rows={2} onChange={(e) => setReason(e.target.value)} />
      </FormField>
      <p className="text-small text-muted">Kaydedildiğinde kişinin açık oturumları kapanır; yeni numarayla WhatsApp koduyla giriş yapar.</p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel} disabled={correct.isPending}>
          Vazgeç
        </Button>
        <Button type="submit" loading={correct.isPending}>
          Numarayı kaydet
        </Button>
      </div>
    </form>
  );
}

/** Adim 5c - Daireler ekranindan acilan "Giriş telefonları" listesi (yalnizca `auth.phoneOtp` acikken). */
export function PeoplePhonesDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const people = usePeople();
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query);
  const [editing, setEditing] = useState<string | null>(null);
  const [saved, setSaved] = useState<string>();

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setEditing(null);
    setSaved(undefined);
  }, [open]);

  const rows = useMemo(() => {
    const q = deferred.trim().toLocaleLowerCase('tr');
    const digits = q.replace(/\D/g, '');
    const list = [...(people.data ?? [])].sort((a, b) => a.fullName.localeCompare(b.fullName, 'tr'));
    if (!q) return list;
    return list.filter(
      (p) =>
        p.fullName.toLocaleLowerCase('tr').includes(q) ||
        (p.email ?? '').toLowerCase().includes(q) ||
        (digits.length >= 3 && (p.phone ?? '').replace(/\D/g, '').includes(digits)),
    );
  }, [people.data, deferred]);

  return (
    <Dialog open={open} onClose={onClose} title="Giriş telefonları" className="max-w-xl">
      <div className="flex flex-col gap-3">
        <p className="text-small text-muted">Sakinler bu numaralara WhatsApp ile gelen kodla giriş yapar. Numarası değişen kişinin kaydını buradan düzeltin.</p>
        {saved && <Alert tone="success">{saved}</Alert>}
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Ad, e-posta veya numara ara" aria-label="Kişi ara" className="pl-9" />
        </div>
        {people.isPending && <Skeleton className="h-24" />}
        {people.isError && <Alert tone="danger">{errorMessage(people.error)}</Alert>}
        {people.data && rows.length === 0 && <p className="text-small text-muted">Eşleşen kişi yok.</p>}
        <ul className="flex max-h-[55vh] flex-col gap-2 overflow-y-auto">
          {rows.map((p) => (
            <li key={p.userId} className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium">{p.fullName}</p>
                  <p className="flex items-center gap-1 text-small text-muted">
                    <Smartphone className="size-3.5" aria-hidden="true" />
                    {displayPhone(p.phone) ?? 'Numara yok'}
                    {p.email ? ` · ${p.email}` : ''}
                  </p>
                </div>
                {editing !== p.userId && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setSaved(undefined);
                      setEditing(p.userId);
                    }}
                    aria-label={`${p.fullName} numarasını düzelt`}
                  >
                    {p.phone ? 'Düzelt' : 'Numara ekle'}
                  </Button>
                )}
              </div>
              {editing === p.userId && (
                <PhoneCorrectionForm
                  person={p}
                  onCancel={() => setEditing(null)}
                  onDone={(updated) => {
                    setEditing(null);
                    setSaved(`${updated.fullName} için giriş numarası güncellendi${updated.phone ? `: ${displayPhone(updated.phone)}` : ''}.`);
                  }}
                />
              )}
            </li>
          ))}
        </ul>
        <div className="flex justify-end">
          <Button onClick={onClose}>Kapat</Button>
        </div>
      </div>
    </Dialog>
  );
}
