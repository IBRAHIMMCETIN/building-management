import { errorMessage } from '@bm/shared/api/errors';
import { formatTRY } from '@bm/shared/money';
import { type UseQueryResult, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { CircleCheck, Megaphone, Receipt } from '@/components/icons';
import { StatTile } from '@/components/portal/StatTile';
import { Alert, AppText, Badge, type BadgeTone, Button, Card, CardTitle, ListRow, LoadingBlock, Screen } from '@/components/ui';
import { adminKeys, useAdminScope, useFinanceDashboard, usePendingPlanRequests, useTicketBoard } from '@/hooks/useAdminOverview';
import { useOpenWebPanel } from '@/hooks/useOpenWebPanel';
import { type PendingItem, buildPendingItems, formatPct, formatPeriod, meterPct } from '@/lib/admin/overview';
import { type FinanceDashboard, type TicketBoard, openTicketCount } from '@/lib/api/adminEndpoints';
import { radii, space } from '@/theme/tokens';
import { useTheme } from '@/theme/useTheme';

/*
 * Yonetim "Özet" sekmesi (web: pages/admin/DashboardPage.tsx KpiStrip + PendingCard): bu ay tahsilat
 * orani, gecikmis alacak, kasa / banka, acik talep ve bekleyen isler. Finans ozeti ve talep panosu
 * ayri sorgulardir: biri okunamazsa yalnizca onun karti hata gosterir. Borclu adi yoktur (toplam ve
 * daire sayisi). Denetci: hizli islemler cizilmez, yapilandirma talepleri sorgulanmaz.
 */
export function AdminOverviewScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { apt, canWrite } = useAdminScope();
  const finance = useFinanceDashboard();
  const board = useTicketBoard();
  const plans = usePendingPlanRequests();
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await queryClient.refetchQueries({ queryKey: adminKeys.all(apt), type: 'active' });
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <Screen title="Özet" refreshing={refreshing} onRefresh={() => void refresh()}>
      {canWrite && (
        <View style={styles.actions}>
          <Button variant="secondary" icon={Receipt} label="Gider ekle" onPress={() => router.push('/admin/expense/new')} />
          <Button variant="secondary" icon={Megaphone} label="Duyuru yayınla" onPress={() => router.push('/admin/announcement/new')} />
        </View>
      )}
      <FinanceCards q={finance} />
      <TicketCard q={board} onOpen={() => router.push('/admin/operations')} />
      <PendingCard finance={finance} board={board} plans={canWrite ? plans : undefined} />
    </Screen>
  );
}

function SourceError({ title, error, onRetry }: { title: string; error: unknown; onRetry: () => void }) {
  return (
    <Card>
      <Alert tone="danger">{`${title}: ${errorMessage(error)}`}</Alert>
      <Button variant="secondary" label="Tekrar dene" onPress={onRetry} />
    </Card>
  );
}

function FinanceCards({ q }: { q: UseQueryResult<FinanceDashboard> }) {
  if (q.isPending) {
    return (
      <Card>
        <LoadingBlock label="Finans göstergeleri yükleniyor" />
      </Card>
    );
  }
  if (q.isError) return <SourceError title="Finans göstergeleri okunamadı" error={q.error} onRetry={() => void q.refetch()} />;
  const x = q.data;
  return (
    <>
      <CollectionCard month={x.thisMonth} />
      <Card>
        <CardTitle>Gecikmiş alacak</CardTitle>
        <AppText variant="display" weight="bold" tabular accessibilityLabel={`Gecikmiş alacak: ${formatTRY(x.overdue)}`}>
          {formatTRY(x.overdue)}
        </AppText>
        <AppText variant="small" tone="muted">
          {x.overdueUnitCount > 0 ? `${x.overdueUnitCount} dairede vadesi geçmiş borç` : 'Vadesi geçmiş borç yok'}
        </AppText>
        {x.accruedLateFees > 0 && (
          <AppText variant="small" tone="muted">
            {`İşlemiş gecikme tazminatı: ${formatTRY(x.accruedLateFees)}`}
          </AppText>
        )}
      </Card>
      <Card>
        <CardTitle>Kasa ve banka</CardTitle>
        <View style={styles.tiles}>
          <StatTile label="Kasa" value={formatTRY(x.funds.cash)} />
          <StatTile label="Banka" value={formatTRY(x.funds.bank)} />
          <StatTile label="Toplam" value={formatTRY(x.funds.total)} />
        </View>
      </Card>
    </>
  );
}

