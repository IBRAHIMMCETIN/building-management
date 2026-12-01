import {
  ConditionalCheckFailedException,
  TransactionCanceledException,
} from '@aws-sdk/client-dynamodb';
import {
  BatchGetCommand,
  type BatchGetCommandOutput,
  PutCommand,
  QueryCommand,
  type QueryCommandOutput,
  TransactWriteCommand,
  type TransactWriteCommandInput,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  getDynamo,
  getTenantItem,
  queryTenantAll,
  KEY_SEPARATOR,
  skKey,
  tenantPk,
  toDataAccessError,
} from '../../config/dynamodb.js';
import { toOutboxItems } from '../../events/outbox.js';
import { mapLimit } from '../core/concurrency.js';
import { PeriodClosedError, earliestDate, periodKeys } from './periodLock.js';
import { type AuditDraft, contentionBackoffMs, sendWithAudit } from '../audit/log.js';
import type { DomainEvent } from '../../events/publisher.js';
import type { IsoDate, TableKeys } from '../core/types.js';
import type { AccountSummaryItem } from './accountSummary.js';
import { type MonthDelta, type MonthSummaryItem, type MonthSummaryState, monthDeltas } from './monthSummary.js';
import { type UnitPaymentIndexState, createDynamoUnitPaymentStore, withPaymentIndex } from './unitPayments.js';
import type {
  Account,
  Expense,
  IdempotencyRecord,
  LedgerEntry,
  Payment,
  Transaction,
} from './types.js';
import { maskPii } from '../../observability/pii.js';

export const financeKeys = {
  account: (apartmentId: string, accountId: string): TableKeys => ({
    PK: tenantPk(apartmentId),
    SK: skKey('ACCT', accountId),
  }),
  transaction: (apartmentId: string, transactionId: string): TableKeys => ({
    PK: tenantPk(apartmentId),
    SK: skKey('TX', transactionId),
  }),
  entry: (apartmentId: string, accountId: string, transactionId: string, lineNo: number): TableKeys => ({
    PK: tenantPk(apartmentId),
    SK: skKey('LE', accountId, transactionId, String(lineNo)),
  }),
  payment: (apartmentId: string, paymentId: string): TableKeys => ({
    PK: tenantPk(apartmentId),
    SK: skKey('PAY', paymentId),
  }),
  expense: (apartmentId: string, expenseId: string): TableKeys => ({
    PK: tenantPk(apartmentId),
    SK: skKey('EXP', expenseId),
  }),
  /**
   * Gider tarih dizini (GSI1): `GSI1PK = EXPDATE#<apartmentId>`, `GSI1SK = <YYYY-MM-DD>#<expenseId>`.
   * Gider kimligi rastgele oldugundan ana tabloda tarih sirasi yoktur; secici listeler ("en yeni
   * 200 gider") tum giderleri okumak yerine bu dizinden sinirli sorgu yapar.
   */
  expenseIndex: (apartmentId: string, date: string, expenseId: string) => ({
    GSI1PK: `EXPDATE${KEY_SEPARATOR}${apartmentId}`,
    GSI1SK: `${date}${KEY_SEPARATOR}${expenseId}`,
  }),
  counter: (apartmentId: string, name: string): TableKeys => ({
    PK: tenantPk(apartmentId),
    SK: skKey('CTR', name),
  }),
  idempotency: (apartmentId: string, id: string): TableKeys => ({
    PK: tenantPk(apartmentId),
    SK: skKey('IDEM', id),
  }),
  /**
   * P1-a: alt cari ozeti (turetilmis; defter degil). `Account.version` ile muhurlu: surum
   * tutmuyorsa okuyan yok sayar ve hesabin kendi satirlarindan yeniden uretir.
   */
  accountSummary: (apartmentId: string, accountId: string): TableKeys => ({
    PK: tenantPk(apartmentId),
    SK: skKey('FSUM', accountId),
  }),
};

/** P1-c: hesap-ay hareket ozeti (`MSUM#<YYYY-MM>#<accountId>`) ve site durumu. */
export const MONTH_SUMMARY_PREFIX = `MSUM${KEY_SEPARATOR}`;
export const monthSummaryKeys = {
  item: (apartmentId: string, month: string, accountId: string): TableKeys => ({ PK: tenantPk(apartmentId), SK: skKey('MSUM', month, accountId) }),
  state: (apartmentId: string): TableKeys => ({ PK: tenantPk(apartmentId), SK: 'MSUMSTATE' }),
};

/** Ozet kayitlarinin SK oneki (`ACCT#` ile cakismaz: hesap listesi bunlari okumaz). */
export const ACCOUNT_SUMMARY_PREFIX = `FSUM${KEY_SEPARATOR}`;
/** Tek ozet kaydinin ust boyutu (DynamoDB 400 KB siniri altinda guvenli pay). */
const MAX_SUMMARY_BYTES = 300_000;

const ACCOUNT_PREFIX = 'ACCT#';
const MAX_LINES = 20;
/** Yalnizca cekisme (`TransactionConflict`) iptallerinde toplam deneme (ustel bekleme + jitter). */
const MAX_CONFLICT_ATTEMPTS = 6;

// ---------------------------------------------------------------------------
// Defter cakisma hatasi
// ---------------------------------------------------------------------------

/**
 * precondition: `replaceRecords` icindeki bir belgenin surumu degismis (ornegin odeme niyeti
 * baska bir istekle sonuclandirilmis). `label` hangi belge oldugunu soyler.
 */
/**
 * closed: hesap `closedThrough` tarihine kadar kapatilmis (cari kapama); o tarih ve oncesine
 * kayit yazilamaz. `label` hesap kimligidir.
 */
export type LedgerConflictReason = 'duplicate' | 'version' | 'counter' | 'account_missing' | 'precondition' | 'closed';

/** Beklenen, servis katmaninin ele alacagi yazim cakismalari. */
export class LedgerConflictError extends Error {
  readonly reason: LedgerConflictReason;
  readonly label?: string;
  /** reason=closed: hesabin kapatildigi tarih. */
  readonly closedThrough?: string;

  constructor(reason: LedgerConflictReason, message = `Defter cakismasi: ${reason}`, label?: string, closedThrough?: string) {
    super(message);
    this.name = 'LedgerConflictError';
    this.reason = reason;
    this.label = label;
    this.closedThrough = closedThrough;
  }
}

// ---------------------------------------------------------------------------
// Atomik cift tarafli yazim
// ---------------------------------------------------------------------------

export type PostInput = {
  transaction: Transaction;
  idempotency: { id: string; fingerprint: string; recordId?: string };
  /** Bakiyeye bagli kurallar icin: hesap surumu degistiyse yazim reddedilir. */
  expectedVersions?: Record<string, number>;
  /** Ardisik numara (makbuz): `expected` okunan deger; es zamanli kullanimda cakisir. */
  counter?: { name: string; expected: number };
  /** Islemle ayni atomik yazimda saklanacak belge (Payment / Expense). */
  record?: Payment | Expense;
  /** Transactional outbox: islemle ayni atomik yazimda saklanacak domain olaylari. */
  outbox?: DomainEvent[];
  /** Denetim kaydi tarifi; verilmezse islemlerden turetilir (`ledgerAuditDraft`). */
  audit?: AuditDraft;
};

/** Surumlu belge (ornegin odeme niyeti): yalnizca mevcut surum `expectedVersion` ise yazilir. */
export type ReplaceRecord = {
  item: TableKeys & { version: number };
  expectedVersion: number;
  /** Cakismada `LedgerConflictError.label` olarak doner. */
  label: string;
};

