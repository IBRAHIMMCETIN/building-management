import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/api/errors';
import { privacyApi } from '@/lib/api/privacy';
import { useAuth } from './useAuth';

/** Adim 8 - KVKK sorgulari. Okundu durumu `me` anahtarinda (baglam degisiminde de dogru oturuma bagli). */
const retry = (count: number, err: unknown) => !(err instanceof ApiError && err.status < 500) && count < 2;

export const privacyKeys = {
  legal: (sub?: string, apartmentId?: string, role?: string) => ['me', 'legal', sub, apartmentId, role] as const,
  stats: (apartmentId?: string) => ['privacy', apartmentId, 'legal-stats'] as const,
  mine: (sub?: string, apartmentId?: string) => ['privacy', apartmentId, 'me', sub] as const,
  requests: (apartmentId?: string) => ['privacy', apartmentId, 'requests'] as const,
  anonymize: (apartmentId?: string, userId?: string) => ['privacy', apartmentId, 'anonymize', userId] as const,
  departed: (apartmentId?: string) => ['privacy', apartmentId, 'departed'] as const,
  platformStats: () => ['platform', 'privacy', 'legal-stats'] as const,
  platformRequests: (filter: string) => ['platform', 'privacy', 'requests', filter] as const,
};

/** Aktif baglamda bekleyen okundu / kabul (platform yoneticisi ve destek oturumunda bos). */
export function useLegalStatus() {
  const { user, support } = useAuth();
  const enabled = Boolean(user?.apartmentId && user.role && user.role !== 'platform_admin' && !support && !user.setupGrant);
  return useQuery({
    queryKey: privacyKeys.legal(user?.sub, user?.apartmentId, user?.role),
    queryFn: ({ signal }) => privacyApi.legalStatus(signal),
    enabled,
    retry,
    staleTime: 5 * 60_000,
  });
}

export function useAcknowledgeLegal() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: privacyApi.acknowledge,
    onSuccess: (status) => qc.setQueryData(privacyKeys.legal(user?.sub, user?.apartmentId, user?.role), status),
    onError: (err) => {
      // Metin bu arada guncellendi: yeni surumu getir.
      if (err instanceof ApiError && err.status === 409) void qc.invalidateQueries({ queryKey: privacyKeys.legal(user?.sub, user?.apartmentId, user?.role) });
    },
  });
}

export function useSiteLegalStats(enabled = true) {
  const { user } = useAuth();
  return useQuery({ queryKey: privacyKeys.stats(user?.apartmentId), queryFn: ({ signal }) => privacyApi.siteStats(signal), enabled: enabled && !!user?.apartmentId, retry });
}

export function useBoardNotice() {
  return useMutation({ mutationFn: privacyApi.notice });
}

export function useMyPrivacy() {
  const { user } = useAuth();
  return useQuery({ queryKey: privacyKeys.mine(user?.sub, user?.apartmentId), queryFn: ({ signal }) => privacyApi.mine(signal), enabled: !!user?.apartmentId, retry });
}

export function useExportMine() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({ mutationFn: privacyApi.exportMine, onSettled: () => void qc.invalidateQueries({ queryKey: privacyKeys.mine(user?.sub, user?.apartmentId) }) });
}

export function useCreatePrivacyRequest() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({ mutationFn: privacyApi.createRequest, onSuccess: () => void qc.invalidateQueries({ queryKey: privacyKeys.mine(user?.sub, user?.apartmentId) }) });
}

export function useSitePrivacyRequests(enabled = true) {
  const { user } = useAuth();
  return useQuery({ queryKey: privacyKeys.requests(user?.apartmentId), queryFn: ({ signal }) => privacyApi.siteRequests(signal), enabled: enabled && !!user?.apartmentId, retry });
}

export function useRespondPrivacyRequest() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (v: { requestId: string; status: 'in_review' | 'answered' | 'rejected'; response?: string; expectedVersion: number }) =>
      privacyApi.respond(v.requestId, { status: v.status, ...(v.response ? { response: v.response } : {}), expectedVersion: v.expectedVersion }),
    onSettled: () => void qc.invalidateQueries({ queryKey: privacyKeys.requests(user?.apartmentId) }),
  });
}

export function useDepartedPeople(enabled = true) {
  const { user } = useAuth();
  return useQuery({ queryKey: privacyKeys.departed(user?.apartmentId), queryFn: ({ signal }) => privacyApi.departedPeople(signal), enabled: enabled && !!user?.apartmentId, retry });
}

export function useAnonymizePreview(userId: string | undefined) {
  const { user } = useAuth();
  return useQuery({
    queryKey: privacyKeys.anonymize(user?.apartmentId, userId),
    queryFn: ({ signal }) => privacyApi.anonymizePreview(userId as string, signal),
    enabled: !!userId && !!user?.apartmentId,
    retry,
    staleTime: 0,
  });
}

export function useAnonymize() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { userId: string; confirmToken: string; confirmText: string; reason: string }) =>
      privacyApi.anonymize(v.userId, { confirmToken: v.confirmToken, confirmText: v.confirmText, reason: v.reason }),
    onSettled: () => void qc.invalidateQueries(),
  });
}

export function usePlatformLegalStats() {
  return useQuery({ queryKey: privacyKeys.platformStats(), queryFn: ({ signal }) => privacyApi.platformStats(signal), retry });
}

export function usePlatformPrivacyRequests(filter: 'open' | 'all') {
  return useQuery({ queryKey: privacyKeys.platformRequests(filter), queryFn: ({ signal }) => privacyApi.platformRequests(filter, signal), retry, refetchInterval: 5 * 60_000 });
}

export function useCreateManualPrivacyRequest() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: privacyApi.createManualRequest, onSuccess: () => void qc.invalidateQueries({ queryKey: ['platform', 'privacy', 'requests'] }) });
}
