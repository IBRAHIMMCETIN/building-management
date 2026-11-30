import { AuthFlowError, phoneFlowError, toAuthFlowError } from './errors';
import { maskTrPhone, normalizeTrMobile } from './phone';
import type { PhoneChallenge, PhoneCodeResult, PhoneSignInStart, SignInStep } from './session';

/*
 * Adim 5c - Cognito telefon + WhatsApp kodu giris akisi (web ve mobil Cognito adapter'lari ortak).
 *
 *  1. `POST /api/public/auth/phone/start { phone }` -> { username (E.164), ticket }. IP siniri burada
 *     (Cognito tetikleyicileri istemci IP'sini gormez). Numaranin kayitli olup olmadigi bu adimda sizmaz.
 *  2. Amplify `signIn({ username, authFlowType: 'CUSTOM_WITHOUT_SRP' })` -> ilk ozel challenge: bilet.
 *  3. `confirmSignIn(ticket)` -> ikinci challenge: kod. `additionalInfo` (publicChallengeParameters):
 *     `{ step: 'otp', delivery: 'whatsapp' | 'unavailable' | 'rate_limited' | 'error', codeLength,
 *     expiresInSeconds, attemptsLeft, debugOtp? }` (`debugOtp` yalnizca sunucu OTP_MODE=test iken).
 *  4. `confirmSignIn(code)` -> DONE (token) | ayni challenge (yanlis kod, kalan hak) | NotAuthorized
 *     (3 yanlis / sure doldu: Cognito oturumu bitirir, yeni kod gerekir).
 * Amplify fonksiyonlari disaridan verilir (test edilebilir; Amplify'a bagimli degil).
 */

export type SignInOutputLike = {
  nextStep: { signInStep: string; additionalInfo?: Record<string, string> };
};

export type CognitoPhoneFlowDeps<O extends SignInOutputLike> = {
  /** API kok adresi (web: VITE_API_URL, bos olabilir: ayni koken; mobil: EXPO_PUBLIC_API_URL). */
  apiUrl: string;
  fetchImpl: typeof fetch;
  signIn: (input: { username: string; options: { authFlowType: 'CUSTOM_WITHOUT_SRP' } }) => Promise<O>;
  confirmSignIn: (input: { challengeResponse: string }) => Promise<O>;
  signOut: () => Promise<void>;
  /** Adapter'in kendi adim cevirisi (DONE -> oturum, TOTP...). */
  toStep: (out: O) => Promise<SignInStep>;
};

const CUSTOM = 'CONFIRM_SIGN_IN_WITH_CUSTOM_CHALLENGE';

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

function challengeOf(info: Record<string, string> | undefined, e164: string): PhoneChallenge {
  const debugOtp = info?.debugOtp;
  return {
    phone: maskTrPhone(e164) ?? e164,
    codeLength: num(info?.codeLength, 6),
    expiresInSeconds: num(info?.expiresInSeconds, 300),
    attemptsLeft: num(info?.attemptsLeft, 3),
    // Sunucu OTP_MODE=test iken (yalnizca gelistirme) kod; bicim disi deger yok sayilir.
    ...(typeof debugOtp === 'string' && /^\d{4,8}$/.test(debugOtp) ? { debugOtp } : {}),
  };
}

export function createCognitoPhoneFlow<O extends SignInOutputLike>(deps: CognitoPhoneFlowDeps<O>) {
  async function requestTicket(e164: string): Promise<{ username: string; ticket: string }> {
    let res: Response;
    try {
      res = await deps.fetchImpl(`${deps.apiUrl}/api/public/auth/phone/start`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone: e164 }),
      });
    } catch (err) {
      throw phoneFlowError('NetworkError', err);
    }
    if (res.status === 429) throw phoneFlowError('PhoneRateLimited');
    if (res.status === 400) throw phoneFlowError('InvalidPhone');
    if (!res.ok) throw phoneFlowError('PhoneLoginUnavailable');
    const body = (await res.json().catch(() => ({}))) as { username?: unknown; ticket?: unknown };
    if (typeof body.username !== 'string' || typeof body.ticket !== 'string') throw phoneFlowError('PhoneLoginUnavailable');
    return { username: body.username, ticket: body.ticket };
  }

  async function begin(username: string): Promise<O> {
    const attempt = () => deps.signIn({ username, options: { authFlowType: 'CUSTOM_WITHOUT_SRP' } });
    try {
      return await attempt();
    } catch (err) {
      // Yarim kalmis / eski oturum: temizleyip bir kez daha dene (e-posta girisiyle ayni).
      if (err instanceof Error && err.name === 'UserAlreadyAuthenticatedException') {
        await deps.signOut();
        return attempt();
      }
      throw err;
    }
  }

  return {
    async start(phone: string): Promise<PhoneSignInStart> {
      const e164 = normalizeTrMobile(phone);
      if (!e164) throw phoneFlowError('InvalidPhone');
      const { username, ticket } = await requestTicket(e164);
      try {
        const first = await begin(username);
        if (first.nextStep.signInStep !== CUSTOM) throw phoneFlowError('PhoneLoginUnavailable');
        const otp = await deps.confirmSignIn({ challengeResponse: ticket });
        const info = otp.nextStep.additionalInfo;
        if (otp.nextStep.signInStep !== CUSTOM || info?.step !== 'otp') throw phoneFlowError('PhoneLoginUnavailable');
        switch (info.delivery) {
          case 'whatsapp':
            return { type: 'codeSent', challenge: challengeOf(info, e164) };
          case 'unavailable':
            return { type: 'unavailable' };
          case 'rate_limited':
            throw phoneFlowError('PhoneRateLimited');
          default:
            throw phoneFlowError('PhoneSendFailed');
        }
      } catch (err) {
        if (err instanceof AuthFlowError) throw err;
        throw toAuthFlowError(err);
      }
    },

    async confirm(code: string): Promise<PhoneCodeResult> {
      let out: O;
      try {
        out = await deps.confirmSignIn({ challengeResponse: code });
      } catch (err) {
        // Cognito oturumu bitirdi (3 yanlis kod, kod / oturum suresi doldu): yeni kod gerekir.
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAuthorizedException' || name === 'SignInException' || name === 'ExpiredCodeException') throw phoneFlowError('PhoneCodeLocked', err);
        throw toAuthFlowError(err);
      }
      const step = out.nextStep.signInStep;
      if (step === CUSTOM && out.nextStep.additionalInfo?.step === 'otp') {
        return { type: 'retry', attemptsLeft: num(out.nextStep.additionalInfo.attemptsLeft, 0) };
      }
      if (step === 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED') {
        // E-posta daveti tamamlanmamis eski hesap: telefonla sifre belirletilmez.
        await deps.signOut().catch(() => undefined);
        throw phoneFlowError('PhonePasswordSetupRequired');
      }
      try {
        return { type: 'signedIn', step: await deps.toStep(out) };
      } catch (err) {
        if (err instanceof AuthFlowError) throw err;
        throw toAuthFlowError(err);
      }
    },
  };
}

export type CognitoPhoneFlow = ReturnType<typeof createCognitoPhoneFlow>;
