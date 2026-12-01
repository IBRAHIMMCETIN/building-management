import { LEGAL_DRAFT_NOTICE, type LegalDocument } from '@bm/shared/legal/documents';
import { Alert } from '@/components/ui';
import { formatDate } from '@/lib/dates';

type Props = {
  doc: LegalDocument;
  /** `h1`: kendi sayfasinda (tanitim sitesi). `none`: baslik diyalog / kart basliginda. */
  titleAs?: 'h1' | 'none';
};

/**
 * Hukuki metin govdesi (Adim 8-1). Tanitim sayfasi, platform "Hukuki metinler" ve yonetici "KVKK ve
 * metinler" ayni bileseni kullanir; metin tek kaynaktan (packages/shared/src/legal/documents.ts) gelir.
 * Taslak uyarisi metnin durumuna gore otomatik: `status: 'final'` olunca kendiliginden kalkar.
 */
export function LegalDocumentView({ doc, titleAs = 'h1' }: Props) {
  const Section = titleAs === 'h1' ? 'h2' : 'h3';
  return (
    <>
      {/* Paylasilan Badge'in uyari tonu 12 px metinde acik temada 4.5:1'in altinda: "Taslak" metinle vurgulanir. */}
      {doc.status === 'draft' && (
        <Alert tone="info">
          <strong className="font-semibold text-text">Taslak.</strong> {LEGAL_DRAFT_NOTICE}
        </Alert>
      )}

      {titleAs === 'h1' && <h1 className="mt-8 text-title font-bold tracking-tight text-text">{doc.title}</h1>}
      <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-small text-muted">
        <div className="flex gap-1">
          <dt>Sürüm:</dt>
          <dd>{doc.version}</dd>
        </div>
        <div className="flex gap-1">
          <dt>Son güncelleme:</dt>
          <dd>{formatDate(doc.updatedAt)}</dd>
        </div>
      </dl>
      <p className="mt-6 text-body text-text-secondary">{doc.summary}</p>

      {doc.sections.map((s) => (
        <section key={s.heading} className={titleAs === 'h1' ? 'mt-10' : 'mt-6'}>
          <Section className={titleAs === 'h1' ? 'text-heading font-semibold text-text' : 'text-body font-semibold text-text'}>{s.heading}</Section>
          {s.paragraphs?.map((p) => (
            <p key={p} className="mt-3 text-body leading-relaxed text-text-secondary">
              {p}
            </p>
          ))}
          {s.items && (
            <ul className="mt-3 flex list-disc flex-col gap-2 pl-5 text-body leading-relaxed text-text-secondary marker:text-muted">
              {s.items.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </>
  );
}
