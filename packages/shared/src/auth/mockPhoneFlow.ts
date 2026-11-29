import { AuthFlowError, phoneFlowError } from './errors';
import { MOCK_CODE, MOCK_PHONE_RATE_LIMITED, MOCK_PHONE_UNAVAILABLE } from './mockScenarios';
import { maskTrPhone, normalizeTrMobile } from './phone';
import type { AuthSession, PhoneCodeResult, PhoneSignInStart } from './session';

/*
 * YALNIZCA yerel gelistirme: telefonla giris akisinin mock surumu (web ve mobil mock adapter'lari ortak).
 * Kod her zaman MOCK_CODE (123456); 3 yanlis kodda oturum kilitlenir (Cognito'daki gibi yeni kod gerekir).
 * Senaryolar: packages/shared/src/auth/mockScenarios.ts.
 */

export const MOCK_PHONE_CODE_LENGTH = 6;
export const MOCK_PHONE_TTL_SECONDS = 300;
export const MOCK_PHONE_MAX_ATTEMPTS = 3;

export function createMockPhoneFlow(deps: { issue: (phone: string) => Promise<AuthSession> | AuthSession }) {
  let pending: { phone: string; failures: number } | null = null;

  return {
    async start(phone: string): Promise<PhoneSignInStart> {
      const e164 = normalizeTrMobile(phone);
      if (!e164) throw phoneFlowError('InvalidPhone');
      pending = null;
      if (e164 === MOCK_PHONE_UNAVAILABLE) return { type: 'unavailable' };
      if (e164 === MOCK_PHONE_RATE_LIMITED) throw phoneFlowError('PhoneRateLimited');
      pending = { phone: e164, failures: 0 };
      return {
        type: 'codeSent',
        challenge: { phone: maskTrPhone(e164) ?? e164, codeLength: MOCK_PHONE_CODE_LENGTH, expiresInSeconds: MOCK_PHONE_TTL_SECONDS, attemptsLeft: MOCK_PHONE_MAX_ATTEMPTS },
      };
    },

    async confirm(code: string): Promise<PhoneCodeResult> {
      if (!pending) throw new AuthFlowError('SignInException', 'Giriş oturumu zaman aşımına uğradı. Lütfen baştan giriş yapın.');
      if (code === MOCK_CODE) {
        const { phone } = pending;
        pending = null;
        return { type: 'signedIn', step: { type: 'done', session: await deps.issue(phone) } };
      }
      pending.failures += 1;
      if (pending.failures >= MOCK_PHONE_MAX_ATTEMPTS) {
        pending = null;
        throw phoneFlowError('PhoneCodeLocked');
      }
      return { type: 'retry', attemptsLeft: MOCK_PHONE_MAX_ATTEMPTS - pending.failures };
    },
  };
}
