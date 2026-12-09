import { useLocalSearchParams } from 'expo-router';
import { OffsetRequestScreen } from '@/screens/admin/finance/OffsetRequestScreen';

export default function OffsetRequestRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <OffsetRequestScreen id={id ?? ''} />;
}
