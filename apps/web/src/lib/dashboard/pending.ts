/**
 * Genel Bakis "Bekleyen isler" (saf; DOM yok). Her kaynak ayri sorgudan gelir; okunamayan kaynak
 * listeyi bozmaz, yalnizca kendi kalemlerini getirmez. Kalemler yalnizca sayi ve tarih tasir: sakin,
 * borclu veya tedarikci adi yoktur (ekran ortak bir ekranda acik kalabilir).
 *
 * Aciliyet: `danger` (bugun ele alinmali: acil talep, SLA asimi, suresi dolmus belge, gecikmis genel
 * kurul cagrisi), `warning` (onay / eslestirme bekleyen), `info` (takip: kapanis, sayac donemi,
 * yaklasan son tarih). Liste aciliyete, sonra kaynak sirasina gore dizilir.
 */
import { formatDate } from '@/lib/dates';
import type { FeatureKey } from '@/lib/features/catalog';
import type { OpsPendingItem } from '@/lib/tickets/pending';

export type PendingTone = 'danger' | 'warning' | 'info';
export type PendingArea = 'tickets' | 'maintenance' | 'finance' | 'bank' | 'reservations' | 'tenders' | 'equipment' | 'assemblies';

export type PendingItem = {
  key: string;
  area: PendingArea;
  tone: PendingTone;
  message: string;
  to: string;
  count?: number;
  /** Ikincil satir (son tarih vb.). */
  detail?: string;
};

/** API `dashboard.pending` kodlari -> acildigi ekran ve aciliyet. */
const FINANCE: Record<string, { to: string; tone: PendingTone; area: PendingArea }> = {
  bank_unmatched: { to: '/admin/finance?tab=bank', tone: 'warning', area: 'bank' },
  payment_review: { to: '/admin/finance?tab=online', tone: 'warning', area: 'finance' },
  offset_requests_pending: { to: '/admin/finance?tab=dues', tone: 'warning', area: 'finance' },
  meter_pending: { to: '/admin/meters', tone: 'info', area: 'finance' },
  periods_unclosed: { to: '/admin/finance?tab=closing', tone: 'info', area: 'finance' },
  periods_never_closed: { to: '/admin/finance?tab=closing', tone: 'info', area: 'finance' },
};

/**
 * Adim 4b: kapali opsiyonel modul / finans sekmesine goturen finans kalemleri listelenmez
 * (kullanilmayan modulun isi Genel Bakis'ta kafa karistirmasin).
 */
export const FINANCE_PENDING_FEATURES: Partial<Record<string, FeatureKey>> = {
  bank_unmatched: 'finance.bankReconciliation',
  payment_review: 'payments.online',
  offset_requests_pending: 'finance.advanceOffset',
  meter_pending: 'modules.meters',
  periods_unclosed: 'finance.periodClosing',
  periods_never_closed: 'finance.periodClosing',
};

/** KMK m.29: cagri toplantidan en az 15 gun once tebligde; guvenli son gun toplanti - 16 gun (API `serviceReport.deadline`). */
export const CALL_LEAD_DAYS = 16;
/** Cagri son gunune bu kadar gun kala listede gorunur. */
export const CALL_WARN_DAYS = 14;
/** Yazili riza son kayit gunune bu kadar gun kala listede gorunur. */
export const CONSENT_WARN_DAYS = 14;

export type PendingSources = {
  /** Istanbul takvim gunu (YYYY-AA-GG). */
  today: string;
  finance?: readonly { code: string; count: number; message: string }[];
  ops?: readonly OpsPendingItem[];
  reservations?: { total: number; reversals: readonly unknown[] };
  planRequests?: { pendingCount: number };
  tenders?: readonly { status: string; deadlinePassed: boolean; decision?: unknown }[];
  equipment?: readonly { expired: boolean }[];
  assemblies?: readonly { status: string; scheduledAt: string; calls?: readonly unknown[] }[];
  consents?: readonly { status: string; expiresOn?: string }[];
  /** Adim 4b: site ozelligi (verilmezse her sey acik). */
  isEnabled?: (key: FeatureKey) => boolean;
};