/**
 * Birden fazla islemin TEK atomik yazimi (online odeme: gecikme tazminati kesinlestirmesi +
 * alt cari basina tahsilat + makbuzlar + odeme niyeti durum gecisi).
 */
export type PostBatchInput = {
  transactions: Transaction[];
  idempotency: {
    id: string;
    fingerprint: string;
    recordId?: string;
    transactionIds?: string[];
    recordIds?: string[];
  };
  expectedVersions?: Record<string, number>;
  /** `increment` kadar ardisik numara ayrilir (varsayilan 1). */
  counter?: { name: string; expected: number; increment?: number };
  records?: (Payment | Expense)[];
  replaceRecords?: ReplaceRecord[];
  /** Yeni belgeler (ornegin cari kapama kaydi): yalnizca yoksa yazilir. */
  newDocs?: (TableKeys & { entityType: string })[];
  /**
   * Hesap alanlari (cari kapama kilidi). `closedThrough: null` alani kaldirir. `bypassLock`:
   * bu yazimda o hesabin kilit kosulu uygulanmaz (yalnizca kapamanin geri alinmasi).
   */
  accountPatches?: Record<string, { closedThrough: IsoDate | null; bypassLock?: boolean }>;
  /**
   * Transactional outbox: bu yazimla AYNI atomik islemde `OUTBOX#<eventId>` kaydi olarak
   * saklanacak domain olaylari (bkz. `events/outbox.ts`). Yazim basarisizsa olay da yoktur.
   */
  outbox?: DomainEvent[];
  /**
   * Denetim kaydi (ayri tablo, ayni atomik yazim). Verilmezse islemlerden turetilir: her defter
   * yazimi (tahakkuk, tahsilat, gider, ters kayit, tazminat, online tahsilat...) denetlenir.
   */
  audit?: AuditDraft;
};

/** Islemlerden denetim tarifi: tur, tutar, referans ve kayit kimlikleri (kisisel veri yok). */
export function ledgerAuditDraft(input: PostBatchInput, apartmentId: string): AuditDraft {
  const txs = input.transactions;
  const first = txs[0];
  const kinds = [...new Set(txs.map((t) => t.kind))];
  const anchor = first?.transactionId ?? input.newDocs?.[0]?.SK ?? input.replaceRecords?.[0]?.label ?? 'document';
  return {
    apartmentId,
    action: kinds.length ? `ledger.${kinds.join('+')}` : 'ledger.document',
    target: { type: first ? 'transaction' : 'document', id: anchor },
    actorId: first?.createdBy,
    reason: first?.reason ?? first?.description,
    details: {
      transactions: txs.map((t) => ({
        id: t.transactionId,
        kind: t.kind,
        date: t.date,
        total: t.totalAmount,
        ...(t.reference ? { reference: t.reference } : {}),
        ...(t.reversalOf ? { reversalOf: t.reversalOf } : {}),
        ...(t.batchId ? { batchId: t.batchId } : {}),
        accounts: [...new Set(t.lines.map((l) => l.accountId))],
      })),
      ...(input.records?.length ? { records: input.records.map((r) => r.SK) } : {}),
      ...(input.newDocs?.length ? { documents: input.newDocs.map((d) => d.SK) } : {}),
      ...(input.accountPatches ? { accountPatches: input.accountPatches } : {}),
    },
  };
}

/**
 * Adim 8-3: mali defter kayitlarina kisisel veri yazilmaz. Islem basligindaki serbest metinlerde
 * (`description`, `reason`) telefon / e-posta / IBAN / T.C. kimlik no maskelenir; defter satirlari
 * (`LEDGER_ENTRY`) zaten yalnizca hesap, daire ve tutar tasir. `reference` (banka / makbuz referansi)
 * dokunulmaz. Ad soyad desenle bulunamaz: kural olarak aciklamaya kisi adi yazilmaz.
 */
export function withoutPii<T extends { description: string; reason?: string }>(tx: T): T {
  const description = maskPii(tx.description);
  const reason = tx.reason === undefined ? undefined : maskPii(tx.reason);
  if (description === tx.description && reason === tx.reason) return tx;
  return { ...tx, description, ...(reason !== undefined ? { reason } : {}) };
}

/** DynamoDB TransactWriteItems ust siniri. */
export const MAX_TRANSACT_ITEMS = 100;

/** Transaction satirlarindan degismez defter kayitlarini turetir. */
export function toLedgerEntries(tx: Transaction): LedgerEntry[] {
  return tx.lines.map((line, i) => ({
    ...financeKeys.entry(tx.siteId, line.accountId, tx.transactionId, i + 1),
    entityType: 'LEDGER_ENTRY' as const,
    entryId: `${tx.transactionId}:${i + 1}`,
    transactionId: tx.transactionId,
    siteId: tx.siteId,
    accountId: line.accountId,
    side: line.side,
    amount: line.amount,
    date: tx.date,
    lineNo: i + 1,
    unitId: line.unitId,
    liableParty: line.liableParty,
    createdAt: tx.createdAt,
    createdBy: tx.createdBy,
  }));
}

/** Programlama hatalarini DynamoDB'ye gitmeden yakalar. */
function assertBalanced(tx: Transaction): void {
  if (tx.lines.length < 2 || tx.lines.length > MAX_LINES) {
    throw new Error(`Islem 2-${MAX_LINES} satir icermelidir`);
  }
  let debit = 0;
  let credit = 0;
  for (const line of tx.lines) {
    if (!Number.isSafeInteger(line.amount) || line.amount < 1) {
      throw new Error(`Gecersiz tutar: ${line.amount} (pozitif tam sayi kurus olmali)`);
    }
    if (line.side === 'debit') debit += line.amount;
    else credit += line.amount;
  }
  if (!Number.isSafeInteger(debit) || debit !== credit) {
    throw new Error(`Borc (${debit}) ve alacak (${credit}) toplami esit degil`);
  }
  if (tx.totalAmount !== debit) {
    throw new Error('totalAmount satir toplamiyla uyusmuyor');
  }
}

type Label =
  | { kind: 'idem' | 'tx' | 'entry' | 'counter' | 'record' }
  | { kind: 'account'; accountId: string }
  | { kind: 'replace'; label: string }
  | { kind: 'outbox'; eventId: string }
  | { kind: 'msum' }
  | { kind: 'lock' };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Islem basligi, satirlar, hesap bakiyeleri, idempotency kaydi (ve varsa sayac/belge) TEK
 * `TransactWriteItems` ile yazilir: ya hepsi ya hicbiri. Bakiyeler `ADD` ile atomik artirilir
 * (sicak hesaplarda okuma-yazma yarisi olmaz); `expectedVersions` verilen hesaplarda ek olarak
 * optimistic locking uygulanir.
 */
export async function postTransaction(input: PostInput): Promise<void> {
  const { transaction, idempotency, expectedVersions, counter, record, outbox, audit } = input;
  await postBatch({
    transactions: [transaction],
    idempotency,
    expectedVersions,
    counter,
    records: record ? [record] : undefined,
    outbox,
    audit,
  });
}

/**
 * `postTransaction`'in coklu islem hali. Ayni hesap birden fazla islemde gecse de bakiyesi
 * TEK `Update` ile (birlesik delta) guncellenir: DynamoDB bir istekte ayni ogeye iki islem
 * yapilmasina izin vermez.
 *
 * Oge sirasi: idempotency, (islem basligi + satirlar) x N, hesaplar, sayac, belgeler,
 * surumlu belgeler, outbox olaylari. Tek islemde `postTransaction` ile birebir aynidir.
 */
