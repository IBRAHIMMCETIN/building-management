import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, View } from 'react-native';
import { BrandMark, BrandWordmark } from '@/components/Brand';
import { AppText, Card, Screen } from '@/components/ui';
import { LEGAL_WEB_PATHS } from '@/lib/api/privacy';
import { openInAppBrowser, webAppUrl } from '@/lib/openExternal';
import { useServices } from '@/services';
import { space } from '@/theme/tokens';

/** Giris ekranlari iskeleti (web: layouts/AuthLayout.tsx): logo, kelime marka, ortada kart. */
export function AuthLayout({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen edges="all">
        <View style={styles.brand}>
          <BrandMark size={64} />
          <BrandWordmark tagline />
        </View>
        <Card style={styles.card}>
          <View style={styles.head}>
            <AppText variant="heading" weight="semibold" accessibilityRole="header">
              {title}
            </AppText>
            {description && (
              <AppText variant="small" tone="muted">
                {description}
              </AppText>
            )}
          </View>
          {children}
        </Card>
        <LegalLinks />
      </Screen>
    </KeyboardAvoidingView>
  );
}

/** Adim 8-2: giris ekranlarinin altinda hukuki metin baglantilari (web sayfalari, uygulama ici tarayici). */
function LegalLinks() {
  const { env } = useServices();
  const links = [
    { label: 'Aydınlatma Metni', path: LEGAL_WEB_PATHS.kvkk },
    { label: 'Gizlilik', path: LEGAL_WEB_PATHS.privacy },
    { label: 'Kullanım Koşulları', path: LEGAL_WEB_PATHS.terms },
  ];
  if (!env.webUrl) return null;
  return (
    <View style={styles.legal} accessibilityRole="menu" accessibilityLabel="Hukuki metinler">
      {links.map((l) => (
        <Pressable
          key={l.path}
          accessibilityRole="link"
          hitSlop={8}
          onPress={() => {
            const url = webAppUrl(env.webUrl, l.path);
            if (url) void openInAppBrowser(url);
          }}
        >
          <AppText variant="small" tone="muted" style={styles.link}>
            {l.label}
          </AppText>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  legal: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: space(4), paddingVertical: space(4) },
  link: { textDecorationLine: 'underline' },
  flex: { flex: 1 },
  brand: { alignItems: 'center', gap: space(2), paddingTop: space(6), paddingBottom: space(2) },
  card: { gap: space(5), width: '100%', maxWidth: 480, alignSelf: 'center' },
  head: { gap: space(1) },
});
