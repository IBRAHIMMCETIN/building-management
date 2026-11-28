import { type MetricsEmitter, createEmfEmitterFromEnv } from '../../observability/metrics.js';
import { type CoreRepository, coreRepository } from '../core/repository.js';
import { type SiteFeatureReader, createSiteFeatureReader } from '../features/guard.js';
import { categoryOfTemplate } from '../notifications/categories.js';
import type { Notification } from '../notifications/notifier.js';
import { type NotificationPreferences, WHATSAPP_CONSENT_VERSION, createDynamoPreferencesRepository } from '../notifications/preferences.js';
import { normalizeTrMobile } from './phone.js';
import {
  PermanentWhatsAppError,
  TransientWhatsAppError,
  UnknownWhatsAppOutcomeError,
  type WhatsAppProvider,
  createMetaWhatsAppProvider,
  createMockWhatsAppProvider,
  loadWhatsAppConfig,
  whatsAppSecretLoader,
} from './provider.js';
import { type WhatsAppSkipReason, type WhatsAppStore, createDynamoWhatsAppStore } from './store.js';
import { type TemplateContext, selectWhatsAppTemplate } from './templates.js';

/**
 * Adim 4 - WhatsApp bildirim kanali (notification worker). E-posta ve push'un sectigi AYNI
 * bildirimler icin, ek ve bagimsiz bir kanal: WhatsApp gitmese de (ozellik kapali, izin / numara
 * yok, Meta hatasi) e-posta ve push akisi aynen calisir.
 *
 * Olay basina:
 *  1. Site `channels.whatsapp` kapaliysa hicbir sey yapilmaz (okuma / yazma yok).
 *  2. Yalnizca onayli sablonu olan bildirimler (aidat hatirlatma, yeni aidat, odeme alindi,
 *     gecikme, yoneticinin WhatsApp istedigi duyuru) islenir; digerleri sessizce atlanir.
 *  3. Alici basina: onceki teslim kaydi varsa atla (mukerrer yok) -> acik riza (guncel surum) ->
 *     kategori tercihi -> numara (TR cep, E.164) -> deneme kilidi -> Meta sablon gonderimi -> kayit.
 *     Atlanan alicilar da (neden ile) kaydedilir: yonetici ozetinde "ulasilamadi" sayisi.
 *  4. Kalici red -> `failed` kaydi + `WhatsAppFailed` metrigi (alarm). Gecici hata -> deneme serbest
 *     birakilir, olay sonunda `TransientWhatsAppError` (SQS yalnizca kalanlari tekrar dener).
 *     Sonucu bilinmeyen gonderim (ag zaman asimi) tekrar edilmez (mukerrer mesaj yerine kayip).
 *
 * Log'a numara, baslik veya parametre yazilmaz.
 */

export type WhatsAppOutcome = {
  considered: number;
  sent: number;
  failed: number;
  retry: number;
  alreadySent: number;
  skipped: Partial<Record<WhatsAppSkipReason, number>>;
};

export type WhatsAppChannel = {
  /** Site kapaliysa / sablonlu bildirim yoksa `undefined`. Gecici hatada sonunda firlatir. */
  deliver(apartmentId: string, eventId: string, notifications: readonly Notification[]): Promise<WhatsAppOutcome | undefined>;
};

export type WhatsAppChannelDeps = {
  provider: WhatsAppProvider;
  store: WhatsAppStore;
  features: Pick<SiteFeatureReader, 'resolve'>;
  /** Ham (maskesiz) tercih: repository. */
  preferences: { get(userId: string): Promise<Pick<NotificationPreferences, 'whatsapp'>> };
  core: Pick<CoreRepository, 'getSite' | 'listUnits' | 'listBlocks'>;
  metrics?: MetricsEmitter;
  concurrency?: number;
  now: () => Date;
  log: Pick<Console, 'info' | 'error'>;
};

const CONTEXT_TTL_MS = 60_000;
const DEFAULT_CONCURRENCY = 8;

/** Sablonu olabilecek bildirimler (site baglami okunmadan once hizli eleme). */
const WHATSAPP_TEMPLATES_IN_SCOPE = new Set([
  'dues_reminder_upcoming',
  'dues_reminder_overdue_1',
  'dues_reminder_overdue_7',
  'due_generated',
  'dues_batch_summary',
  'payment_received',
  'announcement_published',
]);

async function pool<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++] as T;
      await fn(item);
    }
  });
  await Promise.all(workers);
}

