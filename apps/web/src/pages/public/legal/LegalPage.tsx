import { LEGAL_DOCUMENTS, type LegalDocumentKey } from '@bm/shared/legal/documents';
import { useEffect } from 'react';
import { LegalDocumentView } from '@/components/legal/LegalDocumentView';
import { BRAND_NAME } from '@/lib/brand';
import { PublicFooter } from '../PublicFooter';
import { PublicHeader, SkipLink } from '../PublicHeader';

/**
 * Hukuki metin sayfasi (KVKK aydinlatma metni, gizlilik, kullanim kosullari). Metinler tek kaynaktan
 * (packages/shared/src/legal/documents.ts) gelir; govde `LegalDocumentView` (uygulama ici ekranlarla ortak).
 * Taslak metinde ustte "hukuki inceleme gerekir" uyarisi, altta surum ve son guncelleme tarihi.
 */
export function LegalPage({ docKey }: { docKey: LegalDocumentKey }) {
  const doc = LEGAL_DOCUMENTS[docKey];

  useEffect(() => {
    const previous = document.title;
    document.title = `${doc.title}${doc.status === 'draft' ? ' (taslak)' : ''} | ${BRAND_NAME}`;
    return () => {
      document.title = previous;
    };
  }, [doc.title, doc.status]);

  return (
    <div className="flex min-h-dvh flex-col bg-bg">
      <SkipLink />
      <PublicHeader demoHref="/#iletisim" />
      <main id="ana-icerik" tabIndex={-1} className="flex-1 focus:outline-none">
        <article className="mx-auto w-full max-w-content px-4 py-12 sm:px-6 lg:py-16">
          <LegalDocumentView doc={doc} />
        </article>
      </main>
      <PublicFooter demoHref="/#iletisim" />
    </div>
  );
}

export function KvkkPage() {
  return <LegalPage docKey="kvkk" />;
}

export function PrivacyPage() {
  return <LegalPage docKey="privacy" />;
}

export function TermsPage() {
  return <LegalPage docKey="terms" />;
}

export function DpaPage() {
  return <LegalPage docKey="dpa" />;
}
