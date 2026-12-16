import { BRAND_NAME } from '@bm/shared/brand';
import { StyleSheet, View } from 'react-native';
import { AppText } from '@/components/ui';
import { useActiveApartmentName } from '@/hooks/useContexts';
import { useServices } from '@/services';
import { radii, space, withAlpha } from '@/theme/tokens';
import { useTheme } from '@/theme/useTheme';
import { BrandMark } from './Brand';

/** Ust cubuk basligi (lacivert bant): logo + aktif sitenin adi (yuklenmemisse marka). Web: ResidentLayout PortalBrand. */
export function HeaderBrand() {
  const siteName = useActiveApartmentName();
  const { colors } = useTheme();
  return (
    <View style={styles.row} accessible accessibilityRole="header" accessibilityLabel={siteName ? `${siteName}, ${BRAND_NAME}` : BRAND_NAME}>
      <BrandMark size={28} onDark />
      <AppText weight="bold" numberOfLines={1} style={[styles.name, { color: colors.onBand }]}>
        {siteName ?? BRAND_NAME}
      </AppText>
    </View>
  );
}

/**
 * Yerel gelistirme isareti: mock kimlik / demo veri (gercek hesap ve veri olmadigi acikca gorunur).
 * Lacivert ust cubukta durdugu icin bant renkleriyle cizilir (acik turuncu metin, 6.8:1).
 */
export function DevModeBadge() {
  const { env } = useServices();
  const { colors } = useTheme();
  const label = env.apiMode === 'demo' ? 'Demo verisi' : env.authMode === 'mock' ? 'Mock' : null;
  if (!label) return null;
  return (
    <View style={[styles.badge, { backgroundColor: withAlpha(colors.bandAccent, 0.16), borderColor: withAlpha(colors.bandAccent, 0.4) }]}>
      <AppText variant="caption" weight="semibold" style={{ color: colors.bandAccent }}>
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space(2), maxWidth: 220 },
  name: { flexShrink: 1 },
  badge: { borderWidth: 1, borderRadius: radii.full, paddingHorizontal: space(2.5), paddingVertical: space(0.5) },
});
