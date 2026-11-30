import type { Notification, NotificationLine } from '../notifications/notifier.js';

/**
 * Adim 4 - WhatsApp sablonlari (yalnizca Meta onayli "utility" sablonlari).
 *
 * Kurallar:
 *  - Serbest metin GONDERILMEZ. Her mesaj asagidaki onayli sablonlardan biridir; degisken alanlar
 *    yalnizca site adi, sakinin KENDI bagimsiz bolum etiketi, tutar, tarih, makbuz no ve duyuru
 *    basligidir. Baska sakinin adi / borcu / dairesi hicbir sablona girmez.
 *  - Dil sade: "borc / alacak / tahakkuk / mahsup" gibi muhasebe terimleri yok.
 *  - Reklam / kampanya icerigi yasak (Meta pazarlama sayar, IYS kapsamina girer): duyuru basligi
 *    `containsPromotionalContent` ile denetlenir; takilan duyuru WhatsApp'a gitmez (e-posta / push gider).
 *  - Meta parametre kurali: satir sonu, sekme ve 4'ten fazla bosluk olamaz -> `sanitizeParam`.
 *
 * `body` alanlari Meta Business Manager'a girilecek metinlerin birebir kopyasidir (degisken sirasi
 * `params` ile ayni). Meta'da sablon adi + dil (`tr`) bu tablodakiyle ayni olmalidir.
 * Meta onay kurali: govde bir degiskenle BASLAYAMAZ / BITEMEZ ve iki degisken yan yana olamaz
 * ("Variables can't be at the start or end of the template"); adim4-whatsapp testi bunu denetler.
 */

export const WHATSAPP_LANGUAGE = 'tr';

export const WHATSAPP_TEMPLATES = {
  yonesist_aidat_hatirlatma: {
    label: 'Aidat hatırlatma',
    params: ['siteName', 'unitLabel', 'amount', 'dueDate'],
    body: 'Merhaba, {{1}} yönetiminden hatırlatma: {{2}} için {{3}} tutarındaki aidatınızın son ödeme günü {{4}}. Ödemenizi yaptıysanız bu mesajı dikkate almayın.',
  },
  yonesist_aidat_yeni: {
    label: 'Yeni aidat',
    params: ['siteName', 'unitLabel', 'amount', 'dueDate'],
    body: 'Merhaba, {{1}} yönetiminden bilgilendirme: {{2}} için {{3}} tutarında yeni aidat eklendi. Son ödeme günü {{4}} olarak belirlendi.',
  },
  yonesist_odeme_alindi: {
    label: 'Ödeme alındı',
    params: ['siteName', 'unitLabel', 'amount', 'paidAt', 'receiptNumber'],
    body: 'Merhaba, {{1}} yönetiminden bilgilendirme: {{2}} için {{3}} tutarındaki ödemeniz {{4}} tarihinde alındı. Makbuz no: {{5}}. Teşekkür ederiz.',
  },
  yonesist_gecikme_bildirimi: {
    label: 'Gecikme bildirimi',
    params: ['siteName', 'unitLabel', 'amount', 'dueDate'],
    body: 'Merhaba, {{1}} yönetiminden bilgilendirme: {{2}} için {{3}} tutarındaki aidatın son ödeme günü olan {{4}} geçti. Gecikme bedeli eklenebilir; ödemenizi en kısa sürede yapmanızı rica ederiz.',
  },
  yonesist_duyuru: {
    label: 'Duyuru',
    params: ['siteName', 'title'],
    body: 'Merhaba, {{1}} yönetiminden yeni bir duyuru var: {{2}}. Ayrıntıları uygulamadan okuyabilirsiniz.',
  },
  /**
   * Adim 6-5: sakin daveti (hesap bildirimi). Meta'da Utility, dil tr; sabit "Giriş yap" URL dugmesi
   * (web uygulamasi adresi, parametresiz) panelde tanimlanir. Yalnizca yoneticinin beyaniyla gider.
   */
  yonesist_davet: {
    label: 'Davet',
    params: ['siteName'],
    body: 'Merhaba, {{1}} yönetimi YÖNESİST’te sizin için bir hesap açtı. Aidat ve duyurularınızı görmek için bu telefon numarasıyla giriş yapabilirsiniz; giriş kodu WhatsApp ile gelir.',
  },
  /** Adim 6-5: giris numarasi degisince ESKI numaraya guvenlik bilgisi. */
  yonesist_numara_degisti: {
    label: 'Numara değişti',
    params: ['siteName'],
    body: 'Merhaba, {{1}} için YÖNESİST giriş telefon numaranız değiştirildi. Bu değişikliği siz yapmadıysanız site yönetiminize başvurun.',
  },
  yonesist_duyuru_acil: {
    label: 'Acil duyuru',
    params: ['siteName', 'title'],
    body: 'Merhaba, {{1}} yönetiminden ACİL duyuru: {{2}}. Ayrıntıları uygulamadan okuyabilirsiniz.',
  },
} as const;

