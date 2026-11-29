import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFeature } from '@/context/SiteFeaturesContext';
import { phoneApi } from '@/lib/api/phone';
import { useAuth } from './useAuth';
import { unitKeys } from './useUnits';

/** Telefonla giris kullanabilen roller (yonetim rolleri e-posta + sifre + TOTP ile girer). */
export const PHONE_LOGIN_ROLES = ['resident', 'building_staff', 'security_guard'] as const;

export const phoneKeys = {
  mine: (userId: string | undefined, apartmentId: string | undefined) => ['me', 'phone', userId, apartmentId] as const,
};

/** Adim 5c: Hesabim -> "Telefon numaram" karti gorunur mu? (sitede auth.phoneOtp + telefonla giris rolu) */
export function usePhoneCardVisible(): boolean {
  const { user } = useAuth();
  const on = useFeature('auth.phoneOtp');
  return on && !!user?.apartmentId && !!user.role && (PHONE_LOGIN_ROLES as readonly string[]).includes(user.role);
}

export function useMyPhone() {
  const { user } = useAuth();
  const visible = usePhoneCardVisible();
  return useQuery({
    queryKey: phoneKeys.mine(user?.sub, user?.apartmentId),
    queryFn: ({ signal }) => phoneApi.mine(signal),
    enabled: visible,
  });
}

export function useStartPhoneChange() {
  return useMutation({ mutationFn: (phone: string) => phoneApi.start(phone) });
}

export function useVerifyPhoneChange() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (code: string) => phoneApi.verify(code),
    onSuccess: () => qc.invalidateQueries({ queryKey: phoneKeys.mine(user?.sub, user?.apartmentId) }),
  });
}

/** Yonetici: kisinin giris telefonunu gerekceyle duzeltir. */
export function useCorrectPhone() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const apartmentId = user?.apartmentId ?? '';
  return useMutation({
    mutationFn: ({ userId, phone, reason }: { userId: string; phone: string; reason: string }) => phoneApi.correct(userId, { phone, reason }),
    onSuccess: () => qc.invalidateQueries({ queryKey: unitKeys.people(apartmentId) }),
  });
}
