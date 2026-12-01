import { randomBytes } from 'node:crypto';
import type { ApartmentRole } from '../apartment-roles/types.js';
import { contentDisposition } from '../documents/keys.js';
import { type DocumentStore, URL_TTL_SECONDS } from '../documents/store.js';
import type { Payment } from '../finance/types.js';
import type { UnitMembership } from '../portal/types.js';
import type { Person } from '../residents/repository.js';
import type { AckRecord } from './acks.js';
import { PrivacyError } from './errors.js';
import { type ExportSection, renderPersonalExportPdf } from './pdf.js';
import type { PrivacyRequestView } from './requests.js';

/**
 * Adim 8-5 (K5) - "Verilerimi indir": oturum sahibinin AKTIF SITEDEKI kendi verisi; sade PDF ozet + JSON.
 *
 * Kimlik oturumdan gelir (dogrulanmis); baska kisinin verisi donmez (daire uyeligi donemindeki makbuzlar
 * yalnizca kisinin sorumlu oldugu taraftan: malik -> malik, kiraci / oturan malik -> oturan). Dosyalar
 * `tmp/{apt}/privacy-exports/{userId}/` altina yazilir (S3 yasam dongusu `tmp/`'yi 1 gunde siler) ve
 * 5 dakikalik imzali linkle verilir. Gunde en fazla 3 disa aktarma; denetim `privacy.export`.
 */

export const EXPORT_DAILY_LIMIT = 3;
export const EXPORT_PREFIX = 'privacy-exports';

export type ExportPorts = {
  getSiteName(apartmentId: string): Promise<string | undefined>;
  getPerson(apartmentId: string, userId: string): Promise<Person | undefined>;
  listMemberships(apartmentId: string): Promise<UnitMembership[]>;
  listRoles(apartmentId: string): Promise<ApartmentRole[]>;
  unitLabels(apartmentId: string): Promise<Map<string, string>>;
  listUnitPayments(apartmentId: string, unitId: string): Promise<Payment[]>;
  listTickets(apartmentId: string): Promise<{ ticketId: string; number: string; title: string; status: string; createdAt: string; createdBy: string }[]>;
  getWhatsApp(userId: string): Promise<{ enabled: boolean; consentVersion?: string; consentAt?: string } | undefined>;
  listAcks(userId: string): Promise<AckRecord[]>;
  listRequests(apartmentId: string, userId: string): Promise<PrivacyRequestView[]>;
  /** Gunluk hak: kullanildiysa false. Sayac kullanici + gun bazinda (TTL ile duser). */
  consumeQuota(userId: string, day: string, limit: number): Promise<boolean>;
  usedToday(userId: string, day: string): Promise<number>;
  store(): DocumentStore | undefined;
  audit(draft: { apartmentId: string; action: string; target: { type: string; id: string }; actorId: string; details?: Record<string, unknown> }): Promise<unknown>;
  now(): Date;
};

