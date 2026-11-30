import { MessageCircle, Send } from 'lucide-react';
import { useState } from 'react';
import { Alert, Badge, Button, Card, CardTitle, Skeleton } from '@/components/ui';
import { useResidentInvites, useSendInvites } from '@/hooks/useResidentInvites';
import { ApiError, errorMessage } from '@/lib/api/errors';
import { INVITE_STATUS_LABELS, type InviteSendResult, type InviteStatus } from '@/lib/api/residentInvites';
import { formatDate } from '@/lib/dates';

const STATUS_TONE: Partial<Record<InviteStatus, 'success' | 'accent' | 'warning' | 'danger' | 'neutral'>> = {
  logged_in: 'success',
  read: 'accent',
  delivered: 'accent',
  sent: 'neutral',
  failed: 'danger',
  queued: 'warning',
};
const RELATION_LABELS = { owner: 'Malik', tenant: 'Kiracı' } as const;

export function sendSummary(r: InviteSendResult): string {
  const parts = [`${r.sent} gönderildi`];
  if (r.deferred) parts.push(`${r.deferred} günlük sınır nedeniyle yarına kaldı`);
  if (r.failed) parts.push(`${r.failed} gönderilemedi`);
  if (r.skipped) parts.push(`${r.skipped} atlandı (geçersiz numara)`);
  return parts.join(', ');
}

/**
 * Adim 6-5: sakinlere WhatsApp daveti. Yonetici bilgilendirme beyanini onaylamadan gonderim yok
 * (beyan denetime yazilir). Kisi basina 7 gunde bir davet; giris yapanlar ve telefonsuzlar atlanir.
 * Durumlar: Gönderildi / Teslim edildi / Okundu (Meta webhook) / Giriş yaptı (ilk oturum).
 */
export function InviteCard() {
  const invites = useResidentInvites();
  const [attested, setAttested] = useState(false);
  const [progress, setProgress] = useState<InviteSendResult | null>(null);
  const send = useSendInvites(setProgress);
  const featureOff = invites.error instanceof ApiError && invites.error.status === 403;
  const sendFeatureOff = send.error instanceof ApiError && send.error.code === 'feature_disabled';

  return (
    <Card className="flex flex-col gap-4">
      <CardTitle className="flex items-center gap-2">
        <MessageCircle className="size-5 text-muted" aria-hidden="true" />
        Sakinlere WhatsApp daveti
      </CardTitle>
      {invites.isPending && <Skeleton className="h-24" />}
      {invites.isError && <Alert tone="danger">{featureOff ? 'Davet listesi bu rolde görüntülenemez.' : errorMessage(invites.error)}</Alert>}
      {invites.data && (
        <>
          <p className="text-small text-muted">
            {invites.data.summary.total} sakin · {invites.data.summary.invited} davet edildi · {invites.data.summary.loggedIn} giriş yaptı ·{' '}
            {invites.data.summary.eligible} kişi şimdi davet edilebilir. Kişi başına 7 günde en fazla bir davet gider; günlük WhatsApp sınırını aşanlar
            ertesi gün gönderilir.
          </p>
          <label className="flex items-start gap-2 text-small">
            <input type="checkbox" className="mt-0.5" checked={attested} onChange={(e) => setAttested(e.target.checked)} />
            <span>{invites.data.attestation.text}</span>
          </label>
          {sendFeatureOff && <Alert tone="danger">Bu sitede telefonla giriş kapalı; davet göndermek için platform ekibinden “Telefonla giriş” özelliğini açtırın.</Alert>}
          {send.isError && !sendFeatureOff && <Alert tone="danger">{errorMessage(send.error)}</Alert>}
          {progress && <Alert tone={send.isPending ? 'info' : 'success'}>{send.isPending ? `Gönderiliyor: ${sendSummary(progress)}…` : `Tamamlandı: ${sendSummary(progress)}.`}</Alert>}
          <div className="flex justify-end">
            <Button
              disabled={!attested || invites.data.summary.eligible === 0}
              loading={send.isPending}
              onClick={() => {
                setProgress(null);
                send.mutate();
              }}
            >
              <Send className="size-4" aria-hidden="true" />
              Davet gönder ({invites.data.summary.eligible} kişi)
            </Button>
          </div>
          {invites.data.items.length > 0 && (
            <ul className="flex max-h-96 flex-col divide-y divide-border overflow-y-auto" aria-label="Davet durumları">
              {invites.data.items.map((i) => (
                <li key={i.userId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-small">
                  <span className="min-w-0">
                    <span className="font-medium">{i.fullName}</span>
                    <span className="text-muted">
                      {' '}
                      · {i.relations.map((r) => RELATION_LABELS[r]).join(', ')}
                      {i.phone ? ` · ${i.phone}` : ''}
                      {i.lastSentAt ? ` · son davet ${formatDate(i.lastSentAt.slice(0, 10))}` : ''}
                    </span>
                  </span>
                  <Badge tone={STATUS_TONE[i.status] ?? 'neutral'}>{INVITE_STATUS_LABELS[i.status]}</Badge>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  );
}
