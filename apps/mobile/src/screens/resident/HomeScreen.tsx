import { awaitsMyConfirmation } from '@bm/shared/api/tickets';
import { formatDate, formatDateTime } from '@bm/shared/dates';
import { formatTRY } from '@bm/shared/money';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { ArrowRight, CircleCheck, Megaphone, Plus, TriangleAlert, Wrench } from '@/components/icons';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { BankTransferCard } from '@/components/portal/BankTransferCard';
import { ExpenseDonutCard } from '@/components/portal/ExpenseDonutCard';
import { PayOnlineButton } from '@/components/portal/PayOnlineButton';
import { PortalQueryState } from '@/components/portal/PortalQueryState';
import { RecentPaymentsCard } from '@/components/portal/RecentPaymentsCard';
import { RefetchErrorBanner } from '@/components/portal/RefetchErrorBanner';
import { PortalStatusBadge } from '@/components/portal/PortalStatusBadge';
import { AppText, Button, Card, CardTitle, LoadingBlock, Screen, Skeleton } from '@/components/ui';
import { useAuth } from '@/context/AuthProvider';
import { portalKeys, useMyAnnouncements, useMyOpenTickets, useMyPaymentReference, useMySummary } from '@/hooks/usePortal';
import { MIN_TOUCH, radii, space, withAlpha } from '@/theme/tokens';
import { useTheme } from '@/theme/useTheme';

/**
 * Online odeme yokken not (web ile ayni): IBAN / havale yalnizca havale karti gercekten gorunuyorsa (IBAN
 * girilmis) anilir; bilgi yuklenirken not beklenir (`false`), okunamazsa ya da IBAN yoksa yalnizca elden.
 */
function usePayHint(): string | false {
  const ref = useMyPaymentReference();
  if (ref.isPending) return false;
  return ref.data?.bank ? "Ödemenizi IBAN'a havale / EFT ile veya yöneticinize elden yapabilirsiniz." : 'Ödemenizi yöneticinize elden yapabilirsiniz.';
}

/**
 * Adim 3 - "Borcunuz" karti (web: ResidentHomePage DebtCard): tek bakista buyuk tutar, durum, gecikme
 * uyarisi ya da son odeme gunu. Sakin ekraninda muhasebe terimi kullanilmaz (cari, tahakkuk, mahsup...).
 */
function DebtCard() {
  const summary = useMySummary();
  const router = useRouter();
  const { colors } = useTheme();
  const payHint = usePayHint();

  if (summary.isPending) return <LoadingBlock label="Borç bilgisi yükleniyor" />;
  if (!summary.data) return <PortalQueryState error={summary.error} onRetry={() => void summary.refetch()} />;

  const s = summary.data;
  const clear = s.debt === 0;

  return (
    <Card>
      {summary.isError && <RefetchErrorBanner error={summary.error} onRetry={() => void summary.refetch()} />}
      <View style={styles.between}>
        <View style={styles.flex}>
          <CardTitle>Borcunuz</CardTitle>
          <AppText variant="small" tone="muted">
            {`${s.unitLabel} · ${s.relationLabel}`}
          </AppText>
        </View>
        <PortalStatusBadge status={s.status} />
      </View>

      {clear ? (
        <View style={[styles.clearBox, { backgroundColor: withAlpha(colors.success, 0.1) }]}>
          <CircleCheck size={32} color={colors.success} aria-hidden />
          <View style={styles.flex}>
            <AppText variant="heading" weight="semibold" tone="success">
              Borcunuz yok
            </AppText>
            {s.advance > 0 && (
              <AppText variant="small" tone="success">
                {`${formatTRY(s.advance)} fazla ödemeniz var; sonraki aidatlarınızdan düşülecek.`}
              </AppText>
            )}
          </View>
        </View>
      ) : (
        <View style={styles.gap2}>
          <AppText variant="display" weight="bold" tabular accessibilityLabel={`Borcunuz ${formatTRY(s.debt)}`} testID="debt-amount">
            {formatTRY(s.debt)}
          </AppText>
          {s.overdueAmount > 0 ? (
            <View style={[styles.warnBox, { backgroundColor: withAlpha(colors.warning, 0.1) }]} accessibilityRole="alert">
              <TriangleAlert size={16} color={colors.warning} aria-hidden style={styles.iconTop} />
              <AppText variant="small" tone="warning" style={styles.flex}>
                {`${formatTRY(s.overdueAmount)} tutarın son ödeme günü ${s.daysOverdue} gün önce geçti.` +
                  (s.accruedLateFee > 0 ? ` Gecikme bedeli bugüne kadar ${formatTRY(s.accruedLateFee)}; ayın 1'inde borcunuza eklenir.` : ' Gecikme bedeli eklenebilir.')}
              </AppText>
            </View>
          ) : s.nextDue ? (
            <AppText variant="small" tone="muted">
              {'Son ödeme günü: '}
              <AppText variant="small" weight="semibold">
                {formatDate(s.nextDue.dueDate)}
              </AppText>
            </AppText>
          ) : null}
          <PayOnlineButton hint={payHint} />
        </View>
      )}

      <View style={[styles.footer, { borderTopColor: colors.border }]}>
        <Button variant="ghost" icon={ArrowRight} label="Borç ayrıntısı" onPress={() => router.navigate('/resident/dues')} />
      </View>
    </Card>
  );
}