export async function postBatch(rawInput: PostBatchInput): Promise<void> {
  // Adim 8-3: defter metinlerinde (aciklama / gerekce) telefon, e-posta, IBAN, T.C. kimlik no maskelenir.
  const input: PostBatchInput = { ...rawInput, transactions: rawInput.transactions.map(withoutPii) };
  const { transactions, idempotency, expectedVersions = {}, counter, records = [], replaceRecords = [], newDocs = [], accountPatches = {}, outbox = [] } = input;
  const anchor = transactions[0] ?? newDocs[0] ?? replaceRecords[0]?.item;
  if (!anchor) throw new Error('En az bir islem veya belge gerekli');
  const apartmentId = transactions[0]?.siteId ?? anchor.PK.slice(anchor.PK.indexOf('#') + 1);
  const pk = tenantPk(apartmentId);
  const ids = new Set<string>();
  for (const tx of transactions) {
    assertBalanced(tx);
    if (tx.siteId !== apartmentId || tx.PK !== pk || tx.SK !== financeKeys.transaction(apartmentId, tx.transactionId).SK) {
      throw new Error('Islem anahtari tenant/kimlikle uyusmuyor');
    }
    if (ids.has(tx.transactionId)) throw new Error(`Ayni islem iki kez verildi: ${tx.transactionId}`);
    ids.add(tx.transactionId);
  }
  for (const doc of [...records, ...replaceRecords.map((r) => r.item), ...newDocs]) {
    if (doc.PK !== pk) throw new Error('Belge anahtari tenant ile uyusmuyor');
  }
  const increment = counter?.increment ?? 1;
  if (counter && (!Number.isSafeInteger(increment) || increment < 1)) throw new Error('Gecersiz sayac artisi');

  const deltas = new Map<string, number>();
  /** Hesap basina bu yazimdaki en erken islem tarihi (kapama kilidi kosulu). */
  const minDate = new Map<string, IsoDate>();
  for (const tx of transactions) {
    for (const line of tx.lines) {
      const signed = line.side === 'debit' ? line.amount : -line.amount;
      deltas.set(line.accountId, (deltas.get(line.accountId) ?? 0) + signed);
      const cur = minDate.get(line.accountId);
      if (!cur || tx.date < cur) minDate.set(line.accountId, tx.date);
    }
  }
  for (const accountId of Object.keys(accountPatches)) if (!deltas.has(accountId)) deltas.set(accountId, 0);

  const createdAt =
    transactions[0]?.createdAt ?? ((anchor as unknown as { updatedAt?: string; createdAt?: string }).updatedAt ?? new Date().toISOString());
  // Olay dogrulamasi (tenant, kimlik, tekillik) DynamoDB'ye gitmeden.
  const outboxItems = toOutboxItems(outbox, createdAt, apartmentId);
  const { client, tableName } = getDynamo();
  const items: NonNullable<TransactWriteCommandInput['TransactItems']> = [];
  const labels: Label[] = [];
  const add = (label: Label, item: (typeof items)[number]) => {
    labels.push(label);
    items.push(item);
  };
  const notExists = 'attribute_not_exists(PK)';

  add(
    { kind: 'idem' },
    {
      Put: {
        TableName: tableName,
        Item: {
          ...financeKeys.idempotency(apartmentId, idempotency.id),
          entityType: 'IDEMPOTENCY',
          transactionId: transactions[0]?.transactionId,
          recordId: idempotency.recordId,
          ...(idempotency.transactionIds ? { transactionIds: idempotency.transactionIds } : {}),
          ...(idempotency.recordIds ? { recordIds: idempotency.recordIds } : {}),
          fingerprint: idempotency.fingerprint,
          createdAt,
        },
        ConditionExpression: notExists,
      },
    },
  );
  for (const tx of transactions) {
    // P1-c: `ms: 1` - islem hesap-ay ozetine bu atomik yazimda sayildi (backfill ayrimi).
    add({ kind: 'tx' }, { Put: { TableName: tableName, Item: { ...tx, ms: 1 }, ConditionExpression: notExists } });
    for (const entry of toLedgerEntries(tx)) {
      add({ kind: 'entry' }, { Put: { TableName: tableName, Item: entry, ConditionExpression: notExists } });
    }
  }

  for (const [accountId, delta] of deltas) {
    const expected = expectedVersions[accountId];
    const patch = accountPatches[accountId];
    const lockDate = patch?.bypassLock ? undefined : minDate.get(accountId);
    const conditions = ['attribute_exists(PK)'];
    if (expected !== undefined) conditions.push('#version = :expectedVersion');
    // Kapama kilidi: hesaba kapatilmis tarih (dahil) ve oncesine kayit yazilamaz.
    if (lockDate) conditions.push('(attribute_not_exists(#closedThrough) OR #closedThrough < :lockDate)');
    const sets = ['#updatedAt = :now'];
    let remove = '';
    if (patch) {
      if (patch.closedThrough === null) remove = ' REMOVE #closedThrough';
      else sets.push('#closedThrough = :closedThrough');
    }
    const usesClosed = Boolean(lockDate || patch);
    add(
      { kind: 'account', accountId },
      {
        Update: {
          TableName: tableName,
          Key: financeKeys.account(apartmentId, accountId),
          UpdateExpression: `SET ${sets.join(', ')} ADD #balance :delta, #version :one${remove}`,
          ConditionExpression: conditions.join(' AND '),
          ExpressionAttributeNames: {
            '#updatedAt': 'updatedAt',
            '#balance': 'balance',
            '#version': 'version',
            ...(usesClosed ? { '#closedThrough': 'closedThrough' } : {}),
          },
          ExpressionAttributeValues: {
            ':now': createdAt,
            ':delta': delta,
            ':one': 1,
            ...(expected === undefined ? {} : { ':expectedVersion': expected }),
            ...(lockDate ? { ':lockDate': lockDate } : {}),
            ...(patch && patch.closedThrough !== null ? { ':closedThrough': patch.closedThrough } : {}),
          },
        },
      },
    );
  }

  if (counter) {
    add(
      { kind: 'counter' },
      {
        Update: {
          TableName: tableName,
          Key: financeKeys.counter(apartmentId, counter.name),
          UpdateExpression: 'SET #value = :next, #updatedAt = :now',
          ConditionExpression: counter.expected === 0 ? notExists : '#value = :expected',
          ExpressionAttributeNames: { '#value': 'value', '#updatedAt': 'updatedAt' },
          ExpressionAttributeValues: {
            ':next': counter.expected + increment,
            ':now': createdAt,
            ...(counter.expected === 0 ? {} : { ':expected': counter.expected }),
          },
        },
      },
    );
  }

  // Adim 2-1: makbuz (`PAYMENT`) kayitlari daire dizini anahtarlarini (GSI1 `UPAY#`) ayni yazimda alir.
  for (const record of records) {
    add({ kind: 'record' }, { Put: { TableName: tableName, Item: withPaymentIndex(record), ConditionExpression: notExists } });
  }

  for (const doc of newDocs) {
    add({ kind: 'record' }, { Put: { TableName: tableName, Item: withPaymentIndex(doc), ConditionExpression: notExists } });
  }

  for (const r of replaceRecords) {
    if (r.item.version !== r.expectedVersion + 1) throw new Error('Surumlu belge surumu bir artirilmali');
    add(
      { kind: 'replace', label: r.label },
      {
        Put: {
          TableName: tableName,
          Item: r.item,
          ConditionExpression: 'attribute_exists(PK) AND #version = :expectedVersion',
          ExpressionAttributeNames: { '#version': 'version' },
          ExpressionAttributeValues: { ':expectedVersion': r.expectedVersion },
        },
      },
    );
  }

  for (const item of outboxItems) {
    add(
      { kind: 'outbox', eventId: item.eventId },
      { Put: { TableName: tableName, Item: item, ConditionExpression: 'attribute_not_exists(PK)' } },
    );
  }

  // P1-c: hesap-ay hareket ozeti, bakiyeyle AYNI atomik yazimda (kosulsuz ADD; iptalde hic yazilmaz).
  for (const m of monthDeltas(transactions).values()) {
    add(
      { kind: 'msum' },
      {
        Update: {
          TableName: tableName,
          Key: monthSummaryKeys.item(apartmentId, m.month, m.accountId),
          UpdateExpression: 'SET #et = :et, #site = :site, #acc = :acc, #month = :month, #updatedAt = :now ADD #d :d, #c :c, #p :p',
          ExpressionAttributeNames: { '#et': 'entityType', '#site': 'siteId', '#acc': 'accountId', '#month': 'month', '#updatedAt': 'updatedAt', '#d': 'd', '#c': 'c', '#p': 'p' },
          ExpressionAttributeValues: { ':et': 'MONTH_SUMMARY', ':site': apartmentId, ':acc': m.accountId, ':month': m.month, ':now': createdAt, ':d': m.d, ':c': m.c, ':p': m.p },
        },
      },
    );
  }

  // Finans 2.4: mali donem kilidi (veri ogelerinin SONUNDA; denetim kaydi her zaman en son). Islemlerin en erken tarihi kilit tarihinden sonra olmali;
  // kayit yoksa (hic kapanis yapilmamis) kosul saglanir. Ayni atomik yazimda kontrol edilir.
  const earliest = earliestDate(transactions);
  if (earliest) {
    add(
      { kind: 'lock' },
      {
        ConditionCheck: {
          TableName: tableName,
          Key: periodKeys.lock(apartmentId),
          ConditionExpression: 'attribute_not_exists(PK) OR attribute_not_exists(#lockedThrough) OR #lockedThrough < :earliest',
          ExpressionAttributeNames: { '#lockedThrough': 'lockedThrough' },
          ExpressionAttributeValues: { ':earliest': earliest },
          ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
        },
      },
    );
  }

  if (items.length > MAX_TRANSACT_ITEMS) {
    throw new Error(`Atomik yazim ${MAX_TRANSACT_ITEMS} ogeyi asamaz (${items.length})`);
  }
  // Denetim kaydi (varsa) SON oge olarak ayni transaction'a eklenir; zincir yarisi icinde tekrarlanir.
  const auditDraft = input.audit ?? ledgerAuditDraft(input, apartmentId);

  for (let attempt = 1; ; attempt++) {
    try {
      await sendWithAudit(client, items, auditDraft);
      return;
    } catch (err) {
      if (err instanceof TransactionCanceledException) {
        const reasons = err.CancellationReasons ?? [];
        const failed = reasons.findIndex((r) => r.Code === 'ConditionalCheckFailed');
        const label = failed >= 0 ? labels[failed] : undefined;

        if (label?.kind === 'lock') {
          // Ham (marshall edilmis) eski kayit: { lockedThrough: { S: 'YYYY-MM-DD' } }.
          const old = reasons[failed]?.Item as Record<string, { S?: string }> | undefined;
          throw new PeriodClosedError(old?.lockedThrough?.S);
        }
        if (label?.kind === 'idem') throw new LedgerConflictError('duplicate');
        if (label?.kind === 'counter') throw new LedgerConflictError('counter');
        // Ayni olay zaten yazilmis: ayni islem daha once kaydedilmis demektir (deterministik kimlik).
        if (label?.kind === 'outbox') {
          throw new LedgerConflictError('duplicate', `Olay zaten kayitli: ${label.eventId}`, `outbox:${label.eventId}`);
        }
        if (label?.kind === 'replace') {
          throw new LedgerConflictError('precondition', `Belge degismis: ${label.label}`, label.label);
        }
        if (label?.kind === 'account') {
          // Hangi kosul tuttu? Kilit tarihini okuyarak ayirt et (nadir yol; tek okuma).
          const lockDate = accountPatches[label.accountId]?.bypassLock ? undefined : minDate.get(label.accountId);
          if (lockDate) {
            const acc = await getTenantItem<Account>(financeKeys.account(apartmentId, label.accountId)).catch(() => undefined);
            if (acc?.closedThrough && acc.closedThrough >= lockDate) {
              throw new LedgerConflictError('closed', `Hesap ${acc.closedThrough} tarihine kadar kapatilmis`, label.accountId, acc.closedThrough);
            }
            if (acc && expectedVersions[label.accountId] === undefined) {
              throw new LedgerConflictError('version', `Hesap: ${label.accountId}`);
            }
          }
          throw new LedgerConflictError(
            expectedVersions[label.accountId] === undefined ? 'account_missing' : 'version',
            `Hesap: ${label.accountId}`,
          );
        }
        // Es zamanli islem cakismasi gecicidir (iptal edilen islem hicbir sey yazmadi): ustel
        // artan, jitter'li beklemeyle tekrar denenir. Denetim kaydi aciksa ayni kural
        // `sendWithAudit` icinde (karisik iptal nedenleri dahil) uygulanir.
        if (failed < 0 && reasons.some((r) => r.Code === 'TransactionConflict') && attempt < MAX_CONFLICT_ATTEMPTS) {
          await sleep(contentionBackoffMs(attempt));
          continue;
        }
      }
      throw toDataAccessError(err);
    }
  }
}

