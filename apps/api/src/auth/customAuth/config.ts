/**
 * Adim 5a - telefon + WhatsApp kodu ile giris: kod ve sinir parametreleri.
 *
 * Varsayilanlar (29.11.2026 karari) Terraform degiskenlerinden ortam degiskeni olarak gelir
 * (infra/auth_otp.tf). Gecersiz / eksik deger varsayilana duser; tutarsiz deger (or. 0 deneme)
 * baslangicta hata verir (sessizce zayif ayara dusulmez).
 *
 *   OTP_CODE_LENGTH            6      kod hanesi
 *   OTP_CODE_TTL_SECONDS       300    kod gecerliligi (Cognito oturumu da 5 dk)
 *   OTP_MAX_ATTEMPTS           3      yanlis kod denemesi (sonra oturum duser)
 *   OTP_PHONE_WINDOW_SECONDS   900    numara basina kisa pencere
 *   OTP_PHONE_WINDOW_LIMIT     3      kisa pencerede en fazla kod
 *   OTP_PHONE_DAILY_LIMIT      10     numara basina gunluk en fazla kod
 *   OTP_IP_HOURLY_LIMIT        20     IP basina saatlik en fazla giris baslatma
 *   OTP_TICKET_TTL_SECONDS     300    baslatma biletinin gecerliligi
 *   OTP_DEV_FIXED_CODE         ''     yalnizca WHATSAPP_PROVIDER=mock iken sabit kod (dev denemesi)
 *   OTP_RESEND_COOLDOWN_SECONDS 60   ayni numaraya iki giris kodu arasinda en az bekleme (0: kapali)
 *   OTP_MODE                   production
 *       production: kod Meta "Authentication" sablonuyla gider (WHATSAPP_OTP_TEMPLATE_NAME /
 *                   WHATSAPP_OTP_TEMPLATE_LANG; varsayilan yonesist_giris_kodu / tr).
 *       test:       Meta test hesabi icin parametresiz `hello_world` (en_US) gonderilir; kod mesajda
 *                   olmadigindan istemciye `debugOtp` olarak doner ve loglanir. YALNIZCA prod disi
 *                   ortam (Terraform auth_otp.tf precondition) ve WhatsApp saglayicisi acikken.
 */

import { DEFAULT_OTP_TEMPLATE, type WhatsAppTemplateRef, assertTemplateRef } from '../../modules/whatsapp/templates.js';

export const OTP_MODES = ['production', 'test'] as const;
export type OtpMode = (typeof OTP_MODES)[number];

export type OtpConfig = {
  codeLength: number;
  codeTtlSeconds: number;
  maxAttempts: number;
  phoneWindowSeconds: number;
  phoneWindowLimit: number;
  phoneDailyLimit: number;
  ipHourlyLimit: number;
  ticketTtlSeconds: number;
  /** Yalnizca mock saglayicida: kod uretilmez, bu deger kullanilir (prod'da Terraform engeller). */
  devFixedCode?: string;
  /** Ayni numaraya iki giris kodu arasinda en az bekleme (sn); 0 kapali. */
  resendCooldownSeconds: number;
  /** `test`: hello_world + debugOtp (yalnizca gelistirme). */
  mode: OtpMode;
};

export const OTP_DEFAULTS: OtpConfig = {
  codeLength: 6,
  codeTtlSeconds: 300,
  maxAttempts: 3,
  phoneWindowSeconds: 900,
  phoneWindowLimit: 3,
  phoneDailyLimit: 10,
  ipHourlyLimit: 20,
  ticketTtlSeconds: 300,
  resendCooldownSeconds: 60,
  mode: 'production',
};

function int(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} ${min}-${max} araliginda tam sayi olmali`);
  return n;
}

export function loadOtpConfig(env: NodeJS.ProcessEnv = process.env): OtpConfig {
  const codeLength = int(env, 'OTP_CODE_LENGTH', OTP_DEFAULTS.codeLength, 4, 8);
  const fixed = env.OTP_DEV_FIXED_CODE?.trim();
  if (fixed) {
    if ((env.WHATSAPP_PROVIDER ?? '').trim() !== 'mock') throw new Error('OTP_DEV_FIXED_CODE yalnizca WHATSAPP_PROVIDER=mock ile kullanilabilir');
    if (!new RegExp(`^\\d{${codeLength}}$`).test(fixed)) throw new Error(`OTP_DEV_FIXED_CODE ${codeLength} haneli rakam olmali`);
  }
  const modeRaw = (env.OTP_MODE ?? '').trim() || OTP_DEFAULTS.mode;
  if (!(OTP_MODES as readonly string[]).includes(modeRaw)) throw new Error(`Gecersiz OTP_MODE: ${modeRaw} (production | test)`);
  const mode = modeRaw as OtpMode;
  if (mode === 'test' && !['meta', 'mock'].includes((env.WHATSAPP_PROVIDER ?? '').trim())) {
    throw new Error('OTP_MODE=test yalnizca WHATSAPP_PROVIDER=meta veya mock ile kullanilabilir');
  }
  return {
    codeLength,
    codeTtlSeconds: int(env, 'OTP_CODE_TTL_SECONDS', OTP_DEFAULTS.codeTtlSeconds, 60, 900),
    maxAttempts: int(env, 'OTP_MAX_ATTEMPTS', OTP_DEFAULTS.maxAttempts, 1, 10),
    phoneWindowSeconds: int(env, 'OTP_PHONE_WINDOW_SECONDS', OTP_DEFAULTS.phoneWindowSeconds, 60, 86_400),
    phoneWindowLimit: int(env, 'OTP_PHONE_WINDOW_LIMIT', OTP_DEFAULTS.phoneWindowLimit, 1, 100),
    phoneDailyLimit: int(env, 'OTP_PHONE_DAILY_LIMIT', OTP_DEFAULTS.phoneDailyLimit, 1, 1000),
    ipHourlyLimit: int(env, 'OTP_IP_HOURLY_LIMIT', OTP_DEFAULTS.ipHourlyLimit, 1, 10_000),
    ticketTtlSeconds: int(env, 'OTP_TICKET_TTL_SECONDS', OTP_DEFAULTS.ticketTtlSeconds, 30, 900),
    resendCooldownSeconds: int(env, 'OTP_RESEND_COOLDOWN_SECONDS', OTP_DEFAULTS.resendCooldownSeconds, 0, 900),
    mode,
    ...(fixed ? { devFixedCode: fixed } : {}),
  };
}

/** OTP_MODE=production iken giris kodunun gonderildigi Meta "Authentication" sablonu. */
export function loadOtpTemplate(env: NodeJS.ProcessEnv = process.env): WhatsAppTemplateRef {
  return assertTemplateRef({
    name: env.WHATSAPP_OTP_TEMPLATE_NAME?.trim() || DEFAULT_OTP_TEMPLATE.name,
    language: env.WHATSAPP_OTP_TEMPLATE_LANG?.trim() || DEFAULT_OTP_TEMPLATE.language,
  });
}
