import type { AuditFields, IsoDate, IsoDateTime, TableKeys } from '../core/types.js';

export type ImportStatus = 'in_progress' | 'completed' | 'rolled_back';
export type ImportKind = 'unit' | 'person' | 'balance' | 'funds';
export type ImportOutcome = 'created' | 'exists' | 'error';
/** phone: Adim 5b - hesap telefonla giris icin acildi (davet e-postasi yok / gerekmez). */
export type InvitationState = 'pending' | 'sent' | 'existing_user' | 'not_pending' | 'phone';

export type ImportCounts = Record<ImportKind, Record<ImportOutcome, number>>;

/**
 * Toplu aktarim islemi (geri alma birimi).
 *   PK = `APT#<apt>`, SK = `IMPORT#<importId>`
 */
export type ImportJob = TableKeys &
  AuditFields & {
    entityType: 'IMPORT';
    importId: string;
    apartmentId: string;
    fileName: string;
    /** Devir tarihi: acilis bakiyelerinin muhasebe tarihi. */
    asOfDate: IsoDate;
    status: ImportStatus;
    totals: { units: number; people: number; balances: number };
    /**
     * Adim 8-2: kisi aktariminda yoneticinin KVKK beyani (sakinler aydinlatma metni / pano duyurusu ile
     * bilgilendirildi). Kisi sayfasi doluysa zorunludur; denetim kaydinda da tutulur.
     */
    privacyNotice?: { version: string; text: string; by: string; at: IsoDateTime };
    counts?: ImportCounts;
    completedAt?: IsoDateTime;
    rolledBackAt?: IsoDateTime;
    rollbackReport?: { reversed: number; membershipsEnded: number; unitsDeactivated: number; unitsKept: number };
  };

/**
 * Aktarimdaki tek satirin sonucu. Ayni zamanda satir idempotency kaydidir: ayni satir
 * tekrar gonderilirse yeniden islenmez, kayitli sonuc doner.
 *   PK = `APT#<apt>`, SK = `IMPORTITEM#<importId>#<hash(satir anahtari)>`
 */
export type ImportItem = TableKeys & {
  entityType: 'IMPORT_ITEM';
  importId: string;
  apartmentId: string;
  itemKey: string;
  kind: ImportKind;
  row?: number;
  label: string;
  outcome: ImportOutcome;
  message?: string;
  unitId?: string;
  userId?: string;
  email?: string;
  /** Adim 5b: kisinin giris telefonu (E.164). */
  phone?: string;
  transactionId?: string;
  invitation?: InvitationState;
  rolledBack?: boolean;
  createdAt: IsoDateTime;
  version: number;
};
