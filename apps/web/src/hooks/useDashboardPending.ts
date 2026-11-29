import type { UseQueryResult } from '@tanstack/react-query';
import { useFeature, useSiteFeatures } from '@/context/SiteFeaturesContext';
import { type PendingItem, buildPending } from '@/lib/dashboard/pending';
import { operationsPending } from '@/lib/tickets/pending';
import { useAssemblies, useConsents } from './useAssemblies';
import { useEquipmentExpiring } from './useEquipment';
import { useFinancePermissions } from './useFinance';
import { useFinanceDashboard } from './useFinancePeriods';
import { useMaintenanceTasks } from './useMaintenance';
import { usePendingBookings } from './useReservations';
import { usePlanRequests } from './useRestructure';
import { useTenders } from './useTenders';
import { useTicketBoard, useTicketPermissions } from './useTickets';

export type PendingSourceState = { label: string; error: unknown; retry: () => void };

/** Istanbul takvim gunu. */
const istanbulToday = (now: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(now);

/**
 * Genel Bakis "Bekleyen isler": finans (banka, online odeme, mahsup, sayac, kapanis), ariza / SLA /
 * bakim, taksit talepleri, rezervasyon onayi, ihale karari, ekipman son tarihleri, genel kurul cagrisi
 * ve yazili riza. Kapali modulun sorgusu hic calismaz (site ozelligi); okunamayan kaynak yalnizca
 * kendi kalemlerini getirmez ve `failed` listesinde adiyla doner. Ayni sorgular Genel Bakis'in diger
 * kartlariyla (ve ilgili ekranlarla) onbellegi paylasir.
 */
export function useDashboardPending(now: Date = new Date()) {
  const { canRead: financeRead } = useFinancePermissions();
  const { canSeeBoard } = useTicketPermissions();
  const reservationsOn = useFeature('modules.reservations');
  const tendersOn = useFeature('modules.tenders');
  const equipmentOn = useFeature('modules.equipment');
  const assembliesOn = useFeature('modules.pollsAssemblies');
  const { isEnabled } = useSiteFeatures();

  const finance = useFinanceDashboard();
  const board = useTicketBoard(canSeeBoard);
  const maintenance = useMaintenanceTasks({ status: 'open', overdue: 'true' }, canSeeBoard);
  const plans = usePlanRequests('pending');
  const reservations = usePendingBookings(reservationsOn);
  const tenders = useTenders(tendersOn);
  const equipment = useEquipmentExpiring(equipmentOn);
  const assemblies = useAssemblies(assembliesOn);
  const consents = useConsents(assembliesOn);

  const sources: [string, UseQueryResult<unknown>][] = [
    ['Finans', finance],
    ['Arıza talepleri', board],
    ['Periyodik bakım', maintenance],
    ['Taksit talepleri', plans],
    ['Rezervasyonlar', reservations],
    ['İhaleler', tenders],
    ['Ekipman', equipment],
    ['Genel kurul', assemblies],
    ['Yazılı rıza', consents],
  ];

  const items: PendingItem[] = buildPending({
    today: istanbulToday(now),
    isEnabled,
    ...(financeRead && finance.data ? { finance: finance.data.pending } : {}),
    ops: operationsPending({ urgentOpen: board.data?.urgentOpenCount, slaOverdue: board.data?.overdueCount, maintenanceOverdue: maintenance.data?.length }),
    ...(plans.data ? { planRequests: plans.data } : {}),
    ...(reservationsOn && reservations.data ? { reservations: reservations.data } : {}),
    ...(tendersOn && tenders.data ? { tenders: tenders.data } : {}),
    ...(equipmentOn && equipment.data ? { equipment: equipment.data } : {}),
    ...(assembliesOn && assemblies.data ? { assemblies: assemblies.data } : {}),
    ...(assembliesOn && consents.data ? { consents: consents.data } : {}),
  });

  // `isLoading`: etkin ve ilk kez okunuyor (kapali / yetkisiz sorgu beklemede sayilmaz).
  const loading = sources.filter(([, q]) => q.isLoading).length;
  const active = sources.filter(([, q]) => q.isLoading || q.isSuccess || q.isError).length;
  // Finans ozeti okunamazsa hatayi gosterge ve grafik kartlari zaten soyler; burada tekrarlanmaz.
  const failed: PendingSourceState[] = sources
    .filter(([, q]) => q.isError && q !== finance)
    .map(([label, q]) => ({ label, error: q.error, retry: () => void q.refetch() }));

  return {
    /** Bu rol icin en az bir kaynak etkin (guvenlik gorevlisinde hicbiri yok: kart gosterilmez). */
    enabled: active > 0,
    items,
    /** Hicbir kaynak henuz donmedi. */
    isPending: active > 0 && loading === active,
    /** Bazi kaynaklar hala okunuyor (gelen kalemler gosterilir). */
    isLoadingMore: loading > 0 && loading < active,
    failed,
    /** Defter kilidi (finans okunduysa): `null` hic kapanis yok, `undefined` bilinmiyor. */
    lockedThrough: financeRead && finance.data ? finance.data.lockedThrough : undefined,
  };
}
