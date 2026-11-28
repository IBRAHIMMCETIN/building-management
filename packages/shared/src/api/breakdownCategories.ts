/**
 * Gelir / gider dagilimlarinin sabit kalemleri (bagimsiz dosya: hicbir sey import etmez, API'nin
 * esitlik testi dogrudan okuyabilsin). API ayni listeleri `apps/api/src/modules/portal/expenseBreakdown.ts`
 * (gider kategorileri) ve `apps/api/src/modules/finance/dashboardBreakdown.ts` (gelir gruplari) icinde
 * tutar; esitligi `apps/api/test/genel-bakis-dashboard.test.ts` dogrular.
 */

/** Adim 3 sakin gider grafigi ve yonetici Genel Bakis gider kategorileri (sabit sira). */
export const EXPENSE_CATEGORIES = ['electricity', 'water', 'heating', 'cleaning', 'maintenance', 'security', 'garden', 'other'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

/** Yonetici Genel Bakis gelir gruplari (sabit sira). */
export const INCOME_GROUPS = ['dues', 'late_fee', 'heating', 'fixtures', 'other'] as const;
export type IncomeGroup = (typeof INCOME_GROUPS)[number];

export const INCOME_GROUP_LABELS: Readonly<Record<IncomeGroup, string>> = {
  dues: 'Aidat',
  late_fee: 'Gecikme tazminatı',
  heating: 'Isınma / yakıt',
  fixtures: 'Demirbaş',
  other: 'Diğer gelirler',
};
