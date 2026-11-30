import { z } from 'zod';
import { apiClient } from './client';

/*
 * Adim 6-5 - sakinlere WhatsApp daveti (apps/api/src/modules/resident-invites).
 *   GET  /api/resident-invites       -> { items, summary, attestation }
 *   POST /api/resident-invites/send  { attestation: true, userIds? } -> istek basina en fazla 50 kisi
 */

export const INVITE_STATUSES = ['logged_in', 'read', 'delivered', 'sent', 'failed', 'queued', 'not_invited', 'no_phone'] as const;
export type InviteStatus = (typeof INVITE_STATUSES)[number];

export const INVITE_STATUS_LABELS: Record<InviteStatus, string> = {
  logged_in: 'Giriş yaptı',
  read: 'Okundu',
  delivered: 'Teslim edildi',
  sent: 'Gönderildi',
  failed: 'Gönderilemedi',
  queued: 'Sırada (yarın)',
  not_invited: 'Davet edilmedi',
  no_phone: 'Telefon yok',
};

const itemSchema = z.object({
  userId: z.string(),
  fullName: z.string(),
  phone: z.string().optional(),
  relations: z.array(z.enum(['owner', 'tenant'])),
  status: z.enum(INVITE_STATUSES),
  lastSentAt: z.string().optional(),
  sentCount: z.number().int(),
  nextAllowedAt: z.string().optional(),
  eligible: z.boolean(),
});
export type InviteItem = z.infer<typeof itemSchema>;

export const inviteListSchema = z.object({
  items: z.array(itemSchema),
  summary: z.object({
    total: z.number().int(),
    invited: z.number().int(),
    loggedIn: z.number().int(),
    eligible: z.number().int(),
    byStatus: z.record(z.string(), z.number()),
  }),
  attestation: z.object({ version: z.string(), text: z.string() }),
});
export type InviteList = z.infer<typeof inviteListSchema>;

export const inviteSendResultSchema = z.object({
  processed: z.number().int(),
  sent: z.number().int(),
  deferred: z.number().int(),
  failed: z.number().int(),
  skipped: z.number().int(),
  notEligible: z.number().int(),
  remaining: z.number().int(),
});
export type InviteSendResult = z.infer<typeof inviteSendResultSchema>;

export const residentInvitesApi = {
  list: (signal?: AbortSignal) => apiClient.get('/api/resident-invites', { signal, schema: inviteListSchema }),
  send: (input: { attestation: true; userIds?: string[] }) => apiClient.post('/api/resident-invites/send', input, { schema: inviteSendResultSchema }),
};

/** Toplu gonderim ozetleri toplanir (istek basina 50; kalan sifirlanana veya ilerleme durana kadar). */
export function addResults(a: InviteSendResult, b: InviteSendResult): InviteSendResult {
  return {
    processed: a.processed + b.processed,
    sent: a.sent + b.sent,
    deferred: a.deferred + b.deferred,
    failed: a.failed + b.failed,
    skipped: a.skipped + b.skipped,
    notEligible: a.notEligible + b.notEligible,
    remaining: b.remaining,
  };
}

export const EMPTY_SEND_RESULT: InviteSendResult = { processed: 0, sent: 0, deferred: 0, failed: 0, skipped: 0, notEligible: 0, remaining: 0 };

/**
 * Hepsini gonder: sunucu istek basina en fazla 50 kisi isler; kalan sifirlanana kadar tekrar cagrilir.
 * Ilerleme durursa (islenen 0) dongu biter (sonsuz dongu yok).
 */
export async function sendAllInvites(
  send: (input: { attestation: true; userIds?: string[] }) => Promise<InviteSendResult>,
  onProgress?: (total: InviteSendResult) => void,
  maxRounds = 40,
): Promise<InviteSendResult> {
  let total = EMPTY_SEND_RESULT;
  for (let round = 0; round < maxRounds; round++) {
    const r = await send({ attestation: true });
    total = addResults(total, r);
    onProgress?.(total);
    if (r.remaining === 0 || r.processed === 0) break;
  }
  return total;
}
