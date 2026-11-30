import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/api/errors';
import { type InviteSendResult, residentInvitesApi, sendAllInvites } from '@/lib/api/residentInvites';
import { useAuth } from './useAuth';
import { siteSetupKeys } from './useSiteSetup';

const retry = (count: number, err: unknown) => !(err instanceof ApiError && err.status < 500) && count < 2;
export const residentInviteKeys = { list: (apartmentId: string | undefined) => ['resident-invites', apartmentId] as const };

/** Adim 6-5: sakin davet listesi ve durumlari (60 sn'de bir yenilenir: teslim / okundu / girdi). */
export function useResidentInvites(enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: residentInviteKeys.list(user?.apartmentId),
    queryFn: ({ signal }) => residentInvitesApi.list(signal),
    enabled: enabled && !!user?.apartmentId,
    refetchInterval: 60_000,
    retry,
  });
}

/** Davet edilebilir herkese gonderir (50'serlik istekler); ilerleme `onProgress` ile. */
export function useSendInvites(onProgress?: (total: InviteSendResult) => void) {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: () => sendAllInvites((input) => residentInvitesApi.send(input), onProgress),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: residentInviteKeys.list(user?.apartmentId) });
      void qc.invalidateQueries({ queryKey: siteSetupKeys.progress(user?.apartmentId) });
    },
  });
}