// ---------------------------------------------------------------------------
// Depo (okuma ve hesap yonetimi)
// ---------------------------------------------------------------------------

export type FinanceRepository = {
  getAccount(apartmentId: string, accountId: string): Promise<Account | undefined>;
  listAccounts(apartmentId: string): Promise<Account[]>;
  createAccount(account: Account): Promise<void>;
  /** Yalnizca ad/durum gunceller (bakiyeye dokunmaz); `expectedVersion` ile optimistic locking. */
  updateAccount(account: Account, expectedVersion: number): Promise<void>;
  /** Eksik hesaplari olusturur; var olanlari sessizce atlar. */
  ensureAccounts(accounts: Account[]): Promise<void>;

  getTransaction(apartmentId: string, transactionId: string): Promise<Transaction | undefined>;
  getPayment(apartmentId: string, paymentId: string): Promise<Payment | undefined>;
  getExpense(apartmentId: string, expenseId: string): Promise<Expense | undefined>;
  /**
   * Apartmanin TUM gider kayitlari. Yillar icinde sinirsiz buyur: istek yolunda kullanmayin
   * (yalnizca bakim betikleri / testler); secici listeler `listRecentExpenses` kullanir.
   */
  listExpenses?(apartmentId: string): Promise<Expense[]>;
  /**
   * En yeni giderler (tarih azalan), en fazla `limit` (1-500); `from` verilirse o tarih ve sonrasi.
   * GSI1 tarih dizininden okunur: maliyet gider sayisindan bagimsiz, `limit` ile sinirli.
   */
  listRecentExpenses?(apartmentId: string, q: { limit: number; from?: string }): Promise<Expense[]>;
  /**
   * P1-b: giderler tarih araliginda (dahil), GSI1 tarih dizininden; sayfali (`cursor`). Varsayilan
   * en yeni once. Maliyet gider sayisindan degil sayfa boyutundan bagimsizdir.
   */
  listExpensesByDate?(apartmentId: string, q: ExpenseDateQuery): Promise<{ items: Expense[]; cursor?: string }>;
  getIdempotency(apartmentId: string, id: string): Promise<IdempotencyRecord | undefined>;
  /** Var olan idempotency kayitlarinin kimlikleri (BatchGet, 100'erli). Yoksa tek tek `getIdempotency`. */
  existingIdempotencyIds?(apartmentId: string, ids: readonly string[]): Promise<Set<string>>;
  getCounter(apartmentId: string, name: string): Promise<number>;

  /**
   * Islem basliklari, tarih araligina gore (SK = `TX#<YYYYMMDD>-...` kronolojik).
   * `limit` verilirse sayfalanir; `cursor` bir onceki sayfanin devami.
   */
  listTransactions(apartmentId: string, query?: TransactionQuery): Promise<{ items: Transaction[]; cursor?: string }>;

  /**
   * Finans 2.4: tek hesabin defter satirlari (`LE#<accountId>#<YYYYMMDD-…>#<satir>`), tarih
   * araligiyla (dahil). Tam defter taramasi yerine hesap kapsamli okuma icin; kronolojik.
   */
  listAccountEntries?(apartmentId: string, accountId: string, range?: { from?: IsoDate; to?: IsoDate }): Promise<LedgerEntry[]>;
  /**
   * P1-b: tek hesabin satirlari EN YENI ONCE, en fazla `limit` (yalnizca `side` tarafi), `before`
   * islem kimliginden (haric) eskiler. Hareketler'in Gelir / Gider sekmeleri kasa/banka hesaplarinin
   * satirlarindan okunur: tum defter (tahakkuklar) taranmaz.
   */
  listAccountEntriesPage?(apartmentId: string, accountId: string, q: EntryPageQuery): Promise<{ items: LedgerEntry[]; more: boolean }>;
  /** Finans 2.4: islem basliklarini kimlikle toplu okur (BatchGet, tutarli; sira garanti degil). */
  getTransactions?(apartmentId: string, transactionIds: readonly string[]): Promise<Transaction[]>;

  /**
   * P1-a: saklanan alt cari ozetleri (`FSUM#`). Tutarli okuma gerekmez: gecerlilik hesap surumuyla
   * okuyan tarafta denetlenir (`accountSummaryStore.ts`).
   */
  listAccountSummaries?(apartmentId: string): Promise<AccountSummaryItem[]>;
  /**
   * Ozeti yazar; yalnizca kayit yoksa veya saklanan ozet daha eski/ayni surumdeyse (kosullu).
   * Yazildiysa true; daha yeni bir ozet varsa veya ozet cok buyukse false.
   */
  putAccountSummary?(item: AccountSummaryItem): Promise<boolean>;

  /** P1-c: hesap-ay hareket ozetleri, `fromMonth`..`toMonth` (dahil, YYYY-MM; tutarli okuma). */
  listMonthSummaries?(apartmentId: string, fromMonth: string, toMonth?: string): Promise<MonthSummaryItem[]>;
  /** Genel Bakis: belirli (ay, hesap) ozet kayitlari (BatchGet; kaydi olmayan anahtar donmez). */
  getMonthSummaries?(apartmentId: string, keys: readonly { month: string; accountId: string }[]): Promise<MonthSummaryItem[]>;
  /** P1-c: P1-c oncesi islemlerin toplamlari (`ld/lc/lp`, SET; tekrar calistirilabilir). */
  setLegacyMonthSummary?(apartmentId: string, month: string, accountId: string, legacy: MonthDelta): Promise<void>;
  getMonthSummaryState?(apartmentId: string): Promise<MonthSummaryState | undefined>;
  /** Siteyi `ready` isaretler; `onlyIfAbsent` ile var olan isaret degismez. Yazildiysa true. */
  markMonthSummaryReady?(apartmentId: string, source: MonthSummaryState['source'], opts?: { onlyIfAbsent?: boolean }): Promise<boolean>;
  /** Adim 2-1: daire makbuz dizinini `ready` isaretler (yeni site: `new_site`, `onlyIfAbsent`). */
  markUnitPaymentsReady?(apartmentId: string, source: UnitPaymentIndexState['source'], opts?: { onlyIfAbsent?: boolean }): Promise<boolean>;

  postTransaction(input: PostInput): Promise<void>;
  postBatch(input: PostBatchInput): Promise<void>;
  /**
   * Defter yazimina bagli olmayan (ozet) olaylari outbox'a yazar: her olay tek kayit,
   * `attribute_not_exists` kosullu. Olay zaten varsa sessizce atlanir (deterministik kimlik;
   * ayni toplu islemin tekrari ikinci ozet uretmez). Yazilan olay sayisini doner.
   */
  recordEvents(apartmentId: string, events: DomainEvent[]): Promise<number>;
};

