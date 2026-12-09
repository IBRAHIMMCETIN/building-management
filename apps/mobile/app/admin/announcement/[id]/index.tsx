import { useLocalSearchParams } from 'expo-router';
import { AnnouncementDetailScreen } from '@/screens/admin/announcements/AnnouncementDetailScreen';

export default function AnnouncementDetailRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <AnnouncementDetailScreen id={id ?? ''} />;
}
