import { errorMessage } from '@bm/shared/api/errors';
import { formatDate } from '@bm/shared/dates';
import { formatTRY } from '@bm/shared/money';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Check, X } from '@/components/icons';
import { Alert, AppText, Badge, Button, Card, CardTitle, LoadingBlock, Screen, TextField } from '@/components/ui';
import { useBankLineActions, useBankLineSuggestions } from '@/hooks/useAdminFinance';
import { useAdminScope } from '@/hooks/useAdminOverview';
import { useOpenWebPanel } from '@/hooks/useOpenWebPanel';
import { confidenceLabel, suggestionCovers } from '@/lib/admin/finance';
import type { BankLine, BankSuggestion } from '@/lib/api/adminEndpoints';
import { InfoRow } from '@/screens/staff/WorkUi';
import { space } from '@/theme/tokens';

const STATUS_TEXT: Record<BankLine['status'], string> = { unmatched: 'Eşleşmedi', matched: 'Eşleştirildi', ignored: 'Yok sayıldı' };

/**
 * Banka ekstresi satiri (web: finance/bank/MatchDialog.tsx sade): satir bilgisi ve sistem onerileri;
 * oneriyle tek dokunusla eslestirme (tahsilat + makbuz API'de) veya gerekceyle yok sayma. Iyimser
 * kilit: satirin `version`'i `expectedVersion` olarak gider; satir bu arada degistiyse API 409 doner
 * ve satir tazelenir. Elle dagitim (oneri disi) web panelindedir. Denetci: salt okunur.
 */
export function BankLineScreen({ bankAccountId, lineId }: { bankAccountId: string; lineId: string }) {
  const q = useBankLineSuggestions(bankAccountId, lineId);
  if (q.isPending) {
    return (
      <Screen>
        <LoadingBlock label="Satır yükleniyor" lines={4} />
      </Screen>
    );
  }
  if (q.isError) {
    return (
      <Screen>
        <Alert tone="danger">{errorMessage(q.error)}</Alert>
        <Button variant="secondary" label="Tekrar dene" onPress={() => void q.refetch()} />
      </Screen>
    );
  }
  return <LineDetail line={q.data.line} suggestions={q.data.suggestions} />;
}

function LineDetail({ line, suggestions }: { line: BankLine; suggestions: BankSuggestion[] }) {
  const { canWrite } = useAdminScope();
  const openWeb = useOpenWebPanel();
  const act = useBankLineActions(line.lineId);
  const [ignoring, setIgnoring] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string>();
  const open = line.status === 'unmatched';
  const writable = canWrite && open && line.direction === 'in';
  const busy = act.match.isPending || act.ignore.isPending;
  const error = act.match.error ?? act.ignore.error;

  const match = (s: BankSuggestion) =>
    act.match.mutate({
      bankAccountId: line.bankAccountId,
      expectedVersion: line.version,
      allocations: s.allocations.map((a) => ({ accountId: a.accountId, amount: a.amount })),
      source: 'suggestion',
      confidence: s.confidence,
    });

  const ignore = () => {
    if (reason.trim().length < 3) {
      setReasonError('Gerekçe en az 3 karakter olmalı.');
      return;
    }
    setReasonError(undefined);
    act.ignore.mutate({ bankAccountId: line.bankAccountId, expectedVersion: line.version, reason: reason.trim() }, { onSuccess: () => setIgnoring(false) });
  };

  return (
    <Screen>
      <Card>
        <Badge tone={open ? 'warning' : 'success'} label={STATUS_TEXT[line.status]} />
        <AppText variant="display" weight="bold" tabular accessibilityLabel={`Tutar: ${formatTRY(line.amount)}`}>
          {formatTRY(line.amount)}
        </AppText>
        <View style={styles.gap2}>
          <InfoRow label="Tarih" value={formatDate(line.date)} />
          <InfoRow label="Yön" value={line.direction === 'in' ? 'Gelen' : 'Çıkan'} />
          {!!line.counterpartyName && <InfoRow label="Gönderen" value={line.counterpartyName} />}
          {!!line.counterpartyIbanMasked && <InfoRow label="IBAN" value={line.counterpartyIbanMasked} />}
          <InfoRow label="Açıklama" value={line.description} />
          {!!line.bankReference && <InfoRow label="Dekont no" value={line.bankReference} />}
        </View>
      </Card>

      {act.match.isSuccess && <Alert tone="success">Satır eşleştirildi; tahsilat ve makbuz oluşturuldu.</Alert>}
      {act.ignore.isSuccess && <Alert tone="success">Satır yok sayıldı.</Alert>}
      {error && <Alert tone="danger">{errorMessage(error)}</Alert>}

      {open && line.direction === 'in' && (
        <Card>
          <CardTitle>Eşleştirme önerileri</CardTitle>
          {suggestions.length === 0 && (
            <AppText variant="small" tone="muted">
              Sistem öneri bulamadı. Elle dağıtım web panelinde yapılır.
            </AppText>
          )}
          {suggestions.map((s, i) => {
            const badge = confidenceLabel(s.confidence);
            const covers = suggestionCovers(s, line.amount);
            return (
              <View key={`${s.kind}-${i}`} style={styles.suggestion}>
                <Badge tone={badge.tone} label={badge.label} />
                {s.allocations.map((a) => (
                  <AppText key={a.accountId} variant="small" weight="medium">
                    {`${a.unitLabel} · ${a.partyLabel}${a.former ? ' (ayrılan)' : ''} · ${formatTRY(a.amount)}`}
                  </AppText>
                ))}
                {s.reasons.map((r) => (
                  <AppText key={r} variant="caption" tone="muted">
                    {r}
                  </AppText>
                ))}
                {writable && covers && (
                  <Button icon={Check} label="Bu öneriyle eşleştir" accessibilityLabel={`Öneri ${i + 1}: eşleştir`} loading={act.match.isPending} disabled={busy} onPress={() => match(s)} />
                )}
              </View>
            );
          })}
          <Button variant="ghost" label="Elle dağıt (web paneli)" onPress={() => openWeb('/admin/finance')} />
        </Card>
      )}

      {writable && (
        <Card>
          {!ignoring ? (
            <Button variant="secondary" icon={X} label="Yok say" disabled={busy} onPress={() => setIgnoring(true)} />
          ) : (
            <>
              <TextField label="Yok sayma gerekçesi" value={reason} onChangeText={setReason} maxLength={300} editable={!busy} error={reasonError} />
              <View style={styles.row}>
                <Button variant="danger" label="Yok say" loading={act.ignore.isPending} onPress={ignore} />
                <Button variant="ghost" label="Vazgeç" disabled={busy} onPress={() => setIgnoring(false)} />
              </View>
            </>
          )}
        </Card>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap2: { gap: space(2) },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
  suggestion: { gap: space(1.5), paddingVertical: space(2) },
});
