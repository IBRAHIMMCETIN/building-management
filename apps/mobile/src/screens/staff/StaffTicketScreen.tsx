import { errorMessage } from '@bm/shared/api/errors';
import type { Ticket } from '@bm/shared/api/tickets';
import type { TicketEvent } from '@bm/shared/api/tickets';
import { formatDateTime } from '@bm/shared/dates';
import { ACTION_LABELS, CATEGORY_LABELS, EVENT_LABELS, STATUS_LABELS, TRANSITIONS, type TransitionAction, noteRequired } from '@bm/shared/tickets/model';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Clock, ListChecks, Send, UserCheck, UserPlus, Wrench } from '@/components/icons';
import { Alert, AppText, Button, Card, CardTitle, ChipGroup, ListRow, LoadingBlock, Screen, TextField } from '@/components/ui';
import { useAssigneeNames, useAssignees, useSiteLabels, useStaffTicket, useTicketActions } from '@/hooks/useWork';
import { workEndpoints } from '@/lib/api/workEndpoints';
import { PhotoPicker } from '@/components/tickets/PhotoPicker';
import type { PreparedPhoto } from '@/lib/photos';
import { useServices } from '@/services';
import { radii, space } from '@/theme/tokens';
import { useTheme } from '@/theme/useTheme';
import { PriorityBadge, SlaBadge, TicketStatusBadge } from '@/components/tickets/TicketBadges';
import { EstimateCard, InfoRow, PhotoLinks, TitleIcon, whereText } from './WorkUi';

const isTransition = (a: string): a is TransitionAction => (TRANSITIONS as readonly string[]).includes(a);
/** Fotograf eklenebilen gecisler (web TransitionDialog). */
const WITH_PHOTOS: readonly TransitionAction[] = ['start', 'hold', 'resolve'];

/**
 * Ayrintiyi goren: `staff` bina gorevlisi (ustlen), `manager` apartman yoneticisi / yonetim firmasi
 * (gorevli ata, aciklama zorunlulugu yonetici kurali), `observer` denetci (salt okunur: gecis, atama,
 * tahmin ve yorum yok).
 */
export type TicketViewer = 'staff' | 'manager' | 'observer';

/**
 * Talep ayrintisi - gorevli ve yonetim paneli (web: pages/admin/tickets/TicketDetailPanel.tsx):
 * bilgiler, ustlenme / gorevli atama, durum gecisleri (not + once / sonra fotograf), tahmini tutar
 * notu, yorum / ic not, zaman cizelgesi (fotograflar imzali linkle). Gecisleri ve yetkiyi API
 * belirler (`actions`, `canAssign`, `canEstimate`); denetci icin yazma bilesenleri hic cizilmez.
 */
export function StaffTicketScreen({ id, viewer = 'staff' }: { id: string; viewer?: TicketViewer }) {
  const detail = useStaffTicket(id);
  if (detail.isPending) {
    return (
      <Screen>
        <LoadingBlock label="Talep yükleniyor" lines={5} />
      </Screen>
    );
  }
  if (detail.isError) {
    return (
      <Screen>
        <Card>
          <Alert tone="danger">{errorMessage(detail.error)}</Alert>
          <Button variant="secondary" label="Tekrar dene" onPress={() => void detail.refetch()} />
        </Card>
      </Screen>
    );
  }
  // Kimlige gore anahtar: surum degisince (yenileme, 409) form taslaklari ve bilgi notlari korunur.
  return <TicketDetail key={detail.data.ticket.ticketId} ticket={detail.data.ticket} events={detail.data.events} viewer={viewer} onRefresh={() => detail.refetch()} />;
}

