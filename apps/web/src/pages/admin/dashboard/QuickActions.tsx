import { FilePlus2, FileUp, HandCoins, Megaphone, Wrench } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Button, buttonClasses } from '@/components/ui';
import { useFeature } from '@/context/SiteFeaturesContext';
import { useAnnouncementPermissions } from '@/hooks/useAnnouncements';
import { useFinancePermissions } from '@/hooks/useFinance';
import { useTicketPermissions } from '@/hooks/useTickets';
import { useBlocks } from '@/hooks/useUnits';
import { AnnouncementDialog } from '../announcements/AnnouncementDialog';
import { ChargeDuesDialog } from '../finance/ChargeDuesDialog';
import { PaymentDialog } from '../finance/PaymentDialog';
import { NewTicketDialog } from '../tickets/NewTicketDialog';

type Modal = 'charge' | 'payment' | 'announcement' | 'ticket' | null;

/**
 * Hizli islemler (sayfa basligi sagi): mevcut pencereler burada acilir, banka ekstresi Finans →
 * Banka sekmesine goturur (ekstre hesap secimiyle orada yuklenir). Her dugme yalnizca yetkili role
 * gorunur (yetki yine API'de); pencereler yalnizca acikken baglanir (kapaliyken veri okumaz).
 */
export function QuickActions() {
  const finance = useFinancePermissions();
  const announcements = useAnnouncementPermissions();
  const tickets = useTicketPermissions();
  const navigate = useNavigate();
  const bankOn = useFeature('finance.bankReconciliation');
  const [modal, setModal] = useState<Modal>(null);
  const close = () => setModal(null);

  if (!finance.canWrite && !announcements.canWrite && !tickets.canCreate) return null;

  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Hızlı işlemler">
      {finance.canWrite && (
        <>
          <Button variant="secondary" onClick={() => setModal('charge')}>
            <FilePlus2 className="size-4" aria-hidden="true" />
            Aidat oluştur
          </Button>
          {bankOn && (
            <Link to="/admin/finance?tab=bank" className={buttonClasses('secondary')}>
              <FileUp className="size-4" aria-hidden="true" />
              Banka ekstresi yükle
            </Link>
          )}
        </>
      )}
      {announcements.canWrite && (
        <Button variant="secondary" onClick={() => setModal('announcement')}>
          <Megaphone className="size-4" aria-hidden="true" />
          Duyuru yayınla
        </Button>
      )}
      {tickets.canCreate && (
        <Button variant={finance.canWrite ? 'secondary' : 'primary'} onClick={() => setModal('ticket')}>
          <Wrench className="size-4" aria-hidden="true" />
          Arıza talebi aç
        </Button>
      )}
      {/* Ana islem en sonda (Finans ekranindaki dugme sirasi). */}
      {finance.canWrite && (
        <Button onClick={() => setModal('payment')}>
          <HandCoins className="size-4" aria-hidden="true" />
          Tahsilat ekle
        </Button>
      )}

      {modal === 'payment' && <PaymentDialog open onClose={close} preset={null} />}
      {modal === 'charge' && <ChargeDuesDialog open onClose={close} />}
      {modal === 'announcement' && <AnnouncementLauncher onClose={close} />}
      {modal === 'ticket' && (
        <NewTicketDialog
          open
          onClose={close}
          onCreated={(id) => void navigate(`/admin/tickets?ticket=${encodeURIComponent(id)}`)}
        />
      )}
    </div>
  );
}

/** Duyuru penceresi blok listesini ister (blok hedefleme); Duyurular ekraniyla ayni aktif bloklar. */
function AnnouncementLauncher({ onClose }: { onClose: () => void }) {
  const blocks = useBlocks();
  const active = useMemo(() => (blocks.data ?? []).filter((b) => b.status === 'active'), [blocks.data]);
  return <AnnouncementDialog open onClose={onClose} blocks={active} />;
}
