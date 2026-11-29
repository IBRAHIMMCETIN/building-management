import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View } from 'react-native';
import { Check, Copy } from '@/components/icons';
import { AppText, Button } from '@/components/ui';
import { space } from '@/theme/tokens';

type CopyState = 'idle' | 'copied' | 'failed';

export const COPY_FAILED_MESSAGE = 'Kopyalanamadı; aşağıdaki yazıya basılı tutup elle kopyalayın.';

/**
 * Tek dokunusla panoya kopyala (web: BankTransferCard CopyButton). Dugme kisa sure "Kopyalandı" der ve
 * altinda "<etiket> kopyalandı" yazar: Android'de TalkBack bunu canli bolgeden okur, iOS'ta canli bolge
 * olmadigi icin VoiceOver'a ayrica duyurulur. Pano kullanilamazsa elle kopyalama yolu ve degerin kendisi
 * (bosluksuz, secilebilir) yazilir.
 */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<CopyState>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const t = setTimeout(() => setState('idle'), state === 'copied' ? 2000 : 8000);
    return () => clearTimeout(t);
  }, [state]);

  const copy = async () => {
    let next: CopyState;
    try {
      const ok = await Clipboard.setStringAsync(value);
      next = ok === false ? 'failed' : 'copied';
    } catch {
      next = 'failed';
    }
    setState(next);
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(next === 'copied' ? `${label} kopyalandı` : COPY_FAILED_MESSAGE);
  };

  return (
    <View style={styles.wrap}>
      <Button
        variant="secondary"
        icon={state === 'copied' ? Check : Copy}
        label={state === 'copied' ? 'Kopyalandı' : 'Kopyala'}
        accessibilityLabel={`${label} kopyala`}
        onPress={() => void copy()}
      />
      {/* Canli bolge hep yerinde (Android degisikligi okur); bosken yer kaplamaz. */}
      <View accessibilityLiveRegion="polite" style={styles.status}>
        {state === 'copied' && (
          <AppText variant="caption" weight="medium" tone="success">
            {`${label} kopyalandı`}
          </AppText>
        )}
        {state === 'failed' && (
          // Soluk satir zemininde danger tonu AA'nin altinda kalir (4.4:1): metin rengi, orta kalinlik.
          <>
            <AppText variant="caption" weight="medium" style={styles.right}>
              {COPY_FAILED_MESSAGE}
            </AppText>
            <AppText variant="small" weight="semibold" selectable style={[styles.right, styles.raw]} testID="copy-raw-value">
              {value}
            </AppText>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // marginLeft auto: dar ekranda uzun IBAN'in altina inince de saga hizali kalir.
  // Adim 4b: sabit en az genislik ("Kopyala" / "Kopyalandı" degisiminde satir kaymaz) ve daralmaz.
  wrap: { marginLeft: 'auto', flexShrink: 0, minWidth: space(30), alignItems: 'flex-end', gap: space(1) },
  status: { maxWidth: space(48), alignItems: 'flex-end', gap: space(1) },
  right: { textAlign: 'right' },
  raw: { fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }) },
});
