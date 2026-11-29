/**
 * Adim 5c - telefonla giris (web + mobil ortak, cerceve bagimsiz).
 *
 * Sunucu kurali ile ayni (apps/api/src/modules/whatsapp/phone.ts): yalnizca Turkiye cep telefonu,
 * E.164 `+905XXXXXXXXX`. Istemci numarayi yazarken `+90 5xx xxx xx xx` bicimine getirir; sunucu yine
 * kendisi dogrular.
 */

const TR_MOBILE = /^(?:\+90|0090|90|0)?(5\d{9})$/;

/** Gecerli TR cep telefonu -> E.164 (`+905XXXXXXXXX`); degilse `undefined`. */
export function normalizeTrMobile(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const compact = value.trim().replace(/[\s().-]/g, '');
  if (compact.length === 0 || compact.length > 16) return undefined;
  const m = TR_MOBILE.exec(compact);
  return m ? `+90${m[1]}` : undefined;
}

/**
 * Yazilan metinden ulusal numaranin rakamlari (en fazla 10, `5` ile baslar). Ulke kodu (`+90`,
 * `0090`, `90`) ve basa yazilan `0` atilir: ulusal cep numarasi 9 veya 0 ile baslamaz, bu yuzden
 * yazarken de belirsizlik yoktur ("+90 5" -> "5").
 */
export function phoneDigits(value: string): string {
  let d = value.replace(/\D/g, '');
  if (d.startsWith('0090')) d = d.slice(4);
  else if (d.startsWith('90')) d = d.slice(2);
  else if (d.startsWith('0')) d = d.slice(1);
  return d.slice(0, 10);
}

/** Yazarken bicimlendirme: "05321234567" -> "+90 532 123 45 67" (eksik rakamla da calisir). */
export function formatTrPhone(value: string): string {
  const d = phoneDigits(value);
  if (!d) return '';
  const parts = [d.slice(0, 3), d.slice(3, 6), d.slice(6, 8), d.slice(8, 10)].filter(Boolean);
  return `+90 ${parts.join(' ')}`;
}

/** Ekran / ozet icin maskeli numara: `+90 5** *** 45 67`. Gecersizse `undefined`. */
export function maskTrPhone(value: string | undefined): string | undefined {
  const e164 = normalizeTrMobile(value);
  if (!e164) return undefined;
  return `+90 5** *** ${e164.slice(9, 11)} ${e164.slice(11, 13)}`;
}

/** Yapistirilan / yazilan metinden kod rakamlari ("Kodunuz: 482 913" -> "482913"). */
export function extractOtp(text: string, length = 6): string {
  return text.replace(/\D/g, '').slice(0, length);
}

/** Yeni kod istemeden once beklenecek sure (sunucu sinirlari: numara basina 15 dk'da 3 kod). */
export const OTP_RESEND_SECONDS = 60;

/** Geri sayim: `until` (ms) anina kalan tam saniye (0'in altina inmez). */
export function secondsUntil(until: number, now: number = Date.now()): number {
  return Math.max(0, Math.ceil((until - now) / 1000));
}

/** "0:45" bicimi. */
export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Uygun olmayan / kayitsiz numarada tek tip mesaj (numaranin kayitli olup olmadigi sizdirilmaz). */
export const PHONE_UNAVAILABLE_MESSAGE =
  'Bu numarayla telefonla giriş yapılamıyor. Yöneticinizden numaranızı kontrol etmesini isteyin veya e-posta ile giriş yapın.';
