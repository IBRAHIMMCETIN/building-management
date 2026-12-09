import { errorMessage } from '@bm/shared/api/errors';
import { formatDate } from '@bm/shared/dates';
import { formatTRY } from '@bm/shared/money';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Building2, SearchX } from '@/components/icons';
import { Alert, AppText, Badge, Button, Card, ChipGroup, EmptyState, ListRow, LoadingBlock, Screen, TextField } from '@/components/ui';
import { useResidentRows } from '@/hooks/useAdminResidents';
import { DEBT_FILTER_LABELS, type DebtFilter, type ResidentUnitRow, debtCounts, filterResidentRows } from '@/lib/admin/residents';
import { space } from '@/theme/tokens';

const ALL_BLOCKS = '__all__';
/** Buyuk sitede (1.000+ daire) liste kademeli cizilir; arama / filtre tum satirlarda calisir. */
const PAGE = 60;

/**
 * Yonetim "Sakinler" sekmesi (salt okunur; tum yonetim rolleri): daire bazli borc, gecikme gunu ve
 * malik / kiraci adlari. Blok ve borc durumu filtreleri, daire no / blok / kisi adiyla anlik arama.
 * Satira dokununca daire ayrintisi (borc ozeti, iletisim). Davet, tasinma ve duzenleme web panelinde.
 */
export function AdminResidentsScreen() {
  const router = useRouter();
  const data = useResidentRows();
  const [block, setBlock] = useState<string>(ALL_BLOCKS);
  const [debt, setDebt] = useState<DebtFilter>('all');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [refreshing, setRefreshing] = useState(false);

  const rows = data.rows ?? [];
  const scoped = useMemo(() => (block === ALL_BLOCKS ? rows : rows.filter((r) => r.blockId === block)), [rows, block]);
  const filtered = useMemo(() => filterResidentRows(scoped, { debt, query }), [scoped, debt, query]);
  const counts = debtCounts(scoped);
  const totalOverdue = scoped.reduce((s, r) => s + r.overdue, 0);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await data.refetch();
    } finally {
      setRefreshing(false);
    }
  };
  const resetLimit = <T,>(setter: (v: T) => void) => (v: T) => {
    setLimit(PAGE);
    setter(v);
  };

  if (data.isPending) {
    return (
      <Screen title="Sakinler">
        <LoadingBlock label="Daireler yükleniyor" lines={6} />
      </Screen>
    );
  }
  if (data.error) {
    return (
      <Screen title="Sakinler">
        <Card>
          <Alert tone="danger">{`Daire borçları okunamadı: ${errorMessage(data.error)}`}</Alert>
          <Button variant="secondary" label="Tekrar dene" onPress={() => void data.refetch()} />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen title="Sakinler" refreshing={refreshing} onRefresh={() => void refresh()}>
      <Card>
        <AppText variant="small" tone="muted">
          {`${scoped.length} daire · ${counts.overdue} dairede gecikme · toplam gecikmiş ${formatTRY(totalOverdue)}${data.asOf ? ` · ${formatDate(data.asOf)} itibarıyla` : ''}`}
        </AppText>
        <TextField label="Ara" value={query} onChangeText={resetLimit(setQuery)} placeholder="Daire no, blok veya kişi adı" autoCorrect={false} autoCapitalize="none" />
        {data.blocks.length > 1 && (
          <ChipGroup
            label="Blok"
            size="compact"
            value={block}
            onChange={resetLimit(setBlock)}
            options={[{ value: ALL_BLOCKS, label: 'Tüm bloklar' }, ...data.blocks.map((b) => ({ value: b.blockId, label: b.name }))]}
          />
        )}
        <ChipGroup
          label="Borç durumu"
          size="compact"
          value={debt}
          onChange={resetLimit(setDebt)}
          options={(['all', 'overdue', 'clear'] as const).map((d) => ({ value: d, label: DEBT_FILTER_LABELS[d], count: counts[d], ...(d === 'overdue' ? { tone: 'danger' as const } : {}) }))}
        />
      </Card>

      {!!data.peopleError && <Alert tone="warning">{`Kişi bilgileri okunamadı; yalnızca borçlar gösteriliyor (${errorMessage(data.peopleError)}).`}</Alert>}

      {rows.length === 0 ? (
        <EmptyState icon={Building2} title="Henüz daire tanımlı değil" description="Daireler web panelindeki kurulum ekranından eklenir." />
      ) : filtered.length === 0 ? (
        <EmptyState icon={SearchX} title="Eşleşen daire yok" description="Aramayı veya filtreleri değiştirin." />
      ) : (
        <View style={styles.list} accessibilityLabel={`${filtered.length} daire listeleniyor`}>
          {filtered.slice(0, limit).map((row) => (
            <ListRow
              key={row.unitId}
              title={row.label}
              subtitle={rowSubtitle(row)}
              onPress={() => router.push({ pathname: '/admin/unit/[id]', params: { id: row.unitId } })}
              trailing={<DebtBadge row={row} />}
            />
          ))}
          {filtered.length > limit && <Button variant="secondary" label={`Daha fazla göster (${filtered.length - limit})`} onPress={() => setLimit((n) => n + PAGE)} />}
        </View>
      )}
    </Screen>
  );
}

function rowSubtitle(row: ResidentUnitRow): string {
  const names = row.people.length ? row.people.map((p) => p.fullName).join(', ') : 'Kayıtlı kişi yok';
  const debt = row.overdue > 0 ? `Gecikmiş ${formatTRY(row.overdue)} · ${row.daysOverdue} gün` : row.balance > 0 ? `Borç ${formatTRY(row.balance)}` : 'Borcu yok';
  return `${names} · ${debt}`;
}

export function DebtBadge({ row }: { row: Pick<ResidentUnitRow, 'overdue' | 'balance'> }) {
  if (row.overdue > 0) return <Badge tone="danger" label={formatTRY(row.overdue)} />;
  if (row.balance > 0) return <Badge tone="warning" label={formatTRY(row.balance)} />;
  return <Badge tone="success" label="Borç yok" />;
}

const styles = StyleSheet.create({ list: { gap: space(2) } });
