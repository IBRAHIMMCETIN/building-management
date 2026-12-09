import type { Announcement, CreateAnnouncementInput, UpdateAnnouncementInput } from '@bm/shared/api/announcements';

/*
 * Duyuru formu (web: pages/admin/announcements/schemas.ts): alan kurallari API ile ayni (baslik 150,
 * metin 5000 karakter, ikisi de zorunlu). Hedef: tum site (`blockIds` yok / null) veya secili bloklar.
 * Malik / kiraci ayrimi API'de yoktur (duyuru sakinin dairesine baglidir, iliskiye degil).
 */

export type AnnouncementFormValues = {
  title: string;
  body: string;
  target: 'all' | 'blocks';
  blockIds: string[];
  whatsapp: boolean;
  urgent: boolean;
};

export const initialAnnouncementForm = (a?: Pick<Announcement, 'title' | 'body' | 'blockIds' | 'whatsapp' | 'urgent'>): AnnouncementFormValues => ({
  title: a?.title ?? '',
  body: a?.body ?? '',
  target: a?.blockIds?.length ? 'blocks' : 'all',
  blockIds: [...(a?.blockIds ?? [])],
  whatsapp: !!a?.whatsapp,
  urgent: !!a?.urgent,
});

export function announcementFormErrors(v: AnnouncementFormValues): Partial<Record<keyof AnnouncementFormValues, string>> {
  const errors: Partial<Record<keyof AnnouncementFormValues, string>> = {};
  const title = v.title.trim();
  const body = v.body.trim();
  if (!title) errors.title = 'Başlık gerekli.';
  else if (title.length > 150) errors.title = 'Başlık en fazla 150 karakter olabilir.';
  if (!body) errors.body = 'Duyuru metni gerekli.';
  else if (body.length > 5000) errors.body = 'Duyuru metni en fazla 5000 karakter olabilir.';
  if (v.target === 'blocks' && v.blockIds.length === 0) errors.blockIds = 'En az bir blok seçin veya hedefi "Tüm site" yapın.';
  return errors;
}

/** Yeni taslak: bos alanlar gonderilmez (yayin zamani onay ani olur). */
export function toCreateInput(v: AnnouncementFormValues): CreateAnnouncementInput {
  return {
    title: v.title.trim(),
    body: v.body.trim(),
    ...(v.target === 'blocks' && v.blockIds.length ? { blockIds: [...v.blockIds] } : {}),
    ...(v.whatsapp ? { whatsapp: true, ...(v.urgent ? { urgent: true } : {}) } : {}),
  };
}

/** Taslak guncelleme: yayin / bitis zamani korunur; `blockIds: null` tum siteye dondurur. */
export function toUpdateInput(v: AnnouncementFormValues, existing: Pick<Announcement, 'version' | 'publishAt' | 'expiresAt'>): UpdateAnnouncementInput {
  return {
    version: existing.version,
    title: v.title.trim(),
    body: v.body.trim(),
    blockIds: v.target === 'blocks' && v.blockIds.length ? [...v.blockIds] : null,
    publishAt: existing.publishAt,
    expiresAt: existing.expiresAt ?? null,
    whatsapp: v.whatsapp,
    urgent: v.whatsapp && v.urgent,
  };
}
