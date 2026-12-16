import { useRouter } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { Ellipsis, House, Megaphone, Receipt, UserRound, Wrench } from '@/components/icons';
import { Pressable, StyleSheet, View } from 'react-native';
import { DevModeBadge, HeaderBrand } from '@/components/HeaderBrand';
import { UnitPicker } from '@/components/portal/UnitPicker';
import { useHasResidentMore } from '@/navigation/residentTabs';
import { tabBarOptions, tabOptions } from '@/navigation/options';
import { MIN_TOUCH, space, withAlpha } from '@/theme/tokens';
import { useTheme } from '@/theme/useTheme';

/** "Diğer" sekmesi yokken Hesabım'a ust cubuktan ulasilir. */
function AccountButton() {
  const router = useRouter();
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Hesabım"
      onPress={() => router.push('/resident/account')}
      hitSlop={4}
      style={({ pressed }) => [styles.account, pressed && { backgroundColor: withAlpha(colors.onBand, 0.12) }]}
    >
      <UserRound size={22} color={colors.onBand} aria-hidden />
    </Pressable>
  );
}

function HeaderRight({ showAccount }: { showAccount: boolean }) {
  return (
    <View style={styles.right}>
      <DevModeBadge />
      <UnitPicker />
      {showAccount && <AccountButton />}
    </View>
  );
}

/**
 * Sakin sekmeleri (web: layouts/residentNav.ts alt sekme cubugu): Ana Sayfa, Borçlarım, Talepler,
 * Duyurular ve (en az bir opsiyonel modul aciksa) Diğer. Adim 4b: tum opsiyonel moduller kapaliyken
 * (ve site ozellikleri yuklenirken; fail closed) yalnizca 4 cekirdek sekme kalir; Hesabım ust cubukta.
 */
export default function ResidentTabs() {
  const { colors } = useTheme();
  const hasMore = useHasResidentMore();
  return (
    <Tabs
      screenOptions={{
        ...tabBarOptions(colors),
        headerTitle: () => <HeaderBrand />,
        headerTitleAlign: 'left',
        headerRight: () => <HeaderRight showAccount={!hasMore} />,
      }}
    >
      <Tabs.Screen name="index" options={tabOptions('Ana Sayfa', House)} />
      <Tabs.Screen name="dues" options={tabOptions('Borçlarım', Receipt)} />
      <Tabs.Screen name="tickets" options={tabOptions('Talepler', Wrench)} />
      <Tabs.Screen name="announcements" options={tabOptions('Duyurular', Megaphone)} />
      {/*
        Gizleme `href: null` ile DEGIL: bu expo-router surumunde `href: null` sekmeyi `hidden` yapar ve
        rotaya gidisi baska sekmeye yonlendirir (site ozellikleri yuklenirken acilan /resident/more
        kaybolurdu). Dugmeyi cizmeyip yer kaplatmamak rotayi her zaman erisilebilir birakir.
      */}
      <Tabs.Screen name="more" options={{ ...tabOptions('Diğer', Ellipsis), ...(hasMore ? {} : HIDDEN_TAB) }} />
    </Tabs>
  );
}

/** Sekme dugmesi cizilmez ve cubukta yer kaplamaz; rota (derin baglanti, router.push) acik kalir. */
const HIDDEN_TAB = { tabBarButton: () => null, tabBarItemStyle: { display: 'none' as const } };

const styles = StyleSheet.create({
  right: { flexDirection: 'row', alignItems: 'center', gap: space(2), paddingLeft: space(2) },
  account: { minWidth: MIN_TOUCH, minHeight: MIN_TOUCH, alignItems: 'center', justifyContent: 'center', borderRadius: 999 },
});
