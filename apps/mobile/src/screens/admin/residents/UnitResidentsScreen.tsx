import { errorMessage } from '@bm/shared/api/errors';
import { formatDate } from '@bm/shared/dates';
import { formatTRY } from '@bm/shared/money';
import { Linking, StyleSheet, View } from 'react-native';
import { UserRound } from '@/components/icons';
import { CopyButton } from '@/components/portal/CopyButton';
import { StatTile } from '@/components/portal/StatTile';
import { Alert, AppText, Badge, Button, Card, CardTitle, LoadingBlock, Screen } from '@/components/ui';
import { useResidentRows } from '@/hooks/useAdminResidents';
import { useOpenWebPanel } from '@/hooks/useOpenWebPanel';
import { DUES_STATUS_LABELS, RELATION_LABELS, type ResidentPerson, type ResidentUnitRow, isMasked } from '@/lib/admin/residents';
import { useServices } from '@/services';
import { space } from '@/theme/tokens';
import { useTheme } from '@/theme/useTheme';
import { DebtBadge } from './AdminResidentsScreen';

/**
 * Daire ayrintisi (salt okunur): borc ozeti (toplam, gecikmis, gecikme tazminati, malik / kiraci
 * carileri, son odeme) ve kisiler (iliski, oturuyor mu, telefon / e-posta: kopyala, ara, e-posta yaz).
 * Denetcide iletisim bilgileri API'de maskelidir; maskeli deger icin kopyala / ara sunulmaz.
 * Tahsilat, davet ve tasinma web panelinde.
 */
export function UnitResidentsScreen({ unitId }: { unitId: string }) {
  const data = useResidentRows();
  if (data.isPending) {
    return (
      <Screen>
        <LoadingBlock label="Daire yükleniyor" lines={5} />
      </Screen>
    );
  }
  if (data.error) {
    return (
      <Screen>
        <Alert tone="danger">{errorMessage(data.error)}</Alert>
        <Button variant="secondary" label="Tekrar dene" onPress={() => void data.refetch()} />
      </Screen>
    );
  }
  const row = data.rows?.find((r) => r.unitId === unitId);
  if (!row) {
    return (
      <Screen>
        <Alert tone="info">Daire bulunamadı.</Alert>
      </Screen>
    );
  }
  return <Detail row={row} peopleError={data.peopleError} />;
}

function Detail({ row, peopleError }: { row: ResidentUnitRow; peopleError: unknown }) {
  const openWeb = useOpenWebPanel();
  return (
    <Screen>
      <Card>
        <AppText variant="heading" weight="semibold" accessibilityRole="header">
          {row.label}
        </AppText>
        <View style={styles.badges}>
          <Badge tone={row.status === 'overdue' ? 'danger' : row.status === 'pending' ? 'warning' : 'neutral'} label={DUES_STATUS_LABELS[row.status]} />
          <DebtBadge row={row} />
        </View>
        <View style={styles.tiles}>
          <StatTile label="Bakiye" value={formatTRY(row.balance)} />
          <StatTile label="Gecikmiş" value={formatTRY(row.overdue)} />
          {row.overdue > 0 && <StatTile label="Gecikme" value={`${row.daysOverdue} gün`} />}
          {row.lateFee > 0 && <StatTile label="Gecikme tazminatı" value={formatTRY(row.lateFee)} />}
          <StatTile label="Malik carisi" value={formatTRY(row.ownerBalance)} />
          <StatTile label="Oturan carisi" value={formatTRY(row.occupantBalance)} />
        </View>
        <AppText variant="small" tone="muted">
          {row.lastPaymentDate ? `Son ödeme: ${formatDate(row.lastPaymentDate)}` : 'Kayıtlı ödeme yok'}
        </AppText>
        <Button variant="ghost" label="Cari hesabı web panelinde aç" onPress={() => openWeb('/admin/units')} />
      </Card>

      <Card>
        <CardTitle>Kişiler</CardTitle>
        {!!peopleError && <Alert tone="warning">Kişi bilgileri şu an okunamadı.</Alert>}
        {!peopleError && row.people.length === 0 && (
          <AppText variant="small" tone="muted">
            Bu daireye kayıtlı malik veya kiracı yok.
          </AppText>
        )}
        {row.people.map((p) => (
          <PersonCard key={`${p.userId}-${p.relation}`} person={p} />
        ))}
      </Card>
    </Screen>
  );
}

function PersonCard({ person: p }: { person: ResidentPerson }) {
  const { notices } = useServices();
  const { colors } = useTheme();
  const open = (url: string) => Linking.openURL(url).catch(() => notices.show('Bu cihazda açılamadı.', 'warning'));
  const phoneOk = !!p.phone && !isMasked(p.phone);
  const emailOk = !!p.email && !isMasked(p.email);
  return (
    <View style={styles.person} accessibilityLabel={`${p.fullName}, ${RELATION_LABELS[p.relation]}`}>
      <View style={styles.personHead}>
        <UserRound size={18} color={colors.muted} aria-hidden />
        <AppText weight="semibold" style={styles.flex}>
          {p.fullName}
        </AppText>
        <Badge tone={p.relation === 'owner' ? 'accent' : 'neutral'} label={RELATION_LABELS[p.relation]} />
      </View>
      {p.relation === 'owner' && !p.residesInUnit && (
        <AppText variant="caption" tone="muted">
          Dairede oturmuyor
        </AppText>
      )}
      {!!p.phone && (
        <View style={styles.contact}>
          <AppText variant="small" selectable>{`Telefon: ${p.phone}`}</AppText>
          {phoneOk && (
            <View style={styles.row}>
              <Button variant="secondary" label="Ara" accessibilityLabel={`${p.fullName} ara`} onPress={() => void open(`tel:${p.phone}`)} />
              <CopyButton value={p.phone as string} label={`${p.fullName} telefonu`} />
            </View>
          )}
        </View>
      )}
      {!!p.email && (
        <View style={styles.contact}>
          <AppText variant="small" selectable>{`E-posta: ${p.email}`}</AppText>
          {emailOk && (
            <View style={styles.row}>
              <Button variant="secondary" label="E-posta yaz" accessibilityLabel={`${p.fullName} e-posta yaz`} onPress={() => void open(`mailto:${p.email}`)} />
              <CopyButton value={p.email as string} label={`${p.fullName} e-postası`} />
            </View>
          )}
        </View>
      )}
      {!p.phone && !p.email && (
        <AppText variant="small" tone="muted">
          İletişim bilgisi yok.
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: space(1.5) },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  person: { gap: space(1.5), paddingVertical: space(2) },
  personHead: { flexDirection: 'row', alignItems: 'center', gap: space(2) },
  contact: { gap: space(1) },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: space(2) },
  flex: { flex: 1 },
});
