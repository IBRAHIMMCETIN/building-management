import { OFFICE_ROLES, type Role } from '@bm/shared/roles';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/context/AuthProvider';
import { useFeature } from '@/context/SiteFeaturesProvider';
import { adminEndpoints } from '@/lib/api/adminEndpoints';
import { adminCanWrite } from '@/lib/admin/access';
import { useServices } from '@/services';

/*
 * Yonetim paneli sorgulari (web: hooks/useFinancePeriods.ts `useFinanceDashboard`, useTickets.ts
 * `useTicketBoard`, useDashboardPending.ts). Anahtarlar apartman bazli: baglam degisince eski
 * apartmanin verisi gosterilmez. Her kaynak ayri sorgudur: biri hata verirse digerleri etkilenmez.
 */
export const adminKeys = {
  all: (apt: string) => ['apartment', apt, 'admin'] as const,
  dashboard: (apt: string) => [...adminKeys.all(apt), 'finance-dashboard'] as const,
  board: (apt: string) => [...adminKeys.all(apt), 'ticket-board'] as const,
  planRequests: (apt: string) => [...adminKeys.all(apt), 'plan-requests', 'pending'] as const,
  announcements: (apt: string) => [...adminKeys.all(apt), 'announcements'] as const,
  announcement: (apt: string, id: string) => [...adminKeys.announcements(apt), id] as const,
  announcementWhatsApp: (apt: string, id: string) => [...adminKeys.announcements(apt), id, 'whatsapp'] as const,
  blocks: (apt: string) => [...adminKeys.all(apt), 'blocks'] as const,
  summary: (apt: string) => [...adminKeys.all(apt), 'finance-summary'] as const,
  accounts: (apt: string, type: string) => [...adminKeys.all(apt), 'accounts', type] as const,
  expenses: (apt: string) => [...adminKeys.all(apt), 'expenses'] as const,
  bankAccounts: (apt: string) => [...adminKeys.all(apt), 'bank', 'accounts'] as const,
  bankQueue: (apt: string, bankAccountId: string) => [...adminKeys.all(apt), 'bank', 'queue', bankAccountId] as const,
  bankLine: (apt: string, bankAccountId: string, lineId: string) => [...adminKeys.all(apt), 'bank', 'line', bankAccountId, lineId] as const,
  offsetRequests: (apt: string) => [...adminKeys.all(apt), 'offset-requests', 'pending'] as const,
  duesStatus: (apt: string) => [...adminKeys.all(apt), 'dues-status'] as const,
  people: (apt: string) => [...adminKeys.all(apt), 'people'] as const,
  memberships: (apt: string) => [...adminKeys.all(apt), 'memberships'] as const,
};

export function useAdminScope() {
  const { user } = useAuth();
  const { api } = useServices();
  const apt = user?.apartmentId ?? '';
  const role = user?.role;
  const isOffice = !!role && (OFFICE_ROLES as readonly Role[]).includes(role);
  return { api, apt, role, enabled: !!apt && isOffice, canWrite: adminCanWrite(role) };
}

export function useFinanceDashboard() {
  const { api, apt, enabled } = useAdminScope();
  return useQuery({ queryKey: adminKeys.dashboard(apt), queryFn: ({ signal }) => adminEndpoints.financeDashboard(api, signal), enabled, staleTime: 60_000 });
}

export function useTicketBoard() {
  const { api, apt, enabled } = useAdminScope();
  return useQuery({ queryKey: adminKeys.board(apt), queryFn: ({ signal }) => adminEndpoints.ticketBoard(api, signal), enabled, staleTime: 60_000 });
}

/**
 * Bekleyen yapilandirma talebi sayisi: yalnizca yazma rolleri (KVKK: denetcide istek hic gonderilmez)
 * ve `admin.debtRestructure` acik sitede (kapaliysa API 403 feature_disabled doner).
 */
export function usePendingPlanRequests() {
  const { api, apt, enabled, canWrite } = useAdminScope();
  const featureOn = useFeature('admin.debtRestructure');
  return useQuery({
    queryKey: adminKeys.planRequests(apt),
    queryFn: ({ signal }) => adminEndpoints.planRequests(api, signal).then((r) => r.pendingCount),
    enabled: enabled && canWrite && featureOn,
    staleTime: 60_000,
  });
}
