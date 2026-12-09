import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { UserRound } from '@/components/icons';
import { AppText, ListRow, Screen } from '@/components/ui';
import { useSiteFeatures } from '@/context/SiteFeaturesProvider';
import { useOpenWebPanel } from '@/hooks/useOpenWebPanel';
import { adminWebLinksFor, useAdminAccess } from '@/lib/admin/access';
import { space } from '@/theme/tokens';

/**
 * Yonetim "Diğer" sekmesi: mobilde yerel ekrani olmayan yonetim sayfalari (web paneli, uygulama ici
 * tarayici) ve Hesabım (profil, bildirimler, apartman / rol degistirme, cikis).
 */
export function AdminMoreScreen() {
  const router = useRouter();
  const open = useOpenWebPanel();
  const { canWrite } = useAdminAccess();
  const { isEnabled } = useSiteFeatures();
  const links = adminWebLinksFor(canWrite, isEnabled);

  return (
    <Screen title="Diğer">
      <AppText variant="small" weight="semibold" tone="muted" accessibilityRole="header">
        Web panelinde
      </AppText>
      <View style={styles.list}>
        {links.map((item) => (
          <ListRow
            key={item.key}
            icon={item.icon}
            title={item.label}
            subtitle={item.description}
            external
            accessibilityHint="Uygulama içi tarayıcıda web panelini açar"
            onPress={() => open(item.webPath)}
          />
        ))}
      </View>
      <AppText variant="small" weight="semibold" tone="muted" accessibilityRole="header">
        Hesap
      </AppText>
      <ListRow icon={UserRound} title="Hesabım" subtitle="Profil, bildirimler, apartman / rol değiştirme, çıkış" onPress={() => router.push('/admin/account')} />
    </Screen>
  );
}

const styles = StyleSheet.create({ list: { gap: space(2) } });