function CollectionCard({ month }: { month: FinanceDashboard['thisMonth'] }) {
  const { colors } = useTheme();
  const rate = month.collectionRatePct;
  const value = rate === undefined ? formatTRY(month.collected) : formatPct(rate);
  return (
    <Card>
      <CardTitle>{`${formatPeriod(month.period)} tahsilatı`}</CardTitle>
      <AppText variant="display" weight="bold" tabular>
        {value}
      </AppText>
      {rate !== undefined && (
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel="Bu ay tahsilat oranı"
          accessibilityValue={{ min: 0, max: 100, now: meterPct(rate), text: formatPct(rate) }}
          style={[styles.track, { backgroundColor: colors.surfaceMuted }]}
        >
          <View style={[styles.fill, { width: `${meterPct(rate)}%`, backgroundColor: colors.accent }]} />
        </View>
      )}
      <AppText variant="small" tone="muted">
        {month.charged > 0 ? `Aidat ${formatTRY(month.charged)} · tahsil ${formatTRY(month.collected)}` : 'Bu ay henüz aidat oluşturulmadı'}
      </AppText>
    </Card>
  );
}

function TicketCard({ q, onOpen }: { q: UseQueryResult<TicketBoard>; onOpen: () => void }) {
  if (q.isPending) {
    return (
      <Card>
        <LoadingBlock label="Talepler yükleniyor" lines={2} />
      </Card>
    );
  }
  if (q.isError) return <SourceError title="Talepler okunamadı" error={q.error} onRetry={() => void q.refetch()} />;
  const open = openTicketCount(q.data);
  const details = [q.data.overdueCount > 0 ? `${q.data.overdueCount} süresi geçen` : null, q.data.urgentOpenCount > 0 ? `${q.data.urgentOpenCount} acil` : null].filter(Boolean);
  return (
    <Card>
      <CardTitle>Açık talep</CardTitle>
      <AppText variant="display" weight="bold" tabular accessibilityLabel={`Açık talep: ${open}`}>
        {String(open)}
      </AppText>
      <AppText variant="small" tone="muted">
        {details.length ? details.join(' · ') : `Son 30 günde ${q.data.closedLast30Days} talep kapandı`}
      </AppText>
      <Button variant="ghost" label="Talepleri gör" onPress={onOpen} />
    </Card>
  );
}

const TONE_BADGE: Record<PendingItem['tone'], BadgeTone> = { danger: 'danger', warning: 'warning', info: 'neutral' };

type PendingProps = {
  finance: UseQueryResult<FinanceDashboard>;
  board: UseQueryResult<TicketBoard>;
  /** Yalnizca yazma rolleri; denetcide verilmez. */
  plans?: UseQueryResult<number>;
};

function PendingCard({ finance, board, plans }: PendingProps) {
  const router = useRouter();
  const openWeb = useOpenWebPanel();
  const { colors } = useTheme();
  const loading = finance.isPending && board.isPending;
  const items = buildPendingItems({ dashboard: finance.data, board: board.data, planRequestsPending: plans?.data });
  const failed = [finance.isError ? 'finans' : null, board.isError ? 'talepler' : null, plans?.isError ? 'yapılandırma talepleri' : null].filter(Boolean);

  const open = (item: PendingItem) => {
    const t = item.target;
    if (t.kind === 'web') openWeb(t.path);
    else if (t.params) router.push({ pathname: t.href, params: t.params });
    else router.push(t.href);
  };

  return (
    <Card>
      <CardTitle>Bekleyen işler</CardTitle>
      {loading ? (
        <LoadingBlock label="Bekleyen işler yükleniyor" lines={2} />
      ) : (
        <>
          {items.length === 0 && failed.length === 0 && (
            <View style={styles.empty}>
              <CircleCheck size={20} color={colors.success} aria-hidden />
              <AppText variant="small" tone="muted">
                Bekleyen iş yok.
              </AppText>
            </View>
          )}
          <View style={styles.list}>
            {items.map((item) => (
              <ListRow
                key={item.key}
                title={item.label}
                external={item.target.kind === 'web'}
                accessibilityHint={item.target.kind === 'web' ? 'Uygulama içi tarayıcıda web panelini açar' : undefined}
                onPress={() => open(item)}
                trailing={<Badge tone={TONE_BADGE[item.tone]} label={String(item.count)} />}
              />
            ))}
          </View>
          {failed.length > 0 && <Alert tone="warning">{`Bazı bekleyen işler okunamadı (${failed.join(', ')}). Aşağı çekerek yenileyin.`}</Alert>}
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  track: { height: 8, borderRadius: radii.full, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: radii.full },
  list: { gap: space(2) },
  empty: { flexDirection: 'row', alignItems: 'center', gap: space(2) },
});
