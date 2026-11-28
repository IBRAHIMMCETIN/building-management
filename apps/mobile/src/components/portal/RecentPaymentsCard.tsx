import { RECEIPT_METHOD_LABEL, latestValidReceipts } from '@bm/shared/api/portal';
import { formatDate } from '@bm/shared/dates';
import { formatTRY } from '@bm/shared/money';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { ArrowRight, Receipt } from '@/components/icons';
import { AppText, Button, Card, CardTitle, Skeleton } from '@/components/ui';
import { useMyReceipts } from '@/hooks/usePortal';
import { MIN_TOUCH, space } from '@/theme/tokens';
import { useTheme } from '@/theme/useTheme';
import { RefetchErrorBanner } from './RefetchErrorBanner';

/**
 * Son 3 odeme (web: components/portal/RecentPaymentsCard.tsx). Daire secimi / uyelik hatalarini borc
 * karti gosterdigi icin ilk yukleme hatasinda sessiz kalinir.
 */
export function RecentPaymentsCard() {
  const q = useMyReceipts();
  const router = useRouter();
  const { colors } = useTheme();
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
            <View
              key={p.paymentId}
              accessible
              accessibilityLabel={`${formatDate(p.paidAt)}, ${RECEIPT_METHOD_LABEL[p.method]}, ${formatTRY(p.amount)}`}
              style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth * 2, borderTopColor: colors.border }]}
            >
              <View style={styles.flex}>
                <AppText weight="medium">{formatDate(p.paidAt)}</AppText>
                <AppText variant="small" tone="muted">
                  {RECEIPT_METHOD_LABEL[p.method]}
                </AppText>
              </View>
              <AppText weight="semibold" tabular>
                {formatTRY(p.amount)}
              </AppText>
            </View>
          ))}
        </View>
      )}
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
  footer: { borderTopWidth: StyleSheet.hairlineWidth * 2, paddingTop: space(2), marginHorizontal: -space(1) },
});