function TicketDetail({ ticket, events, viewer, onRefresh }: { ticket: Ticket; events: TicketEvent[]; viewer: TicketViewer; onRefresh: () => Promise<unknown> }) {
  const { colors } = useTheme();
  const { api } = useServices();
  const act = useTicketActions(ticket.ticketId);
  const labels = useSiteLabels();
  const nameOf = useAssigneeNames();
  const [action, setAction] = useState<TransitionAction | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const readOnly = viewer === 'observer';
  const transitions = readOnly ? [] : ticket.actions.filter(isTransition);
  const assignee = ticket.assigneeId ? (ticket.mine ? 'Siz' : (nameOf(ticket.assigneeId) ?? 'Görevli')) : 'Atanmamış';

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
        <AppText variant="caption" tone="muted">{`${ticket.number} · ${CATEGORY_LABELS[ticket.category]}`}</AppText>
        <AppText variant="heading" weight="semibold" accessibilityRole="header">
          {ticket.title}
        </AppText>
        <View style={styles.badges}>
          <TicketStatusBadge status={ticket.status} />
          <PriorityBadge priority={ticket.priority} />
          <SlaBadge ticket={ticket} />
        </View>
        {ticket.source === 'maintenance' && (
          <AppText variant="small" tone="muted">
            Bakım görevinden açıldı
          </AppText>
        )}
        <View style={styles.gap2}>
          <InfoRow label="Konum" value={whereText(ticket.location, labels.unitLabel)} />
          <InfoRow label="Açılış" value={formatDateTime(ticket.createdAt)} />
          <InfoRow label="SLA hedefi" value={`${formatDateTime(ticket.dueAt)}${ticket.slaMet !== undefined ? (ticket.slaMet ? ' (süresinde çözüldü)' : ' (gecikmeli çözüldü)') : ''}`} />
          <InfoRow label="Görevli" value={assignee} />
        </View>
        <View style={[styles.description, { backgroundColor: colors.surfaceMuted }]}>
          <AppText variant="small" selectable>
            {ticket.description}
          </AppText>
        </View>
        {viewer === 'staff' && ticket.canAssign && !ticket.mine && (
          <Button variant="secondary" icon={UserCheck} label="Üstlen" loading={act.claim.isPending} onPress={() => act.claim.mutate(ticket.version)} />
        )}
        {act.claim.error && <Alert tone="danger">{errorMessage(act.claim.error)}</Alert>}
      </Card>

      {viewer === 'manager' && ticket.canAssign && <AssignCard ticket={ticket} />}

      {transitions.length > 0 && !action && (
        <Card>
          <CardTitle icon={<TitleIcon icon={ListChecks} />}>Durum işlemleri</CardTitle>
          <View style={styles.row} accessibilityLabel="Durum işlemleri">
            {transitions.map((a) => (
              <Button key={a} variant={a === 'resolve' || a === 'start' ? 'primary' : a === 'cancel' ? 'danger' : 'secondary'} label={ACTION_LABELS[a]} onPress={() => setAction(a)} />
            ))}
          </View>
        </Card>
      )}
      {action && <TransitionForm ticket={ticket} action={action} isManager={viewer === 'manager'} onClose={() => setAction(null)} />}

      <EstimateCard estimate={ticket.estimate} canEdit={ticket.canEstimate && !readOnly} version={ticket.version} mutation={act.estimate} nameOf={nameOf} />

      <Card>
        <CardTitle icon={<TitleIcon icon={Clock} />}>Zaman çizelgesi</CardTitle>
        {events.length === 0 ? (
          <AppText variant="small" tone="muted">
            Henüz kayıt yok.
          </AppText>
        ) : (
          <View style={styles.timeline}>
            {[...events].reverse().map((e) => (
              <EventRow key={e.eventId} event={e} nameOf={nameOf} load={(photoId) => workEndpoints.ticketPhoto(api, ticket.ticketId, photoId)} />
            ))}
          </View>
        )}
      </Card>

      {!readOnly && ticket.status !== 'cancelled' && ticket.status !== 'closed' && <CommentBox ticket={ticket} />}
    </Screen>
  );
}

