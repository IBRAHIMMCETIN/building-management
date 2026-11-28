import { MessageCircle } from 'lucide-react';
import { useId, useState } from 'react';
import { Alert, Badge, Button, Card, CardTitle, FormField, Input, Skeleton } from '@/components/ui';
import { useFeature } from '@/context/SiteFeaturesContext';
import { useSaveWhatsAppConsent, useWhatsAppConsent } from '@/hooks/useWhatsApp';
import { errorMessage } from '@/lib/api/errors';
import { WHATSAPP_CONSENT_TEXT, WHATSAPP_CONSENT_VERSION, normalizeTrMobile } from '@/lib/api/whatsapp';
import { formatDateTime } from '@/lib/dates';

/**
 * Adim 4 - Hesabim: WhatsApp bildirim izni (`/api/me/whatsapp`). Site `channels.whatsapp` kapaliysa hic
 * gorunmez. Varsayilan kapali; sakin numarasini girip riza metnini onaylayarak acar, tek dokunusla kapatir.
 * Bildirim tercih ekrani kapali (sade) sitelerde de gorunur: riza burada alinir.
 */
export function WhatsAppConsentCard() {
  const on = useFeature('channels.whatsapp');
  const consent = useWhatsAppConsent();
  const save = useSaveWhatsAppConsent();
  const [phone, setPhone] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [phoneError, setPhoneError] = useState<string>();
  const id = useId();

  if (!on) return null;

  const data = consent.data;
  const active = data?.enabled === true && data.consentCurrent;
  const needsRenewal = data?.enabled === true && !data.consentCurrent;

  const enable = () => {
    const trimmed = phone.trim();
    if (trimmed && !normalizeTrMobile(trimmed)) {
      setPhoneError('Geçerli bir cep telefonu numarası girin (örnek 0532 123 45 67).');
      return;
    }
    if (!trimmed && !data?.phone) {
      setPhoneError('Cep telefonu numaranızı girin.');
      return;
    }
    setPhoneError(undefined);
    save.mutate(
      { enabled: true, ...(trimmed ? { phone: trimmed } : {}), consentVersion: WHATSAPP_CONSENT_VERSION },
      {
        onSuccess: () => {
          setPhone('');
          setAgreed(false);
        },
      },
    );
  };

  return (
    <Card className="flex flex-col gap-3" aria-labelledby={`${id}-title`}>
      <CardTitle id={`${id}-title`} className="flex items-center gap-2">
        <MessageCircle className="size-5 text-muted" aria-hidden="true" />
        WhatsApp bildirimleri
        {data && <Badge tone={active ? 'success' : 'neutral'}>{active ? 'Açık' : 'Kapalı'}</Badge>}
      </CardTitle>
      {consent.isPending && <Skeleton className="h-16" />}
      {consent.isError && <Alert tone="danger">{errorMessage(consent.error)}</Alert>}

      {data && active && (
        <>
          <p className="text-small">
            Aidat hatırlatmaları, ödeme bilgileri ve yönetim duyuruları <strong>{data.phone}</strong> numarasına WhatsApp ile gelir.
          </p>
          {data.consentAt && <p className="text-small text-muted">İzin tarihi: {formatDateTime(data.consentAt)}</p>}
          <div>
            <Button variant="secondary" loading={save.isPending} onClick={() => save.mutate({ enabled: false })}>
              WhatsApp bildirimlerini kapat
            </Button>
          </div>
        </>
      )}

      {data && !active && (
        <>
          {needsRenewal && <Alert>İzin metni güncellendi. WhatsApp bildirimlerinin sürmesi için yeniden onaylamanız gerekiyor.</Alert>}
          <p className="text-small text-muted">Bildirimleri WhatsApp'tan da almak isterseniz cep telefonu numaranızı girip aşağıdaki metni onaylayın.</p>
          <FormField label="Cep telefonu" error={phoneError} hint={data.phone ? `Kayıtlı numara: ${data.phone}. Değiştirmek istemiyorsanız boş bırakın.` : 'Örnek: 0532 123 45 67'}>
            <Input
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              maxLength={20}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </FormField>
          <div id={`${id}-text`} className="flex flex-col gap-1.5 rounded-md bg-surface-muted/60 p-3 text-small text-text-secondary">
            {WHATSAPP_CONSENT_TEXT.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
          <label className="flex items-start gap-3 text-small">
            <input type="checkbox" className="mt-0.5" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} aria-describedby={`${id}-text`} />
            <span className="font-medium">Okudum, WhatsApp'tan bildirim almayı kabul ediyorum.</span>
          </label>
          <div>
            <Button disabled={!agreed} loading={save.isPending} onClick={enable}>
              WhatsApp bildirimlerini aç
            </Button>
          </div>
        </>
      )}

      {save.isError && <Alert tone="danger">{errorMessage(save.error)}</Alert>}
      {save.isSuccess && (
        <p role="status" className="text-small text-success">
          {save.data.enabled ? 'WhatsApp bildirimleri açıldı.' : 'WhatsApp bildirimleri kapatıldı.'}
        </p>
      )}
    </Card>
  );
}
