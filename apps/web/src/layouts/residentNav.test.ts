import { describe, expect, it } from 'vitest';
import { PRIMARY_TABS, RESIDENT_NAV, isMoreActive, residentNavFor, splitResidentNav } from './residentNav';

describe('sakin menusu: alt sekmeler ve "Diğer"', () => {
  it('ilk dort oge alt cubukta, kalanlar cekmecede', () => {
    const { primary, more } = splitResidentNav();
    expect(primary.map((n) => n.label)).toEqual(['Ana Sayfa', 'Borçlarım', 'Talepler', 'Duyurular']);
    expect(more.map((n) => n.to)).toEqual(['/app/ziyaretci', '/app/rezervasyon', '/app/oylamalar', '/app/genel-kurul', '/app/tuketim', '/app/ihale']);
    expect(primary.length + more.length).toBe(RESIDENT_NAV.length);
  });

  it('Genel Kurul yalnizca malik uyeligi olana gorunur (kiraci menude gormez)', () => {
    expect(residentNavFor(true).map((n) => n.to)).toContain('/app/genel-kurul');
    expect(residentNavFor(false).map((n) => n.to)).not.toContain('/app/genel-kurul');
    expect(residentNavFor(false)).toHaveLength(RESIDENT_NAV.length - 1);
    expect(splitResidentNav(residentNavFor(false)).more.map((n) => n.to)).toEqual(['/app/ziyaretci', '/app/rezervasyon', '/app/oylamalar', '/app/tuketim', '/app/ihale']);
  });

  it('Adim 4b: cekirdek 4 sekme disindaki her oge bir opsiyonel module bagli', () => {
    expect(RESIDENT_NAV.filter((n) => n.feature).map((n) => [n.to, n.feature])).toEqual([
      ['/app/ziyaretci', 'modules.gate'],
      ['/app/rezervasyon', 'modules.reservations'],
      ['/app/oylamalar', 'modules.pollsAssemblies'],
      ['/app/genel-kurul', 'modules.pollsAssemblies'],
      ['/app/tuketim', 'modules.meters'],
      ['/app/ihale', 'modules.tenders'],
    ]);
    expect(RESIDENT_NAV.slice(0, PRIMARY_TABS).every((n) => !n.feature)).toBe(true);
  });

  it('Adim 4b: tum opsiyonel moduller kapaliyken "Diğer" cekmecesi yok, 4 cekirdek sekme kalir', () => {
    const visible = residentNavFor(true).filter((n) => !n.feature);
    const { primary, more } = splitResidentNav(visible);
    expect(primary.map((n) => n.label)).toEqual(['Ana Sayfa', 'Borçlarım', 'Talepler', 'Duyurular']);
    expect(more).toEqual([]);
  });

  it('cekmeceye tek oge kalacaksa hepsi cubukta gosterilir', () => {
    const five = RESIDENT_NAV.slice(0, PRIMARY_TABS + 1);
    expect(splitResidentNav(five).more).toEqual([]);
    expect(splitResidentNav(five).primary).toHaveLength(PRIMARY_TABS + 1);
  });

  it('"Diğer" yalnizca cekmecedeki sayfa veya alt sayfasi acikken aktif', () => {
    const { more } = splitResidentNav();
    expect(isMoreActive('/app/rezervasyon', more)).toBe(true);
    expect(isMoreActive('/app/ziyaretci/abc', more)).toBe(true);
    expect(isMoreActive('/app/oylamalar/poll-1', more)).toBe(true);
    expect(isMoreActive('/app/genel-kurul/asm-1', more)).toBe(true);
    expect(isMoreActive('/app/ziyaretciler', more)).toBe(false);
    expect(isMoreActive('/app/dues', more)).toBe(false);
    expect(isMoreActive('/app', more)).toBe(false);
  });
});