/** Buyuk, tek dokunusla "Arıza bildir" (web: ReportFaultButton; ekranin tek birincil eylemi). */
function ReportFaultButton() {
  const router = useRouter();
  return <Button size="large" block icon={Wrench} label="Arıza bildir" onPress={() => router.push('/resident/tickets/new')} />;
}

/** Acik talep sayisi ve onayini bekleyenler (web: tickets/MyTicketsCard.tsx). */
function MyTicketsCard() {
  const list = useMyOpenTickets();
  const router = useRouter();
  const { colors } = useTheme();
  const items = list.data?.items ?? [];
  const waiting = items.filter(awaitsMyConfirmation).length;

  return (
    <Card>
      <CardTitle icon={<Wrench size={20} color={colors.muted} aria-hidden />}>Arıza / Talep</CardTitle>
      {list.isError && list.data && <RefetchErrorBanner error={list.error} onRetry={() => void list.refetch()} />}
      {list.isPending ? (
        <Skeleton height={20} width="50%" />
      ) : !list.data ? (
        <AppText variant="small" tone="muted">
          Talepler şu an yüklenemedi.
        </AppText>
      ) : (
        <AppText variant="small">
          {items.length === 0 ? 'Açık talebiniz yok.' : `${items.length} açık talep`}
          {waiting > 0 && (
            <AppText variant="small" weight="medium" tone="success">
              {` · ${waiting} talep onayınızı bekliyor`}
            </AppText>
          )}
        </AppText>
      )}
      <View style={styles.wrap}>
        <Button variant="secondary" icon={Plus} label="Arıza bildir" onPress={() => router.push('/resident/tickets/new')} />
        <Button variant="ghost" icon={ArrowRight} label="Taleplerim" onPress={() => router.navigate('/resident/tickets')} />
      </View>
    </Card>
  );
}

/** Son 3 duyuru; daire/uyelik hatalari borc kartinda gosterildigi icin burada sessiz kalinir. */
function LatestAnnouncementsCard() {
  const list = useMyAnnouncements();
  const router = useRouter();
  const { colors } = useTheme();
  if (list.isError && !list.data) return null;

  return (
    <Card>
      <CardTitle icon={<Megaphone size={20} color={colors.muted} aria-hidden />}>Son duyurular</CardTitle>
      {list.isError && list.data && <RefetchErrorBanner error={list.error} onRetry={() => void list.refetch()} />}
      {list.isPending ? (
        <View accessible accessibilityRole="progressbar" accessibilityLabel="Duyurular yükleniyor" style={styles.gap2}>
          <Skeleton height={16} width="70%" />
          <Skeleton height={16} width="50%" />
        </View>
      ) : !list.data || list.data.length === 0 ? (
        <AppText variant="small" tone="muted">
          Güncel duyuru yok.
        </AppText>
      ) : (
        <View>
          {list.data.slice(0, 3).map((a, i) => (
            <Pressable
              key={a.announcementId}
              accessibilityRole="button"
              accessibilityLabel={`${a.title}, ${formatDateTime(a.publishAt)}`}
              accessibilityHint="Duyurunun tamamını açar"
              onPress={() => router.push({ pathname: '/resident/announcements/[id]', params: { id: a.announcementId } })}
              style={({ pressed }) => [styles.annRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth * 2, borderTopColor: colors.border }, pressed && { backgroundColor: colors.surfaceMuted }]}
            >
              <AppText weight="medium">{a.title}</AppText>
              <AppText variant="small" tone="muted">
                {formatDateTime(a.publishAt)}
              </AppText>
            </Pressable>
          ))}
        </View>
      )}
      <View style={[styles.footer, { borderTopColor: colors.border }]}>
        <Button variant="ghost" icon={ArrowRight} label="Tüm duyurular" onPress={() => router.navigate('/resident/announcements')} />
      </View>
    </Card>
  );
}

/**
 * Sakin ana sayfasi (web: pages/resident/ResidentHomePage.tsx; ayni icerik ve sira, teknolojiyi az
 * kullanan sakin icin tek bakista):
 *  1. Borcunuz  2. Arıza bildir  3. Havale / EFT (IBAN ve referans kodu kopyala)
 *  4. Aidatınız nereye gidiyor? (`resident.expenseChart` aciksa)  5. Son ödemeleriniz  6. Son duyurular
 *  7. Arıza / Talep ozeti. Asagi cekince tum kartlar yenilenir.
 */
export function HomeScreen() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await queryClient.refetchQueries({ queryKey: portalKeys.all(user?.apartmentId ?? '', user?.sub ?? ''), type: 'active' });
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <Screen title="Hoş geldiniz" refreshing={refreshing} onRefresh={() => void refresh()}>
      <DebtCard />
      <ReportFaultButton />
      <BankTransferCard />
      <ExpenseDonutCard />
      <RecentPaymentsCard />
      <LatestAnnouncementsCard />
      <MyTicketsCard />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  between: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: space(3) },
  iconTop: { marginTop: 2 },
  gap2: { gap: space(2) },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(2) },
  clearBox: { flexDirection: 'row', alignItems: 'center', gap: space(3), borderRadius: radii.md, paddingHorizontal: space(4), paddingVertical: space(4) },
  warnBox: { flexDirection: 'row', alignItems: 'flex-start', gap: space(2), borderRadius: radii.md, paddingHorizontal: space(3), paddingVertical: space(2) },
  footer: { borderTopWidth: StyleSheet.hairlineWidth * 2, paddingTop: space(2), marginHorizontal: -space(1) },
  annRow: { minHeight: MIN_TOUCH, paddingVertical: space(2), gap: 2, justifyContent: 'center' },
});
