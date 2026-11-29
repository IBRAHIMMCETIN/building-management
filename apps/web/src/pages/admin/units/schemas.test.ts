import { describe, expect, it } from 'vitest';
import { NEW_BLOCK, createUnitSchema, inviteContact, inviteSchema } from './schemas';

const base = { blockId: 'b1', newBlockName: '', number: '5', type: 'flat', floor: '', grossAreaM2: '85,5', landShareNumerator: '', landShareDenominator: '' };

describe('createUnitSchema', () => {
  it('virgullu m2 ve bos opsiyonel alanlari donusturur', () => {
    const r = createUnitSchema.parse({ ...base, floor: '-1' });
    expect(r).toMatchObject({ grossAreaM2: 85.5, floor: -1, landShareNumerator: undefined });
  });

  it('zorunlu alanlar ve sinirlar', () => {
    const r = createUnitSchema.safeParse({ ...base, number: ' ', grossAreaM2: '', floor: '2.5' });
    const paths = r.error?.issues.map((i) => i.path[0]);
    expect(paths).toEqual(expect.arrayContaining(['number', 'grossAreaM2', 'floor']));
  });

  it('arsa payi pay/payda birlikte ve pay <= payda', () => {
    expect(createUnitSchema.safeParse({ ...base, landShareNumerator: '24' }).error?.issues[0]?.path).toEqual(['landShareDenominator']);
    expect(createUnitSchema.safeParse({ ...base, landShareNumerator: '500', landShareDenominator: '480' }).success).toBe(false);
    expect(createUnitSchema.parse({ ...base, landShareNumerator: '24', landShareDenominator: '480' })).toMatchObject({
      landShareNumerator: 24,
      landShareDenominator: 480,
    });
  });

  it('yeni blok secildiyse ad zorunlu', () => {
    expect(createUnitSchema.safeParse({ ...base, blockId: NEW_BLOCK }).error?.issues[0]?.path).toEqual(['newBlockName']);
    expect(createUnitSchema.safeParse({ ...base, blockId: NEW_BLOCK, newBlockName: 'A Blok' }).success).toBe(true);
  });
});

describe('inviteSchema', () => {
  const invite = { fullName: 'Ayşe Yılmaz', email: ' Ayse@Site.COM ', relation: 'tenant', startDate: '2026-11-07', residesInUnit: false, shareNumerator: '', shareDenominator: '' };

  it('e-postayi normalize eder', () => {
    expect(inviteSchema.parse(invite).email).toBe('ayse@site.com');
  });

  it('gecersiz e-posta, kisa ad, gecersiz tarih', () => {
    const r = inviteSchema.safeParse({ ...invite, email: 'x', fullName: 'A', startDate: '2026-13-01' });
    expect(r.error?.issues.map((i) => i.path[0])).toEqual(expect.arrayContaining(['email', 'fullName', 'startDate']));
  });

  it('malikte hisse payi kontrol edilir, kiracida yok sayilir', () => {
    expect(inviteSchema.safeParse({ ...invite, relation: 'owner', shareNumerator: '1' }).success).toBe(false);
    expect(inviteSchema.safeParse({ ...invite, relation: 'tenant', shareNumerator: '1' }).success).toBe(true);
    expect(inviteSchema.parse({ ...invite, relation: 'owner', shareNumerator: '1', shareDenominator: '2' })).toMatchObject({
      shareNumerator: 1,
      shareDenominator: 2,
    });
  });
});

describe('Adim 5c - sakin davetinde telefon', () => {
  const base = { fullName: 'Ayşe Yılmaz', email: '', phone: '', relation: 'tenant', startDate: '2026-11-07', residesInUnit: false, shareNumerator: '', shareDenominator: '' };

  it('telefon veya e-postadan en az biri gerekli', () => {
    const r = inviteSchema.safeParse(base);
    expect(r.error?.issues).toEqual([expect.objectContaining({ path: ['phone'] })]);
  });

  it('yalnizca telefonla davet: E.164 gonderilir, e-posta gonderilmez', () => {
    const v = inviteSchema.parse({ ...base, phone: '+90 532 123 45 67' });
    expect(inviteContact(v)).toEqual({ phone: '+905321234567' });
  });

  it('gecersiz telefon reddedilir; e-posta + telefon birlikte gonderilir', () => {
    expect(inviteSchema.safeParse({ ...base, phone: '0212 123 45 67', email: 'a@b.co' }).error?.issues).toEqual([expect.objectContaining({ path: ['phone'] })]);
    const v = inviteSchema.parse({ ...base, phone: '05321234567', email: ' A@B.co ' });
    expect(inviteContact(v)).toEqual({ email: 'a@b.co', phone: '+905321234567' });
  });

  it('telefon alani verilmezse (eski form) e-postayla davet calisir', () => {
    const { phone: _phone, ...withoutPhone } = base;
    expect(inviteContact(inviteSchema.parse({ ...withoutPhone, email: 'a@b.co' }))).toEqual({ email: 'a@b.co' });
  });
});
