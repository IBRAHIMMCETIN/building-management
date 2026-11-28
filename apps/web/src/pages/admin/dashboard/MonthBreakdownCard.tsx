import { ArrowRight, Lock, Scale } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Alert, Button, Card, CardTitle, Select, Skeleton } from '@/components/ui';
import { useDashboardBreakdown } from '@/hooks/useFinancePeriods';
import { errorMessage } from '@/lib/api/errors';
import { type FinanceDashboard, formatPeriod } from '@/lib/api/financePeriods';
import { recentMonths } from '@/lib/api/portal';
import { type BreakdownBar, breakdownBars, formatPct, meterPct } from '@/lib/dashboard/chart';
import { formatTRY } from '@/lib/money';
import { currentIstanbulMonth } from '@/lib/portal/expenseChart';

const signed = (n: number) => (n < 0 ? `−${formatTRY(-n)}` : formatTRY(n));

/**
 * Ayin gelir / gider dagilimi: gelir gruplari ve gider kategorileri ayni olcekte siralanmis yatay
 * cubuklar (gelir `--color-series-1`, gider `--color-series-2`; 12 aylik grafikle ayni renkler).
 * Kalem adlari sabittir; hesap, tedarikci veya kisi adi yoktur. Yillik butce kullanimi Genel Bakis
 * verisinden (varsa) altta.
 */
export function MonthBreakdownCard({ budget, now }: { budget?: FinanceDashboard['budget']; now?: Date }) {
  const current = currentIstanbulMonth(now);
  const months = useMemo(() => recentMonths(current, 12), [current]);
  const [month, setMonth] = useState(current);
  const q = useDashboardBreakdown(month);
  const bars = q.data ? breakdownBars(q.data) : null;

  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle className="flex items-center gap-2">
          <Scale className="size-5 text-muted" aria-hidden="true" />
          Gelir ve gider dağılımı
        </CardTitle>
        <Select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Ay seçin" className="w-40">
          {months.map((m) => (
            <option key={m} value={m}>
              {formatPeriod(m)}
            </option>
          ))}
        </Select>
      </div>

      {q.isPending ? (
        <div role="status" aria-label="Dağılım yükleniyor" className="flex flex-col gap-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-4 w-3/5" />
        </div>
      ) : q.isError ? (
        <div className="flex flex-col items-start gap-3">
          <Alert tone="danger">{errorMessage(q.error)}</Alert>
          <Button variant="secondary" onClick={() => void q.refetch()}>
            Tekrar dene
          </Button>
        </div>
      ) : (
        <div className={`flex flex-col gap-4 transition-opacity ${q.isPlaceholderData ? 'opacity-60' : ''}`}>
          <dl className="grid grid-cols-3 gap-3 text-small">
            <Figure label="Gelir" value={formatTRY(q.data.income.total)} />
            <Figure label="Gider" value={formatTRY(q.data.expense.total)} />
            <Figure label="Sonuç" value={signed(q.data.result)} warn={q.data.result < 0} />
          </dl>
          {bars && bars.income.length === 0 && bars.expense.length === 0 ? (
            <p className="text-small text-muted">{formatPeriod(q.data.month)} için gelir veya gider kaydı yok.</p>
          ) : (
            bars && (
              <>
                <BarList title="Gelirler" items={bars.income} color="var(--color-series-1)" empty="Bu ay gelir kaydı yok." />
                <BarList title="Giderler" items={bars.expense} color="var(--color-series-2)" empty="Bu ay gider kaydı yok." />
              </>
            )
          )}
          {q.data.closed && (
            <p className="flex items-center gap-1.5 text-xs text-muted">
              <Lock className="size-3.5" aria-hidden="true" />
              Dönem kapatıldı; rakamlar kesin.
            </p>
          )}
        </div>
      )}

      {budget && budget.utilizationPct !== undefined && (
        <div className="flex flex-col gap-1.5 border-t border-border pt-3 text-small">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-muted">{budget.year} gider bütçesi kullanımı</span>
            <span className={`font-semibold tabular-nums ${budget.utilizationPct > 100 ? 'text-warning' : ''}`}>{formatPct(budget.utilizationPct)}</span>
          </div>
          <div
            role="meter"
            aria-label={`${budget.year} gider bütçesi kullanımı`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={meterPct(budget.utilizationPct)}
            aria-valuetext={formatPct(budget.utilizationPct)}
            className="h-2 w-full overflow-hidden rounded-full bg-surface-muted"
          >
            <div className={`h-full rounded-full ${budget.utilizationPct > 100 ? 'bg-warning' : 'bg-accent'}`} style={{ width: `${meterPct(budget.utilizationPct)}%` }} />
          </div>
          <p className="text-xs text-muted">
            Yılbaşından {formatTRY(budget.expenseActualYtd)} / {formatTRY(budget.expenseBudgetYtd)}
            {budget.utilizationPct > 100 ? ' · bütçe aşıldı' : ''}
          </p>
        </div>
      )}

      <div className="border-t border-border pt-3">
        <Link to="/admin/finance?tab=reports" className="inline-flex items-center gap-1 text-small font-medium text-accent underline-offset-4 hover:underline">
          Hesap bazında gelir-gider raporu
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
    </Card>
  );
}

function Figure({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={`font-semibold tabular-nums ${warn ? 'text-warning' : ''}`}>{value}</dd>
    </div>
  );
}

/** Ad, cubuk ve tutar her satirda; cubuklar ayni olcekte (en buyuk kalem tam genislik). */
function BarList({ title, items, color, empty }: { title: string; items: BreakdownBar[]; color: string; empty: string }) {
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <h3 className="text-xs font-medium text-muted">{title}</h3>
      {items.length === 0 ? (
        <p className="text-small text-muted">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {items.map((i) => (
            <li key={i.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-small sm:grid-cols-[9rem_minmax(0,1fr)_auto]">
              <span className="truncate">{i.label}</span>
              <span className="col-span-2 row-start-2 h-2 rounded-full bg-surface-muted sm:col-span-1 sm:row-start-1 sm:col-start-2" aria-hidden="true">
                <span className="block h-full rounded-full" style={{ width: `${Math.max(i.ratio * 100, 1)}%`, background: color }} />
              </span>
              <span className="text-right tabular-nums">
                {formatTRY(i.amount)} <span className="text-xs text-muted">{formatPct(i.percent)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
