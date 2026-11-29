import { createHmac, timingSafeEqual } from 'node:crypto';
import { GenerateMacCommand, KMSClient } from '@aws-sdk/client-kms';

/**
 * Adim 5a - giris kodu (OTP) icin gizli anahtarli HMAC.
 *
 * Kullanim alanlari (`purpose` mesaja eklenir; bir amacin ozeti digerinin yerine gecemez):
 *   - `phone`  : numara basina sinir sayaci anahtari (ham numara saklanmaz),
 *   - `ip`     : IP basina sinir sayaci anahtari,
 *   - `ticket` : baslatma bileti imzasi,
 *   - `code`   : giris kodunun ozeti (kod hicbir yerde duz metin saklanmaz).
 *
 * production: KMS HMAC_256 anahtari (`OTP_MAC_KEY_ID`, infra/auth_otp.tf). Anahtar KMS'ten cikmaz;
 * roller yalnizca `kms:GenerateMac` yapar. Yerel / test: bellek ici HMAC (`OTP_MAC_LOCAL_KEY`).
 * Production'da anahtar tanimsizsa kurulum hata verir (sessizce zayif ozete dusulmez).
 */

export const OTP_MAC_ALGORITHM = 'HMAC_SHA_256';

export type OtpMacPurpose = 'phone' | 'ip' | 'ticket' | 'code';

export type OtpMacer = {
  readonly kind: 'kms' | 'local';
  /** Hex ozet (64 karakter). */
  mac(purpose: OtpMacPurpose, message: string): Promise<string>;
};

const payload = (purpose: OtpMacPurpose, message: string) => Buffer.from(`otp:v1|${purpose}|${message}`, 'utf8');

export function createKmsOtpMacer(options: { keyId: string; client: Pick<KMSClient, 'send'> }): OtpMacer {
  return {
    kind: 'kms',
    async mac(purpose, message) {
      const out = await options.client.send(new GenerateMacCommand({ KeyId: options.keyId, MacAlgorithm: OTP_MAC_ALGORITHM, Message: payload(purpose, message) }));
      if (!out.Mac || out.Mac.byteLength === 0) throw new Error('KMS bos MAC dondu');
      return Buffer.from(out.Mac).toString('hex');
    },
  };
}

export function createLocalOtpMacer(key = 'bm-local-otp-mac-v1'): OtpMacer {
  return {
    kind: 'local',
    async mac(purpose, message) {
      return createHmac('sha256', key).update(payload(purpose, message)).digest('hex');
    },
  };
}

/** Sabit zamanli karsilastirma (uzunluk farki da sizdirilmaz). */
export function macEquals(a: string | undefined, b: string | undefined): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) {
    timingSafeEqual(ba, ba);
    return false;
  }
  return timingSafeEqual(ba, bb);
}

const KMS_KEY_ARN = /^arn:aws[a-z-]*:kms:[a-z0-9-]+:\d{12}:(key|alias)\/[A-Za-z0-9/_-]+$/;

export function loadOtpMacer(env: NodeJS.ProcessEnv = process.env, kmsClient?: () => Pick<KMSClient, 'send'>): OtpMacer {
  const keyId = env.OTP_MAC_KEY_ID?.trim();
  if (keyId) {
    if (!KMS_KEY_ARN.test(keyId)) throw new Error('OTP_MAC_KEY_ID gecerli bir KMS anahtar/alias ARN olmali');
    return createKmsOtpMacer({ keyId, client: kmsClient ? kmsClient() : new KMSClient({}) });
  }
  const isProd = env.NODE_ENV === 'production' || Boolean(env.AWS_LAMBDA_FUNCTION_NAME);
  if (isProd) throw new Error('OTP_MAC_KEY_ID tanimli degil (telefonla giris kapali kalir)');
  return createLocalOtpMacer(env.OTP_MAC_LOCAL_KEY?.trim() || undefined);
}
