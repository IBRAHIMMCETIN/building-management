import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFeature } from '@/context/SiteFeaturesContext';
import { type WhatsAppConsentInput, whatsappApi } from '@/lib/api/whatsapp';
import { useAuth } from './useAuth';
import { accountKeys } from './useTeam';

/** Adim 4: sakinin WhatsApp izni. Site `channels.whatsapp` kapaliysa istek gonderilmez. */
export const whatsappKeys = {
  consent: (userId: string | undefined, apartmentId: string | undefined) => ['me', 'whatsapp', userId, apartmentId] as const,
};

export function useWhatsAppConsent() {
  const { user } = useAuth();
  const on = useFeature('channels.whatsapp');
  return useQuery({
    queryKey: whatsappKeys.consent(user?.sub, user?.apartmentId),
    queryFn: ({ signal }) => whatsappApi.get(signal),
    enabled: !!user?.apartmentId && on,
  });
}

export function useSaveWhatsAppConsent() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (input: WhatsAppConsentInput) => whatsappApi.put(input),
    onSuccess: (data) => {
      qc.setQueryData(whatsappKeys.consent(user?.sub, user?.apartmentId), data);
      // Tercih ekranindaki WhatsApp konulari izne baglidir.
      void qc.invalidateQueries({ queryKey: accountKeys.notifications(user?.sub) });
    },
  });
}
