import {
  anonymizePreviewSchema,
  departedPeopleSchema,
  legalStatusSchema,
  myPrivacySchema,
  platformLegalStatsSchema,
  privacyExportSchema,
  privacyRequestListSchema,
  privacyRequestSchema,
  signedFileSchema,
  siteLegalStatsSchema,
  type PrivacyRequestType,
} from '@bm/shared/api/privacy';
import { z } from 'zod';
import { apiClient } from './client';

/** Adim 8 - KVKK uclari (semalar packages/shared/src/api/privacy.ts). */

const platformRequestSchema = privacyRequestSchema.extend({
  siteName: z.string().optional(),
  daysElapsed: z.number().int(),
  daysLeft: z.number().int(),
  level: z.enum(['ok', 'warning', 'overdue']),
});
export type PlatformPrivacyRequest = z.infer<typeof platformRequestSchema>;
const platformRequestListSchema = z.object({ items: z.array(platformRequestSchema) });
const anonymizeResultSchema = z.object({ userId: z.string(), stage: z.string(), loginDeleted: z.boolean() });

export const privacyApi = {
  legalStatus: (signal?: AbortSignal) => apiClient.get('/api/me/legal', { signal, schema: legalStatusSchema }),
  acknowledge: (documents: { key: string; version: string }[]) =>
    apiClient.post('/api/me/legal/acknowledge', { documents, channel: 'web' }, { schema: legalStatusSchema }),
  siteStats: (signal?: AbortSignal) => apiClient.get('/api/privacy/legal-stats', { signal, schema: siteLegalStatsSchema }),
  notice: () => apiClient.get('/api/privacy/notice', { schema: signedFileSchema }),
  mine: (signal?: AbortSignal) => apiClient.get('/api/privacy/me', { signal, schema: myPrivacySchema }),
  exportMine: () => apiClient.post('/api/privacy/me/export', {}, { schema: privacyExportSchema }),
  createRequest: (input: { type: PrivacyRequestType; description: string }) => apiClient.post('/api/privacy/me/requests', input, { schema: privacyRequestSchema }),
  siteRequests: (signal?: AbortSignal) => apiClient.get('/api/privacy/requests', { signal, schema: privacyRequestListSchema }),
  respond: (requestId: string, input: { status: 'in_review' | 'answered' | 'rejected'; response?: string; expectedVersion: number }) =>
    apiClient.post(`/api/privacy/requests/${encodeURIComponent(requestId)}/respond`, input, { schema: privacyRequestSchema }),
  departedPeople: (signal?: AbortSignal) => apiClient.get('/api/privacy/people', { signal, schema: departedPeopleSchema }),
  anonymizePreview: (userId: string, signal?: AbortSignal) =>
    apiClient.get(`/api/privacy/people/${encodeURIComponent(userId)}/anonymize`, { signal, schema: anonymizePreviewSchema }),
  anonymize: (userId: string, input: { confirmToken: string; confirmText: string; reason: string }) =>
    apiClient.post(`/api/privacy/people/${encodeURIComponent(userId)}/anonymize`, input, { schema: anonymizeResultSchema }),
  platformStats: (signal?: AbortSignal) => apiClient.get('/api/admin/privacy/legal-stats', { signal, schema: platformLegalStatsSchema }),
  platformRequests: (filter: 'open' | 'all', signal?: AbortSignal) =>
    apiClient.get(`/api/admin/privacy/requests?filter=${filter}`, { signal, schema: platformRequestListSchema }),
  createManualRequest: (input: { apartmentId: string; type: PrivacyRequestType; description: string; requesterName: string; requesterContact?: string; receivedAt?: string }) =>
    apiClient.post('/api/admin/privacy/requests', input, { schema: privacyRequestSchema }),
};

/** Oran metni: "12 / 40 (%30)". */
export function ratioText(r: { total: number; done: number }): string {
  if (r.total === 0) return '—';
  return `${r.done} / ${r.total} (%${Math.round((r.done / r.total) * 100)})`;
}
