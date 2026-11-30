import type { Role } from '../../auth/claims.js';
import { DataAccessError } from '../../config/dynamodb.js';
import { AccessDeniedError } from '../../http/errors.js';
import { type CoreRepository, coreRepository } from '../core/repository.js';
import { CoreError } from '../core/service.js';
import type { IsoDate } from '../core/types.js';
import {
  type Obj,
  ValidationError,
  asObject,
  assertId,
  isIsoDate,
  optEnum,
  optString,
  reqEnum,
  reqInt,
  reqString,
} from '../core/validation.js';
import { resolveAccount } from '../identity/accounts.js';
import { createDynamoPhoneIdentityStore, type PhoneIdentityStore } from '../identity/phoneIdentity.js';
import { type UserDirectory, createDirectoryFromEnv } from '../residents/directory.js';
import { cognitoErrorToResidents, maskEmail, readContact } from '../residents/service.js';
import { maskPhone } from '../whatsapp/phone.js';
import { type ApartmentRoleRepository, apartmentRoleKeys, apartmentRoleRepository } from './repository.js';
import { type ApartmentRole, GRANTABLE_BY, MANAGING_ROLES, PHONE_INVITE_ROLES, STAFF_ROLES, type StaffRole } from './types.js';

/**
 * Apartman yetki kayitlari (yonetici / yonetim firmasi / denetci / personel).
 *
 * Kurallar:
 *  - Apartman daima JWT claim'inden gelir.
 *  - Yetki yukseltme yok: islemi yapan kisi yalnizca `GRANTABLE_BY[kendi rolu]` icindeki
 *    rolleri atayabilir, degistirebilir veya kaldirabilir (yonetici, yonetim firmasi
 *    kaydina dokunamaz).
 *  - Kilitlenme korumasi: kimse KENDI yetki kaydini degistiremez/kaldiramaz.
 *  - `management_company` kaydi sitenin bagli oldugu firmayi (`organizationId`) tasir.
 *  - Silme yok: `DELETE` kaydi pasife alir. Kayit anahtarinda rol oldugu icin rol degisimi
 *    = eski kaydi kaldir + yeni kayit olustur.
 *  - Faz 1 (Ekip): e-postayla davet (`invite`, Cognito kullanicisini bulur/olusturur), gerekceli
 *    rol bitirme (`end`) ve davet yenileme (`resendInvite`).
 *  - Son yonetici korumasi: apartmanda guncel `apartment_manager` / `management_company`
 *    kaydi kalmayacaksa bitirme / pasife alma / bitis tarihini one cekme reddedilir (409).
 * Not: degisiklikler kullanicinin bir sonraki token yenilemesinde (en gec access/id token
 * omru kadar) etkili olur.
 */

const STATUS_FILTERS = ['active', 'inactive', 'all'] as const;

export type ApartmentRoleContext = { apartmentId: string; userId: string; role: Role };

export type ApartmentRoleServiceDeps = {
  repository: ApartmentRoleRepository;
  core: Pick<CoreRepository, 'getSite'>;
  /** Cognito kullanici dizini (davet). Verilmezse ortamdan secilir (bkz. residents/directory). */
  directory: UserDirectory;
  /** Adim 5b: platform geneli telefon kimligi (`PHONE#`). */
  phones: PhoneIdentityStore;
  /** Sitede `auth.phoneOtp` acik mi (e-posta + telefonla davette hesap turu). Verilmezse kapali. */
  phoneLoginEnabled?: (apartmentId: string) => Promise<boolean>;
  now: () => Date;
  /**
   * Abonelik: yeni kisiyle olusacak aktif ekip kullanicisi sayisi plan limitini asiyorsa hata firlatir
   * (`403 plan_limit_exceeded`). Ayni kisiye ikinci rol sayilmaz.
   */
  assertStaffCapacity?: (apartmentId: string, nextActiveStaff: number) => Promise<void>;
};

export type ApartmentRoleView = ApartmentRole & { isCurrent: boolean };

export type RoleInviteResult = {
  role: ApartmentRoleView;
  /**
   * sent: yeni hesap + gecici sifre e-postasi; phone: yeni hesap telefonla giris icin acildi (mesaj
   * gonderilmedi); existing_user: hesap vardi (e-posta gitmez).
   */
  invitation: 'sent' | 'phone' | 'existing_user';
  /** Pasif (bitirilmis) kayit yeniden etkinlestirildi mi? */
  reactivated: boolean;
  /** Yalnizca yerel mock dizinde: ilk giris icin gecici sifre. */
  mock?: { temporaryPassword?: string };
};

