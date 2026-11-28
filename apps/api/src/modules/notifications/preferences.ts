import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { KEY_SEPARATOR, getDynamo, toDataAccessError } from '../../config/dynamodb.js';
import { auditedUpdate } from '../audit/log.js';
import { ValidationError, asObject } from '../core/validation.js';
import { normalizeTrMobile, maskPhone } from '../whatsapp/phone.js';
import { NOTIFICATION_CATEGORIES, type NotificationCategory, isNotificationCategory } from './categories.js';

/**
 * Kullanici bildirim tercihleri (kullanici geneli; apartmandan bagimsiz).
 *
 *   PK = `USER#<userId>`, SK = `NOTIFPREF`
 *
 * Kayit yoksa varsayilan: e-posta bildirimleri ACIK. Tercih yalnizca kullanicinin kendisi
 * tarafindan (`/api/me/notification-preferences`, kimlik JWT'den) degistirilir; yonetici bir
 * sakinin tercihini degistiremez. Kisisel veri tasimaz (yalnizca acik/kapali + zaman damgasi).
 *
 * Kategori bazli e-posta (bkz. `categories.ts`): `email.finance | announcements | tickets | gate |
 * reservations | polls | assemblies | tenders`; yalnizca acikca secilenler saklanir, verilmeyen kategori ACIK
 * sayilir. Ana anahtar (`enabled`) kapaliysa hicbiri gitmez.
 *
 * Kayit duz ozniteliklerdir (`emailEnabled`, `ticketEmails` (O1-2 ile ayni ad), `emailFinance`,
 * `emailAnnouncements`, `emailGate`, `emailReservations`, `emailPolls`, `emailAssemblies`, `emailTenders`). Guncelleme
 * OKUMADAN yalnizca gonderilen alanlari `SET` eder (UpdateExpression): iki cihazin es zamanli kismi
 * guncellemesi birbirini ezmez; eski sekme yalnizca degistirdigi alani gonderdigi icin ana anahtari geri acamaz.
 *
 * Mobil bildirim (push, Expo): ayni yapi `push.enabled` + `push.<kategori>` (ana anahtar ve kategoriler
 * e-postadan BAGIMSIZ); oznitelikler `pushEnabled`, `pushFinance`, `pushAnnouncements`, `pushTickets`,
 * `pushGate`, `pushReservations`, `pushPolls`, `pushAssemblies`, `pushTenders`. Push ozniteligi olmayan
 * eski kayit: push ACIK. GET her zaman `push: { enabled, ... }` doner; PUT `email` ve/veya `push` alir.
 *
 * Adim 4 - WhatsApp (KVKK acik riza): VARSAYILAN KAPALI. Yalnizca kullanici kendi cep numarasini ve
 * gosterilen riza metninin surumunu (`consentVersion` = `WHATSAPP_CONSENT_VERSION`) gondererek acar;
 * yonetici acamaz. Oznitelikler `whatsappEnabled`, `whatsappPhone` (E.164), `whatsappConsentVersion`,
 * `whatsappConsentAt`, kategoriler `wa<Kategori>`. Acma / kapama ayri denetim eylemiyle yazilir
 * (`whatsapp_consent.grant` / `whatsapp_consent.revoke`; numara denetimde maskelenir). GET yaniti
 * `whatsapp` alanini yalnizca kayitta WhatsApp tercihi varsa icerir ve numarayi MASKELI dondurur.
 */

/** Gosterilen WhatsApp riza metninin surumu (web: packages/shared/src/api/whatsapp.ts ile ayni). */
export const WHATSAPP_CONSENT_VERSION = '2026-11-taslak-1';

export type EmailCategoryPreferences = Partial<Record<NotificationCategory, boolean>>;

export type ChannelPreferences = { enabled: boolean } & EmailCategoryPreferences;

export type WhatsAppPreferences = ChannelPreferences & {
  /** E.164 (repository: acik; servis GET yaniti: maskeli). */
  phone?: string;
  consentVersion?: string;
  consentAt?: string;
};

export type NotificationPreferences = {
  email: ChannelPreferences;
  /** Mobil bildirim (push); e-postadan bagimsiz. */
  push: ChannelPreferences;
  /** Adim 4: WhatsApp (acik riza; kayit yoksa alan yok = kapali). */
  whatsapp?: WhatsAppPreferences;
  updatedAt?: string;
};

type ChannelInput = { enabled?: boolean } & EmailCategoryPreferences;

type WhatsAppInput = ChannelInput & { phone?: string; consentVersion?: string };