/**
 * Yonetici: gorevli secimi / degistirme / atamayi kaldirma. Surum cakismasinda (409: talep baskasi
 * tarafindan guncellendi) mesaj gosterilir; ayrinti zaten tazelenir, kullanici yeniden secer.
 */
function AssignCard({ ticket }: { ticket: Ticket }) {
  const act = useTicketActions(ticket.ticketId);
  const assignees = useAssignees();
  const [open, setOpen] = useState(false);
  const busy = act.assign.isPending;

  const choose = (assigneeId: string | null) =>
    act.assign.mutate({ version: ticket.version, assigneeId }, { onSuccess: () => setOpen(false) });

  return (
    <Card>
      <CardTitle icon={<TitleIcon icon={UserPlus} />}>Görevli ataması</CardTitle>
      {!open ? (
        <Button variant="secondary" icon={UserPlus} label={ticket.assigneeId ? 'Görevliyi değiştir' : 'Görevli ata'} onPress={() => setOpen(true)} />
      ) : (
        <View style={styles.gap2}>
          {assignees.isPending && <LoadingBlock label="Görevliler yükleniyor" lines={2} />}
          {assignees.isError && <Alert tone="danger">{errorMessage(assignees.error)}</Alert>}
          {assignees.data?.length === 0 && (
            <AppText variant="small" tone="muted">
              Atanabilir görevli yok. Ekip ekranından bina görevlisi ekleyin.
            </AppText>
          )}
          {assignees.data?.map((a) => (
            <ListRow
              key={a.userId}
              title={a.name}
              selected={a.userId === ticket.assigneeId}
              disabled={busy || a.userId === ticket.assigneeId}
              onPress={() => choose(a.userId)}
            />
          ))}
          <View style={styles.row}>
            {!!ticket.assigneeId && <Button variant="ghost" label="Atamayı kaldır" disabled={busy} onPress={() => choose(null)} />}
            <Button variant="ghost" label="Vazgeç" disabled={busy} onPress={() => setOpen(false)} />
          </View>
        </View>
      )}
      {act.assign.error && <Alert tone="danger">{errorMessage(act.assign.error)}</Alert>}
    </Card>
  );
}

function TransitionForm({ ticket, action, isManager, onClose }: { ticket: Ticket; action: TransitionAction; isManager: boolean; onClose: () => void }) {
  const act = useTicketActions(ticket.ticketId);
  const [note, setNote] = useState('');
  const [photos, setPhotos] = useState<PreparedPhoto[]>([]);
  const [noteError, setNoteError] = useState<string>();
  const [error, setError] = useState<string>();
  const required = noteRequired(action, isManager);
  const busy = act.transition.isPending;

  const submit = () => {
    if (required && note.trim().length < 3) {
      setNoteError('Bu işlem için açıklama gerekli (en az 3 karakter).');
      return;
    }
    setNoteError(undefined);
    setError(undefined);
    act.transition.mutate(
      { version: ticket.version, action, ...(note.trim() ? { note: note.trim() } : {}), ...(photos.length ? { photos } : {}) },
      { onSuccess: onClose, onError: (err) => setError(errorMessage(err)) },
    );
  };

  return (
    <Card>
      <CardTitle icon={<TitleIcon icon={Wrench} />}>{`${ticket.number}: ${ACTION_LABELS[action]}`}</CardTitle>
      <TextField label={required ? 'Açıklama' : 'Açıklama (isteğe bağlı)'} value={note} onChangeText={setNote} maxLength={2000} multiline editable={!busy} error={noteError} />
      {action === 'resolve' && (
        <AppText variant="small" tone="muted">
          Sakine “çözüldü, onaylayın” bildirimiyle iletilir.
        </AppText>
      )}
      {WITH_PHOTOS.includes(action) && <PhotoPicker label="Önce / sonra fotoğrafları (isteğe bağlı)" photos={photos} onChange={setPhotos} disabled={busy} />}
      {error && <Alert tone="danger">{error}</Alert>}
      <View style={styles.row}>
        <Button variant={action === 'cancel' ? 'danger' : 'primary'} label={ACTION_LABELS[action]} loading={busy} onPress={submit} />
        <Button variant="ghost" label="Vazgeç" disabled={busy} onPress={onClose} />
      </View>
    </Card>
  );
}