export function createWhatsAppChannel(deps: WhatsAppChannelDeps): WhatsAppChannel {
  const contexts = new Map<string, { at: number; ctx: TemplateContext }>();

  async function siteContext(apartmentId: string): Promise<TemplateContext> {
    const cached = contexts.get(apartmentId);
    if (cached && deps.now().getTime() - cached.at < CONTEXT_TTL_MS) return cached.ctx;
    const [site, units, blocks] = await Promise.all([deps.core.getSite(apartmentId), deps.core.listUnits(apartmentId), deps.core.listBlocks(apartmentId)]);
    const blockNames = new Map(blocks.map((b) => [b.blockId, b.name]));
    const multiBlock = blocks.length > 1;
    const labels = new Map(
      units.map((u) => {
        const block = blockNames.get(u.blockId);
        return [u.unitId, multiBlock && block ? `${block} - ${u.number}` : `Daire ${u.number}`];
      }),
    );
    const ctx: TemplateContext = { siteName: site?.name ?? 'Siteniz', unitLabel: (unitId) => labels.get(unitId) ?? 'Bağımsız bölüm' };
    contexts.set(apartmentId, { at: deps.now().getTime(), ctx });
    return ctx;
  }

  async function deliver(apartmentId: string, eventId: string, notifications: readonly Notification[]): Promise<WhatsAppOutcome | undefined> {
    const candidates = notifications.filter((n) => WHATSAPP_TEMPLATES_IN_SCOPE.has(n.template));
    if (candidates.length === 0) return undefined;
    if (!(await deps.features.resolve(apartmentId))['channels.whatsapp']) return undefined;

    const ctx = await siteContext(apartmentId);
    const outcome: WhatsAppOutcome = { considered: 0, sent: 0, failed: 0, retry: 0, alreadySent: 0, skipped: {} };
    const at = () => deps.now().toISOString();

    async function skip(n: Notification, reason: WhatsAppSkipReason) {
      outcome.skipped[reason] = (outcome.skipped[reason] ?? 0) + 1;
      await deps.store.recordDelivery({ apartmentId, eventId, userId: n.userId, status: 'skipped', reason, at: at() });
    }

    await pool(candidates, deps.concurrency ?? DEFAULT_CONCURRENCY, async (n) => {
      const message = selectWhatsAppTemplate(n, ctx);
      // Sablonu olmayan / yoneticinin WhatsApp istemedigi bildirim: kayit yok, sayim yok.
      if ('skip' in message && (message.skip === 'no_template' || message.skip === 'not_requested')) return;
      outcome.considered++;

      if (await deps.store.getDelivery(apartmentId, eventId, n.userId)) {
        outcome.alreadySent++;
        return;
      }
      if ('skip' in message) return skip(n, message.skip);

      const wa = (await deps.preferences.get(n.userId)).whatsapp;
      if (!wa?.enabled || wa.consentVersion !== WHATSAPP_CONSENT_VERSION) return skip(n, 'no_consent');
      const category = n.category ?? categoryOfTemplate(n.template);
      if (category && wa[category] === false) return skip(n, 'opted_out');
      if (!wa.phone) return skip(n, 'no_phone');
      const phone = normalizeTrMobile(wa.phone);
      if (!phone) return skip(n, 'invalid_phone');

      const attempt = await deps.store.claim(apartmentId, eventId, n.userId);
      if (attempt === undefined) {
        // Calisan ya da sonucu bilinmeyen deneme var: ikinci mesaj gonderilmez.
        outcome.alreadySent++;
        return;
      }
      try {
        const { messageId } = await deps.provider.send({ to: phone, message });
        await deps.store.recordDelivery({ apartmentId, eventId, userId: n.userId, status: 'sent', template: message.name, messageId, at: at() });
        outcome.sent++;
      } catch (err) {
        if (err instanceof PermanentWhatsAppError) {
          outcome.failed++;
          deps.log.error(JSON.stringify({ level: 'error', msg: 'whatsapp_rejected', eventId, apartmentId, userId: n.userId, template: message.name, code: err.code }));
          await deps.store.recordDelivery({ apartmentId, eventId, userId: n.userId, status: 'failed', template: message.name, errorCode: err.code, at: at() });
          return;
        }
        if (err instanceof TransientWhatsAppError) {
          outcome.retry++;
          await deps.store.release(apartmentId, eventId, n.userId, attempt, err.code);
          return;
        }
        if (err instanceof UnknownWhatsAppOutcomeError) {
          outcome.failed++;
          deps.log.error(JSON.stringify({ level: 'error', msg: 'whatsapp_unknown_outcome', eventId, apartmentId, userId: n.userId, template: message.name }));
          return;
        }
        // Beklenmeyen (or. DynamoDB) hata: deneme serbest birakilmaz, olay yeniden denenir; ayni
        // aliciya tekrar gonderilmez (kilit duruyor).
        throw err;
      }
    });

    deps.metrics?.emit(
      {
        WhatsAppSent: outcome.sent,
        WhatsAppFailed: outcome.failed,
        WhatsAppRetried: outcome.retry,
        WhatsAppSkipped: Object.values(outcome.skipped).reduce((a, b) => a + (b ?? 0), 0),
      },
      { msg: 'whatsapp_delivery', apartmentId, eventId },
    );
    if (outcome.retry > 0) throw new TransientWhatsAppError('retry', `${outcome.retry} WhatsApp mesaji gecici hatayla tekrar denenecek`);
    return outcome;
  }

  return { deliver };
}

/**
 * `WHATSAPP_PROVIDER=disabled` (varsayilan) -> `null` (kanal yok). `mock` -> ag cagrisi yapmayan
 * sahte saglayici. `meta` -> Cloud API (anahtar Secrets Manager'dan, 5 dk onbellek).
 */
export function createWhatsAppChannelFromEnv(env: NodeJS.ProcessEnv = process.env, overrides: Partial<WhatsAppChannelDeps> = {}): WhatsAppChannel | null {
  const config = loadWhatsAppConfig(env);
  if (config.provider === 'disabled') return null;
  const now = overrides.now ?? (() => new Date());
  const provider =
    overrides.provider ??
    (config.provider === 'mock'
      ? createMockWhatsAppProvider()
      : (() => {
          const secrets = whatsAppSecretLoader(config.secretArn);
          return createMetaWhatsAppProvider({ phoneNumberId: config.phoneNumberId, graphVersion: config.graphVersion, accessToken: async () => (await secrets()).accessToken });
        })());
  return createWhatsAppChannel({
    provider,
    store: overrides.store ?? createDynamoWhatsAppStore(now),
    features: overrides.features ?? createSiteFeatureReader({ getSite: (id) => coreRepository.getSite(id) }),
    preferences: overrides.preferences ?? createDynamoPreferencesRepository(),
    core: overrides.core ?? coreRepository,
    metrics: overrides.metrics ?? createEmfEmitterFromEnv(env),
    now,
    log: overrides.log ?? console,
  });
}
