import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { Save } from 'lucide-react';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { Alert, Button, Card, CardTitle, FormField, Input, Select, Skeleton } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import { useSite, useUpdateSiteSettings } from '@/hooks/useSite';
import { siteSetupKeys } from '@/hooks/useSiteSetup';
import { errorMessage } from '@/lib/api/errors';
import { applyApiFieldError } from '@/lib/api/formErrors';
import {
  SETTINGS_FIELD_MAP,
  type SettingsForm,
  type SettingsValues,
  formDefaults,
  settingsSchema,
  toUpdateInput,
} from '../settings/schemas';

const KEY_LABELS = { equal: 'Eşit (daire başına)', area: 'Metrekareye göre', land_share: 'Arsa payına göre' } as const;
const PARTY_LABELS = { occupant: 'Oturan (kiracı, yoksa malik)', owner: 'Kat maliki' } as const;
const FIELDS = ['dueDayOfMonth', 'lateFeeRate', 'planAmount', 'planKey', 'planParty', 'planIncomeAccountId'] as const;

/**
 * Adim 6-2: kurulumda tek kartta aidat plani + son odeme gunu + gecikme orani. Ayarlar ekraniyla ayni
 * dogrulama ve ayni uc (`PATCH /api/sites/:id`); gelir hesabi / butce bagi korunur.
 */
export function DuesSetupCard() {
  const site = useSite();
  const update = useUpdateSiteSettings();
  const qc = useQueryClient();
  const { user } = useAuth();
  const form = useForm<SettingsForm, unknown, SettingsValues>({ resolver: zodResolver(settingsSchema), defaultValues: site.data ? formDefaults(site.data) : undefined });
  const { errors, isDirty } = form.formState;

  useEffect(() => {
    if (site.data) form.reset(formDefaults(site.data));
  }, [site.data, form]);

  if (site.isPending) return <Skeleton className="h-40" />;
  if (site.isError) return <Alert tone="danger">{errorMessage(site.error)}</Alert>;
  const data = site.data;

  const submit = form.handleSubmit(async (v) => {
    try {
      await update.mutateAsync(toUpdateInput(v, data.version, data.settings.monthlyDuesPlan));
      await qc.invalidateQueries({ queryKey: siteSetupKeys.progress(user?.apartmentId) });
    } catch (err) {
      applyApiFieldError(err, form.setError, FIELDS, SETTINGS_FIELD_MAP);
    }
  });

  return (
    <Card className="flex flex-col gap-4">
      <CardTitle>Aidat, son ödeme günü ve gecikme</CardTitle>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        {update.isError && !Object.values(errors).some((e) => e?.type === 'server') && <Alert tone="danger">{errorMessage(update.error)}</Alert>}
        {update.isSuccess && !isDirty && <Alert tone="success">Kaydedildi.</Alert>}
        <fieldset disabled={update.isPending} className="flex flex-col gap-4">
          <label className="inline-flex items-center gap-2 text-body">
            <input type="checkbox" className="size-4 accent-accent" {...form.register('planEnabled')} />
            Her ay otomatik aidat tahakkuk et (ayın 1’inde)
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Aylık toplam aidat (₺)" error={errors.planAmount?.message}>
              <Input inputMode="decimal" autoComplete="off" placeholder="Örn. 150.000,00" {...form.register('planAmount')} />
            </FormField>
            <FormField label="Dağıtım" error={errors.planKey?.message}>
              <Select {...form.register('planKey')}>
                {(['equal', 'area', 'land_share'] as const).map((k) => (
                  <option key={k} value={k} disabled={k === 'land_share' && !data.settings.landShareEnabled}>
                    {KEY_LABELS[k]}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="Borçlandırılan" error={errors.planParty?.message}>
              <Select {...form.register('planParty')}>
                {(['occupant', 'owner'] as const).map((p) => (
                  <option key={p} value={p}>
                    {PARTY_LABELS[p]}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="Son ödeme günü (her ay)" error={errors.dueDayOfMonth?.message} hint="1–28 arası.">
              <Input inputMode="numeric" autoComplete="off" {...form.register('dueDayOfMonth')} />
            </FormField>
            <FormField label="Aylık gecikme tazminatı (%)" error={errors.lateFeeRate?.message} hint="Kat Mülkiyeti Kanunu m.20: aylık %5.">
              <Input inputMode="decimal" autoComplete="off" {...form.register('lateFeeRate')} />
            </FormField>
          </div>
        </fieldset>
        <div className="flex justify-end">
          <Button type="submit" loading={update.isPending} disabled={!isDirty}>
            <Save className="size-4" aria-hidden="true" />
            Kaydet
          </Button>
        </div>
      </form>
    </Card>
  );
}