/** PUT govdesi / kismi guncelleme: yalnizca gonderilen alanlar degisir (`email`, `push`, `whatsapp`). */
export type PreferencesInput = { email?: ChannelInput; push?: ChannelInput; whatsapp?: WhatsAppInput };

export type PreferencesPatch = {
  enabled?: boolean;
  categories: EmailCategoryPreferences;
  /** Push kanali (verilmezse push alanlari yazilmaz). */
  push?: { enabled?: boolean; categories: EmailCategoryPreferences };
  /** WhatsApp (verilmezse WhatsApp alanlari yazilmaz). `enabled: true` ise numara + riza zorunlu. */
  whatsapp?: { enabled?: boolean; phone?: string; consentVersion?: string; consentAt?: string; categories: EmailCategoryPreferences };
  updatedAt: string;
};

export const DEFAULT_PREFERENCES: NotificationPreferences = { email: { enabled: true }, push: { enabled: true } };

/** Kategori -> kayit ozniteligi (ariza icin O1-2'nin `ticketEmails` adi korunur). */
export const CATEGORY_ATTRIBUTES: Record<NotificationCategory, string> = {
  finance: 'emailFinance',
  announcements: 'emailAnnouncements',
  tickets: 'ticketEmails',
  gate: 'emailGate',
  reservations: 'emailReservations',
  polls: 'emailPolls',
  assemblies: 'emailAssemblies',
  tenders: 'emailTenders',
  billing: 'emailBilling',
};

/** Push kategori -> kayit ozniteligi. */
export const PUSH_CATEGORY_ATTRIBUTES: Record<NotificationCategory, string> = {
  finance: 'pushFinance',
  announcements: 'pushAnnouncements',
  tickets: 'pushTickets',
  gate: 'pushGate',
  reservations: 'pushReservations',
  polls: 'pushPolls',
  assemblies: 'pushAssemblies',
  tenders: 'pushTenders',
  billing: 'pushBilling',
};

/**
 * WhatsApp tercih kategorileri: yonetime ozel `billing` (abonelik / lisans) WhatsApp'tan hic gitmez,
 * bu yuzden haritada ve kayitta yoktur. Yeni yonetim kategorisi eklenirse buraya da eklenmelidir
 * (tip, eksik / fazla anahtari derlemede yakalar).
 */
export type WhatsAppPreferenceCategory = Exclude<NotificationCategory, 'billing'>;

export const WHATSAPP_PREFERENCE_CATEGORIES: readonly WhatsAppPreferenceCategory[] = NOTIFICATION_CATEGORIES.filter(
  (c): c is WhatsAppPreferenceCategory => c !== 'billing',
);

/** WhatsApp kategori -> kayit ozniteligi. */
export const WHATSAPP_CATEGORY_ATTRIBUTES: Record<WhatsAppPreferenceCategory, string> = {
  finance: 'waFinance',
  announcements: 'waAnnouncements',
  tickets: 'waTickets',
  gate: 'waGate',
  reservations: 'waReservations',
  polls: 'waPolls',
  assemblies: 'waAssemblies',
  tenders: 'waTenders',
};

/** Yalnizca bilinen kategoriler, yalnizca boolean degerler (sira sabit). */
function categoriesOf(source: Record<string, unknown> | undefined): EmailCategoryPreferences {
  const out: EmailCategoryPreferences = {};
  for (const c of NOTIFICATION_CATEGORIES) if (typeof source?.[c] === 'boolean') out[c] = source[c] as boolean;
  return out;
}

const USER_ID = /^[A-Za-z0-9_-]{1,128}$/;

export const preferenceKeys = (userId: string) => {
  if (!USER_ID.test(userId)) throw new Error('Gecersiz userId');
  return { PK: `USER${KEY_SEPARATOR}${userId}`, SK: 'NOTIFPREF' as const };
};

export type PreferencesRepository = {
  get(userId: string): Promise<NotificationPreferences>;
  /** Yalnizca verilen alanlari atomik olarak yazar (okumadan; diger alanlar oldugu gibi kalir). */
  patch(userId: string, patch: PreferencesPatch): Promise<void>;
};