function CommentBox({ ticket }: { ticket: Ticket }) {
  const act = useTicketActions(ticket.ticketId);
  const [body, setBody] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'internal'>('internal');
  const [photos, setPhotos] = useState<PreparedPhoto[]>([]);
  const busy = act.comment.isPending;

  const submit = () => {
    if (!body.trim()) return;
    act.comment.mutate(
      { body: body.trim(), visibility, ...(photos.length ? { photos } : {}) },
      {
        onSuccess: () => {
          setBody('');
          setPhotos([]);
        },
      },
    );
  };

  return (
    <Card>
      <CardTitle icon={<TitleIcon icon={Send} />}>{visibility === 'internal' ? 'İç not ekle' : 'Yorum yaz'}</CardTitle>
      <ChipGroup
        label="Görünürlük"
        value={visibility}
        onChange={setVisibility}
        options={[
          { value: 'internal', label: 'İç not (sakin görmez)' },
          { value: 'public', label: 'Sakine yorum' },
        ]}
      />
      <TextField label="Yorum metni" value={body} onChangeText={setBody} maxLength={2000} multiline editable={!busy} />
      <PhotoPicker photos={photos} onChange={setPhotos} disabled={busy} />
      {act.comment.error && <Alert tone="danger">{errorMessage(act.comment.error)}</Alert>}
      {act.comment.isSuccess && !body && (
        <AppText variant="small" tone="success" accessibilityLiveRegion="polite">
          Gönderildi.
        </AppText>
      )}
      <Button icon={Send} label="Gönder" loading={busy} disabled={!body.trim()} onPress={submit} />
    </Card>
  );
}

function EventRow({ event: e, nameOf, load }: { event: TicketEvent; nameOf: (id: string | undefined) => string | undefined; load: (photoId: string) => ReturnType<typeof workEndpoints.ticketPhoto> }) {
  const { colors } = useTheme();
  const who = e.mine ? 'Siz' : (nameOf(e.by) ?? (e.byRole === 'resident' ? 'Sakin' : 'Görevli'));
  const title =
    e.kind === 'status_changed' && e.to ? `${e.from ? `${STATUS_LABELS[e.from]} → ` : ''}${STATUS_LABELS[e.to]}` : (EVENT_LABELS[e.kind] ?? e.kind);
  return (
    <View style={[styles.event, { borderLeftColor: e.visibility === 'internal' ? colors.warning : colors.border }]}>
      <View accessible accessibilityLabel={`${title}${e.visibility === 'internal' ? ', iç not' : ''}, ${who}, ${formatDateTime(e.at)}${e.body ? `, ${e.body}` : ''}`}>
        <AppText variant="small" weight="semibold">
          {title}
          {e.visibility === 'internal' ? (
            <AppText variant="small" tone="warning">
              {' · iç not'}
            </AppText>
          ) : null}
        </AppText>
        <AppText variant="caption" tone="muted">{`${who} · ${formatDateTime(e.at)}`}</AppText>
        {e.body && (
          <AppText variant="small" tone="secondary" selectable>
            {e.body}
          </AppText>
        )}
      </View>
      {!!e.photoKeys?.length && <PhotoLinks keys={e.photoKeys} load={load} />}
    </View>
  );
}

const styles = StyleSheet.create({
  gap2: { gap: space(2) },
  badges: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space(1.5) },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  description: { borderRadius: radii.md, padding: space(3) },
  timeline: { gap: space(3) },
  event: { borderLeftWidth: 2, paddingLeft: space(3), gap: space(1) },
});
