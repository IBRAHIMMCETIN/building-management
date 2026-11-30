import { z } from 'zod';
import { apiClient } from './client';
import { personSchema } from './units';

/**
 * Adim 5b/5c - giris telefonu uclari.
 *   GET  /api/me/phone              -> { phone? (maskeli), pending? }      (sitede auth.phoneOtp acik olmali)
 *   POST /api/me/phone/start          { phone } -> { phone (maskeli), codeLength, expiresInSeconds, attemptsLeft }
 *   POST /api/me/phone/verify         { code }  -> { phone (maskeli) }
 *   PATCH /api/residents/:userId/phone { phone, reason } -> { person }   (yonetici numara duzeltmesi)
 * Hata kodlari: phone_in_use, phone_unchanged (409), rate_limited / otp_locked (429; otp_locked'ta
 * attemptsLeft 0), otp_invalid (400, attemptsLeft), otp_expired (400), phone_change_unavailable (503).
 */

export const myPhoneSchema = z.object({
  phone: z.string().optional(),
  pending: z.object({ phone: z.string(), expiresAt: z.string(), attemptsLeft: z.number() }).optional(),
});
export type MyPhone = z.infer<typeof myPhoneSchema>;

export const phoneChangeStartSchema = z.object({
  phone: z.string(),
  codeLength: z.number().int(),
  expiresInSeconds: z.number().int(),
  attemptsLeft: z.number().int(),
  /** Yalnizca sunucu OTP_MODE=test iken (gelistirme; WhatsApp'a kodsuz hello_world gider). */
  debugOtp: z.string().regex(/^\d{4,8}$/).optional(),
});
export type PhoneChangeStart = z.infer<typeof phoneChangeStartSchema>;

export const phoneApi = {
  mine: (signal?: AbortSignal) => apiClient.get('/api/me/phone', { signal, schema: myPhoneSchema }),
  start: (phone: string) => apiClient.post('/api/me/phone/start', { phone }, { schema: phoneChangeStartSchema }),
  verify: (code: string) => apiClient.post('/api/me/phone/verify', { code }, { schema: z.object({ phone: z.string() }) }),
  correct: (userId: string, input: { phone: string; reason: string }) =>
    apiClient.patch(`/api/residents/${encodeURIComponent(userId)}/phone`, input, { schema: z.object({ person: personSchema }) }),
};
