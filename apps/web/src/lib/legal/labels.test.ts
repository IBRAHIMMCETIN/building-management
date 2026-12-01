import { LEGAL_DOCUMENTS } from '@bm/shared/legal/documents';
import { describe, expect, it } from 'vitest';
import { acknowledgementText } from './labels';

describe('Adim 8-1: hukuki metin etiketleri', () => {
  it('kimden ne istendigini sade dille soyler', () => {
    expect(acknowledgementText(LEGAL_DOCUMENTS.kvkk)).toBe('Sakinler, Görevliler ve denetçiler, Yöneticiler: ilk oturumda “Okudum”');
    expect(acknowledgementText(LEGAL_DOCUMENTS.dpa)).toBe('Yöneticiler: ilk oturumda “Kabul ediyorum”');
    expect(acknowledgementText(LEGAL_DOCUMENTS.privacy)).toBe('Onay istenmez (bağlantı olarak gösterilir)');
  });
});
