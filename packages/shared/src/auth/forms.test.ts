import { describe, expect, it } from 'vitest';
import { forgotConfirmSchema, newPasswordFormSchema } from './forms';

describe('sifre semalari (Cognito politikasi)', () => {
  it.each([
    ['kisa1A', false],
    ['tumukucuk123', false],
    ['TUMUBUYUK123', false],
    ['RakamYokHarfVar', false],
    ['GecerliSifre1', true],
  ])('%s -> %s', (pw, ok) => {
    expect(newPasswordFormSchema.safeParse({ newPassword: pw, confirmPassword: pw }).success).toBe(ok);
  });

  it('tekrar alani eslesmeli', () => {
    const r = newPasswordFormSchema.safeParse({ newPassword: 'GecerliSifre1', confirmPassword: 'GecerliSifre2' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['confirmPassword']);
  });

  it('sifirlama kodu 6 hane', () => {
    const base = { newPassword: 'GecerliSifre1', confirmPassword: 'GecerliSifre1' };
    expect(forgotConfirmSchema.safeParse({ ...base, code: '12345' }).success).toBe(false);
    expect(forgotConfirmSchema.safeParse({ ...base, code: ' 123456 ' }).success).toBe(true);
  });
});

describe('e-posta', () => {
  it('bosluklu ve buyuk harfli girisi normalize edip kabul eder', async () => {
    const { loginSchema } = await import('./forms');
    expect(loginSchema.parse({ email: '  Ayse@Site.COM ', password: 'x' }).email).toBe('ayse@site.com');
  });
});

describe('sifremi unuttum: e-posta veya telefon', () => {
  it('e-postayi normalize eder', async () => {
    const { forgotRequestSchema } = await import('./forms');
    expect(forgotRequestSchema.parse({ email: ' Ayse@Site.COM ' }).email).toBe('ayse@site.com');
  });

  it.each(['0532 123 45 67', '5321234567', '+90 532 123 45 67'])('telefonu E.164 yapar: %s', async (v) => {
    const { forgotRequestSchema } = await import('./forms');
    expect(forgotRequestSchema.parse({ email: v }).email).toBe('+905321234567');
  });

  it.each(['', 'ayse@', '12345'])('gecersiz girisi reddeder: "%s"', async (v) => {
    const { forgotRequestSchema } = await import('./forms');
    expect(forgotRequestSchema.safeParse({ email: v }).success).toBe(false);
  });
});
