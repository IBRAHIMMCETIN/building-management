import { randomInt, randomUUID } from 'node:crypto';
import {
  AdminCreateUserCommand,
  AdminGetUserCommand,
  AdminSetUserPasswordCommand,
  AdminDeleteUserAttributesCommand,
  AdminUpdateUserAttributesCommand,
  AdminUserGlobalSignOutCommand,
  AliasExistsException,
  type AttributeType,
  CognitoIdentityProviderClient,
  UnsupportedUserStateException,
  UsernameExistsException,
  UserNotFoundException,
} from '@aws-sdk/client-cognito-identity-provider';

/**
 * Kullanici dizini portu. Servis Cognito'ya dogrudan bagli degildir; testlerde sahte
 * dizin enjekte edilir.
 */
export type FindOrCreateResult = {
  userId: string;
  created: boolean;
  /** YALNIZCA mock dizin: yerel testte ilk giris icin gecici sifre. Cognito'da e-postayla gider. */
  temporaryPassword?: string;
};

export type FindOrCreateInput = {
  email: string;
  fullName: string;
  sendInvitation?: boolean;
  /**
   * Adim 5b: yeni hesap olusturulurken dogrulanmis giris telefonu (E.164). Var olan hesaba
   * yazilmaz (bkz. `setPhone`). Benzersizlik `PHONE#` kimligiyle ayrica garanti edilir.
   */
  phone?: string;
  /**
   * Adim 5b: telefonla giris hesabi. Davet e-postasi GITMEZ; kullaniciya gorunmeyen rastgele
   * KALICI sifre atanir (FORCE_CHANGE_PASSWORD durumunda kalmaz; CUSTOM_AUTH sonrasinda yeni sifre
   * istenmez). E-postasi olan kullanici isterse "Sifremi unuttum" ile kendi sifresini belirler.
   */
  passwordless?: boolean;
};

/** `setPhone` havuz gecisi icin kisi bilgisi (DynamoDB kisi kaydindan). */
export type SetPhoneProfile = { email?: string; fullName?: string };

export type UserDirectory = {
  /**
   * E-postaya ait kullaniciyi bulur; yoksa olusturur ve Cognito gecici sifre e-postasini
   * gonderir (ilk giriste NEW_PASSWORD_REQUIRED). Var olan kullaniciya e-posta GITMEZ.
   */
  findOrCreate(input: FindOrCreateInput): Promise<FindOrCreateResult>;
  /**
   * Adim 5b: yalnizca telefonla (e-postasiz) yeni hesap: dogrulanmis `phone_number`, rastgele
   * kalici sifre, hicbir mesaj gonderilmez. Numara zaten bir hesabin takma adiysa
   * `AliasExistsException` (cagiran `phone_in_use`'a cevirir).
   */
  createWithPhone?(input: { phone: string; fullName: string }): Promise<FindOrCreateResult>;
  /** Adim 5b: e-postayla (takma ad) yalnizca arama; hesap olusturmaz. */
  findByEmail?(email: string): Promise<string | undefined>;
  /** Kullanicinin (Cognito `sub`) dogrulanmis giris telefonu. */
  getPhone?(userId: string): Promise<string | undefined>;
  /**
   * Giris telefonunu yazar (`phone_number` + `phone_number_verified=true`).
   *
   * Havuz gecisi (Adim 5a runbook): kisi kaydi DynamoDB'de olup Cognito'da (yeni havuzda) karsiligi
   * olmayan eski kullanicida `profile` verilmisse hesap yeni havuzda olusturulur (mesaj gitmez,
   * gorunmeyen kalici sifre) ve YENI `sub` doner; cagiran PHONE# / uyelik / kisi kayitlarini bu
   * kimlige tasir. Kullanici bulunduysa (normal yol) donus degeri yoktur.
   */
  setPhone?(userId: string, phone: string, profile?: SetPhoneProfile): Promise<string | void>;
  /** Giris telefonunu kaldirir (`phone_number` + `phone_number_verified` silinir). Kullanici yoksa sessiz gecer. */
  clearPhone?(userId: string): Promise<void>;
  /** Tum oturumlari (refresh token'lar) dusurur: giris kimligi baskasi tarafindan degistiginde. */
  signOut?(userId: string): Promise<void>;
  /**
   * Sessiz olusturulmus (sendInvitation: false) ve henuz ilk girisini yapmamis kullaniciya
   * gecici sifre e-postasini gonderir. Hesabini zaten etkinlestirmis kullaniciya gitmez.
   */
  resendInvitation(email: string): Promise<'sent' | 'not_pending'>;
  /** Dizin turu (yanitta yerel test ipucu gostermek icin). */
  readonly kind?: 'cognito' | 'mock';
};

