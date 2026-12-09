import { errorMessage } from '@bm/shared/api/errors';
import { formatDate } from '@bm/shared/dates';
import { formatTRY, kurusToInput } from '@bm/shared/money';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Check, X } from '@/components/icons';
import { Alert, AppText, Button, Card, CardTitle, LoadingBlock, Screen, SwitchRow, TextField } from '@/components/ui';
import { useOffsetRequestActions, useOffsetRequests } from '@/hooks/useAdminFinance';
import { useAdminScope } from '@/hooks/useAdminOverview';
import { useSiteLabels } from '@/hooks/useWork';
import { type OffsetDecisionValues, offsetDecisionErrors, toApproveInput } from '@/lib/admin/finance';
import type { OffsetRequest } from '@/lib/api/adminEndpoints';
import { InfoRow } from '@/screens/staff/WorkUi';
import { useServices } from '@/services';
import { space } from '@/theme/tokens';

/**
 * Sakin mahsup talebi (web: finance/PlansPanel mahsup talepleri): avans / alacak carisinden borca
 * aktarim istegi. Onay (tutar kismi olabilir, gerekce istege bagli; farkli kisiler arasi mahsupta
 * muvafakat beyani) veya gerekceli ret. Talep bekleyen listeden okunur; sonuclandirilmissa ekran bunu
 * soyler. Denetci: salt okunur.
 */
export function OffsetRequestScreen({ id }: { id: string }) {
  const q = useOffsetRequests();
  if (q.isPending) {
    return (
      <Screen>
        <LoadingBlock label="Talep yükleniyor" lines={4} />
      </Screen>
    );
  }
  if (q.isError) {
    return (
      <Screen>
        <Alert tone="danger">{errorMessage(q.error)}</Alert>
      </Screen>
    );
  }
  const request = q.data.find((r) => r.requestId === id);
  if (!request) {
    return (
      <Screen>
        <Alert tone="info">Talep bulunamadı veya sonuçlandırılmış.</Alert>
      </Screen>
    );
  }
  return <Detail request={request} />;
}

function Detail({ request: r }: { request: OffsetRequest }) {
  const router = useRouter();
  const { notices } = useServices();
  const { canWrite } = useAdminScope();
  const labels = useSiteLabels();
  const act = useOffsetRequestActions(r.requestId);
  const [values, setValues] = useState<OffsetDecisionValues>({ amount: kurusToInput(r.amount), reason: '', consent: false, consentNote: '' });
  const [errors, setErrors] = useState<Partial<Record<keyof OffsetDecisionValues, string>>>({});
  const busy = act.approve.isPending || act.reject.isPending;
  const error = act.approve.error ?? act.reject.error;
  const set = <K extends keyof OffsetDecisionValues>(k: K, v: OffsetDecisionValues[K]) => setValues((s) => ({ ...s, [k]: v }));

  const decide = (kind: 'approve' | 'reject') => {
    const found = offsetDecisionErrors(values, r.amount, kind);
    setErrors(found);
    if (Object.keys(found).length) return;
    const done = (message: string) => () => {
      notices.show(message);
      router.back();
    };
    if (kind === 'approve') act.approve.mutate(toApproveInput(values, r.amount), { onSuccess: done('Mahsup talebi onaylandı.') });
    else act.reject.mutate(values.reason.trim(), { onSuccess: done('Mahsup talebi reddedildi.') });
  };

  return (
    <Screen>
      <Card>
        <CardTitle>Mahsup talebi</CardTitle>
        <AppText variant="display" weight="bold" tabular accessibilityLabel={`Talep tutarı: ${formatTRY(r.amount)}`}>
          {formatTRY(r.amount)}
        </AppText>
        <View style={styles.gap2}>
          <InfoRow label="Daire" value={labels.unitLabel(r.unitId) ?? r.unitId} />
          <InfoRow label="Talep tarihi" value={formatDate(r.createdAt)} />
          {!!r.note && <InfoRow label="Sakin notu" value={r.note} />}
        </View>
        <AppText variant="small" tone="muted">
          Sakinin avans / alacak bakiyesi borcuna aktarılır (mahsup kaydı ve makbuz API'de oluşur).
        </AppText>
      </Card>

      {canWrite && (
        <Card>
          <CardTitle>Karar</CardTitle>
          <TextField label="Onaylanacak tutar (TL)" value={values.amount} onChangeText={(t) => set('amount', t)} keyboardType="decimal-pad" editable={!busy} error={errors.amount} />
          <TextField label="Gerekçe (onayda isteğe bağlı, retde zorunlu)" value={values.reason} onChangeText={(t) => set('reason', t)} maxLength={300} multiline editable={!busy} error={errors.reason} />
          <SwitchRow
            label="Farklı kişiler arası mahsup: muvafakat alındı"
            description="Kaynak ve hedef cari farklı kişilere aitse yazılı muvafakat beyanı gerekir."
            value={values.consent}
            disabled={busy}
            onValueChange={(on) => set('consent', on)}
          />
          {values.consent && (
            <TextField label="Muvafakat açıklaması" value={values.consentNote} onChangeText={(t) => set('consentNote', t)} maxLength={300} editable={!busy} error={errors.consentNote} />
          )}
          {error && <Alert tone="danger">{errorMessage(error)}</Alert>}
          <View style={styles.row}>
            <Button icon={Check} label="Onayla" loading={act.approve.isPending} disabled={busy} onPress={() => decide('approve')} />
            <Button variant="danger" icon={X} label="Reddet" loading={act.reject.isPending} disabled={busy} onPress={() => decide('reject')} />
          </View>
        </Card>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap2: { gap: space(2) },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
});
