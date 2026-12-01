import { createHash } from 'node:crypto';
import type { AuditDraft } from '../audit/log.js';
import type { ApartmentRole } from '../apartment-roles/types.js';
import type { IsoDate } from '../core/types.js';
import { ValidationError, asObject, reqString } from '../core/validation.js';
import type { UnitMembership } from '../portal/types.js';
import type { Person } from '../residents/repository.js';
import { ANONYMIZE_CONFIRM_TEXT, RETENTION_DAYS } from './catalog.js';
import { PrivacyError } from './errors.js';

/**
 * Adim 8-4 - kisinin anonimlestirilmesi (defter / denetim butunlugu korunur).
 *
 * Silme DEGIL anonimlestirme: `userId` (Cognito `sub`) takma ad olarak kalir; defter, makbuz, denetim
 * zinciri ve raporlar ona bagli oldugu icin bozulmaz. Iki asama (K3 / K4):
 *   contact  ayrilistan 90 gun sonra (ayrilan cari bakiyesi 0 ise): e-posta, telefon, giris numarasi
 *            (`PHONE#` birakilir, TTL ile duser), davet / ilk giris isaretleri ve - baska sitede guncel
 *            yetkisi yoksa - Cognito giris hesabi ve bildirim tercihi (WhatsApp numarasi) silinir.
 *   name     son mali hareketten 10 yil sonra: ad "Anonim kişi · <kisa kod>" olur.
 * Yoneticinin elle anonimlestirmesi (veri sahibinin silme talebi) iki asamayi birlikte uygular; guncel
 * uyelik / ekip rolu veya sifir olmayan bakiye varsa ENGELLENIR. Ekip rolu kayitlarindaki ad / e-posta /
 * telefon da ayni islemde temizlenir. Denetim: `person.anonymized` (kisisel veri yok; asama ve gerekce).
 */

export type ErasureStage = 'contact' | 'name';

export type AccountSlice = { accountId: string; balance: number; holder?: { userIds: string[] }; updatedAt?: string };

export type AnonymizerPorts = {
  getPerson(apartmentId: string, userId: string): Promise<Person | undefined>;
  listPeople(apartmentId: string): Promise<Person[]>;
  listMemberships(apartmentId: string): Promise<Pick<UnitMembership, 'userId' | 'status' | 'startDate' | 'endDate'>[]>;
  listRoles(apartmentId: string): Promise<ApartmentRole[]>;
  listAccounts(apartmentId: string): Promise<AccountSlice[]>;
  /** Kullanicinin BU SITE DISINDA guncel uyeligi / rolu var mi (giris hesabi korunur). */
  hasOtherSiteGrants(userId: string, apartmentId: string): Promise<boolean>;
  /** Kisi + ekip rolu kayitlari + denetim kaydi, tek atomik yazim (surum kosullu). */
  writeErasure(input: { person: Person; expectedVersion: number; roles: { record: ApartmentRole; expectedVersion: number }[]; audit: AuditDraft }): Promise<void>;
  /** Giris numarasi kimligini birakir (`PHONE#`, TTL ile duser). */
  releasePhone(phone: string, userId: string): Promise<void>;
  /** Davet ve ilk giris isaretleri (TTL ile duser). */
  expireInviteMarkers(apartmentId: string, userId: string): Promise<void>;
  /** Cognito giris hesabi (platform yoneticisi asla silinmez) + kullanici duzeyi tercih (WhatsApp numarasi). */
  deleteLogin(userId: string): Promise<void>;
  now(): Date;
};

export const anonymousLabel = (userId: string) => `Anonim kişi · ${createHash('sha256').update(userId).digest('hex').slice(0, 6).toUpperCase()}`;

const istanbulDate = (d: Date): IsoDate => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(d) as IsoDate;
const addDays = (date: string, days: number) => new Date(Date.parse(date.length === 10 ? `${date}T00:00:00.000Z` : date) + days * 86_400_000);