const DAY = 86_400_000;
const dayOf = (iso: string) => iso.slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${dayOf(to)}T00:00:00Z`) - Date.parse(`${dayOf(from)}T00:00:00Z`)) / DAY);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** Toplanti zamani (ISO, saat dilimli) -> Istanbul takvim gunu. */
const istanbulDay = (iso: string) => new Date(Date.parse(iso) + 3 * 3_600_000).toISOString().slice(0, 10);

const TONE_ORDER: Record<PendingTone, number> = { danger: 0, warning: 1, info: 2 };

export function buildPending(s: PendingSources): PendingItem[] {
  const out: PendingItem[] = [];

  // Ariza & bakim (O1-5): acil ve SLA asimi bugun ele alinmali.
  for (const o of s.ops ?? []) {
    out.push({ key: o.code, area: o.code === 'maintenance_overdue' ? 'maintenance' : 'tickets', tone: o.code === 'maintenance_overdue' ? 'warning' : 'danger', message: o.message, to: o.to, count: o.count });
  }

  for (const p of s.finance ?? []) {
    const feature = FINANCE_PENDING_FEATURES[p.code];
    if (feature && s.isEnabled && !s.isEnabled(feature)) continue;
    const meta = FINANCE[p.code] ?? { to: '/admin/finance', tone: 'info' as const, area: 'finance' as const };
    out.push({ key: p.code, area: meta.area, tone: meta.tone, message: p.message, to: meta.to, ...(p.code !== 'periods_never_closed' ? { count: p.count } : {}) });
  }

  if (s.planRequests && s.planRequests.pendingCount > 0) {
    out.push({ key: 'plan_requests', area: 'finance', tone: 'warning', message: 'Onay bekleyen taksit talebi', to: '/admin/finance?tab=plans', count: s.planRequests.pendingCount });
  }

  if (s.reservations) {
    if (s.reservations.total > 0) out.push({ key: 'reservations_pending', area: 'reservations', tone: 'warning', message: 'Onay bekleyen rezervasyon', to: '/admin/reservations', count: s.reservations.total });
    if (s.reservations.reversals.length > 0) {
      out.push({ key: 'reservations_reversal', area: 'reservations', tone: 'warning', message: 'Ücreti geri alınacak iptal rezervasyon', to: '/admin/reservations', count: s.reservations.reversals.length });
    }
  }

  if (s.tenders) {
    // Teklif suresi dolmus, karar verilmemis ve iptal edilmemis ihale.
    const waiting = s.tenders.filter((t) => (t.status === 'collecting' || t.status === 'published') && t.deadlinePassed && !t.decision).length;
    if (waiting > 0) out.push({ key: 'tenders_decision', area: 'tenders', tone: 'warning', message: 'Teklif süresi dolan, karar bekleyen ihale', to: '/admin/tenders', count: waiting });
  }

  if (s.equipment) {
    const expired = s.equipment.filter((e) => e.expired).length;
    const soon = s.equipment.length - expired;
    if (expired > 0) out.push({ key: 'equipment_expired', area: 'equipment', tone: 'danger', message: 'Süresi dolmuş garanti, sözleşme veya kontrol', to: '/admin/equipment', count: expired });
    if (soon > 0) out.push({ key: 'equipment_expiring', area: 'equipment', tone: 'info', message: '30 gün içinde dolacak ekipman tarihi', to: '/admin/equipment', count: soon });
  }

  // Genel kurul: cagrisi gonderilmemis yaklasan toplanti (yasal cagri son gunu yaklasiyor / gecti).
  for (const a of s.assemblies ?? []) {
    if (a.status !== 'planned' || (a.calls?.length ?? 0) > 0) continue;
    const meeting = istanbulDay(a.scheduledAt);
    if (meeting < s.today) continue;
    const deadline = addDays(meeting, -CALL_LEAD_DAYS);
    const left = daysBetween(s.today, deadline);
    if (left > CALL_WARN_DAYS) continue;
    out.push({
      key: `assembly_call_${a.scheduledAt}`,
      area: 'assemblies',
      tone: left <= 3 ? 'danger' : 'warning',
      message: 'Çağrısı gönderilmemiş genel kurul',
      to: '/admin/assemblies',
      detail: left < 0 ? `Toplantı ${formatDate(meeting)}; çağrı için güvenli son gün geçti` : left === 0 ? `Toplantı ${formatDate(meeting)}; çağrı için son gün bugün` : `Toplantı ${formatDate(meeting)}; çağrı için ${left} gün kaldı`,
    });
  }

  if (s.consents) {
    const closing = s.consents.filter((c) => c.status === 'open' && c.expiresOn && c.expiresOn >= s.today && daysBetween(s.today, c.expiresOn) <= CONSENT_WARN_DAYS).length;
    if (closing > 0) out.push({ key: 'consents_expiring', area: 'assemblies', tone: 'warning', message: 'Süresi dolmak üzere olan yazılı rıza', to: '/admin/assemblies', count: closing, detail: `${CONSENT_WARN_DAYS} gün içinde son kayıt günü` });
  }

  return out.map((item, i) => ({ item, i })).sort((a, b) => TONE_ORDER[a.item.tone] - TONE_ORDER[b.item.tone] || a.i - b.i).map((x) => x.item);
}
