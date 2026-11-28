/**
 * Adim 4 - WhatsApp telefon numarasi kurallari (Turkiye cep telefonu).
 *
 * Kabul edilen yazimlar: "0532 123 45 67", "532 123 45 67", "5321234567", "+90 532 123 45 67",
 * "90 532 123 4567", "(0532) 123-45-67". Hepsi E.164 `+905321234567` olur.
 * Turkiye disi numara ve sabit hat (5 ile baslamayan) reddedilir: WhatsApp bildirimi yalnizca cep
 * telefonuna gider ve gecersiz numara Meta'ya hic gonderilmez (erken red).
 */

const SEPARATORS = /[\s().-]/g;
const TR_MOBILE = /^(?:\+90|0090|90|0)?(5\d{9})$/;

/** Gecerli TR cep telefonu -> E.164 (`+905XXXXXXXXX`); degilse `undefined`. */
export function normalizeTrMobile(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const compact = value.trim().replace(SEPARATORS, '');
  if (compact.length === 0 || compact.length > 16) return undefined;
  const m = TR_MOBILE.exec(compact);
  return m ? `+90${m[1]}` : undefined;
}

/** Meta Cloud API alicisi: E.164 numaranin `+` olmadan rakamlari (`905321234567`). */
export function toWaRecipient(e164: string): string {
  if (!/^\+905\d{9}$/.test(e164)) throw new Error('Gecersiz E.164 TR cep numarasi');
  return e164.slice(1);
}

/** Log / ekran icin maskeli numara: `+90 5** *** 45 67`. */
export function maskPhone(e164: string | undefined): string | undefined {
  if (!e164 || !/^\+905\d{9}$/.test(e164)) return undefined;
  return `+90 5** *** ${e164.slice(9, 11)} ${e164.slice(11, 13)}`;
}
