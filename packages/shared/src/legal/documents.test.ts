import { describe, expect, it } from 'vitest';
import {
  KVKK_ACCEPTED_VERSIONS,
  KVKK_BOARD_NOTICE,
  KVKK_IN_APP_SUMMARY,
  acceptedLegalVersions,
  KVKK_NOTICE,
  LEGAL_ALL_KEYS,
  LEGAL_DOCUMENTS,
  LEGAL_DOCUMENT_HISTORY,
  LEGAL_DOCUMENT_ORDER,
  draftLegalDocuments,
  legalAudienceForRole,
  legalDocumentsFor,
} from './documents';
import { RETENTION_DAYS, RETENTION_RULES, retentionNoticeItems } from './retention';

describe('Adim 8-1: hukuki metin altyapisi', () => {
  it('her metnin guncel surumu gecmisin basinda; surumler tekil; eski surumler silinmez', () => {
    for (const key of LEGAL_ALL_KEYS) {
      const doc = LEGAL_DOCUMENTS[key];
      const history = LEGAL_DOCUMENT_HISTORY[key];
      expect(doc.key).toBe(key);
      expect(history[0]).toEqual({ version: doc.version, updatedAt: doc.updatedAt, status: doc.status, changeNote: doc.changeNote, material: doc.reacknowledge });
      expect(new Set(history.map((h) => h.version)).size).toBe(history.length);
      expect(doc.changeNote.length).toBeGreaterThan(0);
    }
    // Ilk yayimlanan KVKK taslagi gecmiste ve demo formunda hala kabul ediliyor.
    expect(LEGAL_DOCUMENT_HISTORY.kvkk.map((h) => h.version)).toContain('2026-11-28-taslak-2');
    expect(KVKK_ACCEPTED_VERSIONS[0]).toBe(KVKK_NOTICE.version);
  });

  it('taslak isareti: kesin metin olana kadar tum metinler taslak listesinde', () => {
    expect(draftLegalDocuments().map((d) => d.key)).toEqual([...LEGAL_ALL_KEYS]);
    expect(draftLegalDocuments([{ ...KVKK_NOTICE, status: 'final' }])).toEqual([]);
  });

  it('kitle ve onay: sakin aydinlatmayi okur; yonetici ayrica kosullari ve veri isleme sozlesmesini kabul eder', () => {
    const required = (a: 'resident' | 'staff' | 'manager') => LEGAL_ALL_KEYS.filter((k) => LEGAL_DOCUMENTS[k].requiredFor.includes(a));
    expect(required('resident')).toEqual(['kvkk']);
    expect(required('staff')).toEqual(['kvkk']);
    expect(required('manager')).toEqual(['kvkk', 'terms', 'dpa']);
    expect(LEGAL_DOCUMENTS.kvkk.acknowledgement).toBe('read');
    expect(LEGAL_DOCUMENTS.dpa.acknowledgement).toBe('accept');
    expect(legalDocumentsFor('resident').map((d) => d.key)).toEqual(['kvkk', 'privacy', 'terms']);
    expect(legalDocumentsFor('manager').map((d) => d.key)).toEqual(['kvkk', 'privacy', 'terms', 'dpa']);
    // Veri isleme sozlesmesi tanitim sitesinde yayimlanmaz (yalnizca uygulama ici).
    expect(LEGAL_DOCUMENT_ORDER).not.toContain('dpa');
  });

  it('rol -> kitle', () => {
    expect(legalAudienceForRole('resident')).toBe('resident');
    expect(legalAudienceForRole('security_guard')).toBe('staff');
    expect(legalAudienceForRole('observer')).toBe('staff');
    expect(legalAudienceForRole('management_company')).toBe('manager');
    expect(legalAudienceForRole('platform_admin')).toBeUndefined();
  });
});

describe('Adim 8-1: saklama sureleri tek kaynaktan', () => {
  it('aydinlatma metnindeki saklama maddeleri tablodan uretilir (K3 / K4)', () => {
    const section = KVKK_NOTICE.sections.find((s) => s.heading === 'Saklama süreleri');
    expect(section?.items).toEqual(retentionNoticeItems());
    expect(section?.items).toHaveLength(RETENTION_RULES.length + 1);
    expect(section?.items?.join(' ')).toContain('ayrılıştan 90 gün sonra');
    expect(section?.items?.join(' ')).toContain('son mali hareketten 10 yıl sonra');
  });

  it('karar degerleri: 90 gun, 10 yil, 1 yil, 2 yil', () => {
    expect(RETENTION_DAYS).toMatchObject({ departedContact: 90, departedName: 3650, notifications: 365, gate: 365, ticketPhotos: 730 });
    expect(new Set(RETENTION_RULES.map((r) => r.key)).size).toBe(RETENTION_RULES.length);
  });
});

describe('Adim 8-2: gecerli onay surumleri ve kisa metinler', () => {
  it('esasli degisiklikte eski onay gecersiz; yazim duzeltmesinde gecerli', () => {
    // KVKK guncel surumu esasli: yalnizca guncel surum gecerli.
    expect(acceptedLegalVersions('kvkk')).toEqual([KVKK_NOTICE.version]);
    expect(acceptedLegalVersions('dpa')).toEqual([LEGAL_DOCUMENTS.dpa.version]);
  });

  it('ilk oturum ozeti ve pano duyurusu: site adi yer tutucusu; pano metninde gomulu fontta olmayan karakter yok', () => {
    expect(KVKK_IN_APP_SUMMARY[0]).toContain('{site}');
    expect(KVKK_BOARD_NOTICE.intro).toContain('{site}');
    const board = [KVKK_BOARD_NOTICE.title, KVKK_BOARD_NOTICE.intro, KVKK_BOARD_NOTICE.footer, ...KVKK_BOARD_NOTICE.sections.flatMap((s) => [s.heading, s.text])].join(' ');
    // Noto Sans alt kumesi: Latin-1 + Turkce harfler (kivrik tirnak, ok, madde isareti yok).
    expect(board).toMatch(/^[\u0020-\u007E\u00A0-\u00FFĞğİıŞş]+$/);
    expect(board).not.toMatch(/borçlu listesi/i);
  });
});
