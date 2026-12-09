import { Stack } from 'expo-router';
import { headerOptions } from '@/navigation/options';
import { useTheme } from '@/theme/useTheme';

/** Bildirim / derin baglantiyla dogrudan acilan ekranin altinda sekmeler olsun (Geri calisir). */
export const unstable_settings = { initialRouteName: '(tabs)' };

/**
 * Yonetim paneli (apartman yoneticisi, yonetim firmasi, denetci): sekmeler + ustune acilan ayrinti
 * ekranlari (F1-3: talep ve duyuru ayrintilari, duyuru formu; F1-4: gider formu, banka satiri,
 * mahsup talebi; F1-6: daire ayrintisi).
 */
export default function AdminLayout() {
  const { colors } = useTheme();
  return (
    <Stack screenOptions={{ ...headerOptions(colors), contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="account" options={{ title: 'Hesabım' }} />
      <Stack.Screen name="ticket/[id]" options={{ title: 'Talep' }} />
      <Stack.Screen name="announcement/new" options={{ title: 'Yeni duyuru' }} />
      <Stack.Screen name="announcement/[id]/index" options={{ title: 'Duyuru' }} />
      <Stack.Screen name="announcement/[id]/edit" options={{ title: 'Duyuruyu düzenle' }} />
      <Stack.Screen name="expense/new" options={{ title: 'Gider ekle' }} />
      <Stack.Screen name="bank-line/[id]" options={{ title: 'Banka satırı' }} />
      <Stack.Screen name="offset-request/[id]" options={{ title: 'Mahsup talebi' }} />
      <Stack.Screen name="unit/[id]" options={{ title: 'Daire' }} />
    </Stack>
  );
}
