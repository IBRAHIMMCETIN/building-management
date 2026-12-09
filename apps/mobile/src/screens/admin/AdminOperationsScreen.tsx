import { errorMessage } from '@bm/shared/api/errors';
import { DISPLAY_STATUS_LABELS, displayStatus } from '@bm/shared/api/announcements';
import { formatDate } from '@bm/shared/dates';
import { CATEGORY_LABELS, PRIORITY_LABELS } from '@bm/shared/tickets/model';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Megaphone, Plus, Wrench } from '@/components/icons';
import { Alert, AppText, Button, Card, ChipGroup, EmptyState, ListRow, LoadingBlock, Screen } from '@/components/ui';
import { useAdminAnnouncements, useSiteBlocks } from '@/hooks/useAdminAnnouncements';
import { adminKeys, useAdminScope, useTicketBoard } from '@/hooks/useAdminOverview';
import { useSiteLabels, workKeys } from '@/hooks/useWork';
import {
  ANNOUNCEMENT_FILTER_LABELS,
  type AnnouncementFilter,
  type OperationsTab,
  type TicketFilter,
  announcementCounts,
  audienceText,
  filterAnnouncements,
  ticketFilterOptions,
  ticketsFor,
} from '@/lib/admin/operations';
import { space } from '@/theme/tokens';

/*
 * Yonetim "İşlemler" sekmesi (web: pages/admin/tickets/TicketsPage.tsx pano gorunumu,
 * announcements/AnnouncementsPage.tsx): Arıza & Talepler (pano sutunlari, ayrintiya gecis) ve
 * Duyurular (yayinda / taslak / gecmis, yeni duyuru). Denetci: "Yeni duyuru" cizilmez; ayrinti
 * ekranlari da salt okunurdur.
 */
export function AdminOperationsScreen({ initialTab = 'tickets' }: { initialTab?: OperationsTab }) {
  const queryClient = useQueryClient();
  const { apt } = useAdminScope();
  const [tab, setTab] = useState<OperationsTab>(initialTab);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        queryClient.refetchQueries({ queryKey: adminKeys.all(apt), type: 'active' }),
        queryClient.refetchQueries({ queryKey: workKeys.all(apt), type: 'active' }),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <Screen title="İşlemler" refreshing={refreshing} onRefresh={() => void refresh()}>
      <ChipGroup
        label="İşlem türü"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'tickets', label: 'Arıza & Talepler' },
          { value: 'announcements', label: 'Duyurular' },
        ]}
      />
      {tab === 'tickets' ? <TicketsSection /> : <AnnouncementsSection />}
    </Screen>
  );
}

function TicketsSection() {
  const router = useRouter();
  const board = useTicketBoard();
  const labels = useSiteLabels();
  const [filter, setFilter] = useState<TicketFilter>('open');

  if (board.isPending) return <LoadingBlock label="Talepler yükleniyor" lines={4} />;
  if (board.isError) {
    return (
      <Card>
        <Alert tone="danger">{`Talepler okunamadı: ${errorMessage(board.error)}`}</Alert>
        <Button variant="secondary" label="Tekrar dene" onPress={() => void board.refetch()} />
      </Card>
    );
  }
  const items = ticketsFor(board.data, filter);
  const where = (t: (typeof items)[number]) =>
    t.location.kind === 'unit' ? (labels.unitLabel(t.location.unitId) ?? 'Daire') : t.location.area;

  return (
    <View style={styles.section}>
      {(board.data.overdueCount > 0 || board.data.urgentOpenCount > 0) && (
        <Alert tone="warning">{`Süresi geçen: ${board.data.overdueCount} · Açık acil: ${board.data.urgentOpenCount}`}</Alert>
      )}
      <ChipGroup label="Talep durumu" size="compact" value={filter} onChange={setFilter} options={ticketFilterOptions(board.data)} />
      {items.length === 0 ? (
        <EmptyState icon={Wrench} title="Bu durumda talep yok" />
      ) : (
        <View style={styles.list}>
          {items.map((t) => (
            <ListRow
              key={t.ticketId}
              title={t.title}
              subtitle={[`${t.number} · ${CATEGORY_LABELS[t.category]}`, where(t), PRIORITY_LABELS[t.priority], t.overdue ? 'Süresi geçti' : null].filter(Boolean).join(' · ')}
              onPress={() => router.push({ pathname: '/admin/ticket/[id]', params: { id: t.ticketId } })}
            />
          ))}
        </View>
      )}
      <AppText variant="small" tone="muted">
        {`Son 30 günde ${board.data.closedLast30Days} talep kapandı. Kapanan ve iptal edilen talepler web panelindedir.`}
      </AppText>
    </View>
  );
}

function AnnouncementsSection() {
  const router = useRouter();
  const { canWrite } = useAdminScope();
  const list = useAdminAnnouncements();
  const blocks = useSiteBlocks();
  const [filter, setFilter] = useState<AnnouncementFilter>('active');
  const blockName = (id: string) => blocks.data?.find((b) => b.blockId === id)?.name;

  const header = canWrite && (
    <Button icon={Plus} label="Yeni duyuru" onPress={() => router.push('/admin/announcement/new')} />
  );
  if (list.isPending) {
    return (
      <View style={styles.section}>
        {header}
        <LoadingBlock label="Duyurular yükleniyor" lines={4} />
      </View>
    );
  }
  if (list.isError) {
    return (
      <View style={styles.section}>
        {header}
        <Card>
          <Alert tone="danger">{`Duyurular okunamadı: ${errorMessage(list.error)}`}</Alert>
          <Button variant="secondary" label="Tekrar dene" onPress={() => void list.refetch()} />
        </Card>
      </View>
    );
  }
  const counts = announcementCounts(list.data);
  const items = filterAnnouncements(list.data, filter);
  const options = (['active', 'draft', 'past'] as const).map((f) => ({ value: f, label: ANNOUNCEMENT_FILTER_LABELS[f], count: counts[f] }));

  return (
    <View style={styles.section}>
      {header}
      <ChipGroup label="Duyuru durumu" size="compact" value={filter} onChange={setFilter} options={options} />
      {items.length === 0 ? (
        <EmptyState icon={Megaphone} title="Bu bölümde duyuru yok" />
      ) : (
        <View style={styles.list}>
          {items.map((a) => (
            <ListRow
              key={a.announcementId}
              title={a.title}
              subtitle={[DISPLAY_STATUS_LABELS[displayStatus(a)], a.status === 'draft' ? null : formatDate(a.publishAt), audienceText(a.blockIds, blockName), a.whatsapp ? 'WhatsApp' : null]
                .filter(Boolean)
                .join(' · ')}
              onPress={() => router.push({ pathname: '/admin/announcement/[id]', params: { id: a.announcementId } })}
            />
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space(3) },
  list: { gap: space(2) },
});