export class DirectoryUnavailableError extends Error {
  constructor(message = 'Davet servisi yapilandirilmamis') {
    super(message);
    this.name = 'DirectoryUnavailableError';
  }
}

const attr = (attrs: AttributeType[] | undefined, name: string) => attrs?.find((a) => a.Name === name)?.Value;

const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITS = '23456789';
const SYMBOLS = '!@#%^*-_=+';

/**
 * Kullaniciya hic gosterilmeyen, havuz politikasini (10+, buyuk/kucuk harf, rakam) asan rastgele
 * kalici sifre (32 karakter, `crypto.randomInt`). Hicbir yerde saklanmaz / loglanmaz.
 */
export function randomPermanentPassword(length = 32): string {
  const all = LOWER + UPPER + DIGITS + SYMBOLS;
  const pick = (set: string) => set[randomInt(0, set.length)] as string;
  const chars = [pick(LOWER), pick(UPPER), pick(DIGITS), pick(SYMBOLS)];
  while (chars.length < length) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j] as string, chars[i] as string];
  }
  return chars.join('');
}

/**
 * Cognito uygulamasi. Adim 5a: havuz `alias_attributes = ["email", "phone_number"]`; kullanici adi
 * UUID'dir (e-posta bicimli kullanici adi bu havuzda REDDEDILIR), e-posta dogrulanmis takma addir.
 * Arama e-posta takma adiyla (AdminGetUser takma adi kabul eder), yeniden gonderim gercek kullanici
 * adiyla yapilir. Gereken IAM: cognito-idp:AdminGetUser, cognito-idp:AdminCreateUser
 * (davet yeniden gonderme de AdminCreateUser + MessageAction=RESEND ile yapilir).
 * Adim 5b: telefonla hesap / numara degisikligi icin AdminSetUserPassword (kalici rastgele sifre),
 * AdminUpdateUserAttributes (`phone_number`) ve AdminUserGlobalSignOut. Mevcut kullaniciya yonelik
 * cagrilarda `Username` olarak Cognito `sub` verilir (yerel kullanicida kabul edilir).
 */
