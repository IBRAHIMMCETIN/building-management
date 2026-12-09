import type { FinanceDashboard, TicketBoard } from '@/lib/api/adminEndpoints';

/*
 * Özet ekraninin saf hesaplari (web: lib/dashboard/chart.ts `formatPct`, `meterPct`,
 * lib/api/financePeriods.ts `formatPeriod`, hooks/useDashboardPending.ts). Ekran testten bagimsiz
 * dogrulanabilsin diye bilesenden ayridir.
 */

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

/** `2026-12` -> `Aralık 2026` (bicim disi deger oldugu gibi). */
export function formatPeriod(period: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  const name = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && name ? `${name} ${m[1]}` : period;
}

/** Turkce yuzde: `87.25` -> `%87,3` (bir ondalik, gereksiz sifir yok). */
export function formatPct(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return `%${String(rounded).replace('.', ',')}`;
}

/** Oran cubugu doluluk yuzdesi (0-100 arasina kirpilir; 100'u asan tahsilat cubugu tasirmaz). */
export const meterPct = (value: number): number => Math.min(100, Math.max(0, Math.round(value)));

export type PendingTone = 'danger' | 'warning' | 'info';
/** Bekleyen isin acildigi yer: mobil sekme veya web paneli sayfasi. */
export type PendingTarget =
  | { kind: 'tab'; href: '/admin/finance' | '/admin/operations'; params?: Record<string, string> }
  | { kind: 'web'; path: string };

const APPROVALS: PendingTarget = { kind: 'tab', href: '/admin/finance', params: { tab: 'approvals' } };
export type PendingItem = { key: string; label: string; count: number; tone: PendingTone; target: PendingTarget };

/**
 * Finans `pending` kodlari: banka satiri ve mahsup talebi mobil Finans > Onaylar'da onaylanir;
 * online odeme incelemesi, sayac donemi ve donem kapanisi web panelindedir. Bilinmeyen kod (API'ye
 * yeni is turu eklenirse) genel finans satiri olur, dusurulmez.
 */
const FINANCE_PENDING: Record<string, { tone: PendingTone; target: PendingTarget }> = {
  bank_unmatched: { tone: 'warning', target: APPROVALS },
  offset_requests_pending: { tone: 'warning', target: APPROVALS },
  payment_review: { tone: 'warning', target: { kind: 'web', path: '/admin/finance' } },
  meter_pending: { tone: 'info', target: { kind: 'web', path: '/admin/meters' } },
  periods_unclosed: { tone: 'info', target: { kind: 'web', path: '/admin/finance' } },
  periods_never_closed: { tone: 'info', target: { kind: 'web', path: '/admin/finance' } },
};

export type PendingSources = {
  dashboard?: Pick<FinanceDashboard, 'pending'>;
  board?: Pick<TicketBoard, 'overdueCount' | 'urgentOpenCount'>;
  /** Yalnizca yazma rolleri (denetci yapilandirma taleplerini goremez; API 403). */
  planRequestsPending?: number;
};

const TONE_ORDER: Record<PendingTone, number> = { danger: 0, warning: 1, info: 2 };

/** Bekleyen isler: once acil (SLA asimi, acil talep), sonra onay bekleyenler, sonra bilgi. */
export function buildPendingItems({ dashboard, board, planRequestsPending }: PendingSources): PendingItem[] {
  const items: PendingItem[] = [];
  if (board && board.overdueCount > 0) {
    items.push({ key: 'tickets_overdue', label: 'Süresi geçen talep', count: board.overdueCount, tone: 'danger', target: { kind: 'tab', href: '/admin/operations' } });
  }
  if (board && board.urgentOpenCount > 0) {
    items.push({ key: 'tickets_urgent', label: 'Açık acil talep', count: board.urgentOpenCount, tone: 'danger', target: { kind: 'tab', href: '/admin/operations' } });
  }
  for (const p of dashboard?.pending ?? []) {
    if (p.count <= 0) continue;
    const known = FINANCE_PENDING[p.code];
    items.push({ key: p.code, label: p.message, count: p.count, tone: known?.tone ?? 'info', target: known?.target ?? { kind: 'web', path: '/admin/finance' } });
  }
  if (planRequestsPending && planRequestsPending > 0) {
    items.push({ key: 'plan_requests_pending', label: 'Bekleyen yapılandırma talebi', count: planRequestsPending, tone: 'warning', target: { kind: 'web', path: '/admin/finance' } });
  }
  // Ayni tonda kaynak sirasi korunur (stabil siralama).
  return items.map((item, i) => ({ item, i })).sort((a, b) => TONE_ORDER[a.item.tone] - TONE_ORDER[b.item.tone] || a.i - b.i).map((x) => x.item);
}