export type PersonAssessment = {
  person: Person;
  current: boolean;
  /** Son ayrilis (uyelik / rol bitis tarihi); hic uyeligi / rolu yoksa undefined. */
  departedOn?: IsoDate;
  /** Ayrilan sakin / malik carilerinin toplam bakiyesi (kurus). */
  balance: number;
  /** Son mali hareket (cari guncellemesi) veya ayrilis. */
  lastFinancialAt?: string;
  contactErased: boolean;
  anonymized: boolean;
};

export type AnonymizeOutcome = { userId: string; stage: ErasureStage | 'full'; loginDeleted: boolean };

export function createAnonymizer(ports: AnonymizerPorts) {
  async function assess(apartmentId: string, person: Person, cache?: { memberships?: Awaited<ReturnType<AnonymizerPorts['listMemberships']>>; roles?: ApartmentRole[]; accounts?: AccountSlice[] }): Promise<PersonAssessment> {
    const today = istanbulDate(ports.now());
    const [memberships, roles, accounts] = await Promise.all([
      cache?.memberships ?? ports.listMemberships(apartmentId),
      cache?.roles ?? ports.listRoles(apartmentId),
      cache?.accounts ?? ports.listAccounts(apartmentId),
    ]);
    const mine = memberships.filter((m) => m.userId === person.userId);
    const myRoles = roles.filter((r) => r.userId === person.userId && !r.setupGrant);
    const live = (x: { status?: string; startDate?: string; endDate?: string }) => x.status === 'active' && (!x.endDate || x.endDate >= today);
    const current = mine.some(live) || myRoles.some(live);
    const ends = [...mine, ...myRoles].map((x) => x.endDate).filter((d): d is IsoDate => Boolean(d)) as IsoDate[];
    const departedOn = !current && ends.length > 0 ? ends.sort().at(-1) : undefined;
    const held = accounts.filter((a) => a.holder?.userIds.includes(person.userId));
    const balance = held.reduce((s, a) => s + a.balance, 0);
    const stamps = [...held.map((a) => a.updatedAt).filter((d): d is string => Boolean(d)), ...(departedOn ? [departedOn] : [])].sort();
    return {
      person,
      current,
      ...(departedOn ? { departedOn } : {}),
      balance,
      ...(stamps.length ? { lastFinancialAt: stamps.at(-1) } : {}),
      contactErased: Boolean((person as Person & { contactErasedAt?: string }).contactErasedAt),
      anonymized: Boolean((person as Person & { anonymizedAt?: string }).anonymizedAt),
    };
  }

  /** Otomatik saklama kuralina gore yapilacak asama (yoksa undefined). */
  function dueStage(a: PersonAssessment): ErasureStage | undefined {
    if (a.current || a.balance !== 0 || !a.departedOn || a.anonymized) return undefined;
    const now = ports.now().getTime();
    if (a.lastFinancialAt && addDays(a.lastFinancialAt, RETENTION_DAYS.departedName).getTime() <= now) return 'name';
    if (!a.contactErased && addDays(a.departedOn, RETENTION_DAYS.departedContact).getTime() <= now) return 'contact';
    return undefined;
  }

  async function apply(apartmentId: string, a: PersonAssessment, stage: ErasureStage | 'full', actor: string, reason: string, mode: 'auto' | 'manual'): Promise<AnonymizeOutcome> {
    const now = ports.now().toISOString();
    const p = a.person as Person & { contactErasedAt?: string; anonymizedAt?: string };
    const withName = stage === 'name' || stage === 'full';
    const { email: _e, phone: _p, emailVerified: _v, ...rest } = p;
    const next = {
      ...rest,
      ...(withName ? { fullName: anonymousLabel(p.userId), anonymizedAt: now } : {}),
      contactErasedAt: p.contactErasedAt ?? now,
      updatedAt: now,
      updatedBy: actor,
      version: p.version + 1,
    } as Person;
    const roles = (await ports.listRoles(apartmentId))
      .filter((r) => r.userId === p.userId && !r.setupGrant && (r.email || r.phone || (withName && (r.fullName || r.displayName))))
      .map((r) => {
        const { email: _re, phone: _rp, ...keep } = r;
        const cleaned = withName ? (({ fullName: _f, displayName: _d, ...k }) => k)(keep) : keep;
        return { record: { ...cleaned, updatedAt: now, updatedBy: actor, version: r.version + 1 } as ApartmentRole, expectedVersion: r.version };
      });
    await ports.writeErasure({
      person: next,
      expectedVersion: p.version,
      roles,
      audit: {
        apartmentId,
        action: 'person.anonymized',
        target: { type: 'person', id: p.userId },
        actorId: actor,
        reason,
        details: { stage, mode, rolesCleaned: roles.length, ...(a.departedOn ? { departedOn: a.departedOn } : {}) },
        ...(mode === 'auto' ? { systemActor: true } : {}),
      },
    });
    // Atomik yazimdan sonra en iyi caba: kayit zaten iletisim bilgisini tasimiyor; asagidakiler TTL /
    // dis sistem temizligidir, hata yeniden denemede (gunluk is) tamamlanir.
    if (p.phone) await ports.releasePhone(p.phone, p.userId).catch(() => undefined);
    await ports.expireInviteMarkers(apartmentId, p.userId).catch(() => undefined);
    let loginDeleted = false;
    if (!(await ports.hasOtherSiteGrants(p.userId, apartmentId))) {
      await ports.deleteLogin(p.userId);
      loginDeleted = true;
    }
    return { userId: p.userId, stage, loginDeleted };
  }

  /** Zamanlanmis is: sitedeki suresi dolan kisiler (idempotent; bir asama her kisi icin bir kez). */
  async function runSite(apartmentId: string): Promise<{ contact: number; name: number; failed: number }> {
    const [people, memberships, roles, accounts] = await Promise.all([
      ports.listPeople(apartmentId),
      ports.listMemberships(apartmentId),
      ports.listRoles(apartmentId),
      ports.listAccounts(apartmentId),
    ]);
    const out = { contact: 0, name: 0, failed: 0 };
    for (const person of people) {
      const a = await assess(apartmentId, person, { memberships, roles, accounts });
      const stage = dueStage(a);
      if (!stage) continue;
      try {
        await apply(apartmentId, a, stage, 'system:privacy_retention', stage === 'contact' ? 'Saklama süresi: ayrılıştan 90 gün' : 'Saklama süresi: son mali hareketten 10 yıl', 'auto');
        out[stage]++;
      } catch {
        out.failed++;
      }
    }
    return out;
  }

  /**
   * Yonetici listesi: sitede guncel uyeligi / rolu olmayan (ayrilmis) kisiler ve saklama takvimi. Bakiye
   * sifir degilse otomatik silme baslamaz (tarih yok). Elle anonimlestirme bu listeden secilir.
   */
  async function listDeparted(apartmentId: string) {
    const [people, memberships, roles, accounts] = await Promise.all([
      ports.listPeople(apartmentId),
      ports.listMemberships(apartmentId),
      ports.listRoles(apartmentId),
      ports.listAccounts(apartmentId),
    ]);
    const items = [];
    const soon = ports.now().getTime() + 30 * 86_400_000;
    let dueIn30Days = 0;
    for (const person of people) {
      const a = await assess(apartmentId, person, { memberships, roles, accounts });
      if (a.current || !a.departedOn) continue;
      const contactEraseOn = a.balance === 0 && !a.contactErased ? addDays(a.departedOn, RETENTION_DAYS.departedContact).toISOString().slice(0, 10) : undefined;
      const nameAnonymizeOn =
        a.balance === 0 && !a.anonymized && a.lastFinancialAt ? addDays(a.lastFinancialAt, RETENTION_DAYS.departedName).toISOString().slice(0, 10) : undefined;
      if ((contactEraseOn && Date.parse(contactEraseOn) <= soon) || (nameAnonymizeOn && Date.parse(nameAnonymizeOn) <= soon)) dueIn30Days++;
      items.push({
        userId: person.userId,
        fullName: person.fullName,
        departedOn: a.departedOn,
        balance: a.balance,
        contactErased: a.contactErased,
        anonymized: a.anonymized,
        ...(contactEraseOn ? { contactEraseOn } : {}),
        ...(nameAnonymizeOn ? { nameAnonymizeOn } : {}),
      });
    }
    items.sort((x, y) => (y.departedOn ?? '').localeCompare(x.departedOn ?? ''));
    return { items, dueIn30Days };
  }

  /** Durum ozeti (onizleme ve onay jetonu); onayda ayni olmali (arada degisiklik olursa 409). */
  async function preview(apartmentId: string, userId: string) {
    const person = await ports.getPerson(apartmentId, userId);
    if (!person) throw new PrivacyError('not_found', 'Kişi bulunamadı', 404);
    const a = await assess(apartmentId, person);
    const blockers: string[] = [];
    if (a.anonymized) blockers.push('Kişi zaten anonimleştirilmiş.');
    if (a.current) blockers.push('Kişinin sitede güncel bir dairesi veya ekip rolü var; önce taşınma / rol bitişini kaydedin.');
    if (a.balance !== 0) blockers.push('Kişinin ayrılan sakin carisinde sıfır olmayan bakiye var; önce tahsil edin veya kapatın.');
    const effects = [
      'Ad soyad “Anonim kişi” olarak değişir; geçmiş makbuz ve defter kayıtları silinmez (yasal saklama), kişiyle bağı yalnızca anonim kimlikle kalır.',
      'E-posta ve telefon kaydı silinir; giriş numarası serbest bırakılır.',
      'Başka sitede güncel üyeliği yoksa giriş hesabı ve bildirim tercihleri silinir.',
      'Davet ve ilk giriş işaretleri silinir. İşlem geri alınamaz ve denetim günlüğüne yazılır.',
    ];
    const confirmToken = createHash('sha256')
      .update(JSON.stringify([person.userId, person.version, a.current, a.balance, a.anonymized]))
      .digest('hex')
      .slice(0, 24);
    return { userId, fullName: person.fullName, eligible: blockers.length === 0, blockers, effects, confirmToken };
  }

  /** Yoneticinin elle anonimlestirmesi: gerekce + onizleme jetonu + onay ifadesi (iki adim). */
  async function manual(ctx: { apartmentId: string; userId: string }, targetUserId: string, body: unknown): Promise<AnonymizeOutcome> {
    const o = asObject(body);
    const reason = reqString(o, 'reason', 300, 10).trim();
    if (o.confirmText !== ANONYMIZE_CONFIRM_TEXT) throw new PrivacyError('confirm_mismatch', `Onay için “${ANONYMIZE_CONFIRM_TEXT}” yazın.`, 400);
    if (typeof o.confirmToken !== 'string') throw new ValidationError('confirmToken zorunlu', 'confirmToken');
    if (targetUserId === ctx.userId) throw new PrivacyError('blocked', 'Kendi kaydınızı anonimleştiremezsiniz.', 409);
    const p = await preview(ctx.apartmentId, targetUserId);
    if (p.confirmToken !== o.confirmToken) throw new PrivacyError('conflict', 'Kayıt bu arada değişti; önizlemeyi yenileyin.', 409);
    if (!p.eligible) throw new PrivacyError('blocked', p.blockers.join(' '), 409, { blockers: p.blockers });
    const person = (await ports.getPerson(ctx.apartmentId, targetUserId)) as Person;
    return apply(ctx.apartmentId, await assess(ctx.apartmentId, person), 'full', ctx.userId, reason, 'manual');
  }

  return { assess, dueStage, runSite, listDeparted, preview, manual };
}

export type Anonymizer = ReturnType<typeof createAnonymizer>;
