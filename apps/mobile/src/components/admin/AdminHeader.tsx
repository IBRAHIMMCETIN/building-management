import { ROLE_LABELS } from '@bm/shared/roles';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet } from 'react-native';
import { ArrowLeftRight, Eye } from '@/components/icons';
import { AppText, Badge } from '@/components/ui';
import { useAuth } from '@/context/AuthProvider';
import { useActiveApartmentName, useContexts } from '@/hooks/useContexts';
import { useAdminAccess } from '@/lib/admin/access';
import { MIN_TOUCH, radii, space } from '@/theme/tokens';
import { useTheme } from '@/theme/useTheme';

/**
 * Ust cubuk site / rol secici: aktif rol etiketi + degistir simgesi; birden fazla baglam varsa
 * "Apartman / rol seçin" ekranini acar (yonetim firmasi coklu site). Tek baglamda cizilmez.
 */
export function ContextSwitcher() {
  const router = useRouter();
  const { user } = useAuth();
  const contexts = useContexts();
  const apartmentName = useActiveApartmentName();
  const { colors } = useTheme();
  if ((contexts.data?.contexts.length ?? 0) < 2 || !user?.role) return null;
  const roleLabel = ROLE_LABELS[user.role];

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Apartman / rol değiştir. Şu an: ${apartmentName ? `${apartmentName}, ` : ''}${roleLabel}`}
      onPress={() => router.push('/select-context')}
      hitSlop={4}
      style={({ pressed }) => [styles.chip, { borderColor: colors.border, backgroundColor: pressed ? colors.surfaceMuted : colors.surface }]}
    >
      <AppText variant="caption" weight="medium" numberOfLines={1} style={styles.label}>
        {roleLabel}
      </AppText>
      <ArrowLeftRight size={16} color={colors.accent} aria-hidden />
    </Pressable>
  );
}

/** Denetci: tum yonetim ekranlari salt okunur (yazma dugmeleri cizilmez; API de 403 doner). */
export function ReadOnlyBadge() {
  const { readOnly } = useAdminAccess();
  if (!readOnly) return null;
  return <Badge tone="neutral" icon={Eye} label="Salt okunur" />;
}

const styles = StyleSheet.create({
  chip: {
    minHeight: MIN_TOUCH - 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(1),
    paddingHorizontal: space(2),
    borderRadius: radii.full,
    borderWidth: StyleSheet.hairlineWidth * 2,
    maxWidth: 160,
  },
  label: { flexShrink: 1 },
});
