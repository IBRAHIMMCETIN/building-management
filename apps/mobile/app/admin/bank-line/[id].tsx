import { useLocalSearchParams } from 'expo-router';
import { BankLineScreen } from '@/screens/admin/finance/BankLineScreen';

export default function BankLineRoute() {
  const { id, bankAccountId } = useLocalSearchParams<{ id: string; bankAccountId?: string }>();
  return <BankLineScreen lineId={id ?? ''} bankAccountId={bankAccountId ?? ''} />;
}
