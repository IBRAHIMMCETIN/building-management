import { DirectoryUnavailableError, type FindOrCreateResult, type UserDirectory } from '../residents/directory.js';
import { auditPhone, PhoneInUseError, type PhoneIdentityStore } from './phoneIdentity.js';

/**
 * Adim 5b - davet / toplu aktarim icin ortak hesap cozumleme (e-posta ve/veya telefon).
 *
 *  - Telefon verilmisse once `PHONE#` kimligine bakilir: numara bir kullaniciya bagliysa o kisi
 *    kullanilir (ayni kisi baska daireye / siteye ekleniyor: cakisma degil).
 *  - E-posta da verilmisse e-postayla bulunan / olusturulan hesap ile numaranin sahibi FARKLI
 *    kisiyse `409 phone_in_use`.
 *  - Yalnizca telefonla davet: hesap yoksa e-postasiz Cognito kullanicisi olusturulur (dogrulanmis
 *    `phone_number`, gorunmeyen rastgele kalici sifre, hicbir mesaj gitmez).
 *  - Numara henuz eslenmemisse `PHONE#` kaydi yazilir (denetimli) ve Cognito niteligi doldurulur;
 *    Cognito yazilamazsa `PHONE#` kaydi telafi adimiyla geri alinir.
 *  - Var olan hesabin FARKLI bir giris numarasi varsa sessizce degistirilmez: `409 phone_mismatch`
 *    (numara duzeltmesi gerekceli ve denetimli ayri uctan yapilir).
 */

export class AccountPhoneError extends Error {
  readonly code: 'phone_mismatch';
  readonly httpStatus = 409 as const;
  constructor(message = 'Bu kişinin farklı bir giriş numarası kayıtlı; numarayı kişi kaydından düzeltin') {
    super(message);
    this.name = 'AccountPhoneError';
    this.code = 'phone_mismatch';
  }
}

export type AccountInput = {
  email?: string;
  phone?: string;
  fullName: string;
  /** E-postali yeni hesaba davet e-postasi (toplu aktarimda false: sonra gonderilir). */
  sendInvitation: boolean;
  /**
   * E-postali yeni hesap telefonla girise mi acilacak? true: e-posta gitmez, rastgele kalici sifre
   * (sitede `auth.phoneOtp` acik ve telefon verilmisse). Yalnizca telefonla davette her zaman boyle.
   */
  phoneLogin: boolean;
  /** Denetim kapsami (davetin yapildigi site) ve aktor. */
  apartmentId: string;
  actorId: string;
};

export type AccountResult = FindOrCreateResult & {
  /**
   * sent: yeni hesap, davet e-postasi gitti. pending: yeni hesap sessiz (e-posta sonra).
   * phone: yeni hesap telefonla giris icin acildi (mesaj gonderilmedi). existing_user: hesap vardi.
   */
  invitation: 'sent' | 'pending' | 'phone' | 'existing_user';
};

export type AccountDeps = { directory: UserDirectory; phones: PhoneIdentityStore };

export async function resolveAccount(deps: AccountDeps, input: AccountInput): Promise<AccountResult> {
  const { directory, phones } = deps;
  const { email, phone } = input;
  if (!email && !phone) throw new Error('resolveAccount: email veya phone gerekli');

  const owner = phone ? (await phones.get(phone))?.userId : undefined;
  let account: FindOrCreateResult;
  let invitation: AccountResult['invitation'];

  if (email) {
    // Numara baskasina aitse e-posta icin hesap OLUSTURULMADAN reddedilir (davet e-postasi gitmez).
    if (owner && directory.findByEmail && (await directory.findByEmail(email)) !== owner) throw new PhoneInUseError();
    const passwordless = !!phone && input.phoneLogin;
    account = await directory.findOrCreate({
      email,
      fullName: input.fullName,
      sendInvitation: input.sendInvitation,
      // Numara baskasina aitse yeni hesaba yazilmaz (asagida 409).
      ...(phone && !owner ? { phone, passwordless } : {}),
    });
    if (owner && owner !== account.userId) throw new PhoneInUseError();
    invitation = !account.created ? 'existing_user' : passwordless ? 'phone' : input.sendInvitation ? 'sent' : 'pending';
  } else if (owner) {
    return { userId: owner, created: false, invitation: 'existing_user' };
  } else {
    if (!directory.createWithPhone) throw new DirectoryUnavailableError('Telefonla davet bu ortamda yapilandirilmamis');
    try {
      account = await directory.createWithPhone({ phone: phone as string, fullName: input.fullName });
    } catch (err) {
      // Cognito'da numara baska hesabin takma adi (PHONE# kaydi eksik / eski veri): ayni sonuc.
      if (err instanceof Error && err.name === 'AliasExistsException') throw new PhoneInUseError();
      throw err;
    }
    invitation = account.created ? 'phone' : 'existing_user';
  }

  if (phone && owner !== account.userId) await attachPhone(deps, account, phone, input);
  return { ...account, invitation };
}

/** `PHONE#` kaydini yazar ve (gerekirse) Cognito niteligini doldurur; hata halinde telafi eder. */
async function attachPhone(deps: AccountDeps, account: FindOrCreateResult, phone: string, input: AccountInput): Promise<void> {
  const { directory, phones } = deps;
  // Var olan hesabin farkli bir giris numarasi varsa degistirilmez (ayri, gerekceli uc).
  const current = !account.created && directory.getPhone ? await directory.getPhone(account.userId) : undefined;
  if (current && current !== phone) throw new AccountPhoneError();

  const { created } = await phones.claim(phone, account.userId, input.actorId, {
    apartmentId: input.apartmentId,
    action: 'phone_identity.claim',
    actorId: input.actorId,
    details: { phone: auditPhone(phone), newAccount: account.created },
  });
  // Yeni hesapta numara olusturma aninda yazildi; var olan hesapta nitelik simdi doldurulur.
  if (account.created || current === phone) return;
  if (!directory.setPhone) {
    if (created) await phones.release(phone, account.userId);
    throw new DirectoryUnavailableError('Telefon kimligi bu ortamda yazilamiyor');
  }
  try {
    await directory.setPhone(account.userId, phone);
  } catch (err) {
    if (created) await phones.release(phone, account.userId).catch(() => undefined);
    if (err instanceof Error && err.name === 'AliasExistsException') throw new PhoneInUseError();
    throw err;
  }
}
