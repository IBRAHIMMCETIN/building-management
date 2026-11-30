import { z } from 'zod';
import { apiClient } from './client';

/*
 * Adim 6-2 / 6-3 - yonetici panelindeki kurulum kontrol listesi (apps/api/src/modules/site-setup/progress.ts).
 *   GET  /api/site-setup                       -> { mode: live } | { mode: setup, steps, canComplete, blockers }
 *   POST /api/site-setup/steps/:step/confirm   { note? }
 *   POST /api/site-setup/steps/:step/reopen
 *   POST /api/site-setup/complete              -> { setup, endedSetupGrants }
 */

export const SETUP_STEP_KEYS = ['units', 'people', 'openingBalances', 'accountChart', 'duesPlan', 'bank', 'team', 'residentInvite'] as const;
export type SetupStepKey = (typeof SETUP_STEP_KEYS)[number];

const confirmationSchema = z.object({ at: z.string(), by: z.string(), note: z.string().optional() });

export const setupStepSchema = z.object({
  key: z.enum(SETUP_STEP_KEYS),
  status: z.enum(['done', 'confirmed', 'todo']),
  required: z.boolean(),
  confirmable: z.boolean(),
  detail: z.record(z.string(), z.union([z.number(), z.boolean()])),
  confirmation: confirmationSchema.optional(),
});
export type SetupStep = z.infer<typeof setupStepSchema>;

const setupStateSchema = z.object({
  status: z.enum(['in_progress', 'completed']),
  startedAt: z.string(),
  startedBy: z.string(),
  completedAt: z.string().optional(),
  completedBy: z.string().optional(),
});

export const siteSetupProgressSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('live'), setup: setupStateSchema.optional() }),
  z.object({
    mode: z.literal('setup'),
    setup: setupStateSchema,
    steps: z.array(setupStepSchema),
    canComplete: z.boolean(),
    blockers: z.array(z.enum(SETUP_STEP_KEYS)),
  }),
]);
export type SiteSetupProgress = z.infer<typeof siteSetupProgressSchema>;

const completeSchema = z.object({ setup: setupStateSchema, endedSetupGrants: z.number().int() });

const step = (key: SetupStepKey) => `/api/site-setup/steps/${encodeURIComponent(key)}`;

export const siteSetupApi = {
  progress: (signal?: AbortSignal) => apiClient.get('/api/site-setup', { signal, schema: siteSetupProgressSchema }),
  confirm: (key: SetupStepKey, note?: string) => apiClient.post(`${step(key)}/confirm`, note ? { note } : {}, { schema: siteSetupProgressSchema }),
  reopen: (key: SetupStepKey) => apiClient.post(`${step(key)}/reopen`, {}, { schema: siteSetupProgressSchema }),
  complete: () => apiClient.post('/api/site-setup/complete', {}, { schema: completeSchema }),
};

/** Ekranda adim sirasi, basligi, aciklamasi ve gidilecek ekran. */
export const SETUP_STEP_INFO: Record<SetupStepKey, { title: string; description: string; to?: string; action?: string; confirmLabel?: string }> = {
  units: {
    title: 'Bloklar ve daireler',
    description: 'Tüm bağımsız bölümler (blok, daire no, m², arsa payı). En kolayı Toplu Aktarım ile Excel dosyasından.',
    to: '/admin/import',
    action: 'Toplu aktarım',
  },
  people: {
    title: 'Kişiler ve mülkiyet',
    description: 'Her dairenin kat maliki (ve varsa kiracısı), giriş telefonlarıyla. Toplu aktarımdaki Kişiler sayfası.',
    to: '/admin/import',
    action: 'Toplu aktarım',
    confirmLabel: 'Maliki bilinmeyen daireler var, böyle devam et',
  },
  openingBalances: {
    title: 'Açılış bakiyeleri',
    description: "Önceki yönetimden devreden borç / alacaklar (devir tarihiyle Toplu Aktarım'daki Bakiyeler sayfasından girilir).",
    to: '/admin/import',
    action: 'Toplu aktarım',
    confirmLabel: 'Devreden bakiye yok',
  },
  accountChart: {
    title: 'Hesap planı',
    description: 'Gelir ve gider hesapları hazır gelir. Sitenize özel kalem (ör. bahçe bakımı) gerekiyorsa ekleyin.',
    to: '/admin/settings',
    action: 'Ayarlar',
    confirmLabel: 'Gözden geçirdim',
  },
  duesPlan: {
    title: 'Aidat planı, son ödeme günü ve gecikme oranı',
    description: 'Aylık toplam aidat, dağıtım anahtarı (eşit / m² / arsa payı), son ödeme günü ve gecikme tazminatı. Bu sayfadan ayarlanabilir.',
    confirmLabel: 'Otomatik aidat kullanılmayacak',
  },
  bank: {
    title: 'Banka hesabı (IBAN)',
    description: 'Sakinlerin havale / EFT ekranında görünecek IBAN ve hesap sahibi.',
    to: '/admin/settings',
    action: 'Ayarlar',
    confirmLabel: 'IBAN daha sonra girilecek',
  },
  team: {
    title: 'Yönetici',
    description: 'Siteyi yönetecek en az bir yönetici (e-posta ile davet). Platformun geçici kurulum yetkisi sayılmaz.',
    to: '/admin/settings',
    action: 'Ayarlar → Yönetim ekibi',
  },
  residentInvite: {
    title: 'Sakinlere WhatsApp daveti',
    description: 'Giriş telefonu kayıtlı sakinlere WhatsApp ile hesap bilgisi. Sitede telefonla giriş açık olmalı; kurulumu engellemez.',
    confirmLabel: 'Davet daha sonra',
  },
};
