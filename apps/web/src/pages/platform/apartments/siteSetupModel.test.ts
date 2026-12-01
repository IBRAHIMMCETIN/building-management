import { describe, expect, it } from 'vitest';
import { emptySetupDraft, letterBlocks, parseBlockNames, toSetupInput, validateStep } from './siteSetupModel';

const filled = () => ({ ...emptySetupDraft(), name: ' Lale Sitesi ', district: 'Kayapınar', line1: 'Kayapınar Cd. 12', managerName: 'Ahmet  Yılmaz', managerEmail: 'Ahmet@Ornek.com ' });

describe('Adim 6-1: site kurulum sihirbazi modeli', () => {
  it('harfle blok uretir (Turkce alfabe, 1-29)', () => {
    expect(letterBlocks(3)).toEqual(['A Blok', 'B Blok', 'C Blok']);
    expect(letterBlocks(0)).toEqual(['A Blok']);
    expect(letterBlocks(100)).toHaveLength(29);
    expect(letterBlocks(4)[3]).toBe('Ç Blok');
  });

  it('blok adlari satir / virgulle ayrilir, bosluklar sadelesir', () => {
    expect(parseBlockNames('A Blok\n\n B   Blok , C Blok;D')).toEqual(['A Blok', 'B Blok', 'C Blok', 'D']);
  });

  it('adim dogrulamasi: zorunlu alanlar, posta kodu, tekrar eden blok, yonetici e-postasi', () => {
    expect(validateStep('site', emptySetupDraft())).toMatchObject({ name: expect.any(String), district: expect.any(String), line1: expect.any(String) });
    expect(validateStep('site', { ...filled(), postalCode: '123' })).toMatchObject({ postalCode: expect.any(String) });
    expect(validateStep('blocks', { ...filled(), blocksText: 'A Blok\na blok' }).blocks).toMatch(/tekrar/);
    expect(validateStep('blocks', { ...filled(), blocksText: '  ' }).blocks).toBeDefined();
    expect(validateStep('manager', { ...filled(), managerEmail: 'yok' }).managerEmail).toBeDefined();
    expect(validateStep('manager', { ...filled(), inviteManager: false, managerEmail: 'yok' })).toEqual({});
    expect(validateStep('review', filled())).toEqual({});
    expect(validateStep('site', { ...filled(), city: 'Atlantis' })).toMatchObject({ city: 'İl seçin.' });
    expect(validateStep('site', { ...filled(), district: 'Karşıyaka' })).toMatchObject({ district: 'İlçe seçin.' });
  });

  it('istek govdesi: kirpilmis alanlar, kucuk harf e-posta, yonetici istege bagli', () => {
    const input = toSetupInput(filled(), 'req-1');
    expect(input).toMatchObject({
      requestId: 'req-1',
      name: 'Lale Sitesi',
      address: { line1: 'Kayapınar Cd. 12', district: 'Kayapınar', city: 'Diyarbakır' },
      blocks: ['A Blok', 'B Blok', 'C Blok', 'D Blok'],
      manager: { fullName: 'Ahmet Yılmaz', email: 'ahmet@ornek.com' },
    });
    expect(input.address).not.toHaveProperty('postalCode');
    expect(toSetupInput({ ...filled(), inviteManager: false }, 'r')).not.toHaveProperty('manager');
    // Kucuk harf / bosluk farki resmi yazima cevrilir.
    expect(toSetupInput({ ...filled(), city: ' diyarbakır ', district: 'kayapınar' }, 'r').address).toMatchObject({ city: 'Diyarbakır', district: 'Kayapınar' });
  });
});
