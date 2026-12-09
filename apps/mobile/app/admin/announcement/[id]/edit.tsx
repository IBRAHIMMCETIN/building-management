import { useLocalSearchParams } from 'expo-router';
import { AnnouncementFormScreen } from '@/screens/admin/announcements/AnnouncementFormScreen';

export default function EditAnnouncementRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <AnnouncementFormScreen id={id ?? ''} />;
}
