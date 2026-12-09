import { type Announcement, DISPLAY_STATUS_LABELS, displayStatus, whatsAppBadges } from '@bm/shared/api/announcements';
import { errorMessage } from '@bm/shared/api/errors';
import { formatDateTime } from '@bm/shared/dates';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Archive, Pencil, Send } from '@/components/icons';
import { Alert, AppText, Badge, type BadgeTone, Button, Card, CardTitle, LoadingBlock, Screen } from '@/components/ui';
import { useAdminAnnouncement, useAnnouncementActions, useAnnouncementWhatsApp, useSiteBlocks } from '@/hooks/useAdminAnnouncements';
import { useAdminScope } from '@/hooks/useAdminOverview';
import { audienceText } from '@/lib/admin/operations';
import { InfoRow } from '@/screens/staff/WorkUi';
import { radii, space } from '@/theme/tokens';
import { useTheme } from '@/theme/useTheme';

const STATUS_TONE: Record<ReturnType<typeof displayStatus>, BadgeTone> = { draft: 'neutral', scheduled: 'accent', published: 'success', expired: 'neutral', archived: 'neutral' };

/**
 * Duyuru ayrintisi (web: announcements/AnnouncementDialog.tsx salt okunur gorunumu + eylemler):
 * icerik, hedef, tarihler, WhatsApp teslim ozeti; taslakta Düzenle / Yayınla, yayindakinde Arşivle
 * (onayli). Denetci: eylem yok.
 */
export function AnnouncementDetailScreen({ id }: { id: string }) {
  const q = useAdminAnnouncement(id);
  if (q.isPending) {
    return (
      <Screen>
        <LoadingBlock label="Duyuru yükleniyor" lines={5} />
      </Screen>
    );
  }
  if (q.isError) {
    return (
      <Screen>
        <Card>
          <Alert tone="danger">{errorMessage(q.error)}</Alert>
          <Button variant="secondary" label="Tekrar dene" onPress={() => void q.refetch()} />
        </Card>
      </Screen>
    );
  }
  return <Detail announcement={q.data} onRefresh={() => q.refetch()} />;
}

function Detail({ announcement: a, onRefresh }: { announcement: Announcement; onRefresh: () => Promise<unknown> }) {
  const router = useRouter();
  const { colors } = useTheme();
  const { canWrite } = useAdminScope();
  const blocks = useSiteBlocks();
  const act = useAnnouncementActions();
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const status = displayStatus(a);
  const blockName = (bid: string) => blocks.data?.find((b) => b.blockId === bid)?.name;
  const error = act.approve.error ?? act.archive.error;
  const busy = act.approve.isPending || act.archive.isPending;

  const refresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <Screen refreshing={refreshing} onRefresh={() => void refresh()}>
      <Card>
        <View style={styles.badges}>
          <Badge tone={STATUS_TONE[status]} label={DISPLAY_STATUS_LABELS[status]} />
          {!!a.urgent && <Badge tone="danger" label="Acil" />}
        </View>
        <AppText variant="heading" weight="semibold" accessibilityRole="header">
          {a.title}
        </AppText>
        <View style={[styles.body, { backgroundColor: colors.surfaceMuted }]}>
          <AppText variant="small" selectable>
            {a.body}
          </AppText>
        </View>
        <View style={styles.gap2}>
          <InfoRow label="Hedef" value={audienceText(a.blockIds, blockName)} />
          {a.status !== 'draft' && <InfoRow label="Yayın" value={formatDateTime(a.publishAt)} />}
          {!!a.expiresAt && <InfoRow label="Bitiş" value={formatDateTime(a.expiresAt)} />}
          <InfoRow label="WhatsApp" value={a.whatsapp ? 'Evet' : 'Hayır'} />
        </View>
      </Card>

      <WhatsAppCard announcement={a} />

      {canWrite && (a.status === 'draft' || a.status === 'published') && (
        <Card>
          <CardTitle>İşlemler</CardTitle>
          {a.status === 'draft' && (
            <View style={styles.row}>
              <Button
                icon={Send}
                label="Yayınla"
                loading={act.approve.isPending}
                disabled={busy}
                onPress={() => act.approve.mutate({ id: a.announcementId, version: a.version })}
              />
              <Button
                variant="secondary"
                icon={Pencil}
                label="Düzenle"
                disabled={busy}
                onPress={() => router.push({ pathname: '/admin/announcement/[id]/edit', params: { id: a.announcementId } })}
              />
            </View>
          )}
          {a.status === 'published' &&
            (confirmArchive ? (
              <>
                <AppText variant="small">Duyuru sakinlerin listesinden kaldırılır. Arşivlensin mi?</AppText>
                <View style={styles.row}>
                  <Button
                    variant="danger"
                    icon={Archive}
                    label="Evet, arşivle"
                    loading={act.archive.isPending}
                    onPress={() => act.archive.mutate({ id: a.announcementId, version: a.version }, { onSuccess: () => setConfirmArchive(false) })}
                  />
                  <Button variant="ghost" label="Vazgeç" disabled={busy} onPress={() => setConfirmArchive(false)} />
                </View>
              </>
            ) : (
              <Button variant="secondary" icon={Archive} label="Arşivle" disabled={busy} onPress={() => setConfirmArchive(true)} />
            ))}
          {error && <Alert tone="danger">{errorMessage(error)}</Alert>}
          {act.approve.isSuccess && <Alert tone="success">Duyuru yayınlandı.</Alert>}
        </Card>
      )}
    </Screen>
  );
}

function WhatsAppCard({ announcement }: { announcement: Announcement }) {
  const q = useAnnouncementWhatsApp(announcement);
  // Sorgu kapaliysa (WhatsApp ozelligi kapali / istenmemis / taslak) kart cizilmez.
  if (!announcement.whatsapp || announcement.status === 'draft' || (q.fetchStatus === 'idle' && q.isPending)) return null;
  return (
    <Card>
      <CardTitle>WhatsApp teslimi</CardTitle>
      {q.isPending && <LoadingBlock label="Teslim özeti yükleniyor" lines={1} />}
      {q.isError && (
        <AppText variant="small" tone="muted">
          Teslim özeti şu an okunamadı.
        </AppText>
      )}
      {q.data &&
        (q.data.summary.total === 0 ? (
          <AppText variant="small" tone="muted">
            Henüz gönderim yok.
          </AppText>
        ) : (
          <View style={styles.badges}>
            {whatsAppBadges(q.data.summary).map((b) => (
              <Badge key={b.key} tone={b.tone} label={b.label} />
            ))}
          </View>
        ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: space(1.5) },
  body: { borderRadius: radii.md, padding: space(3) },
  gap2: { gap: space(2) },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
});
