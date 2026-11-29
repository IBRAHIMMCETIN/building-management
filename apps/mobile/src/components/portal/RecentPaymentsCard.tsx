import { RECEIPT_METHOD_LABEL, latestValidReceipts } from '@bm/shared/api/portal';
import { formatDate } from '@bm/shared/dates';
import { errorMessage } from '@bm/shared/api/errors';
import { formatTRY } from '@bm/shared/money';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { ArrowRight, Receipt, ReceiptText } from '@/components/icons';
import { Alert, AppText, Button, Card, CardTitle, Skeleton } from '@/components/ui';
import { usePortalUnit } from '@/context/PortalUnitProvider';
import { useMyReceipts } from '@/hooks/usePortal';
import { endpoints } from '@/lib/api/endpoints';
import { openDocument } from '@/lib/openExternal';
import { useServices } from '@/services';
import { MIN_TOUCH, space } from '@/theme/tokens';
import { useTheme } from '@/theme/useTheme';
import { RefetchErrorBanner } from './RefetchErrorBanner';

/**
 * Son 3 odeme (web: components/portal/RecentPaymentsCard.tsx). Daire secimi / uyelik hatalarini borc
 * karti gosterdigi icin ilk yukleme hatasinda sessiz kalinir. Adim 4b: her satirda "Makbuz" (PDF imzali
 * linkle sistem goruntuleyicisinde acilir; Borçlarım ile ayni yol).
 */
export function RecentPaymentsCard() {
  const q = useMyReceipts();
  const router = useRouter();
  const { colors } = useTheme();
  const { api } = useServices();
  const { unitId } = usePortalUnit();
  const [pending, setPending] = useState<string | null>(null);
  const [docError, setDocError] = useState<string | null>(null);
  const openReceipt = (paymentId: string) => {
    setPending(paymentId);
    setDocError(null);
    openDocument(() => endpoints.myReceipt(api, paymentId, unitId))
      .catch((err: unknown) => setDocError(errorMessage(err)))
      .finally(() => setPending(null));
  };
  if (q.isError && !q.data) return null;
  const items = latestValidReceipts(q.data);

  return (
    <Card>
      <CardTitle icon={<Receipt size={20} color={colors.muted} aria-hidden />}>Son ödemeleriniz</CardTitle>
      {q.isError && q.data && <RefetchErrorBanner error={q.error} onRetry={() => void q.refetch()} />}
      {q.isPending ? (
        <View accessible accessibilityRole="progressbar" accessibilityLabel="Ödemeler yükleniyor" style={styles.gap2}>
          <Skeleton height={16} width="70%" />
          <Skeleton height={16} width="50%" />
        </View>
      ) : items.length === 0 ? (
        <AppText variant="small" tone="muted">
          Henüz kayıtlı ödemeniz yok.
        </AppText>
      ) : (
        <View>
          {items.map((p, i) => (
            <View key={p.paymentId} style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth * 2, borderTopColor: colors.border }]}>
              <View style={styles.flex} accessible accessibilityLabel={`${formatDate(p.paidAt)}, ${RECEIPT_METHOD_LABEL[p.method]}, ${formatTRY(p.amount)}`}>
                <AppText weight="medium">{formatDate(p.paidAt)}</AppText>
                <AppText variant="small" tone="muted">
                  {RECEIPT_METHOD_LABEL[p.method]}
                </AppText>
              </View>
              <AppText weight="semibold" tabular>
                {formatTRY(p.amount)}
              </AppText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${p.receiptNumber} numaralı makbuzu aç`}
                accessibilityState={{ busy: pending === p.paymentId, disabled: pending === p.paymentId }}
                disabled={pending === p.paymentId}
                onPress={() => openReceipt(p.paymentId)}
                style={({ pressed }) => [styles.receipt, { backgroundColor: pressed ? colors.surfaceMuted : 'transparent' }]}
              >
                {pending === p.paymentId ? <ActivityIndicator size="small" color={colors.accent} /> : <ReceiptText size={16} color={colors.accent} aria-hidden />}
                <AppText variant="small" tone="accent" weight="medium">
                  Makbuz
                </AppText>
              </Pressable>
            </View>
          ))}
        </View>
      )}
      {docError && <Alert tone="danger">{docError}</Alert>}
      <View style={[styles.footer, { borderTopColor: colors.border }]}>
        <Button variant="ghost" icon={ArrowRight} label="Tüm ödemeler ve borç ayrıntısı" onPress={() => router.navigate('/resident/dues')} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  gap2: { gap: space(2) },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space(3), minHeight: MIN_TOUCH, paddingVertical: space(2) },
  receipt: { minHeight: MIN_TOUCH, flexDirection: 'row', alignItems: 'center', gap: space(1.5), paddingHorizontal: space(2), borderRadius: 8 },
  footer: { borderTopWidth: StyleSheet.hairlineWidth * 2, paddingTop: space(2), marginHorizontal: -space(1) },
});
