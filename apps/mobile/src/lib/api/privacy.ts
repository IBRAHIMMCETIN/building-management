import { legalStatusSchema } from '@bm/shared/api/privacy';
import type { ApiClient } from './createApiClient';

/** Adim 8-2 - KVKK okundu / kabul uclari (web: apps/web/src/lib/api/privacy.ts). */
export const privacyEndpoints = {
  legalStatus: (api: ApiClient, signal?: AbortSignal) => api.get('/api/me/legal', { signal, schema: legalStatusSchema }),
  acknowledge: (api: ApiClient, documents: { key: string; version: string }[]) =>
    api.post('/api/me/legal/acknowledge', { documents, channel: 'mobile' }, { schema: legalStatusSchema }),
};

/** Web'deki hukuki metin sayfalari (uygulama ici tarayicida acilir). */
export const LEGAL_WEB_PATHS = { kvkk: '/kvkk', privacy: '/gizlilik', terms: '/kullanim-kosullari', dpa: '/veri-isleme-sozlesmesi' } as const;
