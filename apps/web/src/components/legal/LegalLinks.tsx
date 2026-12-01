import { LEGAL_DOCUMENTS, LEGAL_DOCUMENT_ORDER } from '@bm/shared/legal/documents';
import { Link } from 'react-router';
import { cn } from '@/lib/cn';

/**
 * Adim 8-2: giris ekranlarinin altinda hukuki metin baglantilari (KVKK aydinlatma, gizlilik, kullanim
 * kosullari). Bilgi amaclidir; onay istenmez (ilk oturumda tam ekran ozet gosterilir).
 */
export function LegalLinks({ className }: { className?: string }) {
  return (
    <nav aria-label="Hukuki metinler" className={cn('flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-muted', className)}>
      {LEGAL_DOCUMENT_ORDER.map((key, i) => (
        <span key={key} className="inline-flex items-center gap-2">
          {i > 0 && <span aria-hidden="true">·</span>}
          <Link to={LEGAL_DOCUMENTS[key].path} className="underline-offset-4 hover:underline">
            {key === 'kvkk' ? 'Aydınlatma Metni' : key === 'privacy' ? 'Gizlilik' : 'Kullanım Koşulları'}
          </Link>
        </span>
      ))}
    </nav>
  );
}