export function createDynamoPreferencesRepository(): PreferencesRepository {
  return {
    async get(userId) {
      const key = preferenceKeys(userId); // gecersiz kimlik programlama hatasidir: sarmalanmaz
      const { client, tableName } = getDynamo();
      try {
        // Tutarli okuma: PUT yaniti yazimin hemen ardindan bu okumadan uretilir.
        const out = await client.send(new GetCommand({ TableName: tableName, Key: key, ConsistentRead: true }));
        const item = out.Item as Record<string, unknown> | undefined;
        if (!item) return structuredClone(DEFAULT_PREFERENCES);
        const stored = Object.fromEntries(NOTIFICATION_CATEGORIES.map((c) => [c, item[CATEGORY_ATTRIBUTES[c]]]));
        const pushStored = Object.fromEntries(NOTIFICATION_CATEGORIES.map((c) => [c, item[PUSH_CATEGORY_ATTRIBUTES[c]]]));
        const waStored = Object.fromEntries(WHATSAPP_PREFERENCE_CATEGORIES.map((c) => [c, item[WHATSAPP_CATEGORY_ATTRIBUTES[c]]]));
        const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
        return {
          email: { enabled: item.emailEnabled !== false, ...categoriesOf(stored) },
          // Push ozniteligi olmayan (eski) kayit: push acik.
          push: { enabled: item.pushEnabled !== false, ...categoriesOf(pushStored) },
          // WhatsApp: acik riza; ozniteligi olmayan kayitta alan yok (= kapali).
          ...(item.whatsappEnabled === undefined
            ? {}
            : {
                whatsapp: {
                  enabled: item.whatsappEnabled === true,
                  ...categoriesOf(waStored),
                  ...(str(item.whatsappPhone) ? { phone: str(item.whatsappPhone) } : {}),
                  ...(str(item.whatsappConsentVersion) ? { consentVersion: str(item.whatsappConsentVersion) } : {}),
                  ...(str(item.whatsappConsentAt) ? { consentAt: str(item.whatsappConsentAt) } : {}),
                },
              }),
          ...(typeof item.updatedAt === 'string' ? { updatedAt: item.updatedAt } : {}),
        };
      } catch (err) {
        throw toDataAccessError(err);
      }
    },
    async patch(userId, patch) {
      const names: Record<string, string> = { '#et': 'entityType', '#uid': 'userId', '#upd': 'updatedAt' };
      const values: Record<string, unknown> = { ':et': 'NOTIFICATION_PREFERENCES', ':uid': userId, ':upd': patch.updatedAt };
      const sets = ['#et = :et', '#uid = :uid', '#upd = :upd'];
      const set = (name: string, value: boolean | string) => {
        const i = sets.length;
        names[`#a${i}`] = name;
        values[`:v${i}`] = value;
        sets.push(`#a${i} = :v${i}`);
      };
      if (patch.enabled !== undefined) set('emailEnabled', patch.enabled);
      const categories = categoriesOf(patch.categories);
      for (const c of NOTIFICATION_CATEGORIES) if (categories[c] !== undefined) set(CATEGORY_ATTRIBUTES[c], categories[c] as boolean);
      if (patch.push?.enabled !== undefined) set('pushEnabled', patch.push.enabled);
      const pushCategories = categoriesOf(patch.push?.categories);
      for (const c of NOTIFICATION_CATEGORIES) if (pushCategories[c] !== undefined) set(PUSH_CATEGORY_ATTRIBUTES[c], pushCategories[c] as boolean);
      const wa = patch.whatsapp;
      if (wa?.enabled !== undefined) set('whatsappEnabled', wa.enabled);
      if (wa?.phone !== undefined) set('whatsappPhone', wa.phone);
      if (wa?.consentVersion !== undefined) set('whatsappConsentVersion', wa.consentVersion);
      if (wa?.consentAt !== undefined) set('whatsappConsentAt', wa.consentAt);
      const waCategories = categoriesOf(wa?.categories);
      for (const c of WHATSAPP_PREFERENCE_CATEGORIES) if (waCategories[c] !== undefined) set(WHATSAPP_CATEGORY_ATTRIBUTES[c], waCategories[c] as boolean);
      // WhatsApp acik riza verme / geri alma ayri denetim eylemi (KVKK izi); numara maskelenir.
      const action = wa?.enabled === true ? 'whatsapp_consent.grant' : wa?.enabled === false ? 'whatsapp_consent.revoke' : 'notification_preferences.update';
      // Kullanici geneli tercih: PLATFORM zincirine denetlenir (apartmandan bagimsiz).
      await auditedUpdate(
        preferenceKeys(userId),
        { UpdateExpression: `SET ${sets.join(', ')}`, ExpressionAttributeNames: names, ExpressionAttributeValues: values },
        {
          action,
          target: { type: 'user', id: userId },
          actorId: userId,
          details: {
            ...(patch.enabled === undefined ? {} : { emailEnabled: patch.enabled }),
            ...(Object.keys(categories).length ? { emailCategories: categories } : {}),
            ...(patch.push?.enabled === undefined ? {} : { pushEnabled: patch.push.enabled }),
            ...(Object.keys(pushCategories).length ? { pushCategories } : {}),
            ...(wa?.enabled === undefined ? {} : { whatsappEnabled: wa.enabled }),
            ...(wa?.consentVersion ? { whatsappConsentVersion: wa.consentVersion } : {}),
            ...(wa?.phone ? { whatsappPhone: wa.phone } : {}),
            ...(Object.keys(waCategories).length ? { whatsappCategories: waCategories } : {}),
          },
        },
      );
    },
  };
}