export type WhatsAppTemplateName = keyof typeof WHATSAPP_TEMPLATES;

export type WhatsAppMessage = { name: WhatsAppTemplateName; language: typeof WHATSAPP_LANGUAGE; params: string[] };

/**
 * Adim 5a - giris kodu sablonu (Meta "Authentication" kategorisi; bildirim sablonlarindan ayri).
 *
 * Meta kimlik dogrulama sablonlarinda govde metni sabittir (Meta uretir): "{{1}} doğrulama kodunuzdur.
 * Güvenliğiniz için bu kodu kimseyle paylaşmayın." + "Bu kod 5 dakika içinde geçerliliğini yitirir."
 * Sablon Meta'da "Kodu kopyala" (copy code) dugmesiyle olusturulur; dugme parametresi de koddur.
 * Kod loga, teslim kaydina veya baska bir kayda YAZILMAZ.
 */
export const WHATSAPP_AUTH_TEMPLATE = {
  name: 'yonesist_giris_kodu',
  label: 'Giriş kodu',
  category: 'AUTHENTICATION',
  body: '{{1}} doğrulama kodunuzdur. Güvenliğiniz için bu kodu kimseyle paylaşmayın.',
  footerExpiryMinutes: 5,
} as const;

/** Meta sablon adi (kucuk harf, rakam, alt cizgi) ve dil kodu (`tr`, `en_US`). */
export type WhatsAppTemplateRef = { name: string; language: string };

const TEMPLATE_NAME = /^[a-z0-9_]{1,512}$/;
const TEMPLATE_LANGUAGE = /^[a-z]{2,3}(_[A-Z]{2})?$/;

export function assertTemplateRef(ref: WhatsAppTemplateRef): WhatsAppTemplateRef {
  if (!TEMPLATE_NAME.test(ref.name)) throw new Error(`Gecersiz WhatsApp sablon adi: ${ref.name}`);
  if (!TEMPLATE_LANGUAGE.test(ref.language)) throw new Error(`Gecersiz WhatsApp sablon dili: ${ref.language}`);
  return ref;
}

/** Varsayilan giris kodu sablonu (WHATSAPP_OTP_TEMPLATE_NAME / _LANG ile degistirilebilir). */
export const DEFAULT_OTP_TEMPLATE: WhatsAppTemplateRef = { name: WHATSAPP_AUTH_TEMPLATE.name, language: WHATSAPP_LANGUAGE };

export type WhatsAppAuthMessage = {
  kind: 'auth';
  name: string;
  language: string;
  /** Govdedeki tek parametre ve "Kodu kopyala" dugmesinin degeri: giris kodu. */
  code: string;
};

export function authCodeMessage(code: string, template: WhatsAppTemplateRef = DEFAULT_OTP_TEMPLATE): WhatsAppAuthMessage {
  if (!/^\d{4,8}$/.test(code)) throw new Error('Gecersiz giris kodu bicimi');
  const ref = assertTemplateRef(template);
  return { kind: 'auth', name: ref.name, language: ref.language, code };
}

/**
 * OTP_MODE=test: Meta test hesabinda ozel sablon onaylanamadigi icin parametresiz `hello_world`
 * (`en_US`) gonderilir. Mesajda kod YOKTUR; kod yalnizca gelistirme ortaminda istemciye
 * (`debugOtp`) ve loga doner. Prod'da Terraform engeller (auth_otp.tf).
 */
