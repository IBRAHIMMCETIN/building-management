import { errorMessage } from '@bm/shared/api/errors';
import { istanbulDay } from '@bm/shared/gate/plate';
import { formatTRY } from '@bm/shared/money';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Receipt } from '@/components/icons';
import { DateField } from '@/components/portal/DateField';
import { PhotoPicker } from '@/components/tickets/PhotoPicker';
import { Alert, AppText, Button, Card, CardTitle, ChipGroup, LoadingBlock, Screen, TextField } from '@/components/ui';
import { useExpenseAccounts, useFinanceSummary, useRecordExpense } from '@/hooks/useAdminFinance';
import { useAdminScope } from '@/hooks/useAdminOverview';
import {
  EXPENSE_SHARE_KEYS,
  type ExpenseErrors,
  type ExpenseFormValues,
  expenseApiError,
  expenseFormErrors,
  initialExpenseForm,
  toExpenseInput,
} from '@/lib/admin/expenseForm';
import { useIdempotencyKey } from '@/lib/idempotency';
import type { PreparedPhoto } from '@/lib/photos';
import { useServices } from '@/services';
import { space } from '@/theme/tokens';

/**
 * Yeni gider (web: finance/ExpenseDialog.tsx pesin gider): gider kalemi, kasa / banka kaynagi, tutar
 * (TL metni -> kurus), tarih, aciklama, tedarikci / fatura no ve kamera / galeriden fis fotografi.
 * Fis once imzali S3 linkine yuklenir, sonra form basina sabit idempotency anahtariyla kayit
 * gonderilir: ag hatasi sonrasi tekrar ayni kaydi dondurur. Hata sonrasi alan / fis degisirse yeni
 * islemdir (yeni anahtar). Yalnizca yazma rolleri.
 */
export function NewExpenseScreen() {
  const { canWrite } = useAdminScope();
  if (!canWrite) {
    return (
      <Screen>
        <Alert tone="info">Gider kaydı yalnızca yönetim yetkisiyle eklenebilir.</Alert>
      </Screen>
    );
  }
  return <ExpenseForm />;
}

