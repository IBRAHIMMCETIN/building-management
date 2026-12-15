import type { Role } from '../../auth/claims.js';
import { DataAccessError } from '../../config/dynamodb.js';
import { type CoreRepository, coreRepository } from '../core/repository.js';
import { CoreError } from '../core/service.js';
import type { IsoDate } from '../core/types.js';
import { ValidationError, asObject, assertId, reqString } from '../core/validation.js';
import { AccountPhoneError, resolveAccount } from '../identity/accounts.js';
import { auditPhone, createDynamoPhoneIdentityStore, PhoneInUseError, type PhoneIdentityStore } from '../identity/phoneIdentity.js';
import { type MembershipService, type MembershipView, createMembershipService } from '../memberships/service.js';
import { maskPhone, normalizeTrMobile } from '../whatsapp/phone.js';
import { type UserDirectory, DirectoryUnavailableError, createDirectoryFromEnv } from './directory.js';
import { type Person, type PersonRepository, personKeys, personRepository } from './repository.js';

/**
 * Sakin daveti ve kisi listesi.
 *
 * Davet akisi (`invite`):
 *  1. Girdi ve daire dogrulanir (Cognito'ya dokunmadan once: gecersiz istek kullanici olusturmaz).
 *     Adim 5b: `email` veya `phone` (en az biri) zorunlu.
 *  2. Hesap bulunur ya da olusturulur (`identity/accounts.ts`):
 *     - e-postayla: gecici sifre e-postasi (degismedi);
 *     - yalnizca telefonla: e-postasiz hesap, gorunmeyen kalici sifre, HICBIR mesaj gitmez
 *       (sakine yonetici duyurur; WhatsApp daveti Adim 6);
 *     - e-posta + telefon ve sitede `auth.phoneOtp` acik: telefonla giris hesabi (e-posta gitmez;
 *       kisi isterse "Sifremi unuttum" ile e-posta sifresi belirler).
 *     Telefon platform genelinde tekildir (`PHONE#`); baska kisinin numarasi `409 phone_in_use`.
 *  3. Uyelik, memberships servisinin TUM kurallariyla olusturulur (cakisma, hisse, tarih).
 *  4. Kisi kaydi (ad / e-posta / telefon) apartman bolumune yazilir.
 * 3. adim reddedilirse (ornegin daireye zaten kiraci atanmis) Cognito kullanicisi kalir ama
 * hicbir yetkisi olmaz; ayni e-posta / telefonla yeniden davet onu yeniden kullanir.
 *
 * Numara duzeltmesi (`correctPhone`): yonetici, kendi sitesindeki kisinin giris numarasini
 * gerekceyle duzeltir; `PHONE#` eski/yeni kaydi atomik tasinir (denetim kaydi ayni islemde),
 * Cognito guncellenir, kisinin tum oturumlari dusurulur. Kisi Cognito'da yoksa (eski havuzdan
 * kalan kayit) hesap yeni havuzda acilir ve PHONE# / uyelik / kisi kayitlari yeni `sub`'a tasinir.
 */

export type ResidentsErrorCode = 'invitations_disabled' | 'rate_limited' | 'invalid_email' | 'phone_in_use' | 'phone_mismatch' | 'phone_required';

export class ResidentsError extends Error {
  readonly code: ResidentsErrorCode;
  readonly httpStatus: 400 | 409 | 429 | 503;

  constructor(code: ResidentsErrorCode, message: string) {
    super(message);
    this.name = 'ResidentsError';
    this.code = code;
    this.httpStatus =
      code === 'invalid_email' ? 400 : code === 'rate_limited' ? 429 : code === 'phone_in_use' || code === 'phone_mismatch' || code === 'phone_required' ? 409 : 503;
  }
}

export type ResidentsContext = { apartmentId: string; userId: string; role: Role };

export type PersonView = Pick<Person, 'userId' | 'fullName' | 'email' | 'phone' | 'createdAt' | 'updatedAt'>;

export type InviteResult = {
  person: PersonView;
  membership: MembershipView;
  /**
   * sent: yeni hesap, gecici sifre e-postasi gitti. pending: yeni hesap sessiz olusturuldu
   * (toplu aktarim; e-posta daha sonra). phone: yeni hesap telefonla giris icin acildi (mesaj
   * gonderilmedi). existing_user: hesap zaten vardi.
   */
  invitation: 'sent' | 'pending' | 'phone' | 'existing_user';
  /** Yalnizca yerel mock dizinde: e-posta gonderilmedigi icin ilk giris bilgisi. */
  mock?: { temporaryPassword?: string };
};