export function createCognitoDirectory(
  userPoolId: string,
  client: Pick<CognitoIdentityProviderClient, 'send'> = new CognitoIdentityProviderClient({}),
  newUsername: () => string = randomUUID,
): UserDirectory {
  const kind = 'cognito' as const;
  async function lookup(email: string): Promise<{ sub: string | undefined; username: string } | undefined> {
    try {
      const out = await client.send(new AdminGetUserCommand({ UserPoolId: userPoolId, Username: email }));
      return { sub: attr(out.UserAttributes, 'sub'), username: out.Username ?? email };
    } catch (err) {
      if (err instanceof UserNotFoundException) return undefined;
      throw err;
    }
  }
  const find = async (email: string) => (await lookup(email))?.sub;

  /** FORCE_CHANGE_PASSWORD durumundan cikarir: gorunmeyen kalici sifre (kullaniciya hic verilmez). */
  async function setRandomPassword(username: string): Promise<void> {
    await client.send(new AdminSetUserPasswordCommand({ UserPoolId: userPoolId, Username: username, Password: randomPermanentPassword(), Permanent: true }));
  }

  const dir: UserDirectory = {
    kind,
    async resendInvitation(email) {
      // Kullanici yoksa RESEND de UserNotFoundException verirdi: ayni hata korunur.
      const user = await lookup(email);
      if (!user) throw new UserNotFoundException({ message: 'Kullanici bulunamadi', $metadata: {} });
      try {
        await client.send(
          new AdminCreateUserCommand({
            UserPoolId: userPoolId,
            Username: user.username,
            MessageAction: 'RESEND',
            DesiredDeliveryMediums: ['EMAIL'],
          }),
        );
        return 'sent';
      } catch (err) {
        // Kullanici sifresini belirlemis (CONFIRMED): davet gerekmez.
        if (err instanceof UnsupportedUserStateException) return 'not_pending';
        throw err;
      }
    },
    async findOrCreate({ email, fullName, sendInvitation = true, phone, passwordless = false }) {
      const existing = await find(email);
      if (existing) return { userId: existing, created: false };

      try {
        const username = newUsername();
        const out = await client.send(
          new AdminCreateUserCommand({
            UserPoolId: userPoolId,
            Username: username,
            UserAttributes: [
              { Name: 'email', Value: email },
              // Yonetici e-postayi biliyor ve gecici sifre o adrese gidiyor: giris, sahipligi kanitlar.
              { Name: 'email_verified', Value: 'true' },
              { Name: 'name', Value: fullName },
              ...phoneAttributes(phone),
            ],
            // Toplu aktarimda once sessiz olusturulur; yonetici kontrol ettikten sonra
            // resendInvitation ile gonderilir (gonderilmis e-posta geri alinamaz).
            // Telefonla giris hesabinda (passwordless) e-posta hic gitmez.
            ...(sendInvitation && !passwordless ? { DesiredDeliveryMediums: ['EMAIL'] as ['EMAIL'] } : { MessageAction: 'SUPPRESS' as const }),
          }),
        );
        const sub = attr(out.User?.Attributes, 'sub');
        if (!sub) throw new Error('Olusturulan Cognito kullanicisinda sub yok');
        if (passwordless) await setRandomPassword(username);
        return { userId: sub, created: true };
      } catch (err) {
        // Es zamanli iki davet: digeri once olusturduysa onu kullan (dogrulanmis e-posta takma adi
        // cakismasi AliasExistsException olarak doner).
        if (err instanceof UsernameExistsException || err instanceof AliasExistsException) {
          const sub = await find(email);
          if (sub) return { userId: sub, created: false };
        }
        throw err;
      }
    },
    findByEmail: find,
    async createWithPhone({ phone, fullName }) {
      const username = newUsername();
      const out = await client.send(
        new AdminCreateUserCommand({
          UserPoolId: userPoolId,
          Username: username,
          UserAttributes: [{ Name: 'name', Value: fullName }, ...phoneAttributes(phone)],
          // Telefonla davette hicbir mesaj gitmez (SMS / e-posta yok; WhatsApp daveti Adim 6).
          MessageAction: 'SUPPRESS',
        }),
      );
      const sub = attr(out.User?.Attributes, 'sub');
      if (!sub) throw new Error('Olusturulan Cognito kullanicisinda sub yok');
      await setRandomPassword(username);
      return { userId: sub, created: true };
    },
    async getPhone(userId) {
      try {
        const out = await client.send(new AdminGetUserCommand({ UserPoolId: userPoolId, Username: userId }));
        return attr(out.UserAttributes, 'phone_number_verified') === 'true' ? attr(out.UserAttributes, 'phone_number') : undefined;
      } catch (err) {
        if (err instanceof UserNotFoundException) return undefined;
        throw err;
      }
    },
    async setPhone(userId, phone, profile) {
      try {
        await updatePhone(userId, phone);
        return;
      } catch (err) {
        // Eski havuzdan kalan kullanici: kisi bilgisi varsa yeni havuzda olusturulur (yeni sub doner).
        if (!(err instanceof UserNotFoundException) || !profile) throw err;
      }
      const fullName = profile.fullName?.trim() || 'Sakin';
      if (profile.email) {
        const res = await dir.findOrCreate({ email: profile.email, fullName, phone, passwordless: true, sendInvitation: false });
        // E-postayla zaten yeni havuzda olan hesap: telefonu ona yazilir (olusturmada zaten yazildi).
        if (!res.created) await updatePhone(res.userId, phone);
        return res.userId;
      }
      if (!dir.createWithPhone) throw new DirectoryUnavailableError();
      return (await dir.createWithPhone({ phone, fullName })).userId;
    },
    async clearPhone(userId) {
      try {
        await client.send(
          new AdminDeleteUserAttributesCommand({ UserPoolId: userPoolId, Username: userId, UserAttributeNames: ['phone_number', 'phone_number_verified'] }),
        );
      } catch (err) {
        if (err instanceof UserNotFoundException) return;
        throw err;
      }
    },
    async signOut(userId) {
      try {
        await client.send(new AdminUserGlobalSignOutCommand({ UserPoolId: userPoolId, Username: userId }));
      } catch (err) {
        // Havuzda olmayan kullanicinin acik oturumu da yoktur.
        if (err instanceof UserNotFoundException) return;
        throw err;
      }
    },
  };

  async function updatePhone(username: string, phone: string): Promise<void> {
    await client.send(new AdminUpdateUserAttributesCommand({ UserPoolId: userPoolId, Username: username, UserAttributes: phoneAttributes(phone) }));
  }

  return dir;
}