export const WHATSAPP_TEST_TEMPLATE: WhatsAppTemplateRef = { name: 'hello_world', language: 'en_US' };

/** Parametresiz sablon (yalnizca OTP_MODE=test). */
export type WhatsAppStaticMessage = { kind: 'static'; name: string; language: string };

export function staticTemplateMessage(template: WhatsAppTemplateRef = WHATSAPP_TEST_TEMPLATE): WhatsAppStaticMessage {
  const ref = assertTemplateRef(template);
  return { kind: 'static', name: ref.name, language: ref.language };
}

export type AnyWhatsAppMessage = WhatsAppMessage | WhatsAppAuthMessage | WhatsAppStaticMessage;

export const isAuthMessage = (m: AnyWhatsAppMessage): m is WhatsAppAuthMessage => 'kind' in m && m.kind === 'auth';
export const isStaticMessage = (m: AnyWhatsAppMessage): m is WhatsAppStaticMessage => 'kind' in m && m.kind === 'static';

export type TemplateSkipReason = 'no_template' | 'not_requested' | 'blocked_content';

export type TemplateContext = {
  siteName: string;
  /** Sakinin kendi bagimsiz bolum etiketi ("A Blok - 12" / "Daire 12"). */
  unitLabel: (unitId: string) => string;
};

const PARAM_MAX = 60;
const TITLE_MAX = 80;

