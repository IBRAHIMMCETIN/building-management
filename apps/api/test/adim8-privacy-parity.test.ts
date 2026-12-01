/**
 * Adim 8 - KVKK: API katalogu (src/modules/privacy/catalog.ts) ile ortak paketin (packages/shared)
 * esitligi. API ortak paketi import etmez; metin / surum / saklama suresi / basvuru sabitleri bir
 * tarafta degisip digerinde unutulursa bu test kirilir (docs/runbooks/hukuki-metin-guncelleme.md).
 */
import { describe, expect, it } from 'vitest';
import {
  KVKK_BOARD_NOTICE,
  LEGAL_ALL_KEYS,
  LEGAL_DOCUMENTS,
  acceptedLegalVersions,
  legalAudienceForRole,
} from '../../../packages/shared/src/legal/documents.js';
import { RETENTION_DAYS as SHARED_RETENTION } from '../../../packages/shared/src/legal/retention.js';
import {
  ANONYMIZE_CONFIRM_TEXT as SHARED_CONFIRM,
  PRIVACY_REQUEST_DUE_DAYS as SHARED_DUE,
  PRIVACY_REQUEST_LIMITS as SHARED_LIMITS,
  PRIVACY_REQUEST_STATUSES as SHARED_STATUSES,
  PRIVACY_REQUEST_TYPES as SHARED_TYPES,
  PRIVACY_REQUEST_WARN_DAYS as SHARED_WARN,
  requestDeadline,
} from '../../../packages/shared/src/api/privacy.js';
import {
  ANONYMIZE_CONFIRM_TEXT,
  BOARD_NOTICE,
  LEGAL_CATALOG,
  LEGAL_DOC_KEYS,
  PRIVACY_REQUEST_DUE_DAYS,
  PRIVACY_REQUEST_LIMITS,
  PRIVACY_REQUEST_STATUSES,
  PRIVACY_REQUEST_TYPES,
  PRIVACY_REQUEST_WARN_DAYS,
  RETENTION_DAYS,
  audienceForRole,
} from '../src/modules/privacy/catalog.js';
import { deadlineLevel } from '../src/modules/privacy/requests.js';

describe('adim 8 - API katalogu ortak paketle ayni', () => {
  it('metin anahtarlari ayni', () => {
    expect([...LEGAL_DOC_KEYS]).toEqual([...LEGAL_ALL_KEYS]);
  });

  it.each(LEGAL_ALL_KEYS)('%s: guncel surum, gecerli surumler, kitle ve onay turu ayni', (key) => {
    const doc = LEGAL_DOCUMENTS[key];
    const entry = LEGAL_CATALOG[key];
    expect(entry.version).toBe(doc.version);
    expect([...entry.acceptedVersions]).toEqual(acceptedLegalVersions(key));
    expect([...entry.requiredFor].sort()).toEqual([...doc.requiredFor].sort());
    expect(entry.acknowledgement).toBe(doc.acknowledgement);
  });

  it('rol -> kitle eslemesi ayni', () => {
    for (const role of ['resident', 'building_staff', 'security_guard', 'observer', 'apartment_manager', 'management_company', 'platform_admin', undefined]) {
      expect(audienceForRole(role)).toBe(legalAudienceForRole(role));
    }
  });

  it('pano duyurusu ayni', () => {
    expect(BOARD_NOTICE).toEqual(KVKK_BOARD_NOTICE);
  });

  it('saklama sureleri ayni', () => {
    expect(RETENTION_DAYS).toEqual(SHARED_RETENTION);
  });

  it('basvuru sabitleri ve sure hesabi ayni', () => {
    expect([...PRIVACY_REQUEST_TYPES]).toEqual([...SHARED_TYPES]);
    expect([...PRIVACY_REQUEST_STATUSES]).toEqual([...SHARED_STATUSES]);
    expect(PRIVACY_REQUEST_LIMITS).toEqual(SHARED_LIMITS);
    expect(PRIVACY_REQUEST_DUE_DAYS).toBe(SHARED_DUE);
    expect(PRIVACY_REQUEST_WARN_DAYS).toBe(SHARED_WARN);
    expect(ANONYMIZE_CONFIRM_TEXT).toBe(SHARED_CONFIRM);
    const now = new Date('2026-12-31T12:00:00.000Z');
    for (const createdAt of ['2026-12-30T12:00:00.000Z', '2026-12-10T12:00:00.000Z', '2026-12-01T12:00:00.000Z', '2026-11-01T12:00:00.000Z']) {
      expect(deadlineLevel(createdAt, now)).toEqual(requestDeadline(createdAt, now));
    }
  });
});
