import { useLocalSearchParams } from 'expo-router';
import { useAdminAccess } from '@/lib/admin/access';
import { StaffTicketScreen } from '@/screens/staff/StaffTicketScreen';

/** Yonetim paneli talep ayrintisi: yonetici / yonetim firmasi atar ve gecis yapar; denetci salt okur. */
export default function AdminTicketRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { canWrite } = useAdminAccess();
  return <StaffTicketScreen id={id ?? ''} viewer={canWrite ? 'manager' : 'observer'} />;
}
