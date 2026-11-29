import { groupIban } from '@bm/shared/api/portal';
import { Platform, StyleSheet, View } from 'react-native';
import { Landmark } from '@/components/icons';
import { AppText, Card, CardTitle, Skeleton } from '@/components/ui';
import { useMyPaymentReference } from '@/hooks/usePortal';
import { radii, space } from '@/theme/tokens';
import { useTheme } from '@/theme/useTheme';
import { CopyButton } from './CopyButton';
import { RefetchErrorBanner } from './RefetchErrorBanner';

/**
 * Etiket + deger satiri; kopyalanabilir degerde saginda "Kopyala". Metin ve dugme ayri ayri
 * ulasilabilir (satir `accessible` degil; metin kutusu "IBAN: TR33 ..." okunur).
 */
function Row({ term, value, copyValue, mono }: { term: string; value: string; copyValue?: string; mono?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.row, { backgroundColor: colors.surfaceMuted }]}>
      <View style={styles.text} accessible accessibilityLabel={`${term}: ${value}`}>
        <AppText variant="small" tone="muted">
          {term}
        </AppText>
        {/* selectable: pano kullanilamazsa basili tutup elle kopyalanir. Gruplu IBAN secilemez (bosluklu
            kopyalanirdi); kopyalama basarisiz olursa dugmenin altinda bosluksuz deger secilebilir yazilir. */}
        <AppText weight="semibold" selectable={!copyValue || copyValue === value} style={mono && styles.mono}>
          {value}
        </AppText>
      </View>
      {copyValue && <CopyButton value={copyValue} label={term} />}
    </View>
  );
}

/**
 * Havale / EFT ile odeme (web: components/portal/BankTransferCard.tsx): apartmanin tahsilat IBAN'i,
 * hesap sahibi ve sakinin kisisel odeme referans kodu. Kod aciklamaya yazilirsa banka ekstresinde
 * odeme otomatik eslesir. Uyelik / daire secimi hatalarini borc karti gosterir; yonetim IBAN
 * girmemisse kart hic gorunmez.
 */
export function BankTransferCard() {
  const ref = useMyPaymentReference();
  const { colors } = useTheme();

  if (ref.isPending) {
    return (
      <Card accessible accessibilityRole="progressbar" accessibilityLabel="Havale bilgileri yükleniyor">
        <Skeleton height={20} width="40%" />
        <Skeleton height={56} />
        <Skeleton height={56} />
      </Card>
    );
  }
  if (!ref.data?.bank) return null;
  const { bank, references, unitLabel } = ref.data;

  return (
    <Card>
      <View style={styles.titleBlock}>
        <CardTitle icon={<Landmark size={20} color={colors.accent} aria-hidden />}>Havale / EFT ile Öde</CardTitle>
        {/* Birden fazla dairesi olan sakin: referans kodu hangi dairenin (borc kartindaki gibi). */}
        <AppText variant="small" weight="medium" tone="secondary" testID="bank-transfer-unit">
          {unitLabel}
        </AppText>
      </View>
      {ref.isError && <RefetchErrorBanner error={ref.error} onRetry={() => void ref.refetch()} />}
      <AppText variant="small" tone="muted">
        Açıklamaya ödeme referans kodunuzu yazın; ödemeniz banka hesabına geçtiğinde otomatik olarak borcunuza işlenir.
      </AppText>
      <View style={styles.list}>
        <Row term="IBAN" value={groupIban(bank.iban)} copyValue={bank.iban} mono />
        <Row term="Hesap sahibi" value={bank.accountHolderName} copyValue={bank.accountHolderName} />
        {bank.bankName ? <Row term="Banka" value={bank.bankName} /> : null}
        {references.map((r) => (
          <Row key={r.liableParty} term={references.length > 1 ? `Ödeme referans kodu (${r.label})` : 'Ödeme referans kodu'} value={r.code} copyValue={r.code} mono />
        ))}
      </View>
      {references.length > 1 && (
        <AppText variant="small" tone="muted">
          Kat maliki ve sakin borçları ayrı izlenir: hangi borcu ödüyorsanız o kodu yazın.
        </AppText>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  list: { gap: space(2) },
  titleBlock: { gap: space(1) },
  // Adim 4b: dar ekranda (390 pt) dugme alt satira inmez; deger sol sutunda satir kirar, "Kopyala"
  // tum satirlarda ayni sag hizada kalir (web: iki sutunlu izgara).
  row: { flexDirection: 'row', alignItems: 'center', gap: space(3), borderRadius: radii.md, padding: space(3) },
  text: { flex: 1, minWidth: 0 },
  mono: { fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }), letterSpacing: 0.5 },
});