function ExpenseForm() {
  const router = useRouter();
  const { notices } = useServices();
  const accounts = useExpenseAccounts();
  const summary = useFinanceSummary();
  const record = useRecordExpense();
  const today = istanbulDay();
  const [values, setValues] = useState<ExpenseFormValues>(() => initialExpenseForm(today));
  const [errors, setErrors] = useState<ExpenseErrors>({});
  const [error, setError] = useState<string>();
  const [photos, setPhotosState] = useState<PreparedPhoto[]>([]);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [idempotencyKey, renewKey] = useIdempotencyKey();
  const failed = useRef(false);
  const busy = record.isPending || photoBusy;

  const categories = (accounts.data ?? []).filter((a) => a.status === 'active');
  const funds = summary.data?.fundsAccounts ?? [];
  const source = funds.find((a) => a.accountId === values.creditAccountId);

  // Varsayilan kaynak: ilk kasa (yoksa ilk banka) hesabi.
  useEffect(() => {
    if (values.creditAccountId || funds.length === 0) return;
    const first = funds.find((a) => a.type === 'cash') ?? funds[0];
    if (first) setValues((v) => ({ ...v, creditAccountId: first.accountId }));
  }, [funds, values.creditAccountId]);

  /** Hatali gonderimden sonra yapilan degisiklik yeni islemdir: ayni anahtarla farkli icerik 409 olurdu. */
  const touched = () => {
    if (failed.current) {
      failed.current = false;
      renewKey();
    }
  };
  const set = <K extends keyof ExpenseFormValues>(key: K, value: ExpenseFormValues[K]) => {
    touched();
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };
  const setPhotos = (next: PreparedPhoto[]) => {
    touched();
    setPhotosState(next);
  };

  const onCategory = (accountId: string) => {
    set('expenseAccountId', accountId);
    const name = categories.find((a) => a.accountId === accountId)?.name;
    if (name && !values.description.trim()) set('description', name);
  };

  const submit = () => {
    const found = expenseFormErrors(values, today);
    setErrors(found);
    const input = toExpenseInput(values, idempotencyKey);
    if (Object.keys(found).length || !input) return;
    setError(undefined);
    record.mutate(
      { ...input, ...(photos[0] ? { receipt: photos[0] } : {}) },
      {
        onSuccess: (res) => {
          notices.show(res.replayed ? 'Gider daha önce kaydedilmişti.' : `Gider kaydedildi: ${formatTRY(res.expense.amount)}`);
          router.back();
        },
        onError: (err) => {
          failed.current = true;
          const mapped = expenseApiError(err, source);
          if (mapped) setErrors(mapped);
          else setError(errorMessage(err));
        },
      },
    );
  };

  if (accounts.isPending || summary.isPending) {
    return (
      <Screen>
        <LoadingBlock label="Hesaplar yükleniyor" lines={5} />
      </Screen>
    );
  }
  const loadError = accounts.error ?? summary.error;
  if (loadError) {
    return (
      <Screen>
        <Alert tone="danger">{errorMessage(loadError)}</Alert>
        <Button variant="secondary" label="Tekrar dene" onPress={() => void Promise.all([accounts.refetch(), summary.refetch()])} />
      </Screen>
    );
  }

  return (
    <Screen>
      <Card>
        <CardTitle>Gider kalemi</CardTitle>
        {categories.length === 0 ? (
          <Alert tone="warning">Tanımlı gider kalemi yok. Hesap planına web panelinden gider hesabı ekleyin.</Alert>
        ) : (
          <ChipGroup label="Gider kalemi" value={values.expenseAccountId || undefined} disabled={busy} onChange={onCategory} options={categories.map((a) => ({ value: a.accountId, label: a.name }))} />
        )}
        {!!errors.expenseAccountId && <Alert tone="danger">{errors.expenseAccountId}</Alert>}
      </Card>

      <Card>
        <CardTitle>Ödeme</CardTitle>
        <ChipGroup
          label="Ödemenin yapıldığı hesap"
          value={values.creditAccountId || undefined}
          disabled={busy}
          onChange={(id) => set('creditAccountId', id)}
          options={funds.map((a) => ({ value: a.accountId, label: a.name, accessibilityLabel: `${a.name}, bakiye ${formatTRY(a.balance)}` }))}
        />
        {!!errors.creditAccountId && <Alert tone="danger">{errors.creditAccountId}</Alert>}
        <TextField label="Tutar (TL)" value={values.amount} onChangeText={(t) => set('amount', t)} keyboardType="decimal-pad" placeholder="0,00" editable={!busy} error={errors.amount} />
        <DateField label="Tarih" value={values.date} max={today} onChange={(d) => set('date', d)} error={errors.date} />
      </Card>

      <Card>
        <CardTitle>Sakinlere nasıl bölünsün?</CardTitle>
        <ChipGroup label="Sakinlere bölünme anahtarı" value={values.distributionKey} disabled={busy} onChange={(k) => set('distributionKey', k)} options={EXPENSE_SHARE_KEYS} />
        {errors.distributionKey ? (
          <Alert tone="danger">{errors.distributionKey}</Alert>
        ) : (
          <AppText variant="small" tone="muted">
            Sakinler “Aidatınız nereye gidiyor?” kartında bu giderden dairelerine düşen payı görür. Dairelere borç yazılmaz.
          </AppText>
        )}
      </Card>

      <Card>
        <TextField label="Açıklama" value={values.description} onChangeText={(t) => set('description', t)} maxLength={200} editable={!busy} error={errors.description} />
        <TextField label="Tedarikçi (isteğe bağlı)" value={values.supplier} onChangeText={(t) => set('supplier', t)} maxLength={120} editable={!busy} error={errors.supplier} />
        <TextField label="Fatura / fiş no (isteğe bağlı)" value={values.invoiceNumber} onChangeText={(t) => set('invoiceNumber', t)} maxLength={60} editable={!busy} error={errors.invoiceNumber} />
        <PhotoPicker label="Fiş / fatura fotoğrafı (isteğe bağlı)" photos={photos} onChange={setPhotos} onBusyChange={setPhotoBusy} disabled={record.isPending} max={1} />
      </Card>

      {error && <Alert tone="danger">{error}</Alert>}
      <View style={styles.row}>
        <Button icon={Receipt} label="Gideri kaydet" loading={record.isPending} disabled={busy || categories.length === 0} onPress={submit} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({ row: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) } });
