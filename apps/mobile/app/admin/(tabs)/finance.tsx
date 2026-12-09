import { AdminSectionScreen } from '@/screens/admin/AdminSectionScreen';

// F1-4 / F1-5 ile yerel Finans ekrani (fisli gider, banka satiri ve mahsup talebi onaylari) gelir.
export default function AdminFinance() {
  return (
    <AdminSectionScreen
      title="Finans"
      description="Fiş fotoğraflı gider ekleme, banka satırı eşleştirme ve mahsup talebi onayları."
      webPath="/admin/finance"
      webLabel="Finansı web'de aç"
    />
  );
}
