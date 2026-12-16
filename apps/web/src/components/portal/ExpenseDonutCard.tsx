import { Droplets, Ellipsis, Flame, PieChart, Shield, Sparkles, Trees, Wrench, Zap } from 'lucide-react';
import { type ComponentType, useMemo, useState } from 'react';
import { Button, Card, Select, Skeleton } from '@/components/ui';
import { useFeature } from '@/context/SiteFeaturesContext';
import { useExpenseBreakdown } from '@/hooks/usePortal';
import { type ExpenseCategory, recentMonths } from '@/lib/api/portal';
import { cn } from '@/lib/cn';
import { formatTRY } from '@/lib/money';
import {
  CATEGORY_COLOR,
  EXPENSE_CATEGORY_ICON,
  type ExpenseIconName,
  displayAmount,
  donutSegments,
  expenseChartSummary,
  formatPermille,
  lastCompletedIstanbulMonth,
  monthLabel,
  sharePermilles,
} from '@/lib/portal/expenseChart';

/** Ikon adi ortak pakette (`EXPENSE_CATEGORY_ICON`, mobil ayni eslemeyi kullanir); burada web bileseni. */
const ICON_COMPONENTS: Record<ExpenseIconName, ComponentType<{ className?: string }>> = {
  zap: Zap,
  droplets: Droplets,
  flame: Flame,
  sparkles: Sparkles,
  wrench: Wrench,
  shield: Shield,
  trees: Trees,
  ellipsis: Ellipsis,
};
const iconOf = (c: ExpenseCategory) => ICON_COMPONENTS[EXPENSE_CATEGORY_ICON[c]];

const SIZE = 200;
const STROKE = 28;
const R = (SIZE - STROKE) / 2;
const C = 2 * Math.PI * R;

/**
 * Adim 3 - "Aidatınız nereye gidiyor?" halka grafigi. `resident.expenseChart` kapaliysa hic
 * cizilmez. Varsayilan son tamamlanan ay (acik ay gosterilmez; secici son 12 tamamlanmis ay).
 *
 * Dairenin payi: her gider, yoneticinin kayitta sectigi anahtarla (esit / m2 / arsa payi) tum dairelere
 * bolunmus olarak gosterilir; halka ve liste dairenin payidir, ortada "Payınız". Ustte o ay dairenize
 * yazilan aidat, altta kucuk satirda sitenin toplam gideri. Eski API (daire payi yok) site toplamini
 * gosterir. Sade kategoriler (kisi / firma adi yok); her kategorinin adi, yuzdesi ve tutari listede de
 * yazili (renk tek basina anlam tasimaz).
 *
 * Yerlesim kartin kendi genisligine gore (container query): dar kartta (telefon, yan menulu orta
 * genislik) halka ustte, liste altta; genis kartta yan yana.
 */
