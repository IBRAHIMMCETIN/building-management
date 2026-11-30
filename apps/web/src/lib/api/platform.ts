import { type DemoEraseStatus, demoRequestErasedSchema, demoRequestListSchema } from '@bm/shared/api/demoRequests';
import { z } from 'zod';
import { apiClient } from './client';

/*
 * Platform ekibi (yalnizca platform_admin):
 *   GET /api/admin/apartments   tum apartmanlarin dizini (ad, tur, il/ilce, durum)
 * Apartman ici veri (daire, kisi, finans) platform rolune acik degildir.
 */

export const SITE_TYPE_LABELS = { apartment: 'Apartman', site: 'Site', residence: 'Rezidans' } as const;

export const platformSiteSchema = z.object({
  siteId: z.string(),
  tenantId: z.string(),
  name: z.string(),
  type: z.enum(['apartment', 'site', 'residence']),
  city: z.string(),
  district: z.string(),
  status: z.enum(['active', 'inactive']),
  /** Adim 6: platform sihirbaziyla acilan sitenin kurulum durumu (eski sitelerde yok). */
  setupStatus: z.enum(['in_progress', 'completed']).optional(),
  createdAt: z.string(),
});
export type PlatformSite = z.infer<typeof platformSiteSchema>;

/*
 * Adim 6-1: POST /api/admin/site-setup — "Yeni site kur" sihirbazi (site + bloklar + platformun
 * gecici kurulum yetkisi + istege bagli ilk yonetici daveti). Ayni requestId tekrar gonderilirse
 * ikinci site acilmaz (replayed).
 */
export type SiteSetupInput = {
  requestId: string;
  name: string;
  type: PlatformSite['type'];
  address: { line1: string; district: string; city: string; postalCode?: string };
  fiscalYearStartMonth?: number;
  blocks: string[];
  manager?: { fullName: string; email: string };
};

export const siteSetupResultSchema = z.object({
  site: z.object({ siteId: z.string(), name: z.string() }).passthrough(),
  blocks: z.array(z.object({ blockId: z.string(), name: z.string() }).passthrough()),
  setupGrant: z.object({ userId: z.string(), role: z.literal('apartment_manager') }),
  manager: z.discriminatedUnion('status', [
    z.object({ status: z.literal('invited'), invitation: z.string(), userId: z.string() }),
    z.object({ status: z.literal('failed'), error: z.string(), message: z.string() }),
    z.object({ status: z.literal('skipped') }),
  ]),
  replayed: z.boolean(),
});
export type SiteSetupResult = z.infer<typeof siteSetupResultSchema>;

/** Adim 6-4: GET /api/admin/site-setup/progress — kurulumdaki sitelerin YALNIZCA sayisal ilerlemesi. */
export const setupProgressSummarySchema = z.object({
  siteId: z.string(),
  stepsDone: z.number().int(),
  stepsTotal: z.number().int(),
  canComplete: z.boolean(),
  units: z.number().int(),
  people: z.number().int(),
  unitsWithoutOwner: z.number().int(),
  managers: z.number().int(),
  invited: z.number().int(),
});
export type SetupProgressSummary = z.infer<typeof setupProgressSummarySchema>;
const setupProgressListSchema = z.object({ items: z.array(setupProgressSummarySchema) });

/** Platform satirindaki kisa ozet: "Kurulum 5/8 · 120 daire · 150 kişi · 40 davet". */
export function setupProgressText(p: SetupProgressSummary): string {
  const parts = [`Kurulum ${p.stepsDone}/${p.stepsTotal}`, `${p.units} daire`, `${p.people} kişi`, `${p.invited} davet`];
  if (p.managers === 0) parts.push('yönetici yok');
  return parts.join(' · ');
}

const directorySchema = z.object({ items: z.array(platformSiteSchema) });

export const platformApi = {
  apartments: (signal?: AbortSignal) => apiClient.get('/api/admin/apartments', { signal, schema: directorySchema }),
  /** Adim 6-4: kurulumdaki sitelerin sayisal ilerlemesi. */
  setupProgress: (signal?: AbortSignal) => apiClient.get('/api/admin/site-setup/progress', { signal, schema: setupProgressListSchema }),
  /** Adim 6-1: yeni site kurulumu. */
  createSite: (input: SiteSetupInput) => apiClient.post('/api/admin/site-setup', input, { schema: siteSetupResultSchema }),
  /** Tanitim sayfasindan gelen demo talepleri (en yeni once, sayfali). */
  demoRequests: (cursor: string | undefined, signal?: AbortSignal) =>
    apiClient.get('/api/platform/demo-requests', { signal, query: { limit: 25, cursor }, schema: demoRequestListSchema }),
  /** KVKK silme talebi / spam: kisisel alanlar kaldirilir, kayit listeden duser (platform denetim zinciri). */
  eraseDemoRequest: (requestId: string, body: { status: DemoEraseStatus; reason: string }) =>
    apiClient.post(`/api/platform/demo-requests/${encodeURIComponent(requestId)}/erase`, body, { schema: demoRequestErasedSchema }),
};

/** Ad, il veya ilceye gore arama (Turkce buyuk/kucuk harf duyarsiz). */
export function matchesSiteQuery(site: Pick<PlatformSite, 'name' | 'city' | 'district'>, query: string): boolean {
  const q = query.trim().toLocaleLowerCase('tr');
  if (!q) return true;
  return `${site.name} ${site.district} ${site.city}`.toLocaleLowerCase('tr').includes(q);
}