export type ExpenseDateQuery = { from?: IsoDate; to?: IsoDate; limit: number; cursor?: string; oldestFirst?: boolean };
export type EntryPageQuery = { from?: IsoDate; to?: IsoDate; before?: string; side?: 'debit' | 'credit'; limit: number };

export type TransactionQuery = {
  /** Dahil, YYYY-MM-DD */
  from?: string;
  /** Dahil, YYYY-MM-DD */
  to?: string;
  newestFirst?: boolean;
  limit?: number;
  cursor?: string;
  /** P1-a: tutarli okuma (canli bakiyeden geriye hesaplanan acilislarda yazimla yaris olmasin). */
  consistent?: boolean;
};

const encodeCursor = (key: QueryCommandOutput['LastEvaluatedKey']) =>
  key ? Buffer.from(JSON.stringify(key)).toString('base64url') : undefined;

function decodeCursor(apartmentId: string, cursor: string): Record<string, unknown> {
  try {
    const key = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Record<string, unknown>;
    // Imleç istemciden gelir: baska apartmanin anahtari ile devam edilemez.
    if (key.PK !== tenantPk(apartmentId) || typeof key.SK !== 'string' || !key.SK.startsWith('TX#')) {
      throw new Error('tenant');
    }
    return { PK: key.PK, SK: key.SK };
  } catch {
    throw new InvalidCursorError();
  }
}

export class InvalidCursorError extends Error {
  constructor() {
    super('Gecersiz sayfa imleci');
    this.name = 'InvalidCursorError';
  }
}

const BATCH_GET_SIZE = 100;
const MAX_BATCH_ROUNDS = 5;
/** P1-b: eszamanli hesap satiri sorgusu / BatchGet parcasi (sirali okuma binlerce islemde saniyeler surer). */
const ACCOUNT_READ_CONCURRENCY = 16;
const BATCH_GET_CONCURRENCY = 8;

/** Islem basliklari, kimlikle (BatchGet; islenmeyen anahtarlar ustel bekleme ile yeniden). */
/**
 * Finans 2.4-6: verilen hesaplara satir yazan islemler (LE# hesap okuyucusu + BatchGet), tam TX#
 * taramasi yerine. LE# kayitlari islemle ayni atomik yazimda olustugu icin kume tamdir (gece
 * denetimi `tx_entries_mismatch` ile dogrular). Okuyucusu olmayan depoda tam taramaya duser.
 * Sira: islem kimligi (tarih onekli) artan - `listTransactions` ile ayni.
 */
export async function accountTransactions(
  repo: Pick<FinanceRepository, 'listTransactions'> & Partial<Pick<FinanceRepository, 'listAccountEntries' | 'getTransactions'>>,
  apartmentId: string,
  accountIds: readonly string[],
): Promise<Transaction[]> {
  const { listAccountEntries, getTransactions } = repo;
  if (!listAccountEntries || !getTransactions) {
    const wanted = new Set(accountIds);
    return (await repo.listTransactions(apartmentId)).items.filter((t) => t.lines.some((l) => wanted.has(l.accountId)));
  }
  // P1-b: buyuk kumelerde (or. 1.200 kalemlik sayac geri almasi onizlemesi) sinirli eszamanlilik.
  const entries = (await mapLimit([...new Set(accountIds)], ACCOUNT_READ_CONCURRENCY, (id) => listAccountEntries(apartmentId, id))).flat();
  const ids = [...new Set(entries.map((e) => e.transactionId))];
  const txs = ids.length ? await getTransactions(apartmentId, ids) : [];
  return [...txs].sort((a, b) => a.transactionId.localeCompare(b.transactionId));
}

