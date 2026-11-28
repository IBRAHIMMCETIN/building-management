import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { Check, Copy } from '@/components/icons';
import { AppText, Button } from '@/components/ui';
import { space } from '@/theme/tokens';

type CopyState = 'idle' | 'copied' | 'failed';

export const COPY_FAILED_MESSAGE = 'Kopyalanamadı; yazının üzerine basılı tutup elle kopyalayın.';

/**
 * Tek dokunusla panoya kopyala (web: BankTransferCard CopyButton). Dugme kisa sure "Kopyalandı" der ve
 * ekran okuyucuya "<etiket> kopyalandı" duyurulur (VoiceOver / TalkBack). Pano kullanilamazsa elle
 * kopyalama yolu yazilir (deger metni `selectable`).
 */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<CopyState>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const t = setTimeout(() => setState('idle'), state === 'copied' ? 2000 : 6000);
    return () => clearTimeout(t);
  }, [state]);

  const copy = async () => {
    try {
      const ok = await Clipboard.setStringAsync(value);
      if (ok === false) throw new Error('clipboard');
      setState('copied');
      AccessibilityInfo.announceForAccessibility(`${label} kopyalandı`);
    } catch {
      setState('failed');
      AccessibilityInfo.announceForAccessibility(COPY_FAILED_MESSAGE);
    }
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
      {state === 'failed' && (
        // Soluk satir zemininde danger tonu AA'nin altinda kalir (4.4:1): metin rengi, orta kalinlik.
        <AppText variant="caption" weight="medium" style={styles.failed}>
          {COPY_FAILED_MESSAGE}
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // marginLeft auto: dar ekranda uzun IBAN'in altina inince de saga hizali kalir.
  wrap: { marginLeft: 'auto', alignItems: 'flex-end', gap: space(1) },
  failed: { maxWidth: space(48), textAlign: 'right' },
});