/** Tek kanalin govdesi: `enabled?` + bilinen kategoriler, yalnizca boolean. */
function parseChannel(value: unknown, field: 'email' | 'push' | 'whatsapp', allowed: readonly string[] = []): ChannelInput {
  const o = asObject(value, field);
  if (o.enabled !== undefined && typeof o.enabled !== 'boolean') throw new ValidationError(`${field}.enabled true veya false olmali`, `${field}.enabled`);
  const extra = Object.keys(o).filter((k) => k !== 'enabled' && !isNotificationCategory(k) && !allowed.includes(k));
  if (extra.length) throw new ValidationError(`Bilinmeyen alan: ${field}.${extra[0]}`, `${field}.${extra[0]}`);
  for (const c of NOTIFICATION_CATEGORIES) {
    if (o[c] !== undefined && typeof o[c] !== 'boolean') throw new ValidationError(`${field}.${c} true veya false olmali`, `${field}.${c}`);
  }
  return { ...(o.enabled === undefined ? {} : { enabled: o.enabled as boolean }), ...categoriesOf(o) };
}

const isEmpty = (c: ChannelInput | undefined) => !c || Object.keys(c).length === 0;

/** WhatsApp govdesi: kanal alanlari + `phone` (TR cep, E.164'e cevrilir) + `consentVersion`. */
function parseWhatsApp(value: unknown): WhatsAppInput {
  const channel = parseChannel(value, 'whatsapp', ['phone', 'consentVersion']);
  const o = value as Record<string, unknown>;
  // Yonetim kategorisi (abonelik / lisans) WhatsApp'tan gonderilmez: acikca reddedilir.
  if (o.billing !== undefined) throw new ValidationError('Bilinmeyen alan: whatsapp.billing', 'whatsapp.billing');
  const out: WhatsAppInput = { ...channel };
  if (o.phone !== undefined) {
    const phone = normalizeTrMobile(o.phone);
    if (!phone) throw new ValidationError('Geçerli bir cep telefonu numarası girin (örnek 0532 123 45 67)', 'whatsapp.phone');
    out.phone = phone;
  }
  if (o.consentVersion !== undefined) {
    if (typeof o.consentVersion !== 'string' || o.consentVersion.length > 40) throw new ValidationError('whatsapp.consentVersion metin olmali', 'whatsapp.consentVersion');
    out.consentVersion = o.consentVersion;
  }
  return out;
}

/**
 * PUT govdesi: `{ email?: { enabled?, finance?, announcements?, tickets?, gate?, reservations?, polls?,
 * assemblies?, tenders?: boolean }, push?: { ...ayni alanlar } }`; toplamda en az bir alan zorunlu, bilinmeyen
 * alan reddedilir. Verilmeyen alan degismez (eski istemcinin yalnizca `email` gondermesi push'a dokunmaz).
 */
export function parsePreferences(body: unknown): PreferencesInput {
  const o = asObject(body);
  const extra = Object.keys(o).filter((k) => k !== 'email' && k !== 'push' && k !== 'whatsapp');
  if (extra.length) throw new ValidationError(`Bilinmeyen alan: ${extra.join(', ')}`, extra[0]);
  if (o.email === undefined && o.push === undefined && o.whatsapp === undefined) throw new ValidationError('email veya push tercihi gönderilmeli', 'email');
  const email = o.email === undefined ? undefined : parseChannel(o.email, 'email');
  const push = o.push === undefined ? undefined : parseChannel(o.push, 'push');
  const whatsapp = o.whatsapp === undefined ? undefined : parseWhatsApp(o.whatsapp);
  if (isEmpty(email) && isEmpty(push) && isEmpty(whatsapp)) throw new ValidationError('En az bir bildirim tercihi gönderilmeli', email ? 'email' : whatsapp ? 'whatsapp' : 'push');
  return { ...(isEmpty(email) ? {} : { email }), ...(isEmpty(push) ? {} : { push }), ...(isEmpty(whatsapp) ? {} : { whatsapp }) };
}