export type ResidentsServiceDeps = {
  people: PersonRepository;
  core: Pick<CoreRepository, 'getUnit'>;
  memberships: Pick<MembershipService, 'create'> & Partial<Pick<MembershipService, 'list' | 'deactivate'>>;
  directory: UserDirectory;
  /** Adim 5b: platform geneli telefon kimligi (`PHONE#`). */
  phones: PhoneIdentityStore;
  /**
   * Sitede `auth.phoneOtp` acik mi? E-posta + telefonla davette hesabin telefonla giris icin mi
   * (e-posta gitmez) yoksa e-posta daveti ile mi acilacagini belirler. Verilmezse kapali sayilir.
   */
  phoneLoginEnabled?: (apartmentId: string) => Promise<boolean>;
  /** Adim 6-5: yonetici duzeltmesinde ESKI numaraya "numaranız değişti" bilgisi (en iyi caba). */
  onPhoneChanged?: (input: { apartmentId: string; userId: string; oldPhone: string | undefined; newPhone: string }) => Promise<void>;
  now: () => Date;
  log: Pick<Console, 'error'>;
};

export type ResidentsService = ReturnType<typeof createResidentsService>;

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const REASON_MIN = 5;
const REASON_MAX = 300;

/** Denetci (observer) kisilerin e-postasini maskeli gorur: ayse@site.com -> a***@site.com */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}

/** Cognito / dizin hatalarini anlamli HTTP hatalarina cevirir (sakin ve ekip daveti ortak). */
export function cognitoErrorToResidents(err: unknown): unknown {
  if (err instanceof PhoneInUseError) return new ResidentsError('phone_in_use', err.message);
  if (err instanceof AccountPhoneError) return new ResidentsError('phone_mismatch', err.message);
  if (err instanceof DirectoryUnavailableError) {
    return new ResidentsError('invitations_disabled', 'Davet servisi bu ortamda yapilandirilmamis');
  }
  const name = err instanceof Error ? err.name : '';
  // Numara yeni havuzda baska bir hesabin takma adi (gecis / es zamanli yazim).
  if (name === 'AliasExistsException') return new ResidentsError('phone_in_use', 'Bu telefon numarası başka bir kullanıcıya kayıtlı');
  if (name === 'InvalidParameterException') {
    return new ResidentsError('invalid_email', 'E-posta adresi kabul edilmedi');
  }
  if (name === 'LimitExceededException' || name === 'TooManyRequestsException') {
    return new ResidentsError('rate_limited', 'Cok fazla davet gonderildi, biraz sonra tekrar deneyin');
  }
  return err;
}

/** Davet govdesindeki iletisim alanlari: e-posta ve/veya TR cep telefonu (en az biri). */
export function readContact(o: Record<string, unknown>, options: { emailRequired?: boolean } = {}): { email?: string; phone?: string } {
  const rawEmail = typeof o.email === 'string' ? o.email.trim() : o.email;
  const rawPhone = typeof o.phone === 'string' ? o.phone.trim() : o.phone;
  let email: string | undefined;
  let phone: string | undefined;
  if (rawEmail !== undefined && rawEmail !== null && rawEmail !== '') {
    email = reqString({ email: rawEmail }, 'email', 254, 3).toLowerCase();
    if (!EMAIL_RE.test(email)) throw new ValidationError('email gecerli bir e-posta adresi olmalidir', 'email');
  }
  if (rawPhone !== undefined && rawPhone !== null && rawPhone !== '') {
    phone = normalizeTrMobile(rawPhone);
    if (!phone) throw new ValidationError('phone gecerli bir Turkiye cep telefonu olmalidir (orn. 0532 123 45 67)', 'phone');
  }
  if (options.emailRequired && !email) throw new ValidationError('Bu rol icin e-posta zorunludur (giris e-posta + sifre + iki adimli dogrulama ile yapilir)', 'email');
  if (!email && !phone) throw new ValidationError('email veya phone alanlarindan en az biri gerekli', 'phone');
  return { email, phone };
}

