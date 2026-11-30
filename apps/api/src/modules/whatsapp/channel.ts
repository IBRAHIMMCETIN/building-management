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
  loadWhatsAppTemplateMode,
  whatsAppSecretLoader,
  withTemplateTestMode,
} from './provider.js';
import {
  type DeferredMessage,
  type DeferredStore,
  type WhatsAppQuota,
  createDynamoDeferredStore,
  createDynamoWhatsAppQuota,
  nextIstanbulDay,
} from './quota.js';
import { type WhatsAppSkipReason, type WhatsAppStore, createDynamoWhatsAppStore } from './store.js';
import { type TemplateContext, type WhatsAppMessage, selectWhatsAppTemplate } from './templates.js';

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
 * Adim 5a - gunluk kota (quota.ts): kilitten once alici kotadan duser; kota dolduysa mesaj ertesi
 * gunun `WADEFER#` kaydina yazilir (`deferred` sayaci) ve scheduler'in `whatsapp_deferred` isi
 * `releaseDeferred` ile gonderir (ayni kurallar: rıza, tercih, numara, kilit, teslim kaydi).
 *
 * Log'a numara, baslik veya parametre yazilmaz.
 */

export type WhatsAppOutcome = {
  considered: number;
  sent: number;
  failed: number;
  retry: number;
  alreadySent: number;
  /** Adim 5a: gunluk kota doldu, ertesi gune kaydirildi. */
  deferred: number;
  skipped: Partial<Record<WhatsAppSkipReason, number>>;
};

export type DirectRecipient = { userId: string; phone: string; message: WhatsAppMessage };

export type WhatsAppChannel = {
  /** Site kapaliysa / sablonlu bildirim yoksa `undefined`. Gecici hatada sonunda firlatir. */
  deliver(apartmentId: string, eventId: string, notifications: readonly Notification[]): Promise<WhatsAppOutcome | undefined>;
  /**
   * Adim 6-5: dogrudan gonderim (sakin daveti, eski numaraya "numaraniz degisti"). Rıza / kategori /
   * `channels.whatsapp` kapisi YOK (dayanak cagiranda: yonetici beyani / guvenlik bildirimi); ayni
   * kota, ertesi gune erteleme, deneme kilidi ve teslim kaydi (webhook durumlari) gecerlidir.
   * Gecici hata FIRLATILMAZ: deneme serbest kalir, sonuc `retry` sayilir (cagiran yeniden deneyebilir).
   */
  sendDirect(apartmentId: string, eventId: string, recipients: readonly DirectRecipient[]): Promise<WhatsAppOutcome>;
  /** Adim 5a: `day` (Istanbul gunu) icin ertelenen mesajlari gonderir (scheduler `whatsapp_deferred`). */
  releaseDeferred(day: string): Promise<WhatsAppOutcome>;
};

