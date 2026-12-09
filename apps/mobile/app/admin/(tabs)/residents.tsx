import { AdminSectionScreen } from '@/screens/admin/AdminSectionScreen';

// F1-6 ile yerel salt-okunur daire borc ve kisi listesi gelir.
export default function AdminResidents() {
  return (
    <AdminSectionScreen
      title="Sakinler"
      description="Daire borçları ve kişi listesi."
      webPath="/admin/units"
      webLabel="Daireleri web'de aç"
    />
  );
}