export function createResidentsService(overrides: Partial<ResidentsServiceDeps> = {}) {
  const deps: ResidentsServiceDeps = {
    people: personRepository,
    core: coreRepository,
    memberships: overrides.memberships ?? createMembershipService(),
    directory: overrides.directory ?? createDirectoryFromEnv(),
    phones: overrides.phones ?? createDynamoPhoneIdentityStore(),
    now: () => new Date(),
    log: console,
    ...overrides,
  };

  const today = (): IsoDate => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(deps.now());

  const toView = (p: Person, role: Role): PersonView => ({
    userId: p.userId,
    fullName: p.fullName,
    ...(p.email ? { email: role === 'observer' ? maskEmail(p.email) : p.email } : {}),
    ...(p.phone ? { phone: role === 'observer' ? (maskPhone(p.phone) ?? p.phone) : p.phone } : {}),
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  });

  async function upsertPerson(ctx: ResidentsContext, userId: string, fullName: string, contact: { email?: string; phone?: string }): Promise<Person> {
    const ts = deps.now().toISOString();
    const existing = await deps.people.get(ctx.apartmentId, userId);
    if (!existing) {
      const person: Person = {
        ...personKeys.person(ctx.apartmentId, userId),
        entityType: 'PERSON',
        apartmentId: ctx.apartmentId,
        userId,
        fullName,
        ...(contact.email ? { email: contact.email } : {}),
        ...(contact.phone ? { phone: contact.phone } : {}),
        createdAt: ts,
        createdBy: ctx.userId,
        updatedAt: ts,
        updatedBy: ctx.userId,
        version: 1,
      };
      try {
        await deps.people.create(person);
        return person;
      } catch (err) {
        // Es zamanli davet kaydi once yazdiysa onu kullan.
        if (err instanceof DataAccessError && err.code === 'conflict') {
          const raced = await deps.people.get(ctx.apartmentId, userId);
          if (raced) return raced;
        }
        throw err;
      }
    }
    // Verilmeyen iletisim alani korunur (telefonla davet, kayitli e-postayi silmez).
    const email = contact.email ?? existing.email;
    const phone = contact.phone ?? existing.phone;
    if (existing.fullName === fullName && existing.email === email && existing.phone === phone) return existing;
    // Yoneticinin son girdigi ad esas alinir (ornegin yazim duzeltmesi).
    const updated: Person = {
      ...existing,
      fullName,
      ...(email ? { email } : {}),
      ...(phone ? { phone } : {}),
      updatedAt: ts,
      updatedBy: ctx.userId,
      version: existing.version + 1,
    };
    await deps.people.update(updated, existing.version);
    return updated;
  }

  async function invite(ctx: ResidentsContext, body: unknown, options: { sendInvitation?: boolean } = {}): Promise<InviteResult> {
    const sendInvitation = options.sendInvitation ?? true;
    const o = asObject(body);
    const unitId = assertId(o.unitId, 'unitId');
    const fullName = reqString(o, 'fullName', 100, 2).replace(/\s+/g, ' ');
    const { email, phone } = readContact(o);

    const unit = await deps.core.getUnit(ctx.apartmentId, unitId);
    if (!unit || unit.status !== 'active') throw new CoreError('not_found', 'Bagimsiz bolum bulunamadi veya pasif');

    const phoneLogin = !!phone && (!email || ((await deps.phoneLoginEnabled?.(ctx.apartmentId)) ?? false));
    let account: Awaited<ReturnType<typeof resolveAccount>>;
    try {
      account = await resolveAccount(
        { directory: deps.directory, phones: deps.phones },
        { email, phone, fullName, sendInvitation, phoneLogin, apartmentId: ctx.apartmentId, actorId: ctx.userId },
      );
    } catch (err) {
      throw cognitoErrorToResidents(err);
    }

    // Uyelik kurallari tek yerde: memberships servisi. Davet yalnizca userId'yi saglar.
    const { email: _e, fullName: _f, phone: _p, ...membershipInput } = o;
    const membership = await deps.memberships.create(
      { apartmentId: ctx.apartmentId, userId: ctx.userId },
      { ...membershipInput, userId: account.userId, startDate: o.startDate ?? today() },
    );

    const person = await upsertPerson(ctx, account.userId, fullName, { email, phone });
    return {
      person: toView(person, ctx.role),
      membership,
      invitation: account.invitation,
      // Yerel mock dizin: yanitta her zaman `mock` (yeni hesapta gecici sifreyle, mevcut hesapta bos).
      ...(deps.directory.kind === 'mock' ? { mock: account.temporaryPassword ? { temporaryPassword: account.temporaryPassword } : {} } : {}),
    };
  }

  async function list(ctx: ResidentsContext): Promise<PersonView[]> {
    const people = await deps.people.list(ctx.apartmentId);
    return people
      .filter((p) => p.apartmentId === ctx.apartmentId)
      .map((p) => toView(p, ctx.role))
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'tr'));
  }

  /** Toplu aktarimdan sonra: sessiz olusturulan kullaniciya davet e-postasi. */
  async function resendInvitation(email: string): Promise<'sent' | 'not_pending'> {
    try {
      return await deps.directory.resendInvitation(email);
    } catch (err) {
      throw cognitoErrorToResidents(err);
    }
  }

  /**
   * Yonetici numara duzeltmesi: `PATCH /api/residents/:userId/phone { phone, reason }`.
   * Kisi bu sitenin kisi kaydinda olmalidir (baska sitenin kisisi 404: tenant izolasyonu).
   */
  async function correctPhone(ctx: ResidentsContext, userId: string, body: unknown): Promise<PersonView> {
    assertId(userId, 'userId');
    const o = asObject(body);
    const phone = normalizeTrMobile(o.phone);
    if (!phone) throw new ValidationError('phone gecerli bir Turkiye cep telefonu olmalidir (orn. 0532 123 45 67)', 'phone');
    const reason = reqString(o, 'reason', REASON_MAX, REASON_MIN).trim();

    const person = await deps.people.get(ctx.apartmentId, userId);
    if (!person || person.apartmentId !== ctx.apartmentId) throw new CoreError('not_found', 'Kisi bulunamadi');
    const { directory, phones } = deps;
    if (!directory.setPhone) throw cognitoErrorToResidents(new DirectoryUnavailableError());

    let current: string | undefined;
    try {
      current = (directory.getPhone ? await directory.getPhone(userId) : undefined) ?? person.phone;
    } catch (err) {
      throw cognitoErrorToResidents(err);
    }
    if (current !== phone) {
      const owner = await phones.get(phone);
      if (owner && owner.userId !== userId) throw new ResidentsError('phone_in_use', 'Bu telefon numarası başka bir kullanıcıya kayıtlı');
      if (!owner) {
        try {
          await phones.move({
            userId,
            from: current,
            to: phone,
            actorId: ctx.userId,
            audit: {
              apartmentId: ctx.apartmentId,
              action: 'person.phone_change',
              actorId: ctx.userId,
              reason,
              details: { from: auditPhone(current), to: auditPhone(phone), by: 'manager' },
            },
          });
        } catch (err) {
          throw cognitoErrorToResidents(err);
        }
      }
      let effectiveUserId = userId;
      try {
        const migrated = await directory.setPhone(userId, phone, { email: person.email, fullName: person.fullName });
        if (typeof migrated === 'string' && migrated && migrated !== userId) effectiveUserId = migrated;
      } catch (err) {
        // Telafi: PHONE# kaydi eski haline (Cognito degismedi).
        if (!owner) {
          await phones.release(phone, userId).catch(() => undefined);
          if (current) await phones.claim(current, userId, ctx.userId).catch(() => undefined);
        }
        throw cognitoErrorToResidents(err);
      }
      if (effectiveUserId !== userId) {
        // Havuz gecisi: kisi Cognito'da yoktu, yeni havuzda yeni `sub` ile olusturuldu.
        return toView(await migrateUser(ctx, person, effectiveUserId, phone, reason), ctx.role);
      }
      // Giris kimligi baskasi tarafindan degisti: acik oturumlar dusurulur (en iyi caba).
      await signOutQuietly(userId);
      if (current) await deps.onPhoneChanged?.({ apartmentId: ctx.apartmentId, userId, oldPhone: current, newPhone: phone }).catch(() => undefined);
    }
    return toView(await upsertPerson(ctx, userId, person.fullName, { phone }), ctx.role);
  }

  async function signOutQuietly(userId: string): Promise<void> {
    try {
      await deps.directory.signOut?.(userId);
    } catch (err) {
      deps.log.error(JSON.stringify({ level: 'error', msg: 'phone_change_signout_failed', error: err instanceof Error ? err.name : 'unknown' }));
    }
  }

  /**
   * Eski havuzdan kalan kisi (DynamoDB'de var, Cognito'da yok) yeni havuzda `newUserId` ile acildiktan
   * sonra bu sitedeki kayitlari yeni kimlige tasir:
   *  1. `PHONE#`: eski kimlikten birakilir, yeni kimlik adina tescil edilir (denetim `person.phone_change`).
   *  2. Uyelikler: eski kimligin aktif uyelikleri iptal edilir (silme yok), ayni alanlarla yeni kimlige
   *     acilir. Once iptal: aksi halde ayni daire / donemdeki malik payi iki kez sayilir.
   *  3. Kisi kaydi: eski `PERSON#` kaydinin telefonu temizlenir, yeni kimlik icin kayit yazilir.
   *  4. Oturumlar yeni kimlik icin dusurulur (eski kimligin havuzda oturumu yoktur).
   */
  async function migrateUser(ctx: ResidentsContext, person: Person, newUserId: string, phone: string, reason: string): Promise<Person> {
    const { phones, memberships } = deps;
    const oldUserId = person.userId;
    const logInfo = (msg: string, extra: Record<string, unknown> = {}) =>
      deps.log.error(JSON.stringify({ level: 'warn', msg, apartmentId: ctx.apartmentId, oldUserId, newUserId, ...extra }));

    // 1. PHONE# kimligi.
    await phones.release(phone, oldUserId);
    try {
      await phones.claim(phone, newUserId, ctx.userId, {
        apartmentId: ctx.apartmentId,
        action: 'person.phone_change',
        actorId: ctx.userId,
        reason,
        details: { to: auditPhone(phone), by: 'manager', migratedFrom: oldUserId },
      });
    } catch (err) {
      throw cognitoErrorToResidents(err);
    }

    // 2. Uyelikler.
    const mctx = { apartmentId: ctx.apartmentId, userId: ctx.userId };
    if (memberships.list && memberships.deactivate) {
      const active = await memberships.list(mctx, { userId: oldUserId, status: 'active' });
      const existing = new Set((await memberships.list(mctx, { userId: newUserId, status: 'active' })).map((m) => m.unitId));
      for (const m of active) {
        await memberships.deactivate(mctx, oldUserId, m.unitId);
        if (existing.has(m.unitId)) continue;
        const input = {
          userId: newUserId,
          unitId: m.unitId,
          relation: m.relation,
          residesInUnit: m.residesInUnit,
          startDate: m.startDate,
          ...(m.endDate ? { endDate: m.endDate } : {}),
        };
        try {
          await memberships.create(mctx, { ...input, ...(m.ownershipShare ? { ownershipShare: m.ownershipShare } : {}) });
        } catch (err) {
          // Mulkiyet sicili olan bolumde pay yalnizca sicilden degisir: uyelik paysiz acilir.
          if (!(m.ownershipShare && err instanceof CoreError && err.code === 'conflict')) throw err;
          await memberships.create(mctx, input);
          logInfo('phone_migration_share_from_register', { unitId: m.unitId });
        }
      }
    } else {
      logInfo('phone_migration_memberships_skipped');
    }

    // 3. Kisi kayitlari.
    if (person.phone) {
      const { phone: _old, ...rest } = person;
      try {
        await deps.people.update({ ...rest, updatedAt: deps.now().toISOString(), updatedBy: ctx.userId, version: person.version + 1 }, person.version);
      } catch (err) {
        logInfo('phone_migration_old_person_update_failed', { error: err instanceof Error ? err.name : 'unknown' });
      }
    }
    const migrated = await upsertPerson(ctx, newUserId, person.fullName, { email: person.email, phone });

    // 4. Oturumlar.
    await signOutQuietly(newUserId);
    logInfo('phone_migration_completed');
    return migrated;
  }

  /**
   * Yonetici numara kaldirma: `DELETE /api/residents/:userId/phone { reason }`.
   * Cognito'dan `phone_number` silinir, `PHONE#` kaydi birakilir, kisi kaydindan numara kalkar ve
   * oturumlar dusurulur. E-postasi olmayan kisinin tek giris yolu telefondur: kaldirma 409 phone_required.
   */
  async function removePhone(ctx: ResidentsContext, userId: string, body: unknown): Promise<PersonView> {
    assertId(userId, 'userId');
    const o = asObject(body);
    reqString(o, 'reason', REASON_MAX, REASON_MIN);

    const person = await deps.people.get(ctx.apartmentId, userId);
    if (!person || person.apartmentId !== ctx.apartmentId) throw new CoreError('not_found', 'Kisi bulunamadi');
    const { directory, phones } = deps;
    if (!directory.clearPhone) throw cognitoErrorToResidents(new DirectoryUnavailableError());
    if (!person.email) throw new ResidentsError('phone_required', 'E-postası olmayan kişinin tek giriş yolu telefondur; önce e-posta ekleyin');

    let current: string | undefined;
    try {
      current = (directory.getPhone ? await directory.getPhone(userId) : undefined) ?? person.phone;
      await directory.clearPhone(userId);
    } catch (err) {
      throw cognitoErrorToResidents(err);
    }
    if (current) await phones.release(current, userId).catch(() => deps.log.error(JSON.stringify({ level: 'error', msg: 'phone_release_failed', apartmentId: ctx.apartmentId, userId })));
    await signOutQuietly(userId);
    if (!person.phone) return toView(person, ctx.role);
    const { phone: _old, ...rest } = person;
    const updated: Person = { ...rest, updatedAt: deps.now().toISOString(), updatedBy: ctx.userId, version: person.version + 1 };
    await deps.people.update(updated, person.version);
    return toView(updated, ctx.role);
  }

  return { invite, list, resendInvitation, correctPhone, removePhone };
}