export type WhatsAppChannelDeps = {
  provider: WhatsAppProvider;
  store: WhatsAppStore;
  features: Pick<SiteFeatureReader, 'resolve'>;
  /** Ham (maskesiz) tercih: repository. */
  preferences: { get(userId: string): Promise<Pick<NotificationPreferences, 'whatsapp'>> };
  core: Pick<CoreRepository, 'getSite' | 'listUnits' | 'listBlocks'>;
  /** Adim 5a: gunluk kota; verilmezse kota yok (eski davranis, testler). */
  quota?: WhatsAppQuota;
  /** Adim 5a: kotayi asan mesajlarin ertesi gun kaydi (quota ile birlikte verilir). */
  deferred?: DeferredStore;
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

  const emptyOutcome = (): WhatsAppOutcome => ({ considered: 0, sent: 0, failed: 0, retry: 0, alreadySent: 0, deferred: 0, skipped: {} });

  type Recipient = { apartmentId: string; eventId: string; userId: string; category?: Notification['category']; message: WhatsAppMessage; phone?: string };

  /**
   * Tek alici: riza -> kategori tercihi -> numara -> (Adim 5a) gunluk kota -> deneme kilidi -> gonderim -> kayit.
   * `firstDeferredOn`: ertelenen mesaj tekrar ertelenirse ilk gun korunur.
   */
  async function sendTo(r: Recipient, outcome: WhatsAppOutcome, firstDeferredOn?: string): Promise<void> {
    const at = () => deps.now().toISOString();
    const skip = async (reason: WhatsAppSkipReason) => {
      outcome.skipped[reason] = (outcome.skipped[reason] ?? 0) + 1;
      await deps.store.recordDelivery({ apartmentId: r.apartmentId, eventId: r.eventId, userId: r.userId, status: 'skipped', reason, at: at() });
    };

    let phone: string | undefined;
    if (r.phone !== undefined) {
      // Adim 6-5 dogrudan gonderim: numara cagirandan (giris telefonu / eski numara).
      phone = normalizeTrMobile(r.phone);
      if (!phone) return skip('invalid_phone');
    } else {
      const wa = (await deps.preferences.get(r.userId)).whatsapp;
      if (!wa?.enabled || wa.consentVersion !== WHATSAPP_CONSENT_VERSION) return skip('no_consent');
      if (r.category && wa[r.category] === false) return skip('opted_out');
      if (!wa.phone) return skip('no_phone');
      phone = normalizeTrMobile(wa.phone);
      if (!phone) return skip('invalid_phone');
    }

    if (deps.quota) {
      const decision = await deps.quota.consume(r.userId, 'notification', deps.now());
      if (decision.nearLimit) deps.metrics?.emit({ WhatsAppQuotaNearLimit: 1 }, { msg: 'whatsapp_quota_near_limit', day: decision.day, count: decision.count });
      if (!decision.allowed) {
        const day = nextIstanbulDay(deps.now());
        const record: DeferredMessage = {
          apartmentId: r.apartmentId,
          eventId: r.eventId,
          userId: r.userId,
          ...(r.category ? { category: r.category } : {}),
          message: r.message,
          firstDeferredOn: firstDeferredOn ?? decision.day,
          ...(r.phone !== undefined ? { phone: phone } : {}),
        };
        if (deps.deferred) await deps.deferred.put(day, record);
        outcome.deferred++;
        return;
      }
    }

    const attempt = await deps.store.claim(r.apartmentId, r.eventId, r.userId);
    if (attempt === undefined) {
      // Calisan ya da sonucu bilinmeyen deneme var: ikinci mesaj gonderilmez.
      outcome.alreadySent++;
      return;
    }
    try {
      const { messageId } = await deps.provider.send({ to: phone, message: r.message });
      await deps.store.recordDelivery({ apartmentId: r.apartmentId, eventId: r.eventId, userId: r.userId, status: 'sent', template: r.message.name, messageId, at: at() });
      outcome.sent++;
    } catch (err) {
      if (err instanceof PermanentWhatsAppError) {
        outcome.failed++;
        deps.log.error(JSON.stringify({ level: 'error', msg: 'whatsapp_rejected', eventId: r.eventId, apartmentId: r.apartmentId, userId: r.userId, template: r.message.name, code: err.code }));
        await deps.store.recordDelivery({ apartmentId: r.apartmentId, eventId: r.eventId, userId: r.userId, status: 'failed', template: r.message.name, errorCode: err.code, at: at() });
        return;
      }
      if (err instanceof TransientWhatsAppError) {
        outcome.retry++;
        await deps.store.release(r.apartmentId, r.eventId, r.userId, attempt, err.code);
        return;
      }
      if (err instanceof UnknownWhatsAppOutcomeError) {
        outcome.failed++;
        deps.log.error(JSON.stringify({ level: 'error', msg: 'whatsapp_unknown_outcome', eventId: r.eventId, apartmentId: r.apartmentId, userId: r.userId, template: r.message.name }));
        return;
      }
      // Beklenmeyen (or. DynamoDB) hata: deneme serbest birakilmaz, olay yeniden denenir; ayni
      // aliciya tekrar gonderilmez (kilit duruyor).
      throw err;
    }
  }

  function emitOutcome(outcome: WhatsAppOutcome, props: Record<string, unknown>) {
    deps.metrics?.emit(
      {
        WhatsAppSent: outcome.sent,
        WhatsAppFailed: outcome.failed,
        WhatsAppRetried: outcome.retry,
        WhatsAppDeferred: outcome.deferred,
        WhatsAppSkipped: Object.values(outcome.skipped).reduce((a, b) => a + (b ?? 0), 0),
      },
      props,
    );
  }

  async function deliver(apartmentId: string, eventId: string, notifications: readonly Notification[]): Promise<WhatsAppOutcome | undefined> {
    const candidates = notifications.filter((n) => WHATSAPP_TEMPLATES_IN_SCOPE.has(n.template));
    if (candidates.length === 0) return undefined;
    if (!(await deps.features.resolve(apartmentId))['channels.whatsapp']) return undefined;

    const ctx = await siteContext(apartmentId);
    const outcome = emptyOutcome();
    const at = () => deps.now().toISOString();

    await pool(candidates, deps.concurrency ?? DEFAULT_CONCURRENCY, async (n) => {
      const message = selectWhatsAppTemplate(n, ctx);
      // Sablonu olmayan / yoneticinin WhatsApp istemedigi bildirim: kayit yok, sayim yok.
      if ('skip' in message && (message.skip === 'no_template' || message.skip === 'not_requested')) return;
      outcome.considered++;

      if (await deps.store.getDelivery(apartmentId, eventId, n.userId)) {
        outcome.alreadySent++;
        return;
      }
      if ('skip' in message) {
        outcome.skipped[message.skip] = (outcome.skipped[message.skip] ?? 0) + 1;
        await deps.store.recordDelivery({ apartmentId, eventId, userId: n.userId, status: 'skipped', reason: message.skip, at: at() });
        return;
      }
      const category = n.category ?? categoryOfTemplate(n.template);
      await sendTo({ apartmentId, eventId, userId: n.userId, ...(category ? { category } : {}), message }, outcome);
    });

    emitOutcome(outcome, { msg: 'whatsapp_delivery', apartmentId, eventId });
    if (outcome.retry > 0) throw new TransientWhatsAppError('retry', `${outcome.retry} WhatsApp mesaji gecici hatayla tekrar denenecek`);
    return outcome;
  }

  async function releaseDeferred(day: string): Promise<WhatsAppOutcome> {
    const outcome = emptyOutcome();
    if (!deps.deferred) return outcome;
    const records = await deps.deferred.list(day);
    const siteOn = new Map<string, boolean>();
    await pool(records, deps.concurrency ?? DEFAULT_CONCURRENCY, async (r) => {
      outcome.considered++;
      if (await deps.store.getDelivery(r.apartmentId, r.eventId, r.userId)) {
        outcome.alreadySent++;
        return;
      }
      if (r.phone === undefined) {
        if (!siteOn.has(r.apartmentId)) siteOn.set(r.apartmentId, (await deps.features.resolve(r.apartmentId))['channels.whatsapp']);
        // Site WhatsApp'i bu arada kapattiysa mesaj gonderilmez (kayit da yazilmaz: e-posta zaten gitti).
        if (!siteOn.get(r.apartmentId)) return;
      }
      await sendTo(
        { apartmentId: r.apartmentId, eventId: r.eventId, userId: r.userId, ...(r.category ? { category: r.category } : {}), message: r.message, ...(r.phone !== undefined ? { phone: r.phone } : {}) },
        outcome,
        r.firstDeferredOn,
      );
    });
    emitOutcome(outcome, { msg: 'whatsapp_deferred_release', day, records: records.length });
    if (outcome.retry > 0) throw new TransientWhatsAppError('retry', `${outcome.retry} ertelenmis WhatsApp mesaji gecici hatayla tekrar denenecek`);
    return outcome;
  }

  async function sendDirect(apartmentId: string, eventId: string, recipients: readonly DirectRecipient[]): Promise<WhatsAppOutcome> {
    const outcome = emptyOutcome();
    await pool(recipients, deps.concurrency ?? DEFAULT_CONCURRENCY, async (r) => {
      outcome.considered++;
      if (await deps.store.getDelivery(apartmentId, eventId, r.userId)) {
        outcome.alreadySent++;
        return;
      }
      await sendTo({ apartmentId, eventId, userId: r.userId, message: r.message, phone: r.phone }, outcome);
    });
    emitOutcome(outcome, { msg: 'whatsapp_direct', apartmentId, eventId, template: recipients[0]?.message.name });
    return outcome;
  }

  return { deliver, releaseDeferred, sendDirect };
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
  // Adim 6-5: dev'de (Meta test hesabi) sablonlu mesajlar hello_world olarak gider.
  const effective = !overrides.provider && loadWhatsAppTemplateMode(env) === 'test' ? withTemplateTestMode(provider) : provider;
  return createWhatsAppChannel({
    provider: effective,
    store: overrides.store ?? createDynamoWhatsAppStore(now),
    features: overrides.features ?? createSiteFeatureReader({ getSite: (id) => coreRepository.getSite(id) }),
    preferences: overrides.preferences ?? createDynamoPreferencesRepository(),
    core: overrides.core ?? coreRepository,
    // Adim 5a: gunluk kota (WHATSAPP_DAILY_RECIPIENT_LIMIT=0 ise kota kapali, kayit yazilmaz).
    quota: overrides.quota ?? createDynamoWhatsAppQuota(),
    deferred: overrides.deferred ?? createDynamoDeferredStore(),
    metrics: overrides.metrics ?? createEmfEmitterFromEnv(env),
    now,
    log: overrides.log ?? console,
  });
}
