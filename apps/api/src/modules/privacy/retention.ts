import type { AuditDraft } from '../audit/log.js';
import type { Anonymizer } from './anonymize.js';
import { RETENTION_DAYS } from './catalog.js';
import type { PrivacyRequestService } from './requests.js';

/**
 * Adim 8-4 - gunluk `privacy_retention` isi (site basina, idempotent; kesintide ertesi gun devam eder).
 *
 *  1. Kisiler: ayrilistan 90 gun sonra iletisim / giris verisi, son mali hareketten 10 yil sonra ad
 *     (anonymize.ts; bakiye sifir degilse dokunulmaz).
 *  2. Guvenlik kapisi: 1 yildan eski giris-cikis gunlugu, misafir gecisi ve kurye kayitlari (ve daire
 *     isaretcileri) `ttl = simdi` ile isaretlenir; DynamoDB TTL siler (API / worker'in DeleteItem yetkisi yok).
 *  3. Davet kayitlari (`WAINV#`): son davetten 1 yil sonra ayni yolla. WhatsApp teslim (90 gun) ve
 *     e-posta gonderim (30 gun) kayitlari zaten TTL ile 1 yildan once duser.
 *  4. Ariza fotograflari: kapanan / iptal edilen talebin fotograflari 2 yil sonra S3'ten silinir
 *     (surumlu kovada eski surum 90 gunde duser), talebe `photosPurgedAt` yazilir.
 * Site basina tur siniri (`MAX_EXPIRE_PER_RUN`): ilk calismada birikmis kayit ertesi gunlere yayilir.
 * Bir sey degistiyse tek denetim kaydi `privacy.retention_run` (sayilar; kisisel veri yok).
 */

export const MAX_EXPIRE_PER_RUN = 2000;

export type Key = { PK: string; SK: string };

export type RetentionPorts = {
  anonymizer: Pick<Anonymizer, 'runSite'>;
  /** Kesim tarihinden eski kapi kayitlarinin anahtarlari (en fazla `limit`). */
  listExpiredGate(apartmentId: string, cutoffIso: string, limit: number): Promise<Key[]>;
  listExpiredInvites(apartmentId: string, cutoffIso: string): Promise<Key[]>;
  /** `ttl = simdi` (kayit varsa); isaretlenen sayisi. */
  expire(keys: Key[], now: Date): Promise<number>;
  listTicketsForPhotoPurge(apartmentId: string, cutoffIso: string): Promise<string[]>;
  purgeTicketPhotos(apartmentId: string, ticketId: string): Promise<number>;
  markTicketPhotosPurged(apartmentId: string, ticketId: string, at: string): Promise<void>;
  audit(draft: AuditDraft): Promise<unknown>;
  now(): Date;
};

const cutoff = (now: Date, days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();

export type RetentionSiteResult = {
  contactErased: number;
  anonymized: number;
  failed: number;
  gateExpired: number;
  invitesExpired: number;
  ticketPhotosPurged: number;
  ticketsPurged: number;
};

export function createRetention(ports: RetentionPorts) {
  async function runSite(apartmentId: string): Promise<RetentionSiteResult> {
    const now = ports.now();
    const people = await ports.anonymizer.runSite(apartmentId);
    const gateKeys = await ports.listExpiredGate(apartmentId, cutoff(now, RETENTION_DAYS.gate), MAX_EXPIRE_PER_RUN);
    const gateExpired = gateKeys.length ? await ports.expire(gateKeys, now) : 0;
    const inviteKeys = await ports.listExpiredInvites(apartmentId, cutoff(now, RETENTION_DAYS.notifications));
    const invitesExpired = inviteKeys.length ? await ports.expire(inviteKeys.slice(0, MAX_EXPIRE_PER_RUN), now) : 0;
    let ticketPhotosPurged = 0;
    let ticketsPurged = 0;
    let failed = people.failed;
    for (const ticketId of await ports.listTicketsForPhotoPurge(apartmentId, cutoff(now, RETENTION_DAYS.ticketPhotos))) {
      try {
        ticketPhotosPurged += await ports.purgeTicketPhotos(apartmentId, ticketId);
        await ports.markTicketPhotosPurged(apartmentId, ticketId, now.toISOString());
        ticketsPurged++;
      } catch {
        failed++;
      }
    }
    const result: RetentionSiteResult = { contactErased: people.contact, anonymized: people.name, failed, gateExpired, invitesExpired, ticketPhotosPurged, ticketsPurged };
    const changed = result.contactErased + result.anonymized + gateExpired + invitesExpired + ticketsPurged > 0;
    if (changed) {
      await ports.audit({
        apartmentId,
        action: 'privacy.retention_run',
        target: { type: 'site', id: apartmentId },
        actorId: 'system:privacy_retention',
        systemActor: true,
        details: { ...result },
      });
    }
    return result;
  }

  return { runSite };
}

export type Retention = ReturnType<typeof createRetention>;

/** Platform turu: acik basvurularin yasal suresi (metrik + log; alarm Terraform'da). */
export async function privacyDeadlineCheck(
  requests: Pick<PrivacyRequestService, 'deadlineSummary'>,
  metrics: { emit(m: Record<string, number>, p?: Record<string, unknown>): void },
  log: Pick<Console, 'info' | 'error'>,
) {
  const s = await requests.deadlineSummary();
  metrics.emit({ PrivacyRequestsOpen: s.open, PrivacyRequestsDueSoon: s.warning, PrivacyRequestsOverdue: s.overdue }, { msg: 'privacy_requests' });
  if (s.overdue > 0) log.error(JSON.stringify({ level: 'error', msg: 'privacy_requests_overdue', count: s.overdue, requests: s.overdueIds }));
  return { open: s.open, warning: s.warning, overdue: s.overdue };
}
