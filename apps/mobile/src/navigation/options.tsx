import type { BottomTabBarButtonProps } from 'expo-router/js-tabs';
import { type ColorValue, Platform } from 'react-native';
import type { LucideIcon } from '@/components/icons';
import type { Palette } from '@/theme/tokens';
import { FONT_FAMILIES } from '@/components/ui/AppText';
import { typeScale } from '@/theme/tokens';
import { TabButton } from './TabButton';

/** Ortak ust cubuk gorunumu (yigin ve sekme ekranlari): lacivert bant, beyaz baslik (web yan menusu gibi). */
export function headerOptions(colors: Palette) {
  return {
    headerStyle: { backgroundColor: colors.band },
    headerTintColor: colors.onBand,
    headerTitleStyle: { fontFamily: FONT_FAMILIES.bold, fontSize: 18 },
    headerShadowVisible: false,
    headerBackTitle: 'Geri',
  };
}

/** Alt sekme cubugu (web ResidentLayout alt sekmeleri): aktif mavi, etiketler okunur kalir. */
export function tabBarOptions(colors: Palette) {
  return {
    ...headerOptions(colors),
    tabBarActiveTintColor: colors.accent,
    tabBarInactiveTintColor: colors.muted,
    // Web onizlemede (react-native-web) cubuk yuksekligi 48'de kaliyor ve etiket kesiliyordu; yerelde
    // yukseklik guvenli alanla birlikte react-navigation tarafindan hesaplanir.
    tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border, ...(Platform.OS === 'web' ? { height: 64 } : {}) },
    tabBarLabelStyle: { fontSize: typeScale.caption.fontSize, fontFamily: FONT_FAMILIES.semibold },
    tabBarButton: (props: BottomTabBarButtonProps) => <TabButton {...props} />,
    sceneStyle: { backgroundColor: colors.bg },
  };
}

/** Tek sekme: baslik, ekran okuyucu adi (sekme dugmesinin acik adi) ve ikon. */
export function tabOptions(title: string, Icon: LucideIcon) {
  return {
    title,
    tabBarAccessibilityLabel: title,
    tabBarIcon: ({ color, size }: { color: ColorValue; size: number }) => <Icon color={color as string} size={size} aria-hidden />,
  };
}
