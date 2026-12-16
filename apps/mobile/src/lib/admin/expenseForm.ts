import { ApiError } from '@bm/shared/api/errors';
import { formatTRY, parseTRYToKurus } from '@bm/shared/money';
import type { RecordExpenseInput } from '@/lib/api/adminEndpoints';

/*
 * Mobil gider formu (web: pages/admin/finance/ExpenseDialog.tsx + schemas.ts `expenseSchema`). Alan
 * kurallari API ile ayni (aciklama 200, tedarikci 120, fatura no 60 karakter). Tutar metin olarak
 * kurusa cevrilir (kayan nokta yok): "1.500,50" -> 150050. Kaynak yalnizca kasa / banka (pesin);
 * vadeli (tedarikci borcu) gider web panelindedir.
 */

export type ExpenseShareKey = 'equal' | 'area' | 'land_share';

export type ExpenseFormValues = {
  expenseAccountId: string;
  creditAccountId: string;
  amount: string;
  date: string;
  description: string;
  supplier: string;
  invoiceNumber: string;
  /** Sakin gider grafiginde dairelere bolunme anahtari (yalnizca gosterim; borc yazilmaz). */
  distributionKey: ExpenseShareKey;
};

/** Web ExpenseDialog `SHARE_KEYS` ile ayni secenekler. */
export const EXPENSE_SHARE_KEYS: readonly { value: ExpenseShareKey; label: string }[] = [
  { value: 'equal', label: 'Eşit' },
  { value: 'area', label: 'Metrekare' },
  { value: 'land_share', label: 'Arsa payı' },
];
export type ExpenseField = keyof ExpenseFormValues;
export type ExpenseErrors = Partial<Record<ExpenseField, string>>;

export const EXPENSE_FIELDS: readonly ExpenseField[] = ['expenseAccountId', 'creditAccountId', 'amount', 'date', 'description', 'supplier', 'invoiceNumber', 'distributionKey'];

export const initialExpenseForm = (today: string, creditAccountId = ''): ExpenseFormValues => ({
  expenseAccountId: '',
  creditAccountId,
  amount: '',
  date: today,
  description: '',
  supplier: '',
  invoiceNumber: '',
  distributionKey: 'equal',
});

export function expenseFormErrors(v: ExpenseFormValues, today: string): ExpenseErrors {
  const e: ExpenseErrors = {};
  if (!v.expenseAccountId) e.expenseAccountId = 'Gider kalemi seçin.';
  if (!v.creditAccountId) e.creditAccountId = 'Ödemenin yapıldığı kasa / banka hesabını seçin.';
  if (parseTRYToKurus(v.amount) === null) e.amount = 'Geçerli bir tutar girin (örnek: 1.500,50).';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) e.date = 'Tarih seçin.';
  else if (v.date > today) e.date = 'Gelecek tarihli gider girilemez.';
  const description = v.description.trim();
  if (!description) e.description = 'Açıklama gerekli.';
  else if (description.length > 200) e.description = 'Açıklama en fazla 200 karakter olabilir.';
  if (v.supplier.trim().length > 120) e.supplier = 'Tedarikçi en fazla 120 karakter olabilir.';
  if (v.invoiceNumber.trim().length > 60) e.invoiceNumber = 'Fatura no en fazla 60 karakter olabilir.';
  return e;
}

/** Gecerli formdan API girdisi (bos istege bagli alanlar gonderilmez). Gecersizse null. */
export function toExpenseInput(v: ExpenseFormValues, idempotencyKey: string): Omit<RecordExpenseInput, 'invoiceUpload'> | null {
  const amount = parseTRYToKurus(v.amount);
  if (amount === null) return null;
  const supplier = v.supplier.trim();
  const invoiceNumber = v.invoiceNumber.trim();
  return {
    idempotencyKey,
    expenseAccountId: v.expenseAccountId,
    creditAccountId: v.creditAccountId,
    amount,
    date: v.date,
    description: v.description.trim(),
    ...(supplier ? { supplier } : {}),
    ...(invoiceNumber ? { invoiceNumber } : {}),
    // Esit varsayilandir (API); yalnizca m2 / arsa payi gonderilir.
    ...(v.distributionKey !== 'equal' ? { distributionKey: v.distributionKey } : {}),
  };
}

/**
 * API hatasini forma yansitir: alan hatasi (`field`) ilgili alana, yetersiz bakiye tutara (kaynak
 * hesabin bakiyesiyle). Eslesmezse null (genel hata olarak gosterilir).
 */
export function expenseApiError(err: unknown, source?: { name: string; balance: number }): ExpenseErrors | null {
  if (!(err instanceof ApiError)) return null;
  if (err.code === 'insufficient_funds') {
    return { amount: `${source?.name ?? 'Hesap'} bakiyesi yetersiz${source ? ` (mevcut: ${formatTRY(source.balance)})` : ''}. Farklı kaynak seçin.` };
  }
  const field = err.field as ExpenseField | undefined;
  if (field && (EXPENSE_FIELDS as readonly string[]).includes(field)) return { [field]: err.message };
  return null;
}
