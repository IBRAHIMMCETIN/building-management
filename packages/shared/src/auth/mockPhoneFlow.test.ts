import { describe, expect, it } from 'vitest';
import { AuthFlowError } from './errors';
import { createMockPhoneFlow } from './mockPhoneFlow';
import { MOCK_CODE, MOCK_PHONE_RATE_LIMITED, MOCK_PHONE_UNAVAILABLE, issueMockPhoneToken } from './mockScenarios';
import { type AuthSession, decodeClaims } from './session';

const issue = (phone: string): AuthSession => {
  const token = issueMockPhoneToken(phone);
  const claims = decodeClaims(token);
  if (!claims) throw new Error('token');
  return { idToken: token, accessToken: token, claims };
};

describe('Adim 5c - mock telefon akisi', () => {
  it('kod gonderilir, 123456 ile giris yapilir (telefon claim, e-posta yok)', async () => {
    const flow = createMockPhoneFlow({ issue });
    const started = await flow.start('0532 123 45 67');
    expect(started).toEqual({ type: 'codeSent', challenge: { phone: '+90 5** *** 45 67', codeLength: 6, expiresInSeconds: 300, attemptsLeft: 3 } });
    const result = await flow.confirm(MOCK_CODE);
    expect(result.type).toBe('signedIn');
    if (result.type !== 'signedIn' || result.step.type !== 'done') throw new Error('giris yok');
    expect(result.step.session.claims).toMatchObject({ phone: '+905321234567', role: 'resident' });
    expect(result.step.session.claims.email).toBeUndefined();
  });

  it('gorevli / guvenlik senaryo numaralari kendi rolleriyle girer', async () => {
    const flow = createMockPhoneFlow({ issue });
    await flow.start('+905551110002');
    const result = await flow.confirm(MOCK_CODE);
    expect(result.type === 'signedIn' && result.step.type === 'done' && result.step.session.claims.role).toBe('security_guard');
  });

  it('yanlis kod hakki dusurur, 3. yanlista kilitlenir', async () => {
    const flow = createMockPhoneFlow({ issue });
    await flow.start('05321234567');
    expect(await flow.confirm('000000')).toEqual({ type: 'retry', attemptsLeft: 2 });
    expect(await flow.confirm('000000')).toEqual({ type: 'retry', attemptsLeft: 1 });
    await expect(flow.confirm('000000')).rejects.toMatchObject({ code: 'PhoneCodeLocked' });
    // Kilitten sonra baslatilmis giris yok.
    await expect(flow.confirm(MOCK_CODE)).rejects.toBeInstanceOf(AuthFlowError);
  });

  it('uygun olmayan numara, sinir asimi ve gecersiz numara', async () => {
    const flow = createMockPhoneFlow({ issue });
    expect(await flow.start(MOCK_PHONE_UNAVAILABLE)).toEqual({ type: 'unavailable' });
    await expect(flow.start(MOCK_PHONE_RATE_LIMITED)).rejects.toMatchObject({ code: 'PhoneRateLimited' });
    await expect(flow.start('0212 123 45 67')).rejects.toMatchObject({ code: 'InvalidPhone' });
  });
});