/** API yaniti: WhatsApp numarasi maskeli (ham numara yalnizca bildirim worker'inda okunur). */
export function publicPreferences(p: NotificationPreferences): NotificationPreferences {
  if (!p.whatsapp?.phone) return p;
  return { ...p, whatsapp: { ...p.whatsapp, phone: maskPhone(p.whatsapp.phone) } };
}

/**
 * WhatsApp kurallari: acmak (`enabled: true`) guncel riza surumu ve numara (yeni ya da kayitli)
 * ister; numara yalnizca acma istegiyle (yeniden riza) degisir. Kapatmak her zaman serbesttir.
 */
async function whatsappPatch(repository: PreferencesRepository, userId: string, input: WhatsAppInput | undefined, at: string): Promise<PreferencesPatch['whatsapp']> {
  if (!input) return undefined;
  const { enabled, phone, consentVersion, ...rest } = input;
  const categories = categoriesOf(rest);
  if (enabled === true) {
    if (consentVersion !== WHATSAPP_CONSENT_VERSION) throw new ValidationError('WhatsApp bildirimleri için güncel onay metnini onaylamanız gerekir', 'whatsapp.consentVersion');
    const stored = phone ? undefined : (await repository.get(userId)).whatsapp?.phone;
    if (!phone && !stored) throw new ValidationError('WhatsApp bildirimleri için cep telefonu numaranızı girin', 'whatsapp.phone');
    return { enabled: true, ...(phone ? { phone } : {}), consentVersion, consentAt: at, categories };
  }
  if (phone !== undefined || consentVersion !== undefined) {
    throw new ValidationError('Numara yalnızca WhatsApp bildirimlerini açarken (onayla birlikte) değiştirilebilir', phone !== undefined ? 'whatsapp.phone' : 'whatsapp.consentVersion');
  }
  return { ...(enabled === undefined ? {} : { enabled }), categories };
}

/** `/api/me/whatsapp` yaniti (numara maskeli; riza surumu guncel mi). */
export type WhatsAppConsentView = {
  enabled: boolean;
  phone?: string;
  consentVersion?: string;
  consentAt?: string;
  currentConsentVersion: string;
  /** Acik ama eski metne verilmis riza: yeniden onay istenir (worker gondermez). */
  consentCurrent: boolean;
};

export function whatsappView(p: NotificationPreferences): WhatsAppConsentView {
  const w = p.whatsapp;
  return {
    enabled: w?.enabled === true,
    ...(w?.phone ? { phone: w.phone.startsWith('+90 5**') ? w.phone : maskPhone(w.phone) } : {}),
    ...(w?.consentVersion ? { consentVersion: w.consentVersion } : {}),
    ...(w?.consentAt ? { consentAt: w.consentAt } : {}),
    currentConsentVersion: WHATSAPP_CONSENT_VERSION,
    consentCurrent: w?.enabled === true && w.consentVersion === WHATSAPP_CONSENT_VERSION,
  };
}

export function createPreferencesService(deps: { repository?: PreferencesRepository; now?: () => Date } = {}) {
  const repository = deps.repository ?? createDynamoPreferencesRepository();
  const now = deps.now ?? (() => new Date());
  return {
    get: async (userId: string) => publicPreferences(await repository.get(userId)),
    /** Yalnizca gonderilen alanlar yazilir (okumadan); yanit yazim sonrasi guncel tercihtir. */
    async update(userId: string, body: unknown): Promise<NotificationPreferences> {
      const parsed = parsePreferences(body);
      const at = now().toISOString();
      const { enabled, ...rest } = parsed.email ?? {};
      const push = parsed.push ? { ...(parsed.push.enabled === undefined ? {} : { enabled: parsed.push.enabled }), categories: categoriesOf(parsed.push) } : undefined;
      const whatsapp = await whatsappPatch(repository, userId, parsed.whatsapp, at);
      await repository.patch(userId, { ...(enabled === undefined ? {} : { enabled }), categories: categoriesOf(rest), ...(push ? { push } : {}), ...(whatsapp ? { whatsapp } : {}), updatedAt: at });
      return publicPreferences(await repository.get(userId));
    },
  };
}

export type PreferencesService = ReturnType<typeof createPreferencesService>;
