import { useLocalSearchParams } from 'expo-router';
import { UnitResidentsScreen } from '@/screens/admin/residents/UnitResidentsScreen';

export default function UnitResidentsRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <UnitResidentsScreen unitId={id ?? ''} />;
}
