import { useLocalSearchParams } from 'expo-router';
import { parseFinanceTab } from '@/lib/admin/finance';
import { AdminFinanceScreen } from '@/screens/admin/finance/AdminFinanceScreen';

/** `?tab=approvals`: Özet bekleyen isleri (banka satiri, mahsup talebi) Onaylar bolumunu acar. */
export default function AdminFinance() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const initial = parseFinanceTab(tab);
  return <AdminFinanceScreen key={initial} initialTab={initial} />;
}
