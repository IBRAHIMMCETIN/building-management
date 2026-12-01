import { createHash } from 'node:crypto';
import { contentDisposition } from '../documents/keys.js';
import { type DocumentStore, URL_TTL_SECONDS } from '../documents/store.js';
import type { LegalService } from './acks.js';
import type { Anonymizer } from './anonymize.js';
import { LEGAL_CATALOG } from './catalog.js';
import { PrivacyError } from './errors.js';
import type { PrivacyExporter } from './export.js';
import { renderBoardNoticePdf } from './pdf.js';
import type { PrivacyRequestService } from './requests.js';

/** Pano duyurusu sablon surumu (duzen degisince artirilir; onbellek anahtarina girer). */
export const BOARD_NOTICE_TEMPLATE_VERSION = 1;

export type PrivacyServiceDeps = {
  legal: LegalService;
  requests: PrivacyRequestService;
  exporter: PrivacyExporter;
  anonymizer: Pick<Anonymizer, 'preview' | 'manual' | 'listDeparted'>;
  store: () => DocumentStore | undefined;
  getSiteName: (apartmentId: string) => Promise<string | undefined>;
  now: () => Date;
};

/** Adim 8 - KVKK modulunun rota servisi (alt servislerin birlesimi). */
export function createPrivacyService(deps: PrivacyServiceDeps) {
  /** K7: panoya asilacak A4 aydinlatma duyurusu (site adiyla; metin + site adi degisince yeniden uretilir). */
  async function boardNotice(apartmentId: string) {
    const store = deps.store();
    if (!store) throw new PrivacyError('storage_unavailable', 'Dosya deposu bu ortamda yapılandırılmamış', 503);
    const siteName = (await deps.getSiteName(apartmentId)) ?? 'Site';
    const hash = createHash('sha256')
      .update(`${LEGAL_CATALOG.kvkk.version}|${BOARD_NOTICE_TEMPLATE_VERSION}|${siteName}`)
      .digest('hex')
      .slice(0, 16);
    const key = `apartments/${apartmentId}/documents/kvkk-duyuru-${hash}.pdf`;
    if (!(await store.head(key))) {
      const pdf = await renderBoardNoticePdf({ siteName, generatedAt: deps.now().toISOString() });
      await store.put(key, pdf, 'application/pdf');
    }
    const fileName = 'KVKK-aydinlatma-duyurusu.pdf';
    return {
      url: await store.presignGet(key, { contentDisposition: contentDisposition(fileName, 'inline'), contentType: 'application/pdf', expiresIn: URL_TTL_SECONDS }),
      fileName,
      contentType: 'application/pdf',
      expiresAt: new Date(deps.now().getTime() + URL_TTL_SECONDS * 1000).toISOString(),
    };
  }

  async function mine(ctx: { apartmentId: string; userId: string }, claims: Parameters<LegalService['status']>[0]['claims']) {
    const [status, requests, exportsLeftToday] = await Promise.all([
      deps.legal.status({ userId: ctx.userId, claims }),
      deps.requests.listMine(ctx.apartmentId, ctx.userId),
      deps.exporter.exportsLeft(ctx.userId),
    ]);
    return { acknowledgements: status.acknowledgements.filter((a) => a.apartmentId === ctx.apartmentId), requests, exportsLeftToday };
  }

  return {
    boardNotice,
    mine,
    legal: deps.legal,
    requests: deps.requests,
    exporter: deps.exporter,
    anonymizer: deps.anonymizer,
  };
}

export type PrivacyService = ReturnType<typeof createPrivacyService>;
