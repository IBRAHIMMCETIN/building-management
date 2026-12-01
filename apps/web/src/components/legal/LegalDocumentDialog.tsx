import type { LegalDocument } from '@bm/shared/legal/documents';
import { Dialog } from '@/components/ui';
import { LegalDocumentView } from './LegalDocumentView';

/** Hukuki metni uygulama icinde (sayfadan ayrilmadan) gosterir. */
export function LegalDocumentDialog({ doc, onClose }: { doc: LegalDocument | null; onClose: () => void }) {
  return (
    <Dialog open={doc !== null} onClose={onClose} title={doc?.title ?? 'Hukuki metin'} variant="wide">
      {doc && (
        <div className="max-h-[70dvh] overflow-y-auto pr-1">
          <LegalDocumentView doc={doc} titleAs="none" />
        </div>
      )}
    </Dialog>
  );
}
