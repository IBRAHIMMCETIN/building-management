import type { Membership, Person, UnitDues } from '@/lib/api/adminEndpoints';
import { buildResidentRows, debtCounts, filterResidentRows, isMasked, matchesQuery, normalizeSearch } from './residents';

const party = (balance: number, overdue: number) => ({ balance, overdue });
const dues = (unitId: string, unitNumber: string, blockId: string, balance: number, overdue: number, over: Partial<UnitDues> = {}): UnitDues =>
  ({ unitId, unitNumber, blockId, owner: party(0, 0), occupant: party(balance, overdue), balance, overdue, lateFee: 0, daysOverdue: overdue > 0 ? 20 : 0, status: overdue > 0 ? 'overdue' : balance > 0 ? 'pending' : 'paid', ...over }) as UnitDues;
const member = (userId: string, unitId: string, relation: 'owner' | 'tenant', over: Partial<Membership> = {}): Membership =>
  ({ userId, unitId, relation, residesInUnit: relation === 'tenant', status: 'active', isCurrent: true, ...over }) as Membership;

const PEOPLE: Person[] = [
  { userId: 'ayse', fullName: 'Ayşe Yılmaz', phone: '+905551112233' },
  { userId: 'ipek', fullName: 'İPEK Şahin', email: 'ipek@example.com' },
  { userId: 'mehmet', fullName: 'Mehmet Kaya' },
];
const BLOCKS: Record<string, string> = { a: 'A Blok', b: 'B Blok' };

const rows = buildResidentRows({
  dues: [dues('u17', '17', 'a', 0, 0), dues('u7', '7', 'a', 300_000, 150_000), dues('ub2', '2', 'b', 50_000, 0), dues('ux', '3', 'x', 0, 0)],
  memberships: [
    member('ayse', 'u7', 'tenant'),
    member('mehmet', 'u7', 'owner'),
    member('ipek', 'ub2', 'owner'),
    member('eski', 'u17', 'tenant', { status: 'inactive', isCurrent: false }),
    member('bilinmeyen', 'u17', 'owner'),
  ],
  people: PEOPLE,
  blockName: (id) => BLOCKS[id],
});

describe('daire satirlari', () => {
  it('blok ve daire no (sayi duyarli) sirasi; blok adi etiket; bilinmeyen blokta yalniz daire', () => {
    expect(rows.map((r) => r.label)).toEqual(['A Blok · Daire 7', 'A Blok · Daire 17', 'B Blok · Daire 2', 'Daire 3']);
  });

  it('kisiler: guncel uyelikler, once malik; rehberde olmayan kisi adsiz; eski uyelik yok', () => {
    const u7 = rows.find((r) => r.unitId === 'u7');
    expect(u7?.people.map((p) => [p.fullName, p.relation])).toEqual([
      ['Mehmet Kaya', 'owner'],
      ['Ayşe Yılmaz', 'tenant'],
    ]);
    expect(u7?.people[1]?.phone).toBe('+905551112233');
    expect(rows.find((r) => r.unitId === 'u17')?.people.map((p) => p.fullName)).toEqual(['İsimsiz kişi']);
  });
});

describe('arama ve filtreler', () => {
  it('Turkce harf duyarsiz normalize', () => {
    expect(normalizeSearch('  İPEK   Şahin ')).toBe('ipek sahin');
    expect(normalizeSearch('IŞIK')).toBe('isik');
  });

  it('sayisal sorgu daire numarasiyla tam eslesir; blok + no ve kisi adi', () => {
    const ids = (q: string) => rows.filter((r) => matchesQuery(r, q)).map((r) => r.unitId);
    expect(ids('7')).toEqual(['u7']);
    expect(ids('a7')).toEqual(['u7']);
    expect(ids('A Blok 17')).toEqual(['u17']);
    expect(ids('ipek')).toEqual(['ub2']);
    expect(ids('ayse yil')).toEqual(['u7']);
    expect(ids('b blok')).toEqual(['ub2']);
    expect(ids('')).toHaveLength(4);
  });

  it('borc filtresi, blok ve sayilar', () => {
    expect(debtCounts(rows)).toEqual({ all: 4, overdue: 1, clear: 2 });
    expect(filterResidentRows(rows, { debt: 'overdue', query: '' }).map((r) => r.unitId)).toEqual(['u7']);
    expect(filterResidentRows(rows, { debt: 'clear', query: '' }).map((r) => r.unitId)).toEqual(['u17', 'ux']);
    expect(filterResidentRows(rows, { blockId: 'b', debt: 'all', query: '' }).map((r) => r.unitId)).toEqual(['ub2']);
    expect(filterResidentRows(rows, { blockId: 'a', debt: 'clear', query: 'mehmet' })).toEqual([]);
  });

  it('maskeli iletisim degeri', () => {
    expect(isMasked('+90555***2233')).toBe(true);
    expect(isMasked('+905551112233')).toBe(false);
    expect(isMasked(undefined)).toBe(false);
  });
});
