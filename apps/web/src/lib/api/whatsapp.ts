import { type WhatsAppConsentInput, whatsappConsentSchema } from '@bm/shared/api/whatsapp';
import { apiClient } from './client';

/** Adim 4 - GET|PUT /api/me/whatsapp (sakinin WhatsApp izni). Sema ve riza metni: packages/shared/src/api/whatsapp.ts. */
export * from '@bm/shared/api/whatsapp';

export const whatsappApi = {
  get: (signal?: AbortSignal) => apiClient.get('/api/me/whatsapp', { signal, schema: whatsappConsentSchema }),
  put: (input: WhatsAppConsentInput) => apiClient.put('/api/me/whatsapp', input, { schema: whatsappConsentSchema }),
};
