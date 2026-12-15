/**
 * Giris/sifre akisi hatasi. Cognito (Amplify) hata adlari kullaniciya gosterilecek
 * Turkce mesajlara burada cevrilir; ham hata ayrintisi arayuze sizmaz.
 */
export class AuthFlowError extends Error {
  readonly code: string;

  constructor(code: string, message: string, cause?: unknown) {
    super(message, { cause });
    this.name = 'AuthFlowError';
    this.code = code;
  }
}

const MESSAGES: Record<string, string> = {
  NotAuthorizedException: 'E-posta veya şifre hatalı.',
  // prevent_user_existence_errors = ENABLED: Cognito cogunlukla NotAuthorized doner; yine de esleyelim.
  UserNotFoundException: 'E-posta veya şifre hatalı.',
  UserNotConfirmedException: 'Hesabınız henüz doğrulanmamış. Yöneticinizle iletişime geçin.',
  PasswordResetRequiredException: 'Şifrenizin sıfırlanması gerekiyor.',
  CodeMismatchException: 'Kod hatalı. Lütfen kontrol edip tekrar deneyin.',
  ExpiredCodeException: 'Kodun süresi dolmuş. Yeni kod isteyin.',
  InvalidPasswordException: 'Şifre, güvenlik kurallarını karşılamıyor.',
  LimitExceededException: 'Çok fazla deneme yapıldı. Bir süre sonra tekrar deneyin.',
  TooManyRequestsException: 'Çok fazla istek gönderildi. Bir süre sonra tekrar deneyin.',
  TooManyFailedAttemptsException: 'Çok fazla hatalı deneme. Bir süre sonra tekrar deneyin.',
  EnableSoftwareTokenMFAException: 'Doğrulama kodu hatalı.',
  InvalidParameterException: 'Girilen bilgiler geçersiz.',
  NetworkError: 'Sunucuya ulaşılamadı. Bağlantınızı kontrol edin.',
  // Amplify: challenge oturumu (3 dk) dolmus veya sayfa yenilenmis.
  SignInException: 'Giriş oturumu zaman aşımına uğradı. Lütfen baştan giriş yapın.',
  // Adim 5c: telefon + WhatsApp koduyla giris.
  InvalidPhone: 'Geçerli bir cep telefonu numarası girin (örnek 0532 123 45 67).',
  PhoneRateLimited: 'Çok fazla kod istendi. Lütfen bir süre sonra tekrar deneyin.',
  PhoneSendFailed: 'Kod gönderilemedi. Biraz sonra tekrar deneyin veya e-posta ile giriş yapın.',
  PhoneCodeLocked: 'Kod geçersiz, süresi dolmuş veya deneme hakkınız bitmiş. Yeni kod isteyin.',
  PhoneLoginUnavailable: 'Telefonla giriş şu anda kullanılamıyor. Lütfen e-posta ile giriş yapın.',
  PhonePasswordSetupRequired: 'Hesabınızın ilk kurulumu e-posta ile tamamlanmamış. Lütfen bir kez e-posta ve geçici şifrenizle giriş yapın.',
};

/** Telefonla giris akisi hatasi (kod -> Turkce mesaj). */
export function phoneFlowError(code: 'InvalidPhone' | 'PhoneRateLimited' | 'PhoneSendFailed' | 'PhoneCodeLocked' | 'PhoneLoginUnavailable' | 'PhonePasswordSetupRequired' | 'NetworkError', cause?: unknown): AuthFlowError {
  return new AuthFlowError(code, MESSAGES[code] as string, cause);
}

export function toAuthFlowError(err: unknown): AuthFlowError {
  if (err instanceof AuthFlowError) return err;
  const name = err instanceof Error ? err.name : 'Unknown';
  if (name === 'NotAuthorizedException' && err instanceof Error && /session/i.test(err.message)) {
    return new AuthFlowError(name, MESSAGES.SignInException as string, err);
  }
  return new AuthFlowError(name, MESSAGES[name] ?? 'Beklenmeyen bir hata oluştu. Tekrar deneyin.', err);
}

/** Sifre sifirlama (ForgotPassword) icin ozel Turkce mesajlar. */
export const RESET_MESSAGES = {
  noVerifiedEmail:
    'Hesabınızda doğrulanmış bir e-posta adresi yok, bu yüzden kod gönderilemiyor. Site yöneticinizden e-posta adresinizi eklemesini isteyin.',
  notActivated:
    'Hesabınız henüz etkinleştirilmemiş. Davet e-postasındaki geçici şifreyle giriş yapın veya yöneticinizden daveti yeniden göndermesini isteyin.',
  dailyEmailLimit: 'Bugün için e-posta gönderim sınırına ulaşıldı. Lütfen yarın tekrar deneyin veya site yöneticinizle iletişime geçin.',
  attemptLimit: 'Çok fazla kod istendi. Lütfen bir süre sonra tekrar deneyin.',
  deliveryFailed: 'Doğrulama kodu e-posta adresinize gönderilemedi. Lütfen biraz sonra tekrar deneyin.',
} as const;

/**
 * ForgotPassword hatalarini kullanicinin ne yapmasi gerektigini soyleyen mesajlara cevirir.
 * Genel `toAuthFlowError` burada yaniltici olur ("E-posta veya şifre hatalı" gibi).
 * Cognito ileti metinleri: "no registered/verified email", "cannot be reset in the current state",
 * "Exceeded daily email limit", "Attempt limit exceeded".
 */
export function toPasswordResetError(err: unknown): AuthFlowError {
  if (err instanceof AuthFlowError) return err;
  const name = err instanceof Error ? err.name : 'Unknown';
  const message = err instanceof Error ? err.message : '';
  const make = (code: string, text: string) => new AuthFlowError(code, text, err);

  if (name === 'InvalidParameterException' && /verified|registered/i.test(message)) return make('ResetNoVerifiedEmail', RESET_MESSAGES.noVerifiedEmail);
  if (name === 'NotAuthorizedException' && /current state|cannot be reset/i.test(message)) return make('ResetNotActivated', RESET_MESSAGES.notActivated);
  if (name === 'LimitExceededException' && /email limit|daily/i.test(message)) return make('ResetDailyEmailLimit', RESET_MESSAGES.dailyEmailLimit);
  if (name === 'LimitExceededException' || name === 'TooManyRequestsException') return make(name, RESET_MESSAGES.attemptLimit);
  if (name === 'CodeDeliveryFailureException') return make(name, RESET_MESSAGES.deliveryFailed);
  return toAuthFlowError(err);
}
