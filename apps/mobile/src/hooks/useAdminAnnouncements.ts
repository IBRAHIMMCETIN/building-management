import type { Announcement, CreateAnnouncementInput, UpdateAnnouncementInput } from '@bm/shared/api/announcements';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFeature } from '@/context/SiteFeaturesProvider';
import { adminEndpoints } from '@/lib/api/adminEndpoints';
import { adminKeys, useAdminScope } from './useAdminOverview';

/*
 * Yonetim paneli duyurulari (web: hooks/useAnnouncements.ts). Liste tek sorgu (`status=all`; filtre
 * ekranda). Yazma uclari yalnizca yazma rollerinde cagrilir (denetci dugmeleri hic gormez; API 403).
 */

export function useAdminAnnouncements() {
  const { api, apt, enabled } = useAdminScope();
  return useQuery({ queryKey: adminKeys.announcements(apt), queryFn: ({ signal }) => adminEndpoints.announcements(api, 'all', signal).then((r) => r.items), enabled });
}

export function useAdminAnnouncement(id: string) {
  const { api, apt, enabled } = useAdminScope();
  return useQuery({ queryKey: adminKeys.announcement(apt, id), queryFn: ({ signal }) => adminEndpoints.announcement(api, id, signal), enabled: enabled && !!id });
}

/** WhatsApp teslim ozeti: yalnizca WhatsApp istenmis duyuruda ve `channels.whatsapp` acik sitede. */
export function useAnnouncementWhatsApp(announcement: Pick<Announcement, 'announcementId' | 'whatsapp' | 'status'> | undefined) {
  const { api, apt, enabled } = useAdminScope();
  const on = useFeature('channels.whatsapp');
  const id = announcement?.announcementId ?? '';
  return useQuery({
    queryKey: adminKeys.announcementWhatsApp(apt, id),
    queryFn: ({ signal }) => adminEndpoints.announcementWhatsApp(api, id, signal),
    enabled: enabled && on && !!announcement?.whatsapp && announcement.status !== 'draft',
    retry: false,
  });
}

/** Blok listesi (duyuru hedefi "Seçili bloklar"); yalnizca aktif bloklar. */
export function useSiteBlocks() {
  const { api, apt, enabled } = useAdminScope();
  return useQuery({
    queryKey: adminKeys.blocks(apt),
    queryFn: ({ signal }) => adminEndpoints.blocks(api, apt, signal).then((r) => r.items.filter((b) => b.status === 'active')),
    enabled,
    staleTime: 10 * 60_000,
  });
}

export type AnnouncementDraft = Omit<CreateAnnouncementInput, 'publishAt' | 'expiresAt'>;

/**
 * Olustur / duzenle / yayinla / arsivle. "Yayınla" yeni duyuruda iki adimdir (taslak + onay): onay
 * basarisiz olursa duyuru taslak olarak kalir ve hata gosterilir (yeniden "Yayınla" ayni taslagi onaylar).
 */
export function useAnnouncementActions() {
  const { api, apt } = useAdminScope();
  const qc = useQueryClient();
  const settle = { onSettled: () => qc.invalidateQueries({ queryKey: adminKeys.announcements(apt) }) };
  return {
    create: useMutation({ mutationFn: (input: AnnouncementDraft) => adminEndpoints.createAnnouncement(api, input), ...settle }),
    update: useMutation({ mutationFn: (v: { id: string; input: UpdateAnnouncementInput }) => adminEndpoints.updateAnnouncement(api, v.id, v.input), ...settle }),
    approve: useMutation({ mutationFn: (v: { id: string; version: number }) => adminEndpoints.approveAnnouncement(api, v.id, v.version), ...settle }),
    archive: useMutation({ mutationFn: (v: { id: string; version: number }) => adminEndpoints.archiveAnnouncement(api, v.id, v.version), ...settle }),
  };
}
