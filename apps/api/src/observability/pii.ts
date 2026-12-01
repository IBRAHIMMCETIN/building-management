/**
 * Adim 8-3 - uygulama loglarinda ve mali defter metinlerinde kisisel veri maskeleme.
 *
 * Desenler: e-posta, TR IBAN, TR cep telefonu (+90 / 0 / yalin 5xx), T.C. kimlik no (11 hane +
 * resmi kontrol hanesi; rastgele 11 haneli sayi yakalanmaz). Ad soyad desenle bulunamaz: kural olarak
 * loga ve deftere ad yazilmaz (statik test: apps/api/test/adim8-privacy-pii.test.ts).
 *
 *  - `maskPii(text)`: metindeki eslesmeleri maskeler (`a***@d***`, `TR** **** ... 1234`, `+90 5** *** ** 67`, `***********`).
 *  - `findPiiKinds(value)`: nesne / dizi / metin icinde bulunan turler (test ve koruma icin).
 *  - `installLogMasking()`: Lambda giris noktalarinda console.log/info/warn/error/debug metin
 *    argumanlarini ve hata mesajlarini maskeler (idempotent). EMF metrik satirlari etkilenmez (sayi).
 */

const EMAIL = /\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9])[A-Za-z0-9.-]*\.[A-Za-z]{2,}\b/g;
const IBAN = /\bTR\s?\d{2}(?:\s?\d{4}){5}\s?\d{2}\b/gi;
const PHONE = /(?<![\d+])(?:\+?90[\s-]?|0)?5\d{2}[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}(?!\d)/g;
const ELEVEN_DIGITS = /(?<!\d)[1-9]\d{10}(?!\d)/g;

/** T.C. kimlik numarasi kontrol haneleri (resmi algoritma). */
export function isTckn(value: string): boolean {
  if (!/^[1-9]\d{10}$/.test(value)) return false;
  const d = value.split('').map(Number);
  const odd = d[0]! + d[2]! + d[4]! + d[6]! + d[8]!;
  const even = d[1]! + d[3]! + d[5]! + d[7]!;
  const d10 = (((odd * 7 - even) % 10) + 10) % 10;
  const d11 = d.slice(0, 10).reduce((s, x) => s + x, 0) % 10;
  return d[9] === d10 && d[10] === d11;
}

export type PiiKind = 'email' | 'iban' | 'phone' | 'tckn';

export function maskPii(text: string): string {
  if (!text) return text;
  return text
    .replace(EMAIL, (_m, a: string, b: string) => `${a}***@${b}***`)
    .replace(IBAN, (m) => `TR** **** **** **** **** ${m.replace(/\s/g, '').slice(-4)}`)
    .replace(ELEVEN_DIGITS, (m) => (isTckn(m) ? '***********' : m))
    .replace(PHONE, (m) => `+90 5** *** ** ${m.replace(/\D/g, '').slice(-2)}`);
}

export function findPiiKinds(value: unknown, depth = 0): PiiKind[] {
  const found = new Set<PiiKind>();
  const visit = (v: unknown, d: number) => {
    if (d > 6 || v === null || v === undefined) return;
    if (typeof v === 'string') {
      if (new RegExp(EMAIL.source).test(v)) found.add('email');
      if (new RegExp(IBAN.source, 'i').test(v)) found.add('iban');
      if (new RegExp(PHONE.source).test(v)) found.add('phone');
      for (const m of v.match(new RegExp(ELEVEN_DIGITS.source, 'g')) ?? []) if (isTckn(m)) found.add('tckn');
      return;
    }
    if (Array.isArray(v)) {
      for (const x of v) visit(x, d + 1);
      return;
    }
    if (typeof v === 'object') for (const x of Object.values(v as Record<string, unknown>)) visit(x, d + 1);
  };
  visit(value, depth);
  return [...found];
}

const INSTALLED = Symbol.for('bm.logMasking');

type ConsoleLike = Pick<Console, 'log' | 'info' | 'warn' | 'error' | 'debug'>;

function maskArg(arg: unknown): unknown {
  if (typeof arg === 'string') return maskPii(arg);
  if (arg instanceof Error) {
    const message = maskPii(arg.message);
    if (message === arg.message) return arg;
    const copy = new Error(message);
    copy.name = arg.name;
    copy.stack = arg.stack ? maskPii(arg.stack) : undefined;
    return copy;
  }
  return arg;
}

/** Console metodlarini maskeleyen sarmalayicilarla degistirir (ayni hedefe ikinci kez kurulmaz). */
export function installLogMasking(target: ConsoleLike = console): void {
  const t = target as ConsoleLike & { [INSTALLED]?: boolean };
  if (t[INSTALLED]) return;
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    const original = t[method].bind(t);
    t[method] = (...args: unknown[]) => original(...args.map(maskArg));
  }
  t[INSTALLED] = true;
}
