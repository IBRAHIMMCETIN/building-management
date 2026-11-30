import { describe, expect, it, vi } from 'vitest';
import { createCognitoPhoneFlow } from './phoneFlow';
import type { AuthSession, SignInStep } from './session';

type Out = { nextStep: { signInStep: string; additionalInfo?: Record<string, string> } };

const CUSTOM = 'CONFIRM_SIGN_IN_WITH_CUSTOM_CHALLENGE';
const ticketChallenge: Out = { nextStep: { signInStep: CUSTOM, additionalInfo: { step: 'ticket' } } };
const otp = (info: Record<string, string>): Out => ({ nextStep: { signInStep: CUSTOM, additionalInfo: { step: 'otp', ...info } } });
const named = (name: string) => Object.assign(new Error(name), { name });
const SESSION = { idToken: 'i', accessToken: 'a', claims: { sub: 'u', exp: 0 } } as AuthSession;

function response(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

function setup(over: { fetch?: () => Promise<Response>; signIn?: () => Promise<Out>; confirm?: Out[] } = {}) {
  const fetchImpl = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(over.fetch ?? (async () => response(200, { username: '+905321234567', ticket: 'T1', expiresAt: 'x' })));
  const signIn = vi.fn<(input: { username: string; options: { authFlowType: 'CUSTOM_WITHOUT_SRP' } }) => Promise<Out>>(over.signIn ?? (async () => ticketChallenge));
  const queue = [...(over.confirm ?? [])];
  const confirmSignIn = vi.fn(async (_: { challengeResponse: string }) => {
    const next = queue.shift();
    if (!next) throw new Error('beklenmeyen confirmSignIn');
    return next;
  });
  const signOut = vi.fn(async () => undefined);
  const toStep = vi.fn(async (out: Out): Promise<SignInStep> => (out.nextStep.signInStep === 'DONE' ? { type: 'done', session: SESSION } : { type: 'totpRequired' }));
  const flow = createCognitoPhoneFlow<Out>({ apiUrl: 'https://api.test', fetchImpl: fetchImpl as unknown as typeof fetch, signIn, confirmSignIn, signOut, toStep });
  return { flow, fetchImpl, signIn, confirmSignIn, signOut, toStep };
}

describe('Adim 5c - Cognito telefon akisi', () => {
  it('bilet -> CUSTOM_WITHOUT_SRP -> bilet challenge -> kod gonderildi', async () => {
    const t = setup({ confirm: [otp({ delivery: 'whatsapp', codeLength: '6', expiresInSeconds: '300', attemptsLeft: '3' })] });
    const r = await t.flow.start('0532 123 45 67');
    expect(t.fetchImpl).toHaveBeenCalledWith('https://api.test/api/public/auth/phone/start', expect.objectContaining({ method: 'POST', body: JSON.stringify({ phone: '+905321234567' }) }));
    expect(t.signIn).toHaveBeenCalledWith({ username: '+905321234567', options: { authFlowType: 'CUSTOM_WITHOUT_SRP' } });
    expect(t.confirmSignIn).toHaveBeenCalledWith({ challengeResponse: 'T1' });
    expect(r).toEqual({ type: 'codeSent', challenge: { phone: '+90 5** *** 45 67', codeLength: 6, expiresInSeconds: 300, attemptsLeft: 3 } });
  });

  it('sunucu test modu: debugOtp challenge icine tasinir; bicim disi deger yok sayilir', async () => {
    const withDebug = await setup({ confirm: [otp({ delivery: 'whatsapp', codeLength: '6', debugOtp: '482913' })] }).flow.start('05321234567');
    expect(withDebug).toMatchObject({ type: 'codeSent', challenge: { debugOtp: '482913' } });
    const bad = await setup({ confirm: [otp({ delivery: 'whatsapp', debugOtp: '<script>' })] }).flow.start('05321234567');
    expect(bad.type === 'codeSent' && 'debugOtp' in bad.challenge).toBe(false);
  });

  it('gecersiz numarada API cagrilmaz', async () => {
    const t = setup();
    await expect(t.flow.start('0212 123 45 67')).rejects.toMatchObject({ code: 'InvalidPhone' });
    expect(t.fetchImpl).not.toHaveBeenCalled();
  });

  it('baslatma ucu hatalari: 429 sinir, 400 numara, 5xx kullanilamaz, ag hatasi', async () => {
    await expect(setup({ fetch: async () => response(429, {}) }).flow.start('05321234567')).rejects.toMatchObject({ code: 'PhoneRateLimited' });
    await expect(setup({ fetch: async () => response(400, {}) }).flow.start('05321234567')).rejects.toMatchObject({ code: 'InvalidPhone' });
    await expect(setup({ fetch: async () => response(503, {}) }).flow.start('05321234567')).rejects.toMatchObject({ code: 'PhoneLoginUnavailable' });
    await expect(setup({ fetch: async () => response(200, { username: 1 }) }).flow.start('05321234567')).rejects.toMatchObject({ code: 'PhoneLoginUnavailable' });
    await expect(setup({ fetch: async () => Promise.reject(new TypeError('Failed to fetch')) }).flow.start('05321234567')).rejects.toMatchObject({ code: 'NetworkError' });
  });

  it('teslimat durumlari: uygun degil (tek tip), sinir, gonderim hatasi', async () => {
    expect(await setup({ confirm: [otp({ delivery: 'unavailable' })] }).flow.start('05321234567')).toEqual({ type: 'unavailable' });
    await expect(setup({ confirm: [otp({ delivery: 'rate_limited' })] }).flow.start('05321234567')).rejects.toMatchObject({ code: 'PhoneRateLimited' });
    await expect(setup({ confirm: [otp({ delivery: 'error' })] }).flow.start('05321234567')).rejects.toMatchObject({ code: 'PhoneSendFailed' });
  });

  it('yarim kalmis oturumda bir kez cikis yapip yeniden dener', async () => {
    let calls = 0;
    const t = setup({
      signIn: async () => {
        calls += 1;
        if (calls === 1) throw named('UserAlreadyAuthenticatedException');
        return ticketChallenge;
      },
      confirm: [otp({ delivery: 'whatsapp' })],
    });
    await expect(t.flow.start('05321234567')).resolves.toMatchObject({ type: 'codeSent' });
    expect(t.signOut).toHaveBeenCalledTimes(1);
    expect(t.signIn).toHaveBeenCalledTimes(2);
  });

  it('kod: yanlis -> kalan hak, dogru -> oturum', async () => {
    const t = setup({ confirm: [otp({ attemptsLeft: '2' }), { nextStep: { signInStep: 'DONE' } }] });
    expect(await t.flow.confirm('000000')).toEqual({ type: 'retry', attemptsLeft: 2 });
    expect(await t.flow.confirm('123456')).toEqual({ type: 'signedIn', step: { type: 'done', session: SESSION } });
  });

  it('kod: Cognito oturumu bitirdiyse kilit; yeni sifre isteyen eski hesapta cikis + yonlendirme', async () => {
    const locked = setup();
    locked.confirmSignIn.mockRejectedValueOnce(named('NotAuthorizedException'));
    await expect(locked.flow.confirm('000000')).rejects.toMatchObject({ code: 'PhoneCodeLocked' });

    const legacy = setup({ confirm: [{ nextStep: { signInStep: 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED' } }] });
    await expect(legacy.flow.confirm('123456')).rejects.toMatchObject({ code: 'PhonePasswordSetupRequired' });
    expect(legacy.signOut).toHaveBeenCalled();
  });
});
