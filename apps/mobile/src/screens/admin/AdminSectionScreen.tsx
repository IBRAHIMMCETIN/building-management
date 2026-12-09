import { StyleSheet } from 'react-native';
import { WebLinkButton } from '@/components/WebLinkButton';
import { AppText, Card, Screen } from '@/components/ui';
import { space } from '@/theme/tokens';

type Props = { title: string; description: string; webPath: string; webLabel: string };

/**
 * F1-1 gecis ekrani: sekme kabugu hazir, yerel ekran sonraki adimda (F1-2 Özet, F1-3 İşlemler,
 * F1-4/5 Finans, F1-6 Sakinler) bu bilesenin yerini alir. Magaza yayinindan once hicbir sekme
 * bu ekranla kalmaz.
 */
export function AdminSectionScreen({ title, description, webPath, webLabel }: Props) {
  return (
    <Screen title={title}>
      <Card style={styles.card}>
        <AppText variant="small" tone="secondary">
          {description}
        </AppText>
        <WebLinkButton variant="secondary" path={webPath} label={webLabel} />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({ card: { gap: space(3) } });