export async function batchGetTransactions(apartmentId: string, ids: readonly string[]): Promise<Transaction[]> {
  const { client, tableName } = getDynamo();
  const unique = [...new Set(ids)];
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += BATCH_GET_SIZE) chunks.push(unique.slice(i, i + BATCH_GET_SIZE));
  const parts = await mapLimit(chunks, BATCH_GET_CONCURRENCY, async (chunk) => {
    const out: Transaction[] = [];
    let keys: Record<string, unknown>[] | undefined = chunk.map((id) => financeKeys.transaction(apartmentId, id));
    for (let round = 0; keys && keys.length > 0; round++) {
      if (round >= MAX_BATCH_ROUNDS) throw toDataAccessError(new Error('BatchGet islenemeyen anahtarlar kaldi'));
      if (round > 0) await sleep(50 * 2 ** round);
      let res: BatchGetCommandOutput;
      try {
        res = await client.send(new BatchGetCommand({ RequestItems: { [tableName]: { Keys: keys, ConsistentRead: true } } }));
      } catch (err) {
        throw toDataAccessError(err);
      }
      out.push(...((res.Responses?.[tableName] ?? []) as Transaction[]));
      keys = res.UnprocessedKeys?.[tableName]?.Keys;
    }
    return out;
  });
  // Savunma: baska tenant'a ait kayit asla donmez (anahtar zaten tenant'tan turetildi).
  return parts.flat().filter((tx) => tx.siteId === apartmentId);
}

/**
 * Hesap defter satirlari. SK = `LE#<accountId>#<transactionId>#<satir>`, `transactionId` gunle
 * baslar (`YYYYMMDD-…`): tarih araligi SK uzerinde BETWEEN ile daraltilir ('~' > rakam/harf).
 */
export async function queryAccountEntries(apartmentId: string, accountId: string, range: { from?: IsoDate; to?: IsoDate } = {}): Promise<LedgerEntry[]> {
  const { client, tableName } = getDynamo();
  const base = `${skKey('LE', accountId)}${KEY_SEPARATOR}`;
  const lower = `${base}${(range.from ?? '0000-00-00').replaceAll('-', '')}`;
  const upper = `${base}${(range.to ?? '9999-99-99').replaceAll('-', '')}~`;
  const items: LedgerEntry[] = [];
  let startKey: Record<string, unknown> | undefined;
  try {
    do {
      const out: QueryCommandOutput = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: '#pk = :pk AND #sk BETWEEN :lo AND :hi',
          ExpressionAttributeNames: { '#pk': 'PK', '#sk': 'SK' },
          ExpressionAttributeValues: { ':pk': tenantPk(apartmentId), ':lo': lower, ':hi': upper },
          ConsistentRead: true,
          ...(startKey ? { ExclusiveStartKey: startKey } : {}),
        }),
      );
      items.push(...((out.Items ?? []) as LedgerEntry[]));
      startKey = out.LastEvaluatedKey;
    } while (startKey);
  } catch (err) {
    throw toDataAccessError(err);
  }
  return items.filter((e) => e.siteId === apartmentId && e.accountId === accountId);
}

async function queryTransactions(
  apartmentId: string,
  q: TransactionQuery = {},
): Promise<{ items: Transaction[]; cursor?: string }> {
  const { client, tableName } = getDynamo();
  const pk = tenantPk(apartmentId);
  // TX#<YYYYMMDD>-<uuid>: araligin ust siniri gunun tum islemlerini kapsamali ('~' > rakam/harf).
  const lower = `TX#${(q.from ?? '0000-00-00').replaceAll('-', '')}`;
  const upper = `TX#${(q.to ?? '9999-99-99').replaceAll('-', '')}~`;
  const items: Transaction[] = [];
  let startKey: Record<string, unknown> | undefined = q.cursor ? decodeCursor(apartmentId, q.cursor) : undefined;
  try {
    do {
      const out: QueryCommandOutput = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: '#pk = :pk AND #sk BETWEEN :lo AND :hi',
          ExpressionAttributeNames: { '#pk': 'PK', '#sk': 'SK' },
          ExpressionAttributeValues: { ':pk': pk, ':lo': lower, ':hi': upper },
          ScanIndexForward: !q.newestFirst,
          ...(q.consistent ? { ConsistentRead: true } : {}),
          ...(q.limit ? { Limit: q.limit - items.length } : {}),
          ...(startKey ? { ExclusiveStartKey: startKey } : {}),
        }),
      );
      items.push(...((out.Items ?? []) as Transaction[]));
      startKey = out.LastEvaluatedKey;
      if (q.limit && items.length >= q.limit) return { items, cursor: encodeCursor(startKey) };
    } while (startKey);
    return { items };
  } catch (err) {
    throw toDataAccessError(err);
  }
}

const encodeKey = (key: Record<string, unknown> | undefined) => (key ? Buffer.from(JSON.stringify(key)).toString('base64url') : undefined);

/** P1-b: gider tarih dizini sorgusu (GSI1 `EXPDATE#<apartmentId>`, `GSI1SK = <tarih>#<giderId>`). */
export async function queryExpensesByDate(apartmentId: string, q: ExpenseDateQuery): Promise<{ items: Expense[]; cursor?: string }> {
  const limit = Math.max(1, Math.min(500, Math.floor(q.limit)));
  const pk = financeKeys.expenseIndex(apartmentId, '', '').GSI1PK;
  let startKey: Record<string, unknown> | undefined;
  if (q.cursor) {
    try {
      const key = JSON.parse(Buffer.from(q.cursor, 'base64url').toString('utf8')) as Record<string, unknown>;
      // Imlec istemciden gelir: baska apartmanin dizinine devam edilemez.
      if (key.GSI1PK !== pk || key.PK !== tenantPk(apartmentId) || typeof key.SK !== 'string' || typeof key.GSI1SK !== 'string') throw new Error('tenant');
      startKey = { PK: key.PK, SK: key.SK, GSI1PK: key.GSI1PK, GSI1SK: key.GSI1SK };
    } catch {
      throw new InvalidCursorError();
    }
  }
  const lo = q.from ?? '0000-00-00';
  const hi = `${q.to ?? '9999-99-99'}${KEY_SEPARATOR}~`;
  const { client, tableName } = getDynamo();
  const items: Expense[] = [];
  try {
    do {
      const out: QueryCommandOutput = await client.send(
        new QueryCommand({
          TableName: tableName,
          IndexName: 'GSI1',
          KeyConditionExpression: 'GSI1PK = :pk AND GSI1SK BETWEEN :lo AND :hi',
          ExpressionAttributeValues: { ':pk': pk, ':lo': lo, ':hi': hi },
          ScanIndexForward: q.oldestFirst === true,
          Limit: limit - items.length,
          ...(startKey ? { ExclusiveStartKey: startKey } : {}),
        }),
      );
      for (const item of out.Items ?? []) if ((item as Expense).siteId === apartmentId) items.push(item as Expense);
      startKey = out.LastEvaluatedKey;
    } while (startKey && items.length < limit);
  } catch (err) {
    throw toDataAccessError(err);
  }
  return { items, ...(startKey ? { cursor: encodeKey(startKey) } : {}) };
}

