import { useLocalSearchParams } from 'expo-router';
import { parseOperationsTab } from '@/lib/admin/operations';
import { AdminOperationsScreen } from '@/screens/admin/AdminOperationsScreen';

/** `?tab=announcements`: duyuru bildirimi / Özet hizli islemi Duyurular bolumunu acar. */
export default function AdminOperations() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const initial = parseOperationsTab(tab);
  return <AdminOperationsScreen key={initial} initialTab={initial} />;
}
