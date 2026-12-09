import type { Announcement } from '@bm/shared/api/announcements';
import { errorMessage } from '@bm/shared/api/errors';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Save, Send } from '@/components/icons';
import { Alert, AppText, Button, Card, ChipGroup, LoadingBlock, Screen, SwitchRow, TextField } from '@/components/ui';
import { useFeature } from '@/context/SiteFeaturesProvider';
import { useAdminAnnouncement, useAnnouncementActions, useSiteBlocks } from '@/hooks/useAdminAnnouncements';
import { useAdminScope } from '@/hooks/useAdminOverview';
import { type AnnouncementFormValues, announcementFormErrors, initialAnnouncementForm, toCreateInput, toUpdateInput } from '@/lib/admin/announcementForm';
import { space } from '@/theme/tokens';

/**
 * Yeni duyuru / taslak duzenleme (web: announcements/AnnouncementDialog.tsx): baslik, metin, hedef
 * (tum site veya secili bloklar), WhatsApp (site ozelligi aciksa) ve acil isareti. "Yayınla" yeni
 * duyuruda taslak + onaydir; onay basarisiz olursa olusan taslak hatirlanir ve tekrar basildiginda
 * ayni taslak onaylanir (cift duyuru olusmaz). Yalnizca yazma rolleri (denetci bu ekrana ulasamaz;
 * ulasirsa salt okunur not gosterilir).
 */
export function AnnouncementFormScreen({ id }: { id?: string }) {
  const existing = useAdminAnnouncement(id ?? '');
  const { canWrite } = useAdminScope();
  if (!canWrite) {
    return (
      <Screen>
        <Alert tone="info">Duyuru oluşturma ve düzenleme yalnızca yönetim yetkisiyle yapılabilir.</Alert>
      </Screen>
    );
  }
  if (id && existing.isPending) {
    return (
      <Screen>
        <LoadingBlock label="Duyuru yükleniyor" lines={4} />
      </Screen>
    );
  }
  if (id && existing.isError) {
    return (
      <Screen>
        <Alert tone="danger">{errorMessage(existing.error)}</Alert>
      </Screen>
    );
  }
  if (existing.data && existing.data.status !== 'draft') {
    return (
      <Screen>
        <Alert tone="warning">Yalnızca taslak duyurular düzenlenebilir.</Alert>
      </Screen>
    );
  }
  return <Form key={existing.data?.version ?? 'new'} existing={existing.data} />;
}

function Form({ existing }: { existing?: Announcement }) {
  const router = useRouter();
  const act = useAnnouncementActions();
  const blocks = useSiteBlocks();
  const whatsappOn = useFeature('channels.whatsapp');
  const [values, setValues] = useState<AnnouncementFormValues>(() => initialAnnouncementForm(existing));
  const [errors, setErrors] = useState<Partial<Record<keyof AnnouncementFormValues, string>>>({});
  const [error, setError] = useState<string>();
  // "Yayınla": kaydedilen taslak (onay basarisizsa tekrar denemede yeniden olusturulmaz / guncellenmez;
  // alanlar kilitlenir, yalnizca onay tekrarlanir).
  const [saved, setSaved] = useState<{ id: string; version: number } | null>(null);
  const busy = act.create.isPending || act.update.isPending || act.approve.isPending;
  const locked = busy || saved !== null;
  const set = <K extends keyof AnnouncementFormValues>(key: K, value: AnnouncementFormValues[K]) => setValues((v) => ({ ...v, [key]: value }));

  const toggleBlock = (blockId: string, on: boolean) =>
    set('blockIds', on ? [...values.blockIds, blockId] : values.blockIds.filter((b) => b !== blockId));

  const save = async (publish: boolean) => {
    const found = announcementFormErrors(values);
    setErrors(found);
    if (Object.keys(found).length) return;
    setError(undefined);
    const form = whatsappOn ? values : { ...values, whatsapp: false, urgent: false };
    let draft = saved;
    try {
      if (!draft) {
        const result = existing
          ? await act.update.mutateAsync({ id: existing.announcementId, input: toUpdateInput(form, existing) })
          : await act.create.mutateAsync(toCreateInput(form));
        draft = { id: result.announcementId, version: result.version };
      }
      if (publish) await act.approve.mutateAsync({ id: draft.id, version: draft.version });
      router.replace({ pathname: '/admin/announcement/[id]', params: { id: draft.id } });
    } catch (err) {
      if (draft && publish) {
        setSaved(draft);
        setError(`Duyuru taslak olarak kaydedildi ancak yayınlanamadı: ${errorMessage(err)}`);
      } else {
        setError(errorMessage(err));
      }
    }
  };

  return (
    <Screen>
      <Card>
        <TextField label="Başlık" value={values.title} onChangeText={(t) => set('title', t)} maxLength={150} editable={!locked} error={errors.title} />
        <TextField label="Duyuru metni" value={values.body} onChangeText={(t) => set('body', t)} maxLength={5000} multiline editable={!locked} error={errors.body} />
      </Card>

      <Card>
        <ChipGroup
          label="Hedef kitle"
          value={values.target}
          disabled={locked}
          onChange={(t) => set('target', t)}
          options={[
            { value: 'all', label: 'Tüm site' },
            { value: 'blocks', label: 'Seçili bloklar' },
          ]}
        />
        {values.target === 'blocks' && (
          <View style={styles.gap2}>
            {blocks.isPending && <LoadingBlock label="Bloklar yükleniyor" lines={2} />}
            {blocks.isError && <Alert tone="danger">{errorMessage(blocks.error)}</Alert>}
            {blocks.data?.map((b) => (
              <SwitchRow key={b.blockId} label={b.name} value={values.blockIds.includes(b.blockId)} disabled={locked} onValueChange={(on) => toggleBlock(b.blockId, on)} />
            ))}
            {!!errors.blockIds && (
              <AppText variant="small" tone="danger">
                {errors.blockIds}
              </AppText>
            )}
          </View>
        )}
        {whatsappOn && (
          <>
            <SwitchRow label="WhatsApp ile de gönder" description="İzin vermiş sakinlere yayın anında WhatsApp mesajı gider." value={values.whatsapp} disabled={locked} onValueChange={(on) => set('whatsapp', on)} />
            {values.whatsapp && (
              <SwitchRow label="Acil duyuru" description="WhatsApp'ta “ACİL duyuru” şablonuyla gönderilir." value={values.urgent} disabled={locked} onValueChange={(on) => set('urgent', on)} />
            )}
          </>
        )}
      </Card>

      {error && <Alert tone="danger">{error}</Alert>}
      <View style={styles.row}>
        <Button icon={Send} label={existing ? 'Kaydet ve yayınla' : 'Yayınla'} loading={busy} disabled={busy} onPress={() => void save(true)} />
        {!saved && <Button variant="secondary" icon={Save} label={existing ? 'Kaydet' : 'Taslak kaydet'} disabled={busy} onPress={() => void save(false)} />}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  gap2: { gap: space(2) },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2) },
});
