import { ApiError } from '@bm/shared/api/errors';
import { expenseApiError, expenseFormErrors, initialExpenseForm, toExpenseInput } from './expenseForm';
import { allocationText, bankLineSummary, confidenceLabel, offsetDecisionErrors, parseFinanceTab, suggestionCovers, toApproveInput } from './finance';

const TODAY = '2026-12-09';
const valid = { ...initialExpenseForm(TODAY, 'cash'), expenseAccountId: 'exp-1', amount: '1.500,50', description: ' Asansör bakımı ' };

describe('gider formu', () => {
  it('zorunlu alanlar, tutar bicimi ve gelecek tarih', () => {
    expect(Object.keys(expenseFormErrors(initialExpenseForm(TODAY), TODAY)).sort()).toEqual(['amount', 'creditAccountId', 'description', 'expenseAccountId']);
    expect(expenseFormErrors(valid, TODAY)).toEqual({});
    expect(expenseFormErrors({ ...valid, amount: '12,345' }, TODAY).amount).toBeDefined();
    expect(expenseFormErrors({ ...valid, amount: '0' }, TODAY).amount).toBeDefined();
    expect(expenseFormErrors({ ...valid, date: '2026-12-10' }, TODAY).date).toBe('Gelecek tarihli gider girilemez.');
    expect(expenseFormErrors({ ...valid, description: 'x'.repeat(201) }, TODAY).description).toMatch('200');
  });

  it('API girdisi: TL metni kuruşa (kayan nokta yok), bos istege bagli alanlar gonderilmez', () => {
    expect(toExpenseInput(valid, 'k-1')).toEqual({ idempotencyKey: 'k-1', expenseAccountId: 'exp-1', creditAccountId: 'cash', amount: 150050, date: TODAY, description: 'Asansör bakımı' });
    expect(toExpenseInput({ ...valid, amount: '0,1', supplier: ' Kone ', invoiceNumber: 'A-1' }, 'k')).toMatchObject({ amount: 10, supplier: 'Kone', invoiceNumber: 'A-1' });
    expect(toExpenseInput({ ...valid, amount: 'abc' }, 'k')).toBeNull();
    // Sakin payi anahtari: esit varsayilan (gonderilmez); m2 / arsa payi gonderilir.
    expect(initialExpenseForm(TODAY).distributionKey).toBe('equal');
    expect(toExpenseInput({ ...valid, distributionKey: 'area' }, 'k')).toMatchObject({ distributionKey: 'area' });
    expect(toExpenseInput({ ...valid, distributionKey: 'land_share' }, 'k')).toMatchObject({ distributionKey: 'land_share' });
  });

  it('API hatasi: yetersiz bakiye tutara, alan hatasi ilgili alana', () => {
    const funds = new ApiError(422, { error: 'insufficient_funds', message: 'Kasa/banka bakiyesi bu gider icin yetersiz' });
    expect(expenseApiError(funds, { name: 'Kasa', balance: 10_000 })?.amount).toMatch(/^Kasa bakiyesi yetersiz \(mevcut: .*100,00\)/);
    expect(expenseApiError(new ApiError(400, { error: 'validation', message: 'Gecersiz tarih', field: 'date' }))).toEqual({ date: 'Gecersiz tarih' });
    expect(expenseApiError(new ApiError(500, { error: 'internal', message: 'x' }))).toBeNull();
    expect(expenseApiError(new Error('x'))).toBeNull();
  });
});

describe('finans onaylari', () => {
  const s = (confidence: number, amounts: number[]) => ({
    kind: 'payer' as const,
    confidence,
    reasons: [],
    allocations: amounts.map((amount, i) => ({ accountId: `a${i}`, unitId: `u${i}`, liableParty: 'occupant' as const, amount, unitLabel: `Daire ${i + 7}`, partyLabel: 'Kiracı', former: false })),
  });

  it('sekme parametresi', () => {
    expect(parseFinanceTab('approvals')).toBe('approvals');
    expect(parseFinanceTab(undefined)).toBe('expenses');
  });

  it('oneri metinleri ve guven bandi', () => {
    expect(confidenceLabel(1)).toEqual({ label: 'Referans kodu', tone: 'success' });
    expect(confidenceLabel(0.9)).toEqual({ label: 'Yüksek eşleşme %90', tone: 'accent' });
    expect(confidenceLabel(0.6).tone).toBe('warning');
    expect(allocationText(s(0.9, [100, 50]))).toBe('Daire 7 (Kiracı) +1 daire');
    expect(bankLineSummary({ suggestion: s(0.92, [100]) })).toBe('Öneri: Daire 7 (Kiracı) · %92');
    expect(bankLineSummary({})).toBe('Öneri yok');
    expect(suggestionCovers(s(1, [100, 50]), 150)).toBe(true);
    expect(suggestionCovers(s(1, [100]), 150)).toBe(false);
  });

  it('mahsup karari: ret gerekcesi zorunlu; onayda tutar talebi asamaz, muvafakat aciklamasi', () => {
    const v = { amount: '750,00', reason: '', consent: false, consentNote: '' };
    expect(offsetDecisionErrors(v, 75_000, 'reject')).toEqual({ reason: 'Ret gerekçesi en az 5 karakter olmalı.' });
    expect(offsetDecisionErrors(v, 75_000, 'approve')).toEqual({});
    expect(offsetDecisionErrors({ ...v, amount: '800' }, 75_000, 'approve').amount).toBe('Onaylanan tutar talep tutarını aşamaz.');
    expect(offsetDecisionErrors({ ...v, consent: true }, 75_000, 'approve').consentNote).toBeDefined();
    expect(toApproveInput(v, 75_000)).toEqual({});
    expect(toApproveInput({ ...v, amount: '500', reason: 'Kısmi onay', consent: true, consentNote: 'Malik yazılı onay verdi' }, 75_000)).toEqual({
      amount: 50_000,
      reason: 'Kısmi onay',
      consent: { thirdParty: true, note: 'Malik yazılı onay verdi' },
    });
  });
});
