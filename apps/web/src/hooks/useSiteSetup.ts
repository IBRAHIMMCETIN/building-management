import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/api/errors';
import { type SetupStepKey, siteSetupApi } from '@/lib/api/siteSetup';
import { useAuth } from './useAuth';
import { siteKeys } from './useSite';

const SETUP_ROLES = ['apartment_manager', 'management_company'] as const;
const retry = (count: number, err: unknown) => !(err instanceof ApiError && err.status < 500) && count < 2;

export const siteSetupKeys = { progress: (apartmentId: string | undefined) => ['site-setup', apartmentId] as const };

/** Adim 6-2: kurulum kontrol listesi (yalnizca yonetici / yonetim firmasi; diger rollerde sorgu yok). */
export function useSiteSetup() {
  const { user } = useAuth();
  const allowed = !!user?.apartmentId && (SETUP_ROLES as readonly string[]).includes(user.role ?? '');
  return useQuery({
    queryKey: siteSetupKeys.progress(user?.apartmentId),
    queryFn: ({ signal }) => siteSetupApi.progress(signal),
    enabled: allowed,
    staleTime: 30_000,
    retry,
  });
}

/**
 * Onay / geri alma site kaydina yazilir ve `site.version`'i artirir: site sorgusu da yenilenir ki
 * ayni ekrandaki aidat karti eski surumle kaydedip 409 almasin.
 */
export function useSetupStepConfirmation() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: ({ key, on, note }: { key: SetupStepKey; on: boolean; note?: string }) => (on ? siteSetupApi.confirm(key, note) : siteSetupApi.reopen(key)),
    onSuccess: (data) => {
      qc.setQueryData(siteSetupKeys.progress(user?.apartmentId), data);
      if (user?.apartmentId) void qc.invalidateQueries({ queryKey: siteKeys.site(user.apartmentId) });
    },
  });
}

/**
 * Adim 6-3: kurulumu tamamla. Basarida tum apartman sorgulari yenilenir (ozellikler: toplu aktarim
 * kurulum disinda sitenin kendi ayarina doner). Platform yoneticisinin kurulum yetkisi biter; cagiran
 * ekran onu platform paneline dondurur.
 */
export function useCompleteSiteSetup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => siteSetupApi.complete(),
    onSuccess: () => qc.invalidateQueries(),
  });
}
