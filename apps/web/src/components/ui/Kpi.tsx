import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Card } from './Card';

/** Ikon kutusu tonlari: acik zemin + koyu ikon (ikon dekoratif; etiket her zaman yazili). */
const ICON_TONES = {
  accent: 'bg-surface-accent text-accent',
  primary: 'bg-primary/12 text-primary',
  success: 'bg-success/12 text-success',
  warning: 'bg-warning/12 text-warning',
} as const;

/**
 * Gosterge karti (Genel Bakis, Portfoy): ust satirda etiket ve istege bagli renkli ikon kutusu, altinda
 * buyuk deger ve ayrinti. `warn`: deger uyari renginde (renk tek basina durumu tasimaz; ayrinti metni
 * de soyler). `children`: degerin altinda ince bir gosterge (ornegin tahsilat orani cubugu).
 */
export function Kpi({
  label,
  value,
  detail,
  warn,
  icon: Icon,
  tone = 'accent',
  children,
}: {
  label: string;
  value: string;
  detail?: string;
  warn?: boolean;
  icon?: LucideIcon;
  tone?: keyof typeof ICON_TONES;
  children?: ReactNode;
}) {
  return (
    <Card className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-3">
        <p className="text-small font-semibold text-text-secondary">{label}</p>
        {Icon && (
          <span className={cn('grid size-10 shrink-0 place-items-center rounded-lg', ICON_TONES[warn ? 'warning' : tone])}>
            <Icon className="size-5" aria-hidden="true" />
          </span>
        )}
      </div>
      <p className={cn('text-display font-bold tracking-tight tabular-nums', warn ? 'text-warning' : 'text-text')}>{value}</p>
      {children}
      {detail && <p className="text-xs font-medium text-muted">{detail}</p>}
    </Card>
  );
}