const phoneAttributes = (phone: string | undefined): AttributeType[] =>
  phone
    ? [
        { Name: 'phone_number', Value: phone },
        // Numarayi yonetici (davet / toplu aktarim) veya kullanici (OTP) belirledi; Cognito SMS'i kullanilmaz.
        { Name: 'phone_number_verified', Value: 'true' },
      ]
    : [];

// ---------------------------------------------------------------------------
// Yerel gelistirme (mock)
// ---------------------------------------------------------------------------

/**
 * Mock kullanici kimligi: e-postadan deterministik. Web'in mock girisi de ayni kurali
 * kullanir (`mock-<e-postanin yerel kismi>`), boylece davet edilen kisi yerelde ayni
 * e-postayla girdiginde uyelik kayitlari onunla eslesir.
 */
export function mockUserId(email: string): string {
  const local = (email.split('@')[0] ?? '').replace(/\+.*/, '');
  const safe = local.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 59) || 'user';
  return `mock-${safe}`;
}

/** Mock telefon kullanicisi: numaradan deterministik (`mock-tel-905321234567`). */
export function mockPhoneUserId(phone: string): string {
  return `mock-tel-${phone.replace(/\D/g, '')}`;
}

function mockTemporaryPassword(): string {
  // Cognito politikasina uygun (10+ karakter, buyuk/kucuk harf, rakam); yalnizca yerel.
  return `Gecici${Math.floor(10000 + Math.random() * 90000)}`;
}

/**
 * Cognito olmadan yerel davet: kullanici olusturulmaz, e-posta gonderilmez. Ayni surec
 * icinde ikinci davet "mevcut kullanici" sayilir. Gecici sifre konsola ve yanita yazilir.
 */
export function createMockDirectory(log: Pick<Console, 'info'> = console): UserDirectory {
  const known = new Set<string>();
  const phones = new Map<string, string>();
  return {
    kind: 'mock',
    async findOrCreate({ email, sendInvitation = true, phone, passwordless = false }) {
      const userId = mockUserId(email);
      if (known.has(email)) return { userId, created: false };
      known.add(email);
      if (phone) phones.set(userId, phone);
      if (passwordless) {
        log.info(`[mock davet] ${email} -> ${userId} (telefonla giris hesabi; sifre / e-posta yok)`);
        return { userId, created: true };
      }
      const temporaryPassword = mockTemporaryPassword();
      log.info(
        `[mock davet] ${email} -> ${userId}, gecici sifre: ${temporaryPassword} (e-posta gonderilmedi${sendInvitation ? '' : ', sessiz'})`,
      );
      return { userId, created: true, temporaryPassword };
    },
    async findByEmail(email) {
      return known.has(email) ? mockUserId(email) : undefined;
    },
    async createWithPhone({ phone }) {
      const userId = mockPhoneUserId(phone);
      if (phones.get(userId) === phone) return { userId, created: false };
      phones.set(userId, phone);
      log.info(`[mock davet] telefon ${phone.slice(0, 4)}***${phone.slice(-2)} -> ${userId} (mesaj gonderilmedi)`);
      return { userId, created: true };
    },
    async getPhone(userId) {
      return phones.get(userId);
    },
    async setPhone(userId, phone) {
      phones.set(userId, phone);
    },
    async clearPhone(userId) {
      phones.delete(userId);
    },
    async signOut() {},
    async resendInvitation(email) {
      log.info(`[mock davet] ${email}: davet yeniden gonderildi (e-posta gonderilmedi)`);
      return 'sent';
    },
  };
}

/**
 * Ortamdan secim:
 *  - COGNITO_USER_POOL_ID varsa: Cognito.
 *  - AUTH_MODE=mock ve production/Lambda degilse: mock dizin (yerel test).
 *  - Aksi halde: davet devre disi (503).
 */
export function createDirectoryFromEnv(env: NodeJS.ProcessEnv = process.env): UserDirectory {
  const poolId = env.COGNITO_USER_POOL_ID;
  if (poolId) return createCognitoDirectory(poolId);
  if (env.AUTH_MODE === 'mock' && env.NODE_ENV !== 'production' && !env.AWS_LAMBDA_FUNCTION_NAME) {
    return createMockDirectory();
  }
  const unavailable = async (): Promise<never> => {
    throw new DirectoryUnavailableError();
  };
  return { findOrCreate: unavailable, resendInvitation: unavailable };
}
