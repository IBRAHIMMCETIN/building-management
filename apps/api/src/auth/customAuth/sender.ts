import { createMetaWhatsAppProvider, createMockWhatsAppProvider, loadWhatsAppConfig, whatsAppSecretLoader, type WhatsAppProvider } from '../../modules/whatsapp/provider.js';
import { authCodeMessage } from '../../modules/whatsapp/templates.js';

/**
 * Adim 5a - giris kodunun WhatsApp "Authentication" sablonuyla gonderimi.
 *
 * Cognito tetikleyicisi 5 sn icinde yanit vermelidir: gonderim dogrudan (outbox / kuyruk degil) ve
 * kisa zaman asimiyla yapilir. Basarisiz gonderim tekrar denenmez (kullanici "yeniden gonder" ile
 * yeni giris baslatir); sonucu bilinmeyen gonderim de `error` sayilir.
 * Kod loga yazilmaz (mock saglayici da yalnizca sablon adini loglar).
 */

export type OtpSendResult = 'sent' | 'unavailable' | 'error';

export type OtpSender = {
  readonly enabled: boolean;
  send(phone: string, code: string): Promise<OtpSendResult>;
};

export function createOtpSender(provider: WhatsAppProvider | null, log: Pick<Console, 'error'> = console): OtpSender {
  return {
    enabled: provider !== null,
    async send(phone, code) {
      if (!provider) return 'unavailable';
      try {
        await provider.send({ to: phone, message: authCodeMessage(code) });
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
  if (config.provider === 'mock') return createOtpSender(createMockWhatsAppProvider());
  const secrets = whatsAppSecretLoader(config.secretArn);
  return createOtpSender(
    createMetaWhatsAppProvider({
      phoneNumberId: config.phoneNumberId,
      graphVersion: config.graphVersion,
      accessToken: async () => (await secrets()).accessToken,
      // Tetikleyici butcesi 5 sn: secret okuma + KMS + DynamoDB icin pay birakilir.
      timeoutMs: 2500,
    }),
  );
}
