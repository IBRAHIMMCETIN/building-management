import { Stack } from 'expo-router';
import { headerOptions } from '@/navigation/options';
import { useTheme } from '@/theme/useTheme';

/** Bildirim / derin baglantiyla dogrudan acilan ekranin altinda sekmeler olsun (Geri calisir). */
export const unstable_settings = { initialRouteName: '(tabs)' };

/**
 * Yonetim paneli (apartman yoneticisi, yonetim firmasi, denetci): sekmeler + ustune acilan ayrinti
 * ekranlari (talep / duyuru / gider / onay ayrintilari F1-3...F1-5 ile eklenir).
 */
export default function AdminLayout() {
  const { colors } = useTheme();
  return (
    <Stack screenOptions={{ ...headerOptions(colors), contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="account" options={{ title: 'Hesabım' }} />
    </Stack>
  );
}
