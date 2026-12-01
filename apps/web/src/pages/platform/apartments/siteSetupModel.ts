import { canonicalLocation, findDistrict, findProvince } from '@bm/shared/geo/turkey';
import type { PlatformSite, SiteSetupInput } from '@/lib/api/platform';

/**
 * Adim 6-1: "Yeni site kur" sihirbazinin saf modeli (ekrandan bagimsiz, test edilebilir).
 * Sunucu ayni kurallari tekrar dogrular (apps/api/src/modules/site-setup/service.ts).
 */

export const SETUP_STEPS = ['site', 'blocks', 'manager', 'review'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

export const SETUP_STEP_LABELS: Record<SetupStep, string> = {
  site: 'Site bilgileri',
  blocks: 'Bloklar',
  manager: 'İlk yönetici',
  review: 'Özet',
};

export const MAX_BLOCKS = 100;

export type SetupDraft = {
  name: string;
  type: PlatformSite['type'];
  city: string;
  district: string;
  line1: string;
  postalCode: string;
  fiscalYearStartMonth: number;
  blocksText: string;
  inviteManager: boolean;
  managerName: string;
  managerEmail: string;
};

export const emptySetupDraft = (): SetupDraft => ({
  name: '',
  type: 'site',
  city: 'Diyarbakır',
  district: '',
  line1: '',
  postalCode: '',
  fiscalYearStartMonth: 1,
  blocksText: 'A Blok\nB Blok\nC Blok\nD Blok',
  inviteManager: true,
  managerName: '',
  managerEmail: '',
});

const LETTERS = 'ABCÇDEFGĞHIİJKLMNOÖPRSŞTUÜVYZ';

/** "A Blok", "B Blok"... (Turkce alfabe; en fazla 29). */
export function letterBlocks(count: number): string[] {
  const n = Math.max(1, Math.min(LETTERS.length, Math.trunc(count)));
  return Array.from(LETTERS.slice(0, n), (l) => `${l} Blok`);
}

/** Satir veya virgulle ayrilmis blok adlari (bos satirlar atlanir, bosluklar sadelesir). */
export function parseBlockNames(text: string): string[] {
  return text
    .split(/[\n,;]+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

const same = (a: string, b: string) => a.toLocaleLowerCase('tr') === b.toLocaleLowerCase('tr');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type SetupErrors = Partial<Record<'name' | 'city' | 'district' | 'line1' | 'postalCode' | 'blocks' | 'managerName' | 'managerEmail', string>>;

export function validateStep(step: SetupStep, d: SetupDraft): SetupErrors {
  const e: SetupErrors = {};
  if (step === 'site' || step === 'review') {
    if (!d.name.trim()) e.name = 'Site adı zorunlu.';
    else if (d.name.trim().length > 120) e.name = 'Site adı en fazla 120 karakter.';
    if (!findProvince(d.city)) e.city = 'İl seçin.';
    else if (!findDistrict(d.city, d.district)) e.district = 'İlçe seçin.';
    if (!d.line1.trim()) e.line1 = 'Adres zorunlu.';
    if (d.postalCode.trim() && !/^\d{5}$/.test(d.postalCode.trim())) e.postalCode = 'Posta kodu 5 haneli olmalı.';
  }
  if (step === 'blocks' || step === 'review') {
    const names = parseBlockNames(d.blocksText);
    if (names.length === 0) e.blocks = 'En az bir blok girin (tek bloklu yapıda "A Blok" gibi).';
    else if (names.length > MAX_BLOCKS) e.blocks = `En fazla ${MAX_BLOCKS} blok girilebilir.`;
    else if (names.some((n) => n.length > 60)) e.blocks = 'Blok adı en fazla 60 karakter.';
    else {
      const dup = names.find((n, i) => names.findIndex((m) => same(m, n)) !== i);
      if (dup) e.blocks = `Blok adı tekrar ediyor: ${dup}`;
    }
  }
  if ((step === 'manager' || step === 'review') && d.inviteManager) {
    if (d.managerName.trim().length < 2) e.managerName = 'Yöneticinin adı soyadı zorunlu.';
    if (!EMAIL.test(d.managerEmail.trim())) e.managerEmail = 'Geçerli bir e-posta girin.';
  }
  return e;
}

/** Il / ilce resmi yazimla gider ("kayapınar" -> "Kayapınar"); listede yoksa girilen metin (dogrulama zaten engeller). */
function locationOf(d: SetupDraft): { district: string; city: string } {
  const c = canonicalLocation(d.city, d.district);
  return c ? { district: c.district, city: c.city } : { district: d.district.trim(), city: d.city.trim() };
}

export function toSetupInput(d: SetupDraft, requestId: string): SiteSetupInput {
  return {
    requestId,
    name: d.name.trim(),
    type: d.type,
    address: { line1: d.line1.trim(), ...locationOf(d), ...(d.postalCode.trim() ? { postalCode: d.postalCode.trim() } : {}) },
    fiscalYearStartMonth: d.fiscalYearStartMonth,
    blocks: parseBlockNames(d.blocksText),
    ...(d.inviteManager ? { manager: { fullName: d.managerName.trim().replace(/\s+/g, ' '), email: d.managerEmail.trim().toLowerCase() } } : {}),
  };
}