/** P1-b: tek hesabin satirlari en yeni once, tarafa gore suzulmus, sinirli. */
export async function queryAccountEntriesPage(apartmentId: string, accountId: string, q: EntryPageQuery): Promise<{ items: LedgerEntry[]; more: boolean }> {
  const limit = Math.max(1, Math.min(500, Math.floor(q.limit)));
  const base = `${skKey('LE', accountId)}${KEY_SEPARATOR}`;
  const lower = `${base}${(q.from ?? '0000-00-00').replaceAll('-', '')}`;
  const hiTo = `${base}${(q.to ?? '9999-99-99').replaceAll('-', '')}~`;
  // `LE#<hesap>#<islem>` kendi satirlarindan (`...#<islem>#<n>`) kucuktur: `before` haric.
  const hiBefore = q.before ? `${base}${q.before}` : undefined;
  const upper = hiBefore && hiBefore < hiTo ? hiBefore : hiTo;
  const { client, tableName } = getDynamo();
  const items: LedgerEntry[] = [];
  let startKey: Record<string, unknown> | undefined;
  try {
    do {
      const out: QueryCommandOutput = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: '#pk = :pk AND #sk BETWEEN :lo AND :hi',
          ExpressionAttributeNames: { '#pk': 'PK', '#sk': 'SK', ...(q.side ? { '#side': 'side' } : {}) },
          ExpressionAttributeValues: { ':pk': tenantPk(apartmentId), ':lo': lower, ':hi': upper, ...(q.side ? { ':side': q.side } : {}) },
          ...(q.side ? { FilterExpression: '#side = :side' } : {}),
          ScanIndexForward: false,
          Limit: 200,
          ...(startKey ? { ExclusiveStartKey: startKey } : {}),
        }),
      );
      for (const item of out.Items ?? []) {
        const e = item as LedgerEntry;
        if (e.siteId === apartmentId && e.accountId === accountId) items.push(e);
      }
      startKey = out.LastEvaluatedKey;
    } while (startKey && items.length <= limit);
  } catch (err) {
    throw toDataAccessError(err);
  }
  return { items: items.slice(0, limit), more: items.length > limit || Boolean(startKey) };
}

/** P1-c: `MSUM#<from>` .. `MSUM#<to>#~` (aylar kronolojik; tutarli okuma). */
export async function queryMonthSummaries(apartmentId: string, fromMonth: string, toMonth = '9999-12'): Promise<MonthSummaryItem[]> {
  const { client, tableName } = getDynamo();
  const items: MonthSummaryItem[] = [];
  let startKey: Record<string, unknown> | undefined;
  try {
    do {
      const out: QueryCommandOutput = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: '#pk = :pk AND #sk BETWEEN :lo AND :hi',
          ExpressionAttributeNames: { '#pk': 'PK', '#sk': 'SK' },
          ExpressionAttributeValues: { ':pk': tenantPk(apartmentId), ':lo': `${MONTH_SUMMARY_PREFIX}${fromMonth}`, ':hi': `${MONTH_SUMMARY_PREFIX}${toMonth}${KEY_SEPARATOR}~` },
          ConsistentRead: true,
          ...(startKey ? { ExclusiveStartKey: startKey } : {}),
        }),
      );
      for (const item of out.Items ?? []) if ((item as MonthSummaryItem).siteId === apartmentId) items.push(item as MonthSummaryItem);
      startKey = out.LastEvaluatedKey;
    } while (startKey);
  } catch (err) {
    throw toDataAccessError(err);
  }
  return items;
}

/**
 * Genel Bakis: belirli (ay, hesap) ozet kayitlari, anahtarla (BatchGet, tutarli; 100'erli, islenmeyen
 * anahtarlar ustel bekleme ile yeniden). Kapali aylarin tahsilati icin yalnizca kasa/banka hesaplari
 * okunur: okuma ay x fon hesabi kadardir, bagimsiz bolum sayisindan bagimsizdir. Kaydi olmayan anahtar
 * donmez (o ay o hesapta hareket yok).
 */
export async function batchGetMonthSummaries(apartmentId: string, keys: readonly { month: string; accountId: string }[]): Promise<MonthSummaryItem[]> {
  const { client, tableName } = getDynamo();
  const unique = [...new Map(keys.map((k) => [`${k.month}|${k.accountId}`, k])).values()];
  const chunks: (typeof unique)[] = [];
  for (let i = 0; i < unique.length; i += BATCH_GET_SIZE) chunks.push(unique.slice(i, i + BATCH_GET_SIZE));
  const parts = await mapLimit(chunks, BATCH_GET_CONCURRENCY, async (chunk) => {
    const out: MonthSummaryItem[] = [];
    let pending: Record<string, unknown>[] | undefined = chunk.map((k) => monthSummaryKeys.item(apartmentId, k.month, k.accountId));
    for (let round = 0; pending && pending.length > 0; round++) {
      if (round >= MAX_BATCH_ROUNDS) throw toDataAccessError(new Error('BatchGet islenemeyen anahtarlar kaldi'));
      if (round > 0) await sleep(50 * 2 ** round);
      let res: BatchGetCommandOutput;
      try {
        res = await client.send(new BatchGetCommand({ RequestItems: { [tableName]: { Keys: pending, ConsistentRead: true } } }));
      } catch (err) {
        throw toDataAccessError(err);
      }
      out.push(...((res.Responses?.[tableName] ?? []) as MonthSummaryItem[]));
      pending = res.UnprocessedKeys?.[tableName]?.Keys;
    }
    return out;
  });
  // Savunma: baska tenant'a ait kayit donmez (anahtar zaten tenant'tan turetildi).
  return parts.flat().filter((item) => item.siteId === apartmentId);
}

async function putAccount(account: Account, ignoreExisting: boolean): Promise<void> {
  const { client, tableName } = getDynamo();
  try {
    await client.send(
      new PutCommand({
        TableName: tableName,
        Item: account,
        ConditionExpression: 'attribute_not_exists(PK)',
      }),
    );
  } catch (err) {
    if (ignoreExisting && err instanceof ConditionalCheckFailedException) return;
    throw toDataAccessError(err);
  }
}

