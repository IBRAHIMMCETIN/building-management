import { errorMessage } from '@bm/shared/api/errors';
import { formatDate } from '@bm/shared/dates';
import { formatTRY } from '@bm/shared/money';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { FileText, Landmark, Plus, Receipt } from '@/components/icons';
import { StatTile } from '@/components/portal/StatTile';
import { Alert, AppText, Button, Card, CardTitle, ChipGroup, EmptyState, ListRow, LoadingBlock, Screen } from '@/components/ui';
import { useFeature } from '@/context/SiteFeaturesProvider';
import { useBankAccounts, useBankQueue, useExpenseAccounts, useExpenses, useFinanceSummary, useOffsetRequests } from '@/hooks/useAdminFinance';
import { adminKeys, useAdminScope } from '@/hooks/useAdminOverview';
import { useOpenWebPanel } from '@/hooks/useOpenWebPanel';
import { useSiteLabels } from '@/hooks/useWork';
import { type FinanceTab, bankLineSummary } from '@/lib/admin/finance';
import { type Expense, adminEndpoints } from '@/lib/api/adminEndpoints';
import { openDocument } from '@/lib/openExternal';
import { useServices } from '@/services';
import { radii, space } from '@/theme/tokens';
import { useTheme } from '@/theme/useTheme';

/*
 * Yonetim "Finans" sekmesi (web: pages/admin/finance/FinancePage.tsx sade gorunumu):
 *  - Giderler: kasa / banka bakiyeleri, "Gider ekle" (fis fotografli) ve son giderler (fis acma).
 *  - Onaylar: eslesmemis banka ekstresi satirlari (oneriyle eslestirme / yok sayma) ve bekleyen sakin
 *    mahsup talepleri. Site ozelligi kapali bolum hic gorunmez.
 * Denetci: bakiyeler, giderler ve kuyruklar okunur; ekleme / onay dugmeleri cizilmez.
 */
export function AdminFinanceScreen({ initialTab = 'expenses' }: { initialTab?: FinanceTab }) {
  const queryClient = useQueryClient();
  const { apt } = useAdminScope();
  const [tab, setTab] = useState<FinanceTab>(initialTab);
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
    <Screen title="Finans" refreshing={refreshing} onRefresh={() => void refresh()}>
      <ChipGroup
        label="Finans bölümü"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'expenses', label: 'Giderler' },
          { value: 'approvals', label: 'Onaylar' },
        ]}
      />
      {tab === 'expenses' ? <ExpensesSection /> : <ApprovalsSection />}
    </Screen>
  );
}

// ---------------------------------------------------------------------------
// Giderler ve hesaplar
// ---------------------------------------------------------------------------

function ExpensesSection() {
  const router = useRouter();
  const { canWrite } = useAdminScope();
  return (
    <View style={styles.section}>
      <FundsCard />
      {canWrite && <Button icon={Plus} label="Gider ekle" onPress={() => router.push('/admin/expense/new')} />}
      <ExpenseList />
    </View>
  );
}

function FundsCard() {
  const summary = useFinanceSummary();
  if (summary.isPending) {
    return (
      <Card>
        <LoadingBlock label="Hesaplar yükleniyor" lines={2} />
      </Card>
    );
  }
  if (summary.isError) {
    return (
      <Card>
        <Alert tone="danger">{`Hesap bakiyeleri okunamadı: ${errorMessage(summary.error)}`}</Alert>
        <Button variant="secondary" label="Tekrar dene" onPress={() => void summary.refetch()} />
      </Card>
    );
  }
  return (
    <Card>
      <CardTitle>Kasa ve banka</CardTitle>
      <View style={styles.tiles}>
        {summary.data.fundsAccounts.map((a) => (
          <StatTile key={a.accountId} label={a.name} value={formatTRY(a.balance)} />
        ))}
        <StatTile label="Toplam" value={formatTRY(summary.data.totalFunds)} />
      </View>
    </Card>
  );
}

function ExpenseList() {
  const expenses = useExpenses();
  const accounts = useExpenseAccounts();
  const summary = useFinanceSummary();
  const nameOf = (id: string) =>
    accounts.data?.find((a) => a.accountId === id)?.name ?? summary.data?.fundsAccounts.find((a) => a.accountId === id)?.name;

  if (expenses.isPending) return <LoadingBlock label="Giderler yükleniyor" lines={3} />;
  if (expenses.isError) {
    return (
      <Card>
        <Alert tone="danger">{`Giderler okunamadı: ${errorMessage(expenses.error)}`}</Alert>
        <Button variant="secondary" label="Tekrar dene" onPress={() => void expenses.refetch()} />
      </Card>
    );
  }
  const items = expenses.data.pages.flatMap((p) => p.items);
  return (
    <Card>
      <CardTitle>Son giderler</CardTitle>
      {items.length === 0 ? (
        <EmptyState icon={Receipt} title="Henüz gider kaydı yok" />
      ) : (
        <View style={styles.list}>
          {items.map((e) => (
            <ExpenseRow key={e.expenseId} expense={e} category={nameOf(e.expenseAccountId)} source={nameOf(e.creditAccountId)} />
          ))}
        </View>
      )}
      {expenses.hasNextPage && (
        <Button variant="secondary" label="Daha fazla göster" loading={expenses.isFetchingNextPage} onPress={() => void expenses.fetchNextPage()} />
      )}
    </Card>
  );
}

