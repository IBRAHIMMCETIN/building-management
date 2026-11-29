import { describe, expect, it } from 'vitest';
import { DEFAULT_TAB, TABS, TAB_FEATURES, visibleFinanceTabs } from './financeTabs';

describe('Adim 4b: Finans sekmeleri (4 cekirdek + opsiyonel)', () => {
  it('Sade mod: yalnizca Aidat durumu (ilk), Hareketler, Tedarikçiler, Raporlar', () => {
    expect(visibleFinanceTabs(() => false).map((t) => t.label)).toEqual(['Aidat durumu', 'Hareketler', 'Tedarikçiler', 'Raporlar']);
    expect(DEFAULT_TAB).toBe('dues');
  });

  it('5 opsiyonel sekme ilgili anahtara bagli', () => {
    expect(TAB_FEATURES).toMatchObject({
      bank: 'finance.bankReconciliation',
      online: 'payments.online',
      former: 'finance.separatedLedgers',
      budget: 'finance.budget',
      closing: 'finance.periodClosing',
    });
  });

  it('Tam mod: tum sekmeler; tekil anahtar yalnizca kendi sekmesini acar', () => {
    expect(visibleFinanceTabs(() => true)).toHaveLength(TABS.length);
    expect(visibleFinanceTabs((k) => k === 'finance.budget').map((t) => t.id)).toEqual(['dues', 'transactions', 'payables', 'reports', 'budget']);
  });
});
