import type { ReactNode } from 'react';
import { Card } from './Card';

/**
 * Gosterge karti (Genel Bakis, Portfoy): etiket, buyuk deger, istege bagli ayrinti. `warn`: deger
 * uyari renginde (renk tek basina durumu tasimaz; ayrinti metni de soyler). `children`: degerin
 * altinda ince bir gosterge (ornegin tahsilat orani cubugu).
 */
export function Kpi({ label, value, detail, warn, children }: { label: string; value: string; detail?: string; warn?: boolean; children?: ReactNode }) {
  return (
    <Card className="flex flex-col gap-1">
      <p className="text-small font-medium text-muted">{label}</p>
      <p className={`text-3xl font-semibold tracking-tight tabular-nums ${warn ? 'text-warning' : 'text-text'}`}>{value}</p>
      {children}
      {detail && <p className="text-xs text-muted">{detail}</p>}
    </Card>
  );
}