const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(d);
const trDate = (iso: string | undefined) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '-');
const tl = (kurus: number) => `${(kurus / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;
const RELATION_LABELS: Record<string, string> = { owner: 'Kat maliki', tenant: 'Kiracı' };
const ROLE_LABELS: Record<string, string> = {
  apartment_manager: 'Yönetici',
  management_company: 'Yönetim firması',
  building_staff: 'Bina görevlisi',
  security_guard: 'Güvenlik',
  observer: 'Denetçi',
};
const DOC_LABELS: Record<string, string> = { kvkk: 'KVKK Aydınlatma Metni', privacy: 'Gizlilik Politikası', terms: 'Kullanım Koşulları', dpa: 'Veri İşleme Sözleşmesi' };

export function createPrivacyExporter(ports: ExportPorts) {
  /** Disa aktarilacak veri (saf yapi; JSON olarak da verilir). */
  async function collect(apartmentId: string, userId: string) {
    const [siteName, person, memberships, roles, labels, tickets, whatsapp, acks, requests] = await Promise.all([
      ports.getSiteName(apartmentId),
      ports.getPerson(apartmentId, userId),
      ports.listMemberships(apartmentId),
      ports.listRoles(apartmentId),
      ports.unitLabels(apartmentId),
      ports.listTickets(apartmentId),
      ports.getWhatsApp(userId),
      ports.listAcks(userId),
      ports.listRequests(apartmentId, userId),
    ]);
    const mine = memberships.filter((m) => m.userId === userId);
    const payments: { paidAt: string; unit: string; amount: number; receiptNumber: string; method: string; liableParty: string }[] = [];
    for (const m of mine) {
      const parties = m.relation === 'owner' ? (m.residesInUnit ? ['owner', 'occupant'] : ['owner']) : ['occupant'];
      for (const p of await ports.listUnitPayments(apartmentId, m.unitId)) {
        if (!parties.includes(p.liableParty)) continue;
        if (p.paidAt < m.startDate || (m.endDate && p.paidAt > m.endDate)) continue;
        payments.push({ paidAt: p.paidAt, unit: labels.get(m.unitId) ?? m.unitId, amount: p.amount, receiptNumber: p.receiptNumber, method: p.method, liableParty: p.liableParty });
      }
    }
    payments.sort((a, b) => b.paidAt.localeCompare(a.paidAt));
    return {
      generatedAt: ports.now().toISOString(),
      site: { apartmentId, name: siteName ?? apartmentId },
      dataController: 'Site yönetimi (veri sorumlusu); YÖNESİST hizmet sağlayıcısı yönetim adına veri işleyendir.',
      person: person
        ? { userId, fullName: person.fullName, ...(person.email ? { email: person.email } : {}), ...(person.phone ? { phone: person.phone } : {}) }
        : { userId },
      units: mine.map((m) => ({ unit: labels.get(m.unitId) ?? m.unitId, relation: m.relation, residesInUnit: m.residesInUnit, startDate: m.startDate, endDate: m.endDate ?? null, status: m.status })),
      roles: roles
        .filter((r) => r.userId === userId && !r.setupGrant)
        .map((r) => ({ role: r.role, status: r.status, startDate: r.startDate, endDate: r.endDate ?? null })),
      payments,
      tickets: tickets.filter((t) => t.createdBy === userId).map((t) => ({ number: t.number, title: t.title, status: t.status, createdAt: t.createdAt })),
      whatsappNotifications: whatsapp ? { enabled: whatsapp.enabled, consentVersion: whatsapp.consentVersion ?? null, consentAt: whatsapp.consentAt ?? null } : { enabled: false },
      legalAcknowledgements: acks
        .filter((a) => a.apartmentId === apartmentId)
        .map((a) => ({ document: a.doc, version: a.version, kind: a.kind, at: a.at })),
      privacyRequests: requests.map((r) => ({ type: r.type, status: r.status, createdAt: r.createdAt, respondedAt: r.respondedAt ?? null })),
    };
  }

  function pdfSections(data: Awaited<ReturnType<typeof collect>>): ExportSection[] {
    const p = 'fullName' in data.person ? data.person : undefined;
    return [
      {
        heading: 'Kimlik ve iletişim',
        rows: [
          { label: 'Ad soyad', value: p?.fullName ?? '-' },
          { label: 'E-posta', value: p?.email ?? '-' },
          { label: 'Telefon', value: p?.phone ?? '-' },
        ],
      },
      {
        heading: 'Daireler',
        rows: data.units.map((u) => ({
          label: u.unit,
          value: `${RELATION_LABELS[u.relation] ?? u.relation}${u.residesInUnit && u.relation === 'owner' ? ' (oturuyor)' : ''}, ${trDate(u.startDate)} - ${u.endDate ? trDate(u.endDate) : 'devam ediyor'}`,
        })),
        empty: 'Daire kaydı yok.',
      },
      {
        heading: 'Görevler',
        rows: data.roles.map((r) => ({ label: ROLE_LABELS[r.role] ?? r.role, value: `${trDate(r.startDate)} - ${r.endDate ? trDate(r.endDate) : 'devam ediyor'}` })),
        empty: 'Görev kaydı yok.',
      },
      {
        heading: `Ödemeler (${data.payments.length})`,
        rows: data.payments.slice(0, 60).map((p) => ({ label: `${trDate(p.paidAt)} ${p.unit}`, value: `${tl(p.amount)} - makbuz ${p.receiptNumber}` })),
        empty: 'Ödeme kaydı yok.',
      },
      {
        heading: `Arıza ve talepler (${data.tickets.length})`,
        rows: data.tickets.slice(0, 40).map((t) => ({ label: `${t.number} ${trDate(t.createdAt)}`, value: t.title })),
        empty: 'Talep kaydı yok.',
      },
      {
        heading: 'İzinler',
        rows: [
          {
            label: 'WhatsApp bildirimleri',
            value: data.whatsappNotifications.enabled ? `Açık (izin ${trDate(data.whatsappNotifications.consentAt ?? undefined)})` : 'Kapalı',
          },
        ],
      },
      {
        heading: 'Okunan ve kabul edilen metinler',
        rows: data.legalAcknowledgements.map((a) => ({ label: DOC_LABELS[a.document] ?? a.document, value: `${a.kind === 'accept' ? 'Kabul edildi' : 'Okundu'}, sürüm ${a.version}, ${trDate(a.at)}` })),
        empty: 'Kayıt yok.',
      },
      {
        heading: 'Başvurularım',
        rows: data.privacyRequests.map((r) => ({ label: trDate(r.createdAt), value: `${r.type} - ${r.status}` })),
        empty: 'Başvuru yok.',
      },
    ];
  }

  async function exportsLeft(userId: string): Promise<number> {
    return Math.max(0, EXPORT_DAILY_LIMIT - (await ports.usedToday(userId, day(ports.now()))));
  }

  async function run(ctx: { apartmentId: string; userId: string }) {
    const store = ports.store();
    if (!store) throw new PrivacyError('storage_unavailable', 'Dosya deposu bu ortamda yapılandırılmamış', 503);
    if (!(await ports.consumeQuota(ctx.userId, day(ports.now()), EXPORT_DAILY_LIMIT))) {
      throw new PrivacyError('rate_limited', `Verilerinizi günde en fazla ${EXPORT_DAILY_LIMIT} kez indirebilirsiniz.`, 429);
    }
    const data = await collect(ctx.apartmentId, ctx.userId);
    const pdf = await renderPersonalExportPdf({
      siteName: data.site.name,
      generatedAt: data.generatedAt,
      intro:
        'Bu belge, site yönetiminin YÖNESİST üzerinde sizinle ilgili tuttuğu kayıtların özetidir (KVKK m.11). Makine okunur tam hali aynı anda verilen JSON dosyasındadır. Kayıtlarda hata görürseniz Hesabım > Kişisel verilerim bölümünden düzeltme başvurusu yapabilirsiniz.',
      sections: pdfSections(data),
    });
    const token = randomBytes(8).toString('hex');
    const base = `tmp/${ctx.apartmentId}/${EXPORT_PREFIX}/${ctx.userId}/${day(ports.now())}-${token}`;
    await store.put(`${base}.pdf`, pdf, 'application/pdf');
    await store.put(`${base}.json`, new TextEncoder().encode(JSON.stringify(data, null, 2)), 'application/json');
    const expiresAt = new Date(ports.now().getTime() + URL_TTL_SECONDS * 1000).toISOString();
    const sign = async (key: string, fileName: string, contentType: string) => ({
      url: await store.presignGet(key, { contentDisposition: contentDisposition(fileName, 'attachment'), contentType, expiresIn: URL_TTL_SECONDS }),
      fileName,
      contentType,
      expiresAt,
    });
    const stamp = day(ports.now());
    const result = {
      pdf: await sign(`${base}.pdf`, `kisisel-verilerim-${stamp}.pdf`, 'application/pdf'),
      json: await sign(`${base}.json`, `kisisel-verilerim-${stamp}.json`, 'application/json'),
    };
    await ports.audit({
      apartmentId: ctx.apartmentId,
      action: 'privacy.export',
      target: { type: 'user', id: ctx.userId },
      actorId: ctx.userId,
      details: { payments: data.payments.length, tickets: data.tickets.length },
    });
    return result;
  }

  return { collect, run, exportsLeft };
}

export type PrivacyExporter = ReturnType<typeof createPrivacyExporter>;
