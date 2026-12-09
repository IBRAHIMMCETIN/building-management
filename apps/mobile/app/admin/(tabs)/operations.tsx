import { AdminSectionScreen } from '@/screens/admin/AdminSectionScreen';

// F1-3 ile yerel İşlemler ekrani (talepler, gorevli atama, duyuru yayinlama) gelir.
export default function AdminOperations() {
  return (
    <AdminSectionScreen
      title="İşlemler"
      description="Arıza / talep takibi, görevliye atama ve duyuru yayınlama."
      webPath="/admin/tickets"
      webLabel="Talepleri web'de aç"
    />
  );
}
