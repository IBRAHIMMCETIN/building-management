import { describe, expect, it } from 'vitest';
import { initialLoginMethod } from './loginMethod';

describe('Adim 5c - giris sekmesi secimi', () => {
  it('telefon destekleniyorsa varsayilan telefon; son secilen e-postaysa e-posta', () => {
    expect(initialLoginMethod({ phoneSupported: true })).toBe('phone');
    expect(initialLoginMethod({ phoneSupported: true, stored: 'email' })).toBe('email');
    expect(initialLoginMethod({ phoneSupported: true, stored: 'phone' })).toBe('phone');
  });

  it('e-posta akisindan donuste (sifre sifirlama) e-posta; destek yoksa her zaman e-posta', () => {
    expect(initialLoginMethod({ phoneSupported: true, email: 'a@b.co' })).toBe('email');
    expect(initialLoginMethod({ phoneSupported: false, stored: 'phone' })).toBe('email');
  });
});