export function ExpenseDonutCard({ now }: { now?: Date }) {
  const on = useFeature('resident.expenseChart');
  const latest = lastCompletedIstanbulMonth(now);
  const months = useMemo(() => recentMonths(latest, 12), [latest]);
  const [month, setMonth] = useState(latest);
  const [active, setActive] = useState<ExpenseCategory | null>(null);
  const q = useExpenseBreakdown(month);

  if (!on) return null;
  const data = q.data;
  const unit = data?.unit;
  const segments = data ? donutSegments(data.items, C) : [];
  // Adim 4b: ekrandaki yuzdeler Largest Remainder ile; listenin toplami tam %100,0.
  const permilles = data ? sharePermilles(data.items) : [];
  const permilleTotal = permilles.reduce((a, b) => a + b, 0);
  const focused = data?.items.find((i) => i.category === active);
  const shownTotal = data ? (unit ? unit.total : data.total) : 0;
  // Ay degisirken (onceki ayin verisi ekranda) grafik soluklasir; yeni ay gelince tam renk.
  const switching = !!q.isPlaceholderData;

  return (
    <Card className="@container flex flex-col gap-4" aria-labelledby="expense-chart-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <PieChart className="mt-0.5 size-5 text-accent" aria-hidden="true" />
          <div>
            <h2 id="expense-chart-title" className="text-heading font-semibold">
              Aidatınız nereye gidiyor?
            </h2>
            <p className="text-small text-muted">
              {unit ? `${monthLabel(month)} giderlerinden dairenize düşen pay.` : `Sitenin ${monthLabel(month)} giderleri.`}
            </p>
          </div>
        </div>
        <Select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Ay seçin" className="w-44">
          {months.map((m) => (
            <option key={m} value={m}>
              {monthLabel(m)}
            </option>
          ))}
        </Select>
      </div>

      {unit && unit.dues > 0 && (
        <p className="flex flex-wrap items-baseline justify-between gap-x-3 rounded-md bg-surface-muted px-4 py-3" data-testid="expense-unit-dues">
          <span className="text-small text-muted">{monthLabel(month)} aidatınız</span>
          <span className="font-semibold tabular-nums">{formatTRY(unit.dues)}</span>
        </p>
      )}

      {q.isPending && (
        <div role="status" aria-label="Gider dağılımı yükleniyor" className="flex flex-col items-center gap-3">
          <Skeleton className="size-48 rounded-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      )}
      {q.isError && !data && (
        <div className="flex flex-col items-start gap-3">
          <p className="text-small text-muted">Gider bilgisi şu an gösterilemiyor.</p>
          <Button variant="secondary" onClick={() => void q.refetch()}>
            Tekrar dene
          </Button>
        </div>
      )}

      {data && data.empty && (
        <p className="rounded-md bg-surface-muted px-4 py-6 text-center text-small text-muted">{monthLabel(data.month)} için henüz gider girilmedi.</p>
      )}

      {data && !data.empty && (
        <div
          aria-busy={switching || undefined}
          className={cn('flex flex-col items-center gap-6 transition-opacity @xl:flex-row @xl:items-start @xl:gap-10', switching && 'opacity-60')}
        >
          <svg
            viewBox={`0 0 ${SIZE} ${SIZE}`}
            className="size-48 shrink-0 @xl:size-52"
            role="img"
            aria-label={`${expenseChartSummary(data)} Her kalem listede yazılı.`}
          >
            <g transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}>
              {segments.map((s) => (
                <circle
                  key={s.category}
                  data-category={s.category}
                  cx={SIZE / 2}
                  cy={SIZE / 2}
                  r={R}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={active === s.category ? STROKE + 4 : STROKE}
                  strokeDasharray={`${s.length} ${C - s.length}`}
                  strokeDashoffset={-s.offset}
                  opacity={active && active !== s.category ? 0.45 : 1}
                  onMouseEnter={() => setActive(s.category)}
                  onMouseLeave={() => setActive(null)}
                />
              ))}
            </g>
            <text x="50%" y="46%" textAnchor="middle" fontSize={13} fill="var(--color-muted)">
              {focused ? focused.label : unit ? 'Payınız' : 'Toplam'}
            </text>
            <text x="50%" y="58%" textAnchor="middle" fontSize={17} fontWeight={700} fill="var(--color-text)">
              {formatTRY(focused ? displayAmount(data, focused) : shownTotal)}
            </text>
          </svg>

          <div className="@container/list w-full min-w-0 @xl:max-w-xl">
            <ul className="flex flex-col divide-y divide-border" aria-label={`${monthLabel(data.month)} gider kalemleri`}>
              {data.items.map((i, idx) => {
                const Icon = iconOf(i.category);
                const amount = displayAmount(data, i);
                return (
                  <li
                    key={i.category}
                    data-category={i.category}
                    onMouseEnter={() => setActive(i.category)}
                    onMouseLeave={() => setActive(null)}
                    className="flex items-center gap-3 py-2"
                  >
                    <span className="size-3 shrink-0 rounded-sm" style={{ background: CATEGORY_COLOR[i.category] }} aria-hidden="true" />
                    <Icon className="size-4 shrink-0 text-muted" aria-hidden="true" />
                    <span className="min-w-0 flex-1 font-medium break-words">{i.label}</span>
                    {/* Dar listede tutar ustte, yuzde altta; genis listede yuzde solda, tutar en sagda. */}
                    <span className="flex shrink-0 flex-col items-end @md/list:flex-row-reverse @md/list:items-baseline @md/list:gap-4">
                      <span className="font-semibold tabular-nums">{formatTRY(amount)}</span>
                      <span className="text-small tabular-nums text-muted @md/list:w-14 @md/list:text-right">{formatPermille(permilles[idx] ?? 0, amount)}</span>
                    </span>
                  </li>
                );
              })}
              <li className="flex items-center justify-between gap-3 pt-2">
                <span className="text-muted">{unit ? 'Payınıza düşen' : 'Toplam'}</span>
                <span className="flex shrink-0 flex-col items-end @md/list:flex-row-reverse @md/list:items-baseline @md/list:gap-4">
                  <span className="font-semibold tabular-nums">{formatTRY(shownTotal)}</span>
                  {permilleTotal > 0 && (
                    <span className="text-small tabular-nums text-muted @md/list:w-14 @md/list:text-right" data-testid="expense-total-share">
                      {formatPermille(permilleTotal, undefined, true)}
                    </span>
                  )}
                </span>
              </li>
            </ul>
          </div>
        </div>
      )}

      {data && !data.empty && unit && (
        <p className="text-small text-muted" data-testid="expense-site-total">
          Sitenin {monthLabel(data.month)} toplam gideri {formatTRY(data.total)}; {unit.unitCount} daireye bölündü.
        </p>
      )}
    </Card>
  );
}
