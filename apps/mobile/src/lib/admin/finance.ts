import { parseTRYToKurus } from '@bm/shared/money';
import type { BankLine, BankSuggestion } from '@/lib/api/adminEndpoints';

/*
 * Finans sekmesinin saf yardimcilari (web: lib/bank/allocation.ts `confidenceBadge`,
 * restructure/OffsetRequest onay formu). Ekran testinden bagimsiz dogrulanir.
 */

export type FinanceTab = 'expenses' | 'approvals';
export const parseFinanceTab = (value: unknown): FinanceTab => (value === 'approvals' ? 'approvals' : 'expenses');

/** Oneri guveni (0-1): "%92". */
export const confidencePct = (confidence: number): string => `%${Math.round(Math.min(1, Math.max(0, confidence)) * 100)}`;

/** Guven bandi (web confidenceBadge): referans kodu kesin, 0,85+ yuksek, altinda kontrol edilmeli. */
export function confidenceLabel(confidence: number): { label: string; tone: 'success' | 'accent' | 'warning' } {
  if (confidence >= 1) return { label: 'Referans kodu', tone: 'success' };
  if (confidence >= 0.85) return { label: `Yüksek eşleşme ${confidencePct(confidence)}`, tone: 'accent' };
  return { label: `Kontrol edin ${confidencePct(confidence)}`, tone: 'warning' };
}

/** Onerinin dagilimi tek satir: "A Blok · Daire 7 (Kiracı)" (birden fazla daire: "+1 daire"). */
export function allocationText(s: Pick<BankSuggestion, 'allocations'>): string {
  const [first, ...rest] = s.allocations;
  if (!first) return 'Dağılım yok';
  return `${first.unitLabel} (${first.partyLabel})${rest.length ? ` +${rest.length} daire` : ''}`;
}

/** Kuyruk satirinin alt metni: en iyi oneri veya "Öneri yok". */
export function bankLineSummary(line: Pick<BankLine, 'suggestion'>): string {
  return line.suggestion ? `Öneri: ${allocationText(line.suggestion)} · ${confidencePct(line.suggestion.confidence)}` : 'Öneri yok';
}

/** Oneri dagiliminin toplami satir tutarina esit mi (API de reddeder; dugme hic sunulmaz). */
export const suggestionCovers = (s: Pick<BankSuggestion, 'allocations'>, amount: number): boolean => s.allocations.reduce((sum, a) => sum + a.amount, 0) === amount;

export type OffsetDecisionValues = { amount: string; reason: string; consent: boolean; consentNote: string };

/**
 * Mahsup talebi onay / ret kurallari (API offsets.ts): onayda tutar bos = talep tutari, talepten fazla
 * olamaz; gerekce verilirse en az 5 karakter; farkli kisiler arasi mahsupta muvafakat aciklamasi en
 * az 5 karakter. Retde gerekce zorunlu (5+).
 */
export function offsetDecisionErrors(v: OffsetDecisionValues, requested: number, kind: 'approve' | 'reject'): Partial<Record<keyof OffsetDecisionValues, string>> {
  const e: Partial<Record<keyof OffsetDecisionValues, string>> = {};
  const reason = v.reason.trim();
  if (kind === 'reject') {
    if (reason.length < 5) e.reason = 'Ret gerekçesi en az 5 karakter olmalı.';
    return e;
  }
  if (v.amount.trim()) {
    const amount = parseTRYToKurus(v.amount);
    if (amount === null) e.amount = 'Geçerli bir tutar girin.';
    else if (amount > requested) e.amount = 'Onaylanan tutar talep tutarını aşamaz.';
  }
  if (reason && reason.length < 5) e.reason = 'Gerekçe en az 5 karakter olmalı.';
  if (v.consent && v.consentNote.trim().length < 5) e.consentNote = 'Muvafakat açıklaması en az 5 karakter olmalı.';
  return e;
}

export function toApproveInput(v: OffsetDecisionValues, requested: number) {
  const amount = v.amount.trim() ? parseTRYToKurus(v.amount) : null;
  const reason = v.reason.trim();
  return {
    ...(amount !== null && amount !== requested ? { amount } : {}),
    ...(reason ? { reason } : {}),
    ...(v.consent ? { consent: { thirdParty: true as const, note: v.consentNote.trim() } } : {}),
  };
}
