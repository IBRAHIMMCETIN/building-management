import { RESIDENT_OPTIONAL_KEYS } from '@bm/shared/features/catalog';
import { RESIDENT_MORE, residentMoreFor } from './nav';

describe('Adim 4b: mobil "Diğer" sekmesi', () => {
  it('her "Diğer" ogesi bir opsiyonel sakin modulune bagli (web residentNav ile ayni)', () => {
    expect(RESIDENT_MORE.map((i) => [i.key, i.feature])).toEqual([
      ['ziyaretci', 'modules.gate'],
      ['rezervasyon', 'modules.reservations'],
      ['oylamalar', 'modules.pollsAssemblies'],
      ['genel-kurul', 'modules.pollsAssemblies'],
      ['tuketim', 'modules.meters'],
      ['ihale', 'modules.tenders'],
    ]);
    for (const i of RESIDENT_MORE) expect(RESIDENT_OPTIONAL_KEYS).toContain(i.feature);
  });

  it('tum opsiyonel moduller kapaliyken liste bos: alt menude yalnizca 4 cekirdek sekme kalir', () => {
    expect(residentMoreFor(true, undefined, () => false)).toEqual([]);
    expect(residentMoreFor(false, undefined, () => false)).toEqual([]);
  });

  it('tek modul acikken yalnizca o ogeler; Genel Kurul yalnizca malike', () => {
    expect(residentMoreFor(true, undefined, (k) => k === 'modules.meters').map((i) => i.key)).toEqual(['tuketim']);
    expect(residentMoreFor(false, undefined, (k) => k === 'modules.pollsAssemblies').map((i) => i.key)).toEqual(['oylamalar']);
  });
});
