import type { LegalAudience, LegalDocument } from '@bm/shared/legal/documents';

/** Adim 8-1: hukuki metin ekranlarinda kitle ve onay etiketleri. */
export const LEGAL_AUDIENCE_LABELS: Record<LegalAudience, string> = {
  public: 'Tanıtım sitesi',
  resident: 'Sakinler',
  staff: 'Görevliler ve denetçiler',
  manager: 'Yöneticiler',
};

export const LEGAL_STATUS_LABELS: Record<LegalDocument['status'], string> = {
  draft: 'Taslak',
  final: 'Kesin',
};

/**
 * Ilk oturumda kimden ne istendigi, sade dille. Ornek: "Sakinler, Görevliler ve denetçiler: Okudum;
 * Yöneticiler: Okudum". Kimseden istenmiyorsa yalnizca baglanti olarak gosterilir.
 */
export function acknowledgementText(doc: Pick<LegalDocument, 'requiredFor' | 'acknowledgement'>): string {
  const who = doc.requiredFor.filter((a) => a !== 'public');
  if (who.length === 0) return 'Onay istenmez (bağlantı olarak gösterilir)';
  const verb = doc.acknowledgement === 'accept' ? '“Kabul ediyorum”' : '“Okudum”';
  return `${who.map((a) => LEGAL_AUDIENCE_LABELS[a]).join(', ')}: ilk oturumda ${verb}`;
}
