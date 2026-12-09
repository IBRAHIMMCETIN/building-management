import type { Membership, Person, UnitDues } from '@/lib/api/adminEndpoints';

/*
 * Sakinler sekmesinin saf yardimcilari: daire borc satiri + guncel uyelikler + kisi rehberi
 * birlesimi, blok / borc filtresi ve Turkce harf duyarli anlik arama (web: units/unitRows.ts).
 */

export type DebtFilter = 'all' | 'overdue' | 'clear';
export const DEBT_FILTER_LABELS: Record<DebtFilter, string> = { all: 'Tümü', overdue: 'Gecikmede', clear: 'Borcu yok' };

export const DUES_STATUS_LABELS: Record<UnitDues['status'], string> = {
  overdue: 'Gecikmede',
  pending: 'Vadesi gelmedi',
  paid: 'Ödendi',
  advance: 'Avans',
  none: 'Tahakkuk yok',
};

export type ResidentPerson = {
  userId: string;
  fullName: string;
  relation: 'owner' | 'tenant';
  residesInUnit: boolean;
  phone?: string;
  email?: string;
};

export type ResidentUnitRow = {
  unitId: string;
  unitNumber: string;
  blockId: string;
  blockName?: string;
  /** "A Blok · Daire 7" (blok adi yoksa "Daire 7"). */
  label: string;
  balance: number;
  overdue: number;
  lateFee: number;
  daysOverdue: number;
  status: UnitDues['status'];
  ownerBalance: number;
  occupantBalance: number;
  lastPaymentDate?: string;
  /** Once malikler, sonra kiracilar; ayni iliskide ada gore. */
  people: ResidentPerson[];
};

export const RELATION_LABELS: Record<ResidentPerson['relation'], string> = { owner: 'Malik', tenant: 'Kiracı' };

const collator = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' });

export function buildResidentRows(input: {
  dues: readonly UnitDues[];
  memberships: readonly Membership[];
  people: readonly Person[];
  blockName: (blockId: string) => string | undefined;
}): ResidentUnitRow[] {
  const personById = new Map(input.people.map((p) => [p.userId, p]));
  const byUnit = new Map<string, ResidentPerson[]>();
  for (const m of input.memberships) {
    if (m.status !== 'active' || m.isCurrent === false) continue;
    const p = personById.get(m.userId);
    const list = byUnit.get(m.unitId) ?? [];
    list.push({
      userId: m.userId,
      fullName: p?.fullName ?? 'İsimsiz kişi',
      relation: m.relation,
      residesInUnit: !!m.residesInUnit,
      ...(p?.phone ? { phone: p.phone } : {}),
      ...(p?.email ? { email: p.email } : {}),
    });
    byUnit.set(m.unitId, list);
  }

  const rows = input.dues.map((d) => {
    const blockName = input.blockName(d.blockId);
    const people = (byUnit.get(d.unitId) ?? []).sort((a, b) => (a.relation === b.relation ? collator.compare(a.fullName, b.fullName) : a.relation === 'owner' ? -1 : 1));
    return {
      unitId: d.unitId,
      unitNumber: d.unitNumber,
      blockId: d.blockId,
      ...(blockName ? { blockName } : {}),
      label: blockName ? `${blockName} · Daire ${d.unitNumber}` : `Daire ${d.unitNumber}`,
      balance: d.balance,
      overdue: d.overdue,
      lateFee: d.lateFee,
      daysOverdue: d.daysOverdue,
      status: d.status,
      ownerBalance: d.owner.balance,
      occupantBalance: d.occupant.balance,
      ...(d.lastPaymentDate ? { lastPaymentDate: d.lastPaymentDate } : {}),
      people,
    };
  });
  return rows.sort((a, b) => collator.compare(a.blockName ?? a.blockId, b.blockName ?? b.blockId) || collator.compare(a.unitNumber, b.unitNumber));
}

/** Turkce kucuk harf + aksan / bosluk sadelestirme: "İPEK" ~ "ipek", "Şule" ~ "sule". */
export function normalizeSearch(text: string): string {
  return text
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export type ResidentFilters = { blockId?: string; debt: DebtFilter; query: string };

export const matchesDebt = (row: Pick<ResidentUnitRow, 'overdue' | 'balance'>, debt: DebtFilter): boolean =>
  debt === 'all' ? true : debt === 'overdue' ? row.overdue > 0 : row.balance <= 0;

/**
 * Arama: daire no ("7", "A7", "A Blok 7"), blok adi veya kisi adi. Sayisal sorgu daire numarasiyla
 * tam eslesir ("7" Daire 17'yi getirmez); metin sorgusu ifade olarak aranir ("b blok" A Blok'taki
 * "blok" kelimesine takilmaz).
 */
export function matchesQuery(row: Pick<ResidentUnitRow, 'unitNumber' | 'blockName' | 'label' | 'people'>, query: string): boolean {
  const q = normalizeSearch(query);
  if (!q) return true;
  if (/^\d+[a-z]?$/.test(q)) return normalizeSearch(row.unitNumber) === q;
  const haystack = normalizeSearch([row.label, `${row.blockName ?? ''} ${row.unitNumber}`, `${row.blockName?.[0] ?? ''}${row.unitNumber}`, ...row.people.map((p) => p.fullName)].join(' | '));
  return haystack.includes(q);
}

export function filterResidentRows(rows: readonly ResidentUnitRow[], f: ResidentFilters): ResidentUnitRow[] {
  return rows.filter((r) => (!f.blockId || r.blockId === f.blockId) && matchesDebt(r, f.debt) && matchesQuery(r, f.query));
}

export function debtCounts(rows: readonly ResidentUnitRow[]): Record<DebtFilter, number> {
  return { all: rows.length, overdue: rows.filter((r) => matchesDebt(r, 'overdue')).length, clear: rows.filter((r) => matchesDebt(r, 'clear')).length };
}

/** Maskeli deger (denetci gorunumu: "+90555***0101"): arama / kopyalama sunulmaz. */
export const isMasked = (value: string | undefined): boolean => !!value && value.includes('*');
