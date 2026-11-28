import { type ReactNode, useEffect, useRef, useState } from 'react';
import { formatPeriod, formatPeriodShort } from '@/lib/api/financePeriods';
import { type ChartRow, type ChartSeries, compactTRY, niceStep, visibleRows } from '@/lib/dashboard/chart';
import { formatTRY } from '@/lib/money';

const H = 220;
const PAD = { top: 12, right: 8, bottom: 24, left: 52 };
/** ResizeObserver yoksa (test ortami) kullanilan genislik. */
const FALLBACK_WIDTH = 640;

/** Kapsayicinin piksel genisligi: grafik olceklenmez, gercek boyutta cizilir (yazilar her ekranda ayni boyda). */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.round(entry?.contentRect.width ?? 0);
      if (w > 0) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Odak klavyeden mi (`:focus-visible`); secici desteklenmiyorsa klavye sayilir (cerceve gorunur kalir). */
function keyboardFocus(el: Element): boolean {
  try {
    return el.matches(':focus-visible');
  } catch {
    return true;
  }
}

/** Yalnizca ust koseleri yuvarlak cubuk (taban eksene oturur). */
function roundedTop(x: number, y: number, w: number, h: number, r: number) {
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

type Column<K extends string> = { header: string; value: (row: ChartRow<K>) => string };

type Props<K extends string> = {
  rows: readonly ChartRow<K>[];
  series: readonly ChartSeries<K>[];
  /** Grafigin erisilebilir adi (ne cizildigi). */
  label: string;
  /** Uzerine gelinen / odaklanan ayin okumasi (varsayilan: son ay). */
  readout: (row: ChartRow<K>) => ReactNode;
  /** Tablo gorunumunun ek sutunlari (oran, sonuc). */
  extraColumns?: readonly Column<K>[];
};

/**
 * Aylik gruplanmis sutunlar: tek eksen, ince cubuklar (en fazla 14 px, ust uclar 4 px yuvarlak,
 * cubuklar arasi 2 px yuzey boslugu), sac teli izgara. Her ay bandi klavyeyle odaklanir; uzerine
 * gelince / odaklaninca o ayin degerleri okunur. Dar ekranda son 6 ay. Tablo gorunumu ayni veriyi verir.
 */
export function MonthlyBarsChart<K extends string>({ rows, series, label, readout, extraColumns = [] }: Props<K>) {
  const [ref, width] = useWidth();
  const [active, setActive] = useState<number | null>(null);
  /** Klavye odagi: bant cercevesi vurgu renginde (diger odak halkalariyla ayni renk). */
  const [focused, setFocused] = useState<number | null>(null);
  const shown = visibleRows(rows, width);
  const max = Math.max(1, ...shown.flatMap((r) => series.map((s) => r.values[s.key])));
  const step = niceStep(max / 4);
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const plotW = Math.max(width - PAD.left - PAD.right, 1);
  const plotH = H - PAD.top - PAD.bottom;
  const band = plotW / Math.max(shown.length, 1);
  const gap = 2;
  const bar = Math.max(2, Math.min(14, (band - 12 - gap * (series.length - 1)) / series.length));
  const group = bar * series.length + gap * (series.length - 1);
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
  const current = shown[active ?? shown.length - 1];
  const ariaOf = (r: ChartRow<K>) => `${formatPeriod(r.period)}: ${series.map((s) => `${s.label.toLocaleLowerCase('tr')} ${formatTRY(r.values[s.key])}`).join(', ')}`;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        <ul className="flex items-center gap-4" aria-label="Seriler">
          {series.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm" style={{ background: s.color }} aria-hidden="true" />
              {s.label}
            </li>
          ))}
        </ul>
        {/* Gorsel okuma; klavye / ekran okuyucu her ay bandinin kendi adini okur (canli bolge yok). */}
        <p className="ml-auto text-text-secondary tabular-nums">{current ? readout(current) : ''}</p>
      </div>
      <div ref={ref} className="w-full">
        <svg width={width} height={H} viewBox={`0 0 ${width} ${H}`} className="block max-w-full" role="group" aria-label={`${label}; ayrıntılar tablo görünümünde`}>
          {ticks.map((t) => (
            <g key={t} aria-hidden="true">
              <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--color-border)" strokeWidth={1} />
              <text x={PAD.left - 6} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--color-muted)" className="tabular-nums">
                {compactTRY(t)}
              </text>
            </g>
          ))}
          {shown.map((r, i) => {
            const x0 = PAD.left + i * band + (band - group) / 2;
            const isActive = active === i;
            const isFocused = focused === i;
            return (
              <g
                key={r.period}
                role="img"
                tabIndex={0}
                aria-label={ariaOf(r)}
                className="outline-none"
                onMouseEnter={() => setActive(i)}
                onMouseLeave={() => setActive(null)}
                onFocus={(e) => {
                  setActive(i);
                  // Cerceve yalnizca klavye odaginda (diger kontrollerdeki focus-visible gibi); fare tiklamasinda yok.
                  if (keyboardFocus(e.currentTarget)) setFocused(i);
                }}
                onBlur={() => {
                  setActive(null);
                  setFocused(null);
                }}
              >
                <rect
                  x={PAD.left + i * band + 1}
                  y={PAD.top}
                  width={Math.max(band - 2, 1)}
                  height={plotH}
                  rx={4}
                  fill={isActive ? 'var(--color-surface-muted)' : 'transparent'}
                  stroke={isFocused ? 'var(--color-accent)' : isActive ? 'var(--color-border-strong)' : 'none'}
                  strokeWidth={isFocused ? 2 : 1}
                />
                {series.map((s, j) => {
                  const v = r.values[s.key];
                  const barTop = y(v);
                  const h = PAD.top + plotH - barTop;
                  return h > 0 ? <path key={s.key} d={roundedTop(x0 + j * (bar + gap), barTop, bar, h, Math.min(4, bar / 2, h))} fill={s.color} /> : null;
                })}
                <text x={PAD.left + i * band + band / 2} y={H - 8} textAnchor="middle" fontSize={11} fill="var(--color-muted)">
                  {formatPeriodShort(r.period)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <details className="text-small">
        <summary className="cursor-pointer text-xs text-muted">Tablo olarak göster</summary>
        <table className="mt-2 w-full text-left tabular-nums">
          <caption className="sr-only">{label}</caption>
          <thead className="text-xs text-muted">
            <tr>
              <th scope="col" className="py-1 font-medium">
                Ay
              </th>
              {series.map((s) => (
                <th key={s.key} scope="col" className="py-1 text-right font-medium">
                  {s.label}
                </th>
              ))}
              {extraColumns.map((c) => (
                <th key={c.header} scope="col" className="py-1 text-right font-medium">
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <tr key={r.period}>
                <td className="py-1">{formatPeriod(r.period)}</td>
                {series.map((s) => (
                  <td key={s.key} className="py-1 text-right">
                    {formatTRY(r.values[s.key])}
                  </td>
                ))}
                {extraColumns.map((c) => (
                  <td key={c.header} className="py-1 text-right">
                    {c.value(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