/** Meta parametre kurali: satir sonu / sekme yok, ardisik bosluk tek, bos deger yok, sinirli uzunluk. */
export function sanitizeParam(value: unknown, max = PARAM_MAX): string {
  const text = String(value ?? '')
    .replace(/[\r\n\t\u2028\u2029]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!text) return '-';
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}\u2026` : text;
}

const TRY = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Kurus (tam sayi) -> "1.500,50 TL". */
export function formatKurus(kurus: unknown): string {
  const n = typeof kurus === 'number' && Number.isFinite(kurus) ? Math.trunc(kurus) : 0;
  return `${TRY.format(n / 100)} TL`;
}

/** "2026-12-10" veya ISO tarih-saat -> "10.12.2026" (Istanbul gunu). */
export function formatDay(value: unknown): string {
  if (typeof value !== 'string' || !value) return '-';
  const day = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? value
    : Number.isNaN(Date.parse(value))
      ? undefined
      : new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(value));
  if (!day) return '-';
  const [y, m, d] = day.split('-');
  return `${d}.${m}.${y}`;
}

/** Sozcuk basi (Turkce harf duyarli; JS `\b` yalnizca ASCII sayar). */
const word = (stem: string, whole = false) => new RegExp(`(?<![\\p{L}\\d])${stem}${whole ? '(?![\\p{L}\\d])' : ''}`, 'iu');

const PROMO_PATTERNS: RegExp[] = [
  /https?:\/\//i,
  /(?<![\p{L}\d])www\./iu,
  /[a-z0-9-]+\.(com|net|org|shop|store|io|online|site)(\.tr)?(?![\p{L}\d])/iu,
  /%\s?\d+|\d+\s?%/,
  word('kampanya'),
  word('indirim'),
  word('f[ıi]rsat'),
  word('promosyon'),
  word('kupon'),
  word('[cç]ekili[sş]'),
  word('bedava', true),
  word('reklam'),
  word('sat[ıi]l[ıi]k', true),
  word('kiral[ıi]k', true),
  word('sponsor'),
  word('t[ıi]klay[ıi]n'),
  word('abone ol'),
];

/**
 * Reklam / kampanya icerigi kontrolu (WhatsApp'a giden duyuru basligi). Kasitli olarak tutucu:
 * "kazan dairesi", "son odeme gunu" gibi site dilini yakalamaz; baglanti, yuzde ve kampanya
 * sozcuklerini yakalar.
 */
export function containsPromotionalContent(text: string): boolean {
  const lower = text.toLocaleLowerCase('tr');
  return PROMO_PATTERNS.some((p) => p.test(lower) || p.test(text));
}

const num = (v: unknown) => (typeof v === 'number' ? v : undefined);
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

function linesLabel(ctx: TemplateContext, items: unknown): { label: string; total: number } | undefined {
  if (!Array.isArray(items) || items.length === 0) return undefined;
  const lines = items as NotificationLine[];
  const total = lines.reduce((s, l) => s + (typeof l.amount === 'number' ? l.amount : 0), 0);
  const first = lines[0] as NotificationLine;
  return { label: lines.length === 1 ? ctx.unitLabel(first.unitId) : `${lines.length} bağımsız bölümünüz`, total };
}

function message(name: WhatsAppTemplateName, values: Record<string, unknown>): WhatsAppMessage {
  const params = WHATSAPP_TEMPLATES[name].params.map((p) => sanitizeParam(values[p], p === 'title' ? TITLE_MAX : PARAM_MAX));
  return { name, language: WHATSAPP_LANGUAGE, params };
}

/** Adim 6-5: sakin daveti mesaji. */
export function inviteMessage(siteName: string): WhatsAppMessage {
  return message('yonesist_davet', { siteName });
}

/** Adim 6-5: eski giris numarasina "numaraniz degisti" bilgisi. */
export function phoneChangedMessage(siteName: string): WhatsAppMessage {
  return message('yonesist_numara_degisti', { siteName });
}

/**
 * Bildirim -> WhatsApp sablonu. Eslesmeyen bildirim (ariza, rezervasyon, ihale...) WhatsApp'a
 * gitmez (`no_template`); duyuru yalnizca yonetici "WhatsApp ile de gonder" sectiyse
 * (`data.whatsapp === 1`) ve basligi reklam icermiyorsa gider.
 */
export function selectWhatsAppTemplate(n: Notification, ctx: TemplateContext): WhatsAppMessage | { skip: TemplateSkipReason } {
  const d = n.data;
  const site = ctx.siteName;
  switch (n.template) {
    case 'dues_reminder_upcoming':
      return message('yonesist_aidat_hatirlatma', { siteName: site, unitLabel: ctx.unitLabel(String(d.unitId)), amount: formatKurus(num(d.amount)), dueDate: formatDay(d.dueDate) });
    case 'dues_reminder_overdue_1':
    case 'dues_reminder_overdue_7':
      return message('yonesist_gecikme_bildirimi', { siteName: site, unitLabel: ctx.unitLabel(String(d.unitId)), amount: formatKurus(num(d.amount)), dueDate: formatDay(d.dueDate) });
    case 'due_generated':
      return message('yonesist_aidat_yeni', { siteName: site, unitLabel: ctx.unitLabel(String(d.unitId)), amount: formatKurus(num(d.amount)), dueDate: formatDay(d.dueDate) });
    case 'dues_batch_summary': {
      const lines = linesLabel(ctx, d.items);
      if (!lines) return { skip: 'no_template' };
      return message('yonesist_aidat_yeni', { siteName: site, unitLabel: lines.label, amount: formatKurus(num(d.total) ?? lines.total), dueDate: formatDay(d.dueDate) });
    }
    case 'payment_received':
      return message('yonesist_odeme_alindi', {
        siteName: site,
        unitLabel: ctx.unitLabel(String(d.unitId)),
        amount: formatKurus(num(d.amount)),
        paidAt: formatDay(d.paidAt),
        receiptNumber: str(d.receiptNumber) ?? '-',
      });
    case 'announcement_published': {
      if (d.whatsapp !== 1) return { skip: 'not_requested' };
      const title = str(d.title) ?? '';
      if (!title.trim() || containsPromotionalContent(title)) return { skip: 'blocked_content' };
      return message(d.urgent === 1 ? 'yonesist_duyuru_acil' : 'yonesist_duyuru', { siteName: site, title });
    }
    default:
      return { skip: 'no_template' };
  }
}

/** WhatsApp sablonu olan bildirimlerin tercih kategorileri (sakin ekraninda gosterilenler). */
export const WHATSAPP_CATEGORIES = ['finance', 'announcements'] as const;
