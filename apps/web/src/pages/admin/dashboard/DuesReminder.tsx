import { CalendarClock, FilePlus2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui';
import { useFinancePermissions } from '@/hooks/useFinance';
import { type FinanceDashboard, formatPeriod } from '@/lib/api/financePeriods';
import { ChargeDuesDialog } from '../finance/ChargeDuesDialog';

/**
 * Siradaki adim: bu ayin aidati henuz olusturulmadiysa Genel Bakis'in en ustunde tek cumle ve tek
 * islem. Yalnizca aidat yazabilen role gorunur (yetki yine API'de).
 */
export function DuesReminder({ thisMonth }: { thisMonth: FinanceDashboard['thisMonth'] }) {
  const { canWrite } = useFinancePermissions();
  const [open, setOpen] = useState(false);
  if (!canWrite || thisMonth.charged > 0) return null;
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-accent/25 bg-surface-accent px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface text-accent">
          <CalendarClock className="size-5" aria-hidden="true" />
        </span>
        <div>
          <p className="font-semibold text-text">{formatPeriod(thisMonth.period)} aidatı henüz oluşturulmadı</p>
          <p className="text-small text-text-secondary">Aidatı oluşturduğunuzda sakinler borcunu ve ödeme referansını görür.</p>
        </div>
      </div>
      <Button className="shrink-0" onClick={() => setOpen(true)}>
        <FilePlus2 className="size-4" aria-hidden="true" />
        Aidat oluştur
      </Button>
      {open && <ChargeDuesDialog open onClose={() => setOpen(false)} />}
    </div>
  );
}
