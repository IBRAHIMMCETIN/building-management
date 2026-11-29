import { randomBytes } from 'node:crypto';
import { type OtpMacer, macEquals } from './mac.js';
import { type OtpStore, otpKeys } from './store.js';

/**
 * Adim 5a - giris baslatma bileti.
 *
 * Cognito tetikleyicileri (LITE katmani) istemci IP'sini gormez. IP basina sinir bu yuzden
 * `POST /api/public/auth/phone/start` adiminda (API Gateway `sourceIp`) uygulanir; adim, numaraya
 * bagli, kisa omurlu, tek kullanimlik ve imzali bir bilet dondurur. Ilk ozel challenge (`TICKET`)
 * bu bileti ister: bilet olmadan Cognito'ya dogrudan giden istekler kod URETTIREMEZ.
 *
 * Bicim: `<base64url(json)>.<hmac>`; json = { v: 1, p: hmac(numara) ilk 32, e: bitis (epoch sn), n: nonce }.
 * Bilet numaranin kayitli olup olmadigini SOYLEMEZ (her gecerli bicimdeki numaraya ayni bicimde uretilir).
 */

export type TicketPayload = { v: 1; p: string; e: number; n: string };

export type TicketVerdict = 'ok' | 'invalid' | 'expired' | 'used';

const NONCE = /^[A-Za-z0-9_-]{16,64}$/;

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const unb64 = (s: string) => Buffer.from(s, 'base64url').toString('utf8');

export const phoneFingerprint = async (macer: OtpMacer, e164: string) => (await macer.mac('phone', e164)).slice(0, 32);

export async function issueTicket(options: {
  phone: string;
  macer: OtpMacer;
  ttlSeconds: number;
  now: Date;
  nonce?: string;
}): Promise<{ ticket: string; expiresAt: string }> {
  const e = Math.floor(options.now.getTime() / 1000) + options.ttlSeconds;
  const payload: TicketPayload = { v: 1, p: await phoneFingerprint(options.macer, options.phone), e, n: options.nonce ?? randomBytes(18).toString('base64url') };
  const body = b64(JSON.stringify(payload));
  const sig = await options.macer.mac('ticket', body);
  return { ticket: `${body}.${sig}`, expiresAt: new Date(e * 1000).toISOString() };
}

/** Bicim, imza, numara ve sure kontrolu (tuketmeden). */
export async function inspectTicket(options: { ticket: unknown; phone: string | undefined; macer: OtpMacer; now: Date }): Promise<{ verdict: TicketVerdict; payload?: TicketPayload }> {
  const { ticket } = options;
  if (typeof ticket !== 'string' || ticket.length > 512) return { verdict: 'invalid' };
  const dot = ticket.indexOf('.');
  if (dot <= 0) return { verdict: 'invalid' };
  const body = ticket.slice(0, dot);
  const sig = ticket.slice(dot + 1);
  if (!macEquals(sig, await options.macer.mac('ticket', body))) return { verdict: 'invalid' };
  let payload: TicketPayload;
  try {
    payload = JSON.parse(unb64(body)) as TicketPayload;
  } catch {
    return { verdict: 'invalid' };
  }
  if (payload?.v !== 1 || typeof payload.p !== 'string' || typeof payload.e !== 'number' || typeof payload.n !== 'string' || !NONCE.test(payload.n)) {
    return { verdict: 'invalid' };
  }
  if (!options.phone || !macEquals(payload.p, await phoneFingerprint(options.macer, options.phone))) return { verdict: 'invalid' };
  if (payload.e * 1000 <= options.now.getTime()) return { verdict: 'expired', payload };
  return { verdict: 'ok', payload };
}

/** Dogrular ve tek kullanimlik olarak tuketir. */
export async function redeemTicket(options: { ticket: unknown; phone: string | undefined; macer: OtpMacer; store: OtpStore; now: Date }): Promise<TicketVerdict> {
  const { verdict, payload } = await inspectTicket(options);
  if (verdict !== 'ok' || !payload) return verdict;
  const key = otpKeys.ticket(payload.n);
  const fresh = await options.store.consumeOnce(key.PK, key.SK, { ttl: payload.e + 3600 });
  return fresh ? 'ok' : 'used';
}
