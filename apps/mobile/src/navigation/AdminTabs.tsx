import { Tabs } from 'expo-router/js-tabs';
import { StyleSheet, View } from 'react-native';
import { Ellipsis, LayoutDashboard, Users, Wallet, Wrench } from '@/components/icons';
import { ContextSwitcher, ReadOnlyBadge } from '@/components/admin/AdminHeader';
import { DevModeBadge, HeaderBrand } from '@/components/HeaderBrand';
import { space } from '@/theme/tokens';
import { useTheme } from '@/theme/useTheme';
import { tabBarOptions, tabOptions } from './options';

function HeaderRight() {
  return (
    <View style={styles.right}>
      <DevModeBadge />
      <ReadOnlyBadge />
      <ContextSwitcher />
    </View>
  );
}

/**
 * Yonetim paneli sekmeleri (apartman yoneticisi, yonetim firmasi, denetci): Özet, Finans, Sakinler,
 * İşlemler, Diğer (Hesabım "Diğer" icinde). Ayrinti ekranlari sekmelerin ustundeki yigindadir
 * (app/admin/_layout.tsx).
 */
export function AdminTabs() {
  const { colors } = useTheme();
  return (
    <Tabs
      screenOptions={{
        ...tabBarOptions(colors),
        headerTitle: () => <HeaderBrand />,
        headerTitleAlign: 'left',
        headerRight: () => <HeaderRight />,
      }}
    >
      <Tabs.Screen name="index" options={tabOptions('Özet', LayoutDashboard)} />
      <Tabs.Screen name="finance" options={tabOptions('Finans', Wallet)} />
      <Tabs.Screen name="residents" options={tabOptions('Sakinler', Users)} />
      <Tabs.Screen name="operations" options={tabOptions('İşlemler', Wrench)} />
      <Tabs.Screen name="more" options={tabOptions('Diğer', Ellipsis)} />
    </Tabs>
  );
}

const styles = StyleSheet.create({ right: { flexDirection: 'row', alignItems: 'center', gap: space(2), paddingHorizontal: space(3) } });
