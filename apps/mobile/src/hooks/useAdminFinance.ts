import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFeature } from '@/context/SiteFeaturesProvider';
import {
  type ApproveOffsetRequestInput,
  type BankDecisionInput,
  type MatchBankLineInput,
  type RecordExpenseInput,
  adminEndpoints,
  uploadInvoice,
} from '@/lib/api/adminEndpoints';
import type { PreparedPhoto } from '@/lib/photos';
import { useServices } from '@/services';
import { adminKeys, useAdminScope } from './useAdminOverview';

/*
 * Yonetim paneli Finans sekmesi sorgulari (web: hooks/useFinance.ts, useBank.ts, useRestructure.ts).
 * Yazma uclari yalnizca yazma rollerinde cagrilir (denetci dugmeleri hic gormez; API 403). Basarili
 * yazimdan sonra yonetim anahtarlari (Özet, hesaplar, kuyruklar) tazelenir.
 */

const EXPENSE_PAGE = 20;
const BANK_PAGE = 25;

export function useFinanceSummary() {
  const { api, apt, enabled } = useAdminScope();
  return useQuery({ queryKey: adminKeys.summary(apt), queryFn: ({ signal }) => adminEndpoints.financeSummary(api, signal), enabled, staleTime: 60_000 });
}

/** Aktif gider kalemleri (gider formu ve listede kalem adi). */
export function useExpenseAccounts() {
  const { api, apt, enabled } = useAdminScope();
  return useQuery({
    queryKey: adminKeys.accounts(apt, 'expense'),
    queryFn: ({ signal }) => adminEndpoints.financeAccounts(api, 'expense', signal).then((r) => r.items),
    enabled,
    staleTime: 10 * 60_000,
  });
}

/** Son giderler (yeniden eskiye, sayfali). */
export function useExpenses() {
  const { api, apt, enabled } = useAdminScope();
  return useInfiniteQuery({
    queryKey: adminKeys.expenses(apt),
    queryFn: ({ pageParam, signal }) => adminEndpoints.expenses(api, { limit: EXPENSE_PAGE, order: 'desc', ...(pageParam ? { cursor: pageParam } : {}) }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor,
    enabled,
  });
}

export type NewExpense = Omit<RecordExpenseInput, 'invoiceUpload'> & { receipt?: PreparedPhoto };

/** Fis fotografi ayni form icinde tekrar denemede yeniden yuklenmez (fotograf nesnesine bagli). */
const uploadedReceipts = new WeakMap<PreparedPhoto, { uploadId: string; fileName: string }>();

/**
 * Gider kaydi: fis varsa once imzali S3 linkine yuklenir (`uploadInvoice`), sonra idempotency
 * anahtariyla `POST /api/finance/expenses`. Ayni anahtarla tekrar gonderim ikinci kayit olusturmaz.
 */
export function useRecordExpense() {
  const { api, apt } = useAdminScope();
  const { rawFetch } = useServices();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ receipt, ...input }: NewExpense) => {
      let invoiceUpload = receipt ? uploadedReceipts.get(receipt) : undefined;
      if (receipt && !invoiceUpload) {
        invoiceUpload = await uploadInvoice(api, { blob: receipt.blob, fileName: `fis-${input.date}.jpg`, contentType: receipt.type, size: receipt.size }, rawFetch);
        uploadedReceipts.set(receipt, invoiceUpload);
      }
      return adminEndpoints.recordExpense(api, { ...input, ...(invoiceUpload ? { invoiceUpload } : {}) });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: adminKeys.all(apt) }),
  });
}

// ---------------------------------------------------------------------------
// Onaylar
// ---------------------------------------------------------------------------

/** Banka hesaplari (eslestirme kuyrugu hesap bazlidir); `finance.bankReconciliation` acik sitede. */
export function useBankAccounts() {
  const { api, apt, enabled } = useAdminScope();
  const on = useFeature('finance.bankReconciliation');
  return useQuery({ queryKey: adminKeys.bankAccounts(apt), queryFn: ({ signal }) => adminEndpoints.bankAccounts(api, signal).then((r) => r.items), enabled: enabled && on, staleTime: 10 * 60_000 });
}

/** Eslesmemis banka satirlari (en fazla bir sayfa; tumu web panelinde). */
export function useBankQueue(bankAccountId: string | undefined) {
  const { api, apt, enabled } = useAdminScope();
  return useQuery({
    queryKey: adminKeys.bankQueue(apt, bankAccountId ?? ''),
    queryFn: ({ signal }) => adminEndpoints.bankQueue(api, { bankAccountId: bankAccountId ?? '', status: 'unmatched', limit: BANK_PAGE }, signal),
    enabled: enabled && !!bankAccountId,
  });
}

export function useBankLineSuggestions(bankAccountId: string, lineId: string) {
  const { api, apt, enabled } = useAdminScope();
  return useQuery({
    queryKey: adminKeys.bankLine(apt, bankAccountId, lineId),
    queryFn: ({ signal }) => adminEndpoints.bankLineSuggestions(api, bankAccountId, lineId, signal),
    enabled: enabled && !!bankAccountId && !!lineId,
  });
}

export function useBankLineActions(lineId: string) {
  const { api, apt } = useAdminScope();
  const qc = useQueryClient();
  const settle = { onSettled: () => qc.invalidateQueries({ queryKey: adminKeys.all(apt) }) };
  return {
    match: useMutation({ mutationFn: (input: MatchBankLineInput) => adminEndpoints.matchBankLine(api, lineId, input), ...settle }),
    ignore: useMutation({ mutationFn: (input: BankDecisionInput) => adminEndpoints.ignoreBankLine(api, lineId, input), ...settle }),
  };
}

/** Bekleyen sakin mahsup talepleri; `finance.advanceOffset` acik sitede (kapaliysa API 403). */
export function useOffsetRequests() {
  const { api, apt, enabled } = useAdminScope();
  const on = useFeature('finance.advanceOffset');
  return useQuery({
    queryKey: adminKeys.offsetRequests(apt),
    queryFn: ({ signal }) => adminEndpoints.offsetRequests(api, 'pending', signal).then((r) => r.items),
    enabled: enabled && on,
  });
}

export function useOffsetRequestActions(requestId: string) {
  const { api, apt } = useAdminScope();
  const qc = useQueryClient();
  const settle = { onSettled: () => qc.invalidateQueries({ queryKey: adminKeys.all(apt) }) };
  return {
    approve: useMutation({ mutationFn: (input: ApproveOffsetRequestInput) => adminEndpoints.approveOffsetRequest(api, requestId, input), ...settle }),
    reject: useMutation({ mutationFn: (reason: string) => adminEndpoints.rejectOffsetRequest(api, requestId, reason), ...settle }),
  };
}
