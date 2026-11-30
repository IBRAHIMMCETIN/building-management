import { createMetaWhatsAppProvider, createMockWhatsAppProvider, loadWhatsAppConfig, whatsAppSecretLoader, type WhatsAppProvider } from '../../modules/whatsapp/provider.js';
import { type WhatsAppAuthMessage, type WhatsAppStaticMessage, type WhatsAppTemplateRef, authCodeMessage, staticTemplateMessage, WHATSAPP_TEST_TEMPLATE } from '../../modules/whatsapp/templates.js';
import { type OtpMode, loadOtpConfig, loadOtpTemplate } from './config.js';

/**
 * Adim 5a - giris kodunun WhatsApp "Authentication" sablonuyla gonderimi.
 *
 * Cognito tetikleyicisi 5 sn icinde yanit vermelidir: gonderim dogrudan (outbox / kuyruk degil) ve
 * kisa zaman asimiyla yapilir. Basarisiz gonderim tekrar denenmez (kullanici "yeniden gonder" ile
 * yeni giris baslatir); sonucu bilinmeyen gonderim de `error` sayilir.
 * Kod loga yazilmaz (mock saglayici da yalnizca sablon adini loglar).
 *
 * OTP_MODE=production: kod, giris kodu sablonunun govde + "Kodu kopyala" dugmesi parametresidir.
 * OTP_MODE=test: parametresiz `hello_world` gider (mesajda kod yok); kod cagirana `debugOtp` olarak
 * doner (tetikleyici / numara degisikligi ucu).
 */

export type OtpMessageBuilder = (code: string) => WhatsAppAuthMessage | WhatsAppStaticMessage;

/** Moda gore giris kodu mesaji. */
export function otpMessageBuilder(mode: OtpMode, template?: WhatsAppTemplateRef): OtpMessageBuilder {
  if (mode === 'test') {
    const hello = staticTemplateMessage(WHATSAPP_TEST_TEMPLATE);
    return (code) => {
      authCodeMessage(code); // bicim denetimi (4-8 rakam)
      return hello;
    };
  }
  return (code) => authCodeMessage(code, template);
}

export type OtpSendResult = 'sent' | 'unavailable' | 'error';

export type OtpSender = {
  readonly enabled: boolean;
  send(phone: string, code: string): Promise<OtpSendResult>;
};

export function createOtpSender(provider: WhatsAppProvider | null, log: Pick<Console, 'error'> = console, buildMessage: OtpMessageBuilder = (code) => authCodeMessage(code)): OtpSender {
  return {
    enabled: provider !== null,
    async send(phone, code) {
      if (!provider) return 'unavailable';
      try {
        await provider.send({ to: phone, message: buildMessage(code) });
        return 'sent';
      } catch (err) {
        log.error(JSON.stringify({ level: 'error', msg: 'otp_send_failed', provider: provider.name, error: err instanceof Error ? err.name : 'unknown', code: (err as { code?: unknown })?.code }));
        return 'error';
      }
    },
  };
}

/** `WHATSAPP_PROVIDER` ile ayni yapilandirma (disabled: telefonla giris kodu gonderilemez). */
export function createOtpSenderFromEnv(env: NodeJS.ProcessEnv = process.env): OtpSender {
  const config = loadWhatsAppConfig(env);
  if (config.provider === 'disabled') return createOtpSender(null);
  const build = otpMessageBuilder(loadOtpConfig(env).mode, loadOtpTemplate(env));
  if (config.provider === 'mock') return createOtpSender(createMockWhatsAppProvider(), console, build);
  const secrets = whatsAppSecretLoader(config.secretArn);
  return createOtpSender(
    createMetaWhatsAppProvider({
      phoneNumberId: config.phoneNumberId,
      graphVersion: config.graphVersion,
      accessToken: async () => (await secrets()).accessToken,
      // Tetikleyici butcesi 5 sn: secret okuma + KMS + DynamoDB icin pay birakilir.
      timeoutMs: 2500,
    }),
    console,
    build,
  );
}