const REASON_MIN = 5;
const REASON_MAX = 300;

function reqDate(o: Obj, key: string): IsoDate {
  const v = reqString(o, key, 10, 10);
  if (!isIsoDate(v)) throw new ValidationError(`${key} YYYY-MM-DD biciminde gecerli bir tarih olmalidir`, key);
  return v;
}

export function createApartmentRoleService(overrides: Partial<ApartmentRoleServiceDeps> = {}) {
  const deps: ApartmentRoleServiceDeps = {
    repository: apartmentRoleRepository,
    core: coreRepository,
    directory: overrides.directory ?? createDirectoryFromEnv(),
    phones: overrides.phones ?? createDynamoPhoneIdentityStore(),
    now: () => new Date(),
    ...overrides,
  };
  const repo = deps.repository;
  const stamp = () => deps.now().toISOString();
  const today = (): IsoDate =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(deps.now());

  const isCurrentOn = (r: ApartmentRole, day: IsoDate) => r.status === 'active' && r.startDate <= day && (!r.endDate || r.endDate >= day);

  /** Plan limiti: yeni kisi (kimlik veya e-postayla mevcut aktif ekip uyesi degilse) sayilir. */
  /** Koltuk tutan kayit: aktif ve bitmemis (bugun gecerli VEYA ileri tarihte baslayacak). */
  const holdsSeat = (r: Pick<ApartmentRole, 'status' | 'endDate'>, day: IsoDate) => r.status === 'active' && (!r.endDate || r.endDate >= day);

  /**
   * Abonelik ekip limiti: ileri tarihli roller de sayilir (limit tarihle asilamaz). Ayni kisinin
   * ikinci rolu sayilmaz. Not: kontrol okuma + yazma ile yapilir (atomik degil); es zamanli iki
   * davet en fazla bir kisi asabilir, sonraki her ekleme yine reddedilir (README).
   */
  async function checkStaffCapacity(apartmentId: string, who: { userId?: string; email?: string; phone?: string }) {
    if (!deps.assertStaffCapacity) return;
    const day = today();
    // Adim 6: platformun gecici kurulum yetkisi koltuk sayilmaz.
    const seated = (await repo.list(apartmentId)).filter((r) => r.apartmentId === apartmentId && !r.setupGrant && holdsSeat(r, day));
    const known = seated.some(
      (r) => (who.userId && r.userId === who.userId) || (who.email && r.email?.toLowerCase() === who.email) || (who.phone && r.phone === who.phone),
    );
    if (known) return;
    await deps.assertStaffCapacity(apartmentId, new Set(seated.map((r) => r.userId)).size + 1);
  }

  function view(r: ApartmentRole, viewerRole?: Role): ApartmentRoleView {
    return {
      ...r,
      // Denetci kisilerin e-postasini / telefonunu maskeli gorur (sakin dizinindeki kuralla ayni).
      ...(viewerRole === 'observer' && r.email ? { email: maskEmail(r.email) } : {}),
      ...(viewerRole === 'observer' && r.phone ? { phone: maskPhone(r.phone) ?? r.phone } : {}),
      isCurrent: isCurrentOn(r, today()),
    };
  }

  /**
   * Son yonetici korumasi: `next` kaydi uygulandiktan sonra apartmanda bugun ve ileride
   * yonetecek biri kalmali. Yalnizca yonetici rolleri icin kontrol edilir.
   */
  async function assertManagerRemains(ctx: ApartmentRoleContext, next: ApartmentRole): Promise<void> {
    if (!MANAGING_ROLES.includes(next.role) || next.setupGrant) return;
    const day = today();
    // Adim 6: platformun gecici kurulum yetkisi "kalan yonetici" sayilmaz (kurulum bitince duser).
    const others = (await repo.list(ctx.apartmentId)).filter(
      (r) => r.apartmentId === ctx.apartmentId && !r.setupGrant && MANAGING_ROLES.includes(r.role) && !(r.userId === next.userId && r.role === next.role),
    );
    // Bitis tarihinden sonra da yonetici kalmali: bugun gecerli ve (bitissiz ya da `next`ten uzun) bir kayit.
    const nextEnds = next.status !== 'active' ? day : next.endDate;
    if (!nextEnds) return; // bitissiz aktif kayit: kendisi yonetmeye devam ediyor
    const remains = others.some((r) => isCurrentOn(r, day) && (!r.endDate || r.endDate > nextEnds));
    if (!remains) {
      throw new CoreError('conflict', 'Apartmanda en az bir aktif yönetici kalmalı; önce yeni yöneticiyi atayın');
    }
  }

  function assertCanManage(ctx: ApartmentRoleContext, target: { role: StaffRole; userId: string }): void {
    const allowed = GRANTABLE_BY[ctx.role] ?? [];
    if (!allowed.includes(target.role)) {
      throw new AccessDeniedError(`${ctx.role} rolu ${target.role} yetkisini yonetemez`);
    }
    if (target.userId === ctx.userId) {
      throw new AccessDeniedError('Kendi yetki kaydinizi degistiremezsiniz');
    }
  }

  function assertDates(startDate: IsoDate, endDate: IsoDate | undefined): void {
    if (endDate && endDate < startDate) {
      throw new ValidationError('endDate, startDate tarihinden once olamaz', 'endDate');
    }
  }

  async function requireRecord(ctx: ApartmentRoleContext, userId: string, role: string): Promise<ApartmentRole> {
    assertId(userId, 'userId');
    const r = reqEnum({ role }, 'role', STAFF_ROLES);
    const record = await repo.get(ctx.apartmentId, userId, r);
    if (!record) throw new CoreError('not_found', 'Yetki kaydi bulunamadi');
    return record;
  }

  async function save(next: ApartmentRole, expectedVersion: number, audit?: { action?: string; reason?: string }): Promise<ApartmentRoleView> {
    try {
      await repo.update(next, expectedVersion, audit);
    } catch (err) {
      if (err instanceof DataAccessError && err.code === 'conflict') {
        throw new CoreError('conflict', 'Kayit baska bir islemle degistirildi (surum uyusmazligi)');
      }
      throw err;
    }
    return view(next);
  }

  async function create(ctx: ApartmentRoleContext, body: unknown): Promise<ApartmentRoleView> {
    const o = asObject(body);
    const userId = assertId(o.userId, 'userId');
    const role = reqEnum(o, 'role', STAFF_ROLES);
    const startDate = o.startDate == null ? today() : reqDate(o, 'startDate');
    const endDate = o.endDate == null ? undefined : reqDate(o, 'endDate');
    assertDates(startDate, endDate);
    assertCanManage(ctx, { role, userId });

    const site = await deps.core.getSite(ctx.apartmentId);
    if (!site) throw new CoreError('not_found', 'Site bulunamadi');
    await checkStaffCapacity(ctx.apartmentId, { userId });

    const ts = stamp();
    const record: ApartmentRole = {
      ...apartmentRoleKeys.role(ctx.apartmentId, userId, role),
      entityType: 'APARTMENT_ROLE',
      userId,
      apartmentId: ctx.apartmentId,
      role,
      organizationId: role === 'management_company' ? site.tenantId : undefined,
      displayName: optString(o, 'displayName', 120),
      status: 'active',
      startDate,
      endDate,
      createdAt: ts,
      createdBy: ctx.userId,
      updatedAt: ts,
      updatedBy: ctx.userId,
      version: 1,
    };
    try {
      await repo.create(record);
    } catch (err) {
      if (err instanceof DataAccessError && err.code === 'conflict') {
        throw new CoreError('conflict', 'Bu kullanici bu rolle zaten tanimli; mevcut kaydi guncelleyin');
      }
      throw err;
    }
    return view(record);
  }

  async function list(
    ctx: ApartmentRoleContext,
    filter: { role?: string; userId?: string; status?: string; current?: string } = {},
  ): Promise<ApartmentRoleView[]> {
    const role = optEnum({ role: filter.role }, 'role', STAFF_ROLES);
    const userId = filter.userId ? assertId(filter.userId, 'userId') : undefined;
    const status = optEnum({ status: filter.status }, 'status', STATUS_FILTERS) ?? 'active';
    return (await repo.list(ctx.apartmentId))
      .filter(
        (r) =>
          r.apartmentId === ctx.apartmentId &&
          (!role || r.role === role) &&
          (!userId || r.userId === userId) &&
          (status === 'all' || r.status === status),
      )
      .map((r) => view(r, ctx.role))
      .filter((r) => filter.current !== 'true' || r.isCurrent)
      .sort((a, b) => a.role.localeCompare(b.role) || a.userId.localeCompare(b.userId));
  }

  const get = async (ctx: ApartmentRoleContext, userId: string, role: string) =>
    view(await requireRecord(ctx, userId, role), ctx.role);

  async function update(ctx: ApartmentRoleContext, userId: string, role: string, body: unknown) {
    const o = asObject(body);
    const version = reqInt(o, 'version', 1, Number.MAX_SAFE_INTEGER);
    const current = await requireRecord(ctx, userId, role);
    assertCanManage(ctx, current);
    if (current.version !== version) {
      throw new CoreError('conflict', 'Kayit baska bir islemle degistirildi (surum uyusmazligi)');
    }
    for (const key of ['role', 'userId', 'status', 'organizationId'] as const) {
      if (o[key] !== undefined) throw new ValidationError(`${key} bu uc noktadan degistirilemez`, key);
    }

    const startDate = o.startDate === undefined ? current.startDate : reqDate(o, 'startDate');
    const endDate =
      o.endDate === undefined ? current.endDate : o.endDate === null ? undefined : reqDate(o, 'endDate');
    assertDates(startDate, endDate);
    if (endDate && (!current.endDate || endDate < current.endDate)) {
      await assertManagerRemains(ctx, { ...current, endDate });
    }
    // Abonelik ekip limiti: bitmis kaydi tarih uzatarak yeniden koltuga almak da sayilir.
    if (!holdsSeat(current, today()) && holdsSeat({ status: current.status, endDate }, today())) {
      await checkStaffCapacity(ctx.apartmentId, { userId: current.userId });
    }

    return save(
      {
        ...current,
        startDate,
        endDate,
        displayName:
          o.displayName === undefined
            ? current.displayName
            : o.displayName === null
              ? undefined
              : optString(o, 'displayName', 120),
        updatedAt: stamp(),
        updatedBy: ctx.userId,
        version: current.version + 1,
      },
      current.version,
    );
  }

  async function deactivate(ctx: ApartmentRoleContext, userId: string, role: string) {
    const current = await requireRecord(ctx, userId, role);
    assertCanManage(ctx, current);
    if (current.status === 'inactive') return view(current);
    await assertManagerRemains(ctx, { ...current, status: 'inactive' });
    return save(
      { ...current, status: 'inactive', updatedAt: stamp(), updatedBy: ctx.userId, version: current.version + 1 },
      current.version,
    );
  }

  /**
   * Ekip daveti: Cognito kullanicisi bulunur ya da olusturulur, ardindan yetki kaydi yazilir. Pasif
   * kayit yeniden etkinlestirilir; aktif kayit 409. Gecersiz istek Cognito'ya dokunmadan reddedilir.
   * Adim 5b: `building_staff` / `security_guard` telefonla da davet edilebilir (e-posta istege
   * bagli; telefonla davette mesaj gitmez); yonetici, yonetim firmasi ve denetci icin e-posta
   * zorunludur (e-posta + sifre + TOTP). Telefon platform genelinde tekil (`409 phone_in_use`).
   */
  async function invite(ctx: ApartmentRoleContext, body: unknown): Promise<RoleInviteResult> {
    const o = asObject(body);
    const role = reqEnum(o, 'role', STAFF_ROLES);
    const fullName = reqString(o, 'fullName', 100, 2).replace(/\s+/g, ' ');
    const phoneAllowed = PHONE_INVITE_ROLES.includes(role);
    if (!phoneAllowed && o.phone !== undefined && o.phone !== null && o.phone !== '') {
      throw new ValidationError('Bu rol telefonla davet edilemez; e-posta ile davet edin', 'phone');
    }
    const { email, phone } = readContact(o, { emailRequired: !phoneAllowed });
    const startDate = o.startDate == null ? today() : reqDate(o, 'startDate');
    const endDate = o.endDate == null ? undefined : reqDate(o, 'endDate');
    assertDates(startDate, endDate);
    if (!(GRANTABLE_BY[ctx.role] ?? []).includes(role)) {
      throw new AccessDeniedError(`${ctx.role} rolu ${role} yetkisini yonetemez`);
    }
    const site = await deps.core.getSite(ctx.apartmentId);
    if (!site) throw new CoreError('not_found', 'Site bulunamadi');
    // Limit Cognito hesabi olusturulmadan once kontrol edilir (davet e-postasi gitmez).
    await checkStaffCapacity(ctx.apartmentId, { email, phone });

    const phoneLogin = !!phone && (!email || ((await deps.phoneLoginEnabled?.(ctx.apartmentId)) ?? false));
    let account: Awaited<ReturnType<typeof resolveAccount>>;
    try {
      account = await resolveAccount(
        { directory: deps.directory, phones: deps.phones },
        { email, phone, fullName, sendInvitation: true, phoneLogin, apartmentId: ctx.apartmentId, actorId: ctx.userId },
      );
    } catch (err) {
      throw cognitoErrorToResidents(err);
    }
    assertCanManage(ctx, { role, userId: account.userId });

    const ts = stamp();
    const existing = await repo.get(ctx.apartmentId, account.userId, role);
    let saved: ApartmentRoleView;
    if (existing) {
      if (existing.status === 'active') {
        throw new CoreError('conflict', 'Bu kişi bu rolle zaten ekipte; tarihleri kayıttan güncelleyin');
      }
      const { endReason: _r, ...rest } = existing;
      saved = await save(
        {
          ...rest,
          status: 'active',
          startDate,
          endDate,
          fullName,
          ...(email ? { email } : {}),
          ...(phone ? { phone } : {}),
          displayName: fullName,
          updatedAt: ts,
          updatedBy: ctx.userId,
          version: existing.version + 1,
        },
        existing.version,
        { action: 'apartment_role.invite' },
      );
    } else {
      const record: ApartmentRole = {
        ...apartmentRoleKeys.role(ctx.apartmentId, account.userId, role),
        entityType: 'APARTMENT_ROLE',
        userId: account.userId,
        apartmentId: ctx.apartmentId,
        role,
        organizationId: role === 'management_company' ? site.tenantId : undefined,
        displayName: fullName,
        fullName,
        ...(email ? { email } : {}),
        ...(phone ? { phone } : {}),
        status: 'active',
        startDate,
        endDate,
        createdAt: ts,
        createdBy: ctx.userId,
        updatedAt: ts,
        updatedBy: ctx.userId,
        version: 1,
      };
      try {
        await repo.create(record);
      } catch (err) {
        if (err instanceof DataAccessError && err.code === 'conflict') {
          throw new CoreError('conflict', 'Bu kişi bu rolle zaten ekipte; tarihleri kayıttan güncelleyin');
        }
        throw err;
      }
      saved = view(record);
    }
    return {
      role: saved,
      invitation: account.invitation === 'existing_user' ? 'existing_user' : account.invitation === 'phone' ? 'phone' : 'sent',
      reactivated: !!existing,
      ...(deps.directory.kind === 'mock' ? { mock: account.temporaryPassword ? { temporaryPassword: account.temporaryPassword } : {} } : {}),
    };
  }

  /**
   * Gerekceli rol bitirme. `endDate` (varsayilan bugun) bugun veya oncesiyse kayit hemen
   * pasife alinir; ileri tarihse aktif kalir ve o gun sona erer (pre-token `isCurrent`).
   */
  async function end(ctx: ApartmentRoleContext, userId: string, role: string, body: unknown): Promise<ApartmentRoleView> {
    const o = asObject(body);
    const version = reqInt(o, 'version', 1, Number.MAX_SAFE_INTEGER);
    const reason = reqString(o, 'reason', REASON_MAX, REASON_MIN).trim();
    const current = await requireRecord(ctx, userId, role);
    assertCanManage(ctx, current);
    if (current.version !== version) {
      throw new CoreError('conflict', 'Kayit baska bir islemle degistirildi (surum uyusmazligi)');
    }
    if (current.status === 'inactive') throw new CoreError('conflict', 'Bu rol zaten sona erdirilmiş');
    const day = today();
    const endDate = o.endDate == null ? day : reqDate(o, 'endDate');
    if (endDate < current.startDate) throw new ValidationError('endDate, startDate tarihinden once olamaz', 'endDate');
    const next: ApartmentRole = {
      ...current,
      endDate,
      endReason: reason,
      status: endDate <= day ? 'inactive' : 'active',
      updatedAt: stamp(),
      updatedBy: ctx.userId,
      version: current.version + 1,
    };
    await assertManagerRemains(ctx, next);
    return save(next, current.version, { action: 'apartment_role.end', reason });
  }

  /** Ilk girisini yapmamis kullaniciya gecici sifre e-postasini yeniden gonderir. */
  async function resendInvite(ctx: ApartmentRoleContext, userId: string, role: string): Promise<{ result: 'sent' | 'not_pending' }> {
    const current = await requireRecord(ctx, userId, role);
    assertCanManage(ctx, current);
    if (current.status !== 'active') throw new CoreError('conflict', 'Sona ermiş role davet gönderilemez');
    if (!current.email) throw new ValidationError('Bu kayıtta e-posta yok; kişiyi e-postayla yeniden davet edin', 'email');
    try {
      return { result: await deps.directory.resendInvitation(current.email) };
    } catch (err) {
      throw cognitoErrorToResidents(err);
    }
  }

  return { create, list, get, update, deactivate, invite, end, resendInvite };
}

export type ApartmentRoleService = ReturnType<typeof createApartmentRoleService>;
