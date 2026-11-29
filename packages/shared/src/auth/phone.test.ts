import { describe, expect, it } from 'vitest';
import { extractOtp, formatCountdown, formatTrPhone, maskTrPhone, normalizeTrMobile, phoneDigits, secondsUntil } from './phone';

describe('Adim 5c - TR cep telefonu yardimcilari', () => {
  it('normalize: yaygin yazimlar E.164 olur; sabit hat / kisa numara reddedilir', () => {
    for (const v of ['05321234567', '5321234567', '+90 532 123 45 67', '0090 532 123 4567', '90(532)123-45-67', ' 0532.123.45.67 ']) {
      expect(normalizeTrMobile(v)).toBe('+905321234567');
    }
    for (const v of ['02121234567', '053212345', '+4915112345678', '', 'abc', 5321234567]) {
      expect(normalizeTrMobile(v)).toBeUndefined();
    }
  });

  it('yazarken bicimlendirme: ulke kodu ve bastaki 0 atilir, en fazla 10 hane', () => {
    expect(phoneDigits('+90 5')).toBe('5');
    expect(phoneDigits('00905321234567999')).toBe('5321234567');
    expect(formatTrPhone('')).toBe('');
    expect(formatTrPhone('0532')).toBe('+90 532');
    expect(formatTrPhone('0532123')).toBe('+90 532 123');
    expect(formatTrPhone('05321234567')).toBe('+90 532 123 45 67');
    expect(formatTrPhone('+90 532 123 45 678')).toBe('+90 532 123 45 67');
  });

  it('maskeleme yalnizca son dort haneyi gosterir', () => {
    expect(maskTrPhone('05321234567')).toBe('+90 5** *** 45 67');
    expect(maskTrPhone('0212')).toBeUndefined();
    expect(maskTrPhone(undefined)).toBeUndefined();
  });

  it('kod ayiklama: yapistirilan mesajdaki rakamlar, uzunlukla sinirli', () => {
    expect(extractOtp('Yönesist giriş kodunuz: 482 913')).toBe('482913');
    expect(extractOtp('1234567890')).toBe('123456');
    expect(extractOtp('12-34', 4)).toBe('1234');
    expect(extractOtp('kod yok')).toBe('');
  });

  it('geri sayim yardimcilari', () => {
    expect(secondsUntil(10_000, 0)).toBe(10);
    expect(secondsUntil(10_000, 9_001)).toBe(1);
    expect(secondsUntil(10_000, 20_000)).toBe(0);
    expect(formatCountdown(60)).toBe('1:00');
    expect(formatCountdown(45)).toBe('0:45');
    expect(formatCountdown(-3)).toBe('0:00');
  });
});