function ExpenseRow({ expense: e, category, source }: { expense: Expense; category?: string; source?: string }) {
  const { colors } = useTheme();
  const { api, notices } = useServices();
  const [opening, setOpening] = useState(false);
  const meta = [formatDate(e.date), category, source, e.supplier].filter(Boolean).join(' · ');

  const openReceipt = () => {
    setOpening(true);
    openDocument(() => adminEndpoints.invoiceForTransaction(api, e.transactionId))
      .catch((err: unknown) => notices.show(errorMessage(err), 'warning'))
      .finally(() => setOpening(false));
  };

  return (
    <View style={[styles.expense, { borderColor: colors.border }]} accessible={!e.invoice} accessibilityLabel={`${e.description}, ${formatTRY(e.amount)}, ${meta}`}>
      <View style={styles.expenseHead}>
        <AppText weight="medium" style={styles.flex}>
          {e.description}
        </AppText>
        <AppText weight="semibold" tabular>
          {formatTRY(e.amount)}
        </AppText>
      </View>
      <AppText variant="small" tone="muted">
        {meta}
      </AppText>
      {!!e.invoice && (
        <Button variant="ghost" icon={FileText} label="Fişi aç" accessibilityLabel={`${e.description} fişini aç`} loading={opening} onPress={openReceipt} />
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Onaylar
// ---------------------------------------------------------------------------

function ApprovalsSection() {
  const bankOn = useFeature('finance.bankReconciliation');
  const offsetOn = useFeature('finance.advanceOffset');
  if (!bankOn && !offsetOn) return <EmptyState icon={Landmark} title="Bu sitede onay bekleyen finans işlemi türü kapalı" />;
  return (
    <View style={styles.section}>
      {offsetOn && <OffsetRequestsCard />}
      {bankOn && <BankLinesCard />}
    </View>
  );
}

function OffsetRequestsCard() {
  const router = useRouter();
  const q = useOffsetRequests();
  const labels = useSiteLabels();
  return (
    <Card>
      <CardTitle>Mahsup talepleri</CardTitle>
      {q.isPending && <LoadingBlock label="Mahsup talepleri yükleniyor" lines={2} />}
      {q.isError && (
        <>
          <Alert tone="danger">{`Mahsup talepleri okunamadı: ${errorMessage(q.error)}`}</Alert>
          <Button variant="secondary" label="Tekrar dene" onPress={() => void q.refetch()} />
        </>
      )}
      {q.data?.length === 0 && (
        <AppText variant="small" tone="muted">
          Bekleyen mahsup talebi yok.
        </AppText>
      )}
      <View style={styles.list}>
        {q.data?.map((r) => (
          <ListRow
            key={r.requestId}
            title={`${labels.unitLabel(r.unitId) ?? 'Daire'} · ${formatTRY(r.amount)}`}
            subtitle={[formatDate(r.createdAt), r.note].filter(Boolean).join(' · ')}
            onPress={() => router.push({ pathname: '/admin/offset-request/[id]', params: { id: r.requestId } })}
          />
        ))}
      </View>
    </Card>
  );
}

function BankLinesCard() {
  const router = useRouter();
  const openWeb = useOpenWebPanel();
  const accounts = useBankAccounts();
  const [selected, setSelected] = useState<string>();
  const bankAccountId = selected ?? accounts.data?.[0]?.accountId;
  const queue = useBankQueue(bankAccountId);
  const lines = queue.data?.items ?? [];
  const incoming = lines.filter((l) => l.direction === 'in');
  const outgoing = lines.length - incoming.length;

  return (
    <Card>
      <CardTitle>Banka ekstresi satırları</CardTitle>
      {accounts.isPending && <LoadingBlock label="Banka hesapları yükleniyor" lines={2} />}
      {accounts.isError && <Alert tone="danger">{`Banka hesapları okunamadı: ${errorMessage(accounts.error)}`}</Alert>}
      {accounts.data?.length === 0 && (
        <AppText variant="small" tone="muted">
          Tanımlı banka hesabı yok.
        </AppText>
      )}
      {(accounts.data?.length ?? 0) > 1 && (
        <ChipGroup label="Banka hesabı" size="compact" value={bankAccountId} onChange={setSelected} options={(accounts.data ?? []).map((a) => ({ value: a.accountId, label: a.name }))} />
      )}
      {queue.isPending && !!bankAccountId && <LoadingBlock label="Satırlar yükleniyor" lines={2} />}
      {queue.isError && (
        <>
          <Alert tone="danger">{`Banka satırları okunamadı: ${errorMessage(queue.error)}`}</Alert>
          <Button variant="secondary" label="Tekrar dene" onPress={() => void queue.refetch()} />
        </>
      )}
      {queue.data && incoming.length === 0 && (
        <AppText variant="small" tone="muted">
          Eşleşmemiş gelen ödeme yok.
        </AppText>
      )}
      <View style={styles.list}>
        {incoming.map((l) => (
          <ListRow
            key={l.lineId}
            title={`${formatTRY(l.amount)} · ${l.counterpartyName ?? l.description}`}
            subtitle={`${formatDate(l.date)} · ${bankLineSummary(l)}`}
            onPress={() => router.push({ pathname: '/admin/bank-line/[id]', params: { id: l.lineId, bankAccountId: l.bankAccountId } })}
          />
        ))}
      </View>
      {outgoing > 0 && (
        <ListRow
          title={`${outgoing} çıkan satır`}
          subtitle="Tedarikçi / gider eşleştirmesi web panelinde yapılır."
          external
          onPress={() => openWeb('/admin/finance')}
        />
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  section: { gap: space(3) },
  list: { gap: space(2) },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  expense: { borderWidth: StyleSheet.hairlineWidth * 2, borderRadius: radii.md, padding: space(3), gap: space(1) },
  expenseHead: { flexDirection: 'row', alignItems: 'flex-start', gap: space(2) },
  flex: { flex: 1 },
});
