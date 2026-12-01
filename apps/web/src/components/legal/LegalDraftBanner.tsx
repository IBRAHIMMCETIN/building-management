import { draftLegalDocuments } from '@bm/shared/legal/documents';
import { Scale } from 'lucide-react';
import { Link } from 'react-router';
import { useAuth } from '@/hooks/useAuth';

/**
 * Adim 8-1: platform panelinde, hukuki metinlerden biri taslak oldugu surece tek satirlik bant.
 * Kesin metinler yayimlaninca (status: 'final') kendiliginden kaybolur.
 */
export function LegalDraftBanner() {
  const { user } = useAuth();
  if (user?.role !== 'platform_admin') return null;
  const drafts = draftLegalDocuments();
  if (drafts.length === 0) return null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-warning/30 bg-warning/10 px-4 py-2 text-small md:px-8">
      <Scale className="size-4 shrink-0 text-warning" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <strong>Hukuki metinler taslak</strong> ({drafts.length} metin) · avukat incelemesi (Adım 12) bekleniyor
      </span>
      <Link to="/admin/legal" className="font-medium underline underline-offset-4">
        Hukuki metinler
      </Link>
    </div>
  );
}
