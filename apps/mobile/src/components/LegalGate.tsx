import { KVKK_IN_APP_SUMMARY, LEGAL_DOCUMENTS } from '@bm/shared/legal/documents';
import { errorMessage } from '@bm/shared/api/errors';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BrandMark } from '@/components/Brand';
import { ExternalLink, LogOut, ShieldCheck } from '@/components/icons';
import { Alert, AppText, Button, SwitchRow } from '@/components/ui';
import { useAuth } from '@/context/AuthProvider';
import { LEGAL_WEB_PATHS, privacyEndpoints } from '@/lib/api/privacy';
import { MODAL_ORIENTATIONS } from '@/lib/orientation';
import { openInAppBrowser, webAppUrl } from '@/lib/openExternal';
import { useServices } from '@/services';
import { space } from '@/theme/tokens';
import { useTheme } from '@/theme/useTheme';

export const legalStatusKey = (sub?: string, apartmentId?: string, role?: string) => ['me', 'legal', sub, apartmentId, role] as const;

/**
 * Adim 8-2 (K1): ilk oturumda ve esasli metin degisikliginde tam ekran kisa ozet + "Okudum, devam et"
 * (web: components/legal/LegalGate.tsx). Yonetici / yonetim firmasi kullanim kosullarini ve veri isleme
 * sozlesmesini ayrica kabul eder. Riza degildir. Durum okunamazsa (ag, demo modu) uygulama acik kalir.
 */
export function LegalGate() {
  const { user } = useAuth();
  const { api } = useServices();
  const enabled = Boolean(user?.apartmentId && user.role && user.role !== 'platform_admin' && !user.setupGrant);
  const status = useQuery({
    queryKey: legalStatusKey(user?.sub, user?.apartmentId, user?.role),
    queryFn: ({ signal }) => privacyEndpoints.legalStatus(api, signal),
    enabled,
    retry: false,
    staleTime: 5 * 60_000,
  });
  const pending = enabled ? (status.data?.pending ?? []) : [];
  if (pending.length === 0) return null;
  return (
    <Modal visible animationType="fade" statusBarTranslucent supportedOrientations={MODAL_ORIENTATIONS} onRequestClose={() => undefined}>
      <LegalScreen siteName={status.data?.siteName} pending={pending} />
    </Modal>
  );
}

type Pending = { key: keyof typeof LEGAL_DOCUMENTS; version: string; acknowledgement: 'read' | 'accept' };

function LegalScreen({ siteName, pending }: { siteName?: string; pending: Pending[] }) {
  const { user, signOut } = useAuth();
  const { api, env } = useServices();
  const { colors } = useTheme();
  const qc = useQueryClient();
  const [accepted, setAccepted] = useState<Record<string, boolean>>({});
  const toAccept = pending.filter((p) => p.acknowledgement === 'accept');
  const ready = toAccept.every((p) => accepted[p.key]);
  const site = siteName ?? 'Siteniz';
  const ack = useMutation({
    mutationFn: () => privacyEndpoints.acknowledge(api, pending.map((p) => ({ key: p.key, version: p.version }))),
    onSuccess: (s) => qc.setQueryData(legalStatusKey(user?.sub, user?.apartmentId, user?.role), s),
    onError: () => void qc.invalidateQueries({ queryKey: legalStatusKey(user?.sub, user?.apartmentId, user?.role) }),
  });
  const open = (key: Pending['key']) => {
    const url = webAppUrl(env.webUrl, LEGAL_WEB_PATHS[key]);
    if (url) void openInAppBrowser(url);
  };

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: colors.bg }]} accessibilityViewIsModal>
      <ScrollView contentContainerStyle={styles.content}>
        <BrandMark size={56} />
        <AppText variant="title" weight="bold" accessibilityRole="header">
          Kişisel verileriniz hakkında
        </AppText>
        {pending.some((p) => p.key === 'kvkk') &&
          KVKK_IN_APP_SUMMARY.map((line) => (
            <AppText key={line} variant="body">
              {`• ${line.replace('{site}', site)}`}
            </AppText>
          ))}
        <View style={styles.links}>
          {pending.map((p) => (
            <Button key={p.key} variant="secondary" icon={ExternalLink} label={LEGAL_DOCUMENTS[p.key].title} onPress={() => open(p.key)} />
          ))}
        </View>
        {toAccept.map((p) => (
          <SwitchRow
            key={p.key}
            label={`${LEGAL_DOCUMENTS[p.key].title}: ${site} adına okudum, kabul ediyorum`}
            value={Boolean(accepted[p.key])}
            onValueChange={(v) => setAccepted((a) => ({ ...a, [p.key]: v }))}
          />
        ))}
        {pending.some((p) => LEGAL_DOCUMENTS[p.key].status === 'draft') && (
          <AppText variant="small" tone="muted">
            Metinler taslaktır; hukuki inceleme sonrası güncellenecektir.
          </AppText>
        )}
        {ack.isError && <Alert tone="danger">{errorMessage(ack.error)}</Alert>}
        <Button
          label={toAccept.length > 0 ? 'Okudum, kabul ediyorum, devam et' : 'Okudum, devam et'}
          icon={ShieldCheck}
          block
          disabled={!ready}
          loading={ack.isPending}
          onPress={() => ack.mutate()}
        />
        <Button label="Çıkış yap" variant="secondary" icon={LogOut} block onPress={() => void signOut()} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { gap: space(4), padding: space(6), width: '100%', maxWidth: 560, alignSelf: 'center' },
  links: { gap: space(2) },
});
