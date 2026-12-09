import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { adminEndpoints } from '@/lib/api/adminEndpoints';
import { type ResidentUnitRow, buildResidentRows } from '@/lib/admin/residents';
import { useSiteBlocks } from './useAdminAnnouncements';
import { adminKeys, useAdminScope } from './useAdminOverview';

/*
 * Yonetim "Sakinler" sekmesi (web: pages/admin/units/UnitsPage.tsx + finance dues-status): daire
 * borclari, guncel uyelikler ve kisi rehberi ayri sorgulardir; ekran tek satir listesinde birlestirir.
 * Tum yonetim rolleri okur (denetcide telefonlar API'de maskelidir). Salt okunur: yazma yok.
 */

export function useDuesStatus() {
  const { api, apt, enabled } = useAdminScope();
  return useQuery({ queryKey: adminKeys.duesStatus(apt), queryFn: ({ signal }) => adminEndpoints.duesStatus(api, signal), enabled, staleTime: 60_000 });
}

export function usePeople() {
  const { api, apt, enabled } = useAdminScope();
  return useQuery({ queryKey: adminKeys.people(apt), queryFn: ({ signal }) => adminEndpoints.residents(api, signal).then((r) => r.items), enabled, staleTime: 5 * 60_000 });
}

export function useMemberships() {
  const { api, apt, enabled } = useAdminScope();
  return useQuery({ queryKey: adminKeys.memberships(apt), queryFn: ({ signal }) => adminEndpoints.memberships(api, signal).then((r) => r.items), enabled, staleTime: 5 * 60_000 });
}

/**
 * Birlesik daire satirlari. Borc listesi zorunlu kaynaktir (yoksa liste yok); kisi / uyelik / blok
 * okunamazsa satirlar yine gelir, kisiler bos kalir ve `peopleError` doner (ekran uyari gosterir).
 */
export function useResidentRows() {
  const dues = useDuesStatus();
  const people = usePeople();
  const memberships = useMemberships();
  const blocks = useSiteBlocks();
  const rows = useMemo<ResidentUnitRow[] | undefined>(
    () =>
      dues.data
        ? buildResidentRows({
            dues: dues.data.items,
            memberships: memberships.data ?? [],
            people: people.data ?? [],
            blockName: (id) => blocks.data?.find((b) => b.blockId === id)?.name,
          })
        : undefined,
    [dues.data, memberships.data, people.data, blocks.data],
  );
  return {
    rows,
    blocks: blocks.data ?? [],
    asOf: dues.data?.asOf,
    isPending: dues.isPending,
    error: dues.error,
    peopleError: people.error ?? memberships.error,
    refetch: () => Promise.all([dues.refetch(), people.refetch(), memberships.refetch(), blocks.refetch()]),
  };
}