export function createFinanceRepository(): FinanceRepository {
  return {
    getAccount: (apartmentId, accountId) =>
      getTenantItem<Account>(financeKeys.account(apartmentId, accountId)),
    listAccounts: (apartmentId) =>
      queryTenantAll<Account>(apartmentId, ACCOUNT_PREFIX, { ConsistentRead: true }),
    createAccount: (account) => putAccount(account, false),

    async updateAccount(account, expectedVersion) {
      const { client, tableName } = getDynamo();
      try {
        await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: financeKeys.account(account.siteId, account.accountId),
            // Finans 2.4: hesap kodu (bos ise kaldirilir).
            UpdateExpression: `SET #name = :name, #status = :status, #updatedAt = :now, #updatedBy = :by${account.code ? ', #code = :code' : ''} ADD #version :one${account.code ? '' : ' REMOVE #code'}`,
            ConditionExpression: 'attribute_exists(PK) AND #version = :expectedVersion',
            ExpressionAttributeNames: {
              '#name': 'name',
              '#status': 'status',
              '#updatedAt': 'updatedAt',
              '#updatedBy': 'updatedBy',
              '#version': 'version',
              '#code': 'code',
            },
            ExpressionAttributeValues: {
              ':name': account.name,
              ':status': account.status,
              ...(account.code ? { ':code': account.code } : {}),
              ':now': account.updatedAt,
              ':by': account.updatedBy,
              ':one': 1,
              ':expectedVersion': expectedVersion,
            },
          }),
        );
      } catch (err) {
        throw toDataAccessError(err);
      }
    },

    async ensureAccounts(accounts) {
      // Bagimsiz kayitlar: paralel yazim guvenli (islem cakismasi yok).
      for (let i = 0; i < accounts.length; i += 25) {
        await Promise.all(accounts.slice(i, i + 25).map((a) => putAccount(a, true)));
      }
    },

    getTransaction: (apartmentId, id) =>
      getTenantItem<Transaction>(financeKeys.transaction(apartmentId, id)),
    getPayment: (apartmentId, id) => getTenantItem<Payment>(financeKeys.payment(apartmentId, id)),
    getExpense: (apartmentId, id) => getTenantItem<Expense>(financeKeys.expense(apartmentId, id)),
    listExpenses: (apartmentId) => queryTenantAll<Expense>(apartmentId, `EXP${KEY_SEPARATOR}`),
    async listRecentExpenses(apartmentId, q) {
      const limit = Math.max(1, Math.min(500, Math.floor(q.limit)));
      const { client, tableName } = getDynamo();
      const pk = financeKeys.expenseIndex(apartmentId, '', '').GSI1PK;
      const items: Expense[] = [];
      let startKey: QueryCommandOutput['LastEvaluatedKey'];
      try {
        do {
          const out: QueryCommandOutput = await client.send(
            new QueryCommand({
              TableName: tableName,
              IndexName: 'GSI1',
              KeyConditionExpression: q.from ? 'GSI1PK = :pk AND GSI1SK >= :from' : 'GSI1PK = :pk',
              ExpressionAttributeValues: { ':pk': pk, ...(q.from ? { ':from': q.from } : {}) },
              ScanIndexForward: false,
              Limit: limit - items.length,
              ...(startKey ? { ExclusiveStartKey: startKey } : {}),
            }),
          );
          for (const item of out.Items ?? []) {
            // Dizin anahtari tenant'a ozel; yine de baska apartmanin kaydi asla donmez.
            if ((item as Expense).siteId === apartmentId) items.push(item as Expense);
          }
          startKey = out.LastEvaluatedKey;
        } while (startKey && items.length < limit);
      } catch (err) {
        throw toDataAccessError(err);
      }
      return items;
    },
    getIdempotency: (apartmentId, id) =>
      getTenantItem<IdempotencyRecord>(financeKeys.idempotency(apartmentId, id)),
    async existingIdempotencyIds(apartmentId, ids) {
      const { client, tableName } = getDynamo();
      const unique = [...new Set(ids)];
      const bySk = new Map(unique.map((id) => [financeKeys.idempotency(apartmentId, id).SK, id]));
      const chunks: string[][] = [];
      for (let i = 0; i < unique.length; i += BATCH_GET_SIZE) chunks.push(unique.slice(i, i + BATCH_GET_SIZE));
      const found = new Set<string>();
      await mapLimit(chunks, BATCH_GET_CONCURRENCY, async (chunk) => {
        let keys: Record<string, unknown>[] | undefined = chunk.map((id) => financeKeys.idempotency(apartmentId, id));
        for (let round = 0; keys && keys.length > 0; round++) {
          if (round >= MAX_BATCH_ROUNDS) throw toDataAccessError(new Error('BatchGet islenemeyen anahtarlar kaldi'));
          if (round > 0) await sleep(50 * 2 ** round);
          let res: BatchGetCommandOutput;
          try {
            // Yalnizca anahtar okunur (kayit icerigi gerekmez).
            res = await client.send(
              new BatchGetCommand({ RequestItems: { [tableName]: { Keys: keys, ConsistentRead: true, ProjectionExpression: '#pk, #sk', ExpressionAttributeNames: { '#pk': 'PK', '#sk': 'SK' } } } }),
            );
          } catch (err) {
            throw toDataAccessError(err);
          }
          for (const item of res.Responses?.[tableName] ?? []) {
            const id = item.PK === tenantPk(apartmentId) ? bySk.get(String(item.SK)) : undefined;
            if (id) found.add(id);
          }
          keys = res.UnprocessedKeys?.[tableName]?.Keys;
        }
        return [];
      });
      return found;
    },
    async getCounter(apartmentId, name) {
      const item = await getTenantItem<{ value?: number }>(financeKeys.counter(apartmentId, name));
      return item?.value ?? 0;
    },

    listTransactions: queryTransactions,
    listAccountEntries: queryAccountEntries,
    listAccountEntriesPage: queryAccountEntriesPage,
    listExpensesByDate: queryExpensesByDate,
    getTransactions: batchGetTransactions,
    listAccountSummaries: (apartmentId) => queryTenantAll<AccountSummaryItem>(apartmentId, ACCOUNT_SUMMARY_PREFIX),
    listMonthSummaries: queryMonthSummaries,
    getMonthSummaries: batchGetMonthSummaries,
    async setLegacyMonthSummary(apartmentId, month, accountId, legacy) {
      const { client, tableName } = getDynamo();
      try {
        await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: monthSummaryKeys.item(apartmentId, month, accountId),
            UpdateExpression: 'SET #et = :et, #site = :site, #acc = :acc, #month = :month, #ld = :ld, #lc = :lc, #lp = :lp, #lat = :now',
            ExpressionAttributeNames: { '#et': 'entityType', '#site': 'siteId', '#acc': 'accountId', '#month': 'month', '#ld': 'ld', '#lc': 'lc', '#lp': 'lp', '#lat': 'legacyAt' },
            ExpressionAttributeValues: { ':et': 'MONTH_SUMMARY', ':site': apartmentId, ':acc': accountId, ':month': month, ':ld': legacy.d, ':lc': legacy.c, ':lp': legacy.p, ':now': new Date().toISOString() },
          }),
        );
      } catch (err) {
        throw toDataAccessError(err);
      }
    },
    getMonthSummaryState: (apartmentId) => getTenantItem<MonthSummaryState>(monthSummaryKeys.state(apartmentId)),
    markUnitPaymentsReady: (apartmentId, source, opts) => createDynamoUnitPaymentStore().markReady(apartmentId, source, opts),
    async markMonthSummaryReady(apartmentId, source, opts = {}) {
      const { client, tableName } = getDynamo();
      const item: MonthSummaryState = { ...monthSummaryKeys.state(apartmentId), entityType: 'MONTH_SUMMARY_STATE', siteId: apartmentId, ready: true, source, readyAt: new Date().toISOString() };
      try {
        await client.send(new PutCommand({ TableName: tableName, Item: item, ...(opts.onlyIfAbsent ? { ConditionExpression: 'attribute_not_exists(PK)' } : {}) }));
        return true;
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) return false;
        throw toDataAccessError(err);
      }
    },
    async putAccountSummary(item) {
      const keys = financeKeys.accountSummary(item.siteId, item.accountId);
      if (item.PK !== keys.PK || item.SK !== keys.SK) throw new Error('Ozet anahtari tenant/hesapla uyusmuyor');
      if (Buffer.byteLength(JSON.stringify(item)) > MAX_SUMMARY_BYTES) return false;
      const { client, tableName } = getDynamo();
      try {
        await client.send(
          new PutCommand({
            TableName: tableName,
            Item: item,
            ConditionExpression: 'attribute_not_exists(PK) OR #sv <= :sv',
            ExpressionAttributeNames: { '#sv': 'sourceVersion' },
            ExpressionAttributeValues: { ':sv': item.sourceVersion },
          }),
        );
        return true;
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) return false;
        throw toDataAccessError(err);
      }
    },

    postTransaction,
    postBatch,
    async recordEvents(apartmentId, events) {
      const { client, tableName } = getDynamo();
      let written = 0;
      for (const item of toOutboxItems(events, new Date().toISOString(), apartmentId)) {
        try {
          await client.send(new PutCommand({ TableName: tableName, Item: item, ConditionExpression: 'attribute_not_exists(PK)' }));
          written++;
        } catch (err) {
          if (err instanceof ConditionalCheckFailedException) continue;
          throw toDataAccessError(err);
        }
      }
      return written;
    },
  };
}

export const financeRepository: FinanceRepository = createFinanceRepository();
